import crypto from 'node:crypto';
import { buildPkpass } from './pkpass.js';
import { couponPassJson, isExpired, loganMonth, previousMonth } from './coupon.js';
import { lookupPage, notFoundPage, redeemPage, shopLoginPage, shopStatsPage } from './pages.js';

// Crockford base32: no I, L, O or U, so a code read aloud or typed can't be misread.
const ALPHABET = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
const SERIAL_LENGTH = 12; // 60 random bits

export function newSerial() {
  const bytes = crypto.randomBytes(SERIAL_LENGTH);
  return Array.from(bytes, (b) => ALPHABET[b & 31]).join('');
}

/** Tidies a typed code: any case, spaces or dashes, and O/I/L read as 0/1/1. */
export function normalizeSerial(text) {
  const code = String(text ?? '').toUpperCase().replace(/[\s-]/g, '').replace(/O/g, '0').replace(/[IL]/g, '1');
  return new RegExp(`^[${ALPHABET}]{${SERIAL_LENGTH}}$`).test(code) ? code : null;
}

const LIMITS = {
  newCouponsPerIpPerHour: 60, // a campus shares a few IPs, so this is loose
  wrongPinsPerCoupon: 5,
  wrongPinsPerIp: 10,
  lockSeconds: 15 * 60,
};

function safeEqual(a, b) {
  const x = crypto.createHash('sha256').update(String(a)).digest();
  const y = crypto.createHash('sha256').update(String(b)).digest();
  return crypto.timingSafeEqual(x, y);
}

async function readBody(req) {
  // Vercel hands over a parsed body; a plain Node server leaves the stream to read.
  let body = req.body;
  if (body === undefined) {
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    body = Buffer.concat(chunks).toString('utf8');
  }
  if (Buffer.isBuffer(body)) body = body.toString('utf8');
  if (typeof body !== 'string') return body ?? {};
  const type = req.headers['content-type'] ?? '';
  if (type.includes('application/x-www-form-urlencoded')) return Object.fromEntries(new URLSearchParams(body));
  try { return body ? JSON.parse(body) : {}; } catch { return null; }
}

function send(res, status, body = '', headers = {}) {
  res.statusCode = status;
  for (const [k, v] of Object.entries(headers)) res.setHeader(k, v);
  res.end(body);
}
const json = (res, status, value) => send(res, status, JSON.stringify(value), {
  'content-type': 'application/json',
  'cache-control': 'no-store',
});
const html = (res, status, text) => send(res, status, text, {
  'content-type': 'text/html; charset=utf-8',
  'cache-control': 'no-store',
  'x-frame-options': 'DENY',
  'content-security-policy': "default-src 'none'; style-src 'unsafe-inline'; form-action 'self'",
});

class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

/**
 * The whole server as one (req, res) handler, so Vercel, the local dev server and the tests all
 * run the same code. Everything it depends on is passed in.
 */
export function createApp({ config, store, sign, push, images, now = () => Date.now(), log = console }) {
  const passKey = (serial) => `pass:${serial}`;
  const redeemedKey = (serial) => `redeemed:${serial}`;

  async function loadPass(serial) {
    const raw = serial && await store.get(passKey(serial));
    if (!raw) return null;
    const record = JSON.parse(raw);
    const redeemedRaw = await store.get(redeemedKey(serial));
    return { record, coupon: config.coupons[record.questId], redemption: redeemedRaw ? JSON.parse(redeemedRaw) : null };
  }

  function stateOf({ coupon, redemption }) {
    return redemption ? 'used' : isExpired(coupon, now()) ? 'expired' : 'ready';
  }

  async function pkpass({ record, coupon, redemption }) {
    return buildPkpass(couponPassJson({ record, coupon, redemption, config }), images, sign);
  }

  function sendPass(res, data, record) {
    send(res, 200, data, {
      'content-type': 'application/vnd.apple.pkpass',
      'content-disposition': `attachment; filename="logan-quests-${record.serial}.pkpass"`,
      'last-modified': new Date(record.updatedAt).toUTCString(),
      'cache-control': 'no-store',
    });
  }

  async function tooMany(key, limit, windowSeconds) {
    const count = await store.incr(key);
    if (count === 1) await store.expire(key, windowSeconds);
    return count > limit;
  }

  async function count(...keys) {
    for (const key of keys) await store.incr(key);
  }

  /**
   * Finds or makes this install's coupon. Body: {questId, installId, business, offer, lastDay}.
   * The same install asking again gets the same coupon (same code), never a second one.
   */
  async function claim(req, ip) {
    const body = await readBody(req);
    if (!body) throw new HttpError(400, 'Send JSON.');
    const { questId, installId } = body;
    const coupon = Object.hasOwn(config.coupons, questId ?? '') ? config.coupons[questId] : null;
    if (!coupon) throw new HttpError(404, 'This quest has no coupon.');
    if (body.business !== coupon.business || body.offer !== coupon.offer || body.lastDay !== coupon.lastDay) {
      // The app and the server disagree about the coupon: COUPONS needs updating to match Quest.swift.
      log.warn?.(`Coupon mismatch for ${questId}`);
      throw new HttpError(409, "This coupon isn't set up yet.");
    }
    if (isExpired(coupon, now())) throw new HttpError(410, 'This coupon has expired.');
    if (typeof installId !== 'string' || !/^[A-Za-z0-9-]{16,64}$/.test(installId)) {
      throw new HttpError(400, 'Missing installId.');
    }

    const installKey = `install:${questId}:${installId}`;
    let serial = await store.get(installKey);
    if (!serial) {
      if (await tooMany(`rate:issue:${ip}`, LIMITS.newCouponsPerIpPerHour, 3600)) {
        throw new HttpError(429, 'Too many coupons from this network. Try again later.');
      }
      const candidate = newSerial();
      const won = await store.set(installKey, candidate, { nx: true });
      serial = won ? candidate : await store.get(installKey);
      if (won) {
        const record = {
          serial, questId, installId,
          token: crypto.randomBytes(24).toString('base64url'),
          issuedAt: now(), updatedAt: now(),
        };
        await store.set(passKey(serial), JSON.stringify(record));
        await count(`count:issued:${questId}:${loganMonth(now())}`, `count:issued:${questId}:all`);
      }
    }
    const pass = await loadPass(serial);
    if (!pass) throw new HttpError(503, 'Try again in a moment.');
    return pass;
  }

  function couponJson(pass) {
    return {
      code: pass.record.serial,
      redeemUrl: `${config.publicUrl}/r/${pass.record.serial}`,
      state: stateOf(pass),
      redeemedAt: pass.redemption ? new Date(pass.redemption.at).toISOString() : null,
    };
  }

  // The staff page for one coupon.
  async function redeemView(res, serial) {
    const pass = await loadPass(serial);
    if (!pass?.coupon) return html(res, 404, notFoundPage());
    html(res, 200, redeemPage({ coupon: pass.coupon, serial, state: stateOf(pass), redeemedAt: pass.redemption?.at }));
  }

  async function pinLocked(keys) {
    const counts = await Promise.all(keys.map(([key]) => store.get(key)));
    return keys.some(([, limit], i) => Number(counts[i]) >= limit);
  }

  async function countWrongPin(keys) {
    for (const [key] of keys) {
      if ((await store.incr(key)) === 1) await store.expire(key, LIMITS.lockSeconds);
    }
  }

  async function redeem(req, res, serial, ip) {
    const pass = await loadPass(serial);
    if (!pass?.coupon) return html(res, 404, notFoundPage());
    const { record, coupon } = pass;
    const show = (status, state, extra = {}) => html(res, status, redeemPage({ coupon, serial, state, ...extra }));

    if (pass.redemption) return show(409, 'used', { redeemedAt: pass.redemption.at });
    if (isExpired(coupon, now())) return show(410, 'expired');

    const failsCoupon = `fails:coupon:${serial}`;
    const limits = [[failsCoupon, LIMITS.wrongPinsPerCoupon], [`fails:ip:${ip}`, LIMITS.wrongPinsPerIp]];
    if (await pinLocked(limits)) return show(429, 'locked');

    const body = (await readBody(req)) ?? {};
    const pin = config.shopPins[coupon.shop];
    if (!pin || !safeEqual(String(body.pin ?? '').trim(), pin)) {
      await countWrongPin(limits);
      return show(403, 'wrongPin');
    }

    // NX makes this the one place a coupon gets used, even if two phones submit at once.
    const at = now();
    const won = await store.set(redeemedKey(serial), JSON.stringify({ at, shop: coupon.shop }), { nx: true });
    if (!won) {
      const existing = JSON.parse(await store.get(redeemedKey(serial)));
      return show(409, 'used', { redeemedAt: existing.at });
    }
    record.updatedAt = at;
    await store.set(passKey(serial), JSON.stringify(record));
    await store.del(failsCoupon);
    await store.sadd(`shop:redeemed:${coupon.shop}`, serial);
    await count(`count:redeemed:${coupon.shop}:${loganMonth(at)}`, `count:redeemed:${coupon.shop}:all`);
    await notifyDevices(serial);
    show(200, 'redeemed');
  }

  // A shop signs in with its PIN to see how many coupons it has redeemed.
  async function shopStats(req, res, ip) {
    const limits = [[`fails:ip:${ip}`, LIMITS.wrongPinsPerIp]];
    if (await pinLocked(limits)) return html(res, 429, shopLoginPage('Too many wrong PINs. Wait 15 minutes and try again.'));
    const body = (await readBody(req)) ?? {};
    const typed = String(body.pin ?? '').trim();
    // Check every shop's PIN, so the time taken doesn't hint at which one matched.
    let shop = null;
    for (const [name, pin] of Object.entries(config.shopPins)) {
      if (safeEqual(typed, pin) && typed) shop = name;
    }
    if (!shop) {
      await countWrongPin(limits);
      return html(res, 403, shopLoginPage("That PIN isn't right."));
    }

    const month = loganMonth(now());
    const lastMonth = previousMonth(month);
    const num = async (key) => Number(await store.get(key)) || 0;
    const quests = Object.entries(config.coupons).filter(([, c]) => c.shop === shop);
    const coupons = [];
    for (const [questId, coupon] of quests) {
      coupons.push({
        coupon,
        issued: {
          month: await num(`count:issued:${questId}:${month}`),
          lastMonth: await num(`count:issued:${questId}:${lastMonth}`),
          all: await num(`count:issued:${questId}:all`),
        },
      });
    }
    const redeemed = {
      month: await num(`count:redeemed:${shop}:${month}`),
      lastMonth: await num(`count:redeemed:${shop}:${lastMonth}`),
      all: await num(`count:redeemed:${shop}:all`),
    };
    const serials = await store.smembers(`shop:redeemed:${shop}`);
    const recent = [];
    for (const serial of serials) {
      const raw = await store.get(redeemedKey(serial));
      if (raw) recent.push({ serial, at: JSON.parse(raw).at });
    }
    recent.sort((a, b) => b.at - a.at);
    html(res, 200, shopStatsPage({ coupons, redeemed, recent: recent.slice(0, 25), month, lastMonth }));
  }

  // Tell every iPhone holding this pass to fetch it again, so Wallet shows it as used.
  async function notifyDevices(serial) {
    try {
      const devices = await store.smembers(`regs:${serial}`);
      const tokens = (await Promise.all(devices.map((d) => store.get(`push:${d}`)))).filter(Boolean);
      const results = await push(tokens);
      for (const { token, status } of results) {
        if (status !== 200) log.warn?.(`Push to a device for ${serial} got ${status || 'no answer'}`);
        if (status === 410) {
          // That device no longer has the pass.
          const device = devices[tokens.indexOf(token)];
          if (device) await unregister(device, serial);
        }
      }
    } catch (error) {
      // The coupon is redeemed either way; the pass just updates later.
      log.error?.(`Push failed for ${serial}: ${error.message}`);
    }
  }

  async function unregister(device, serial) {
    await store.srem(`regs:${serial}`, device);
    await store.srem(`device:${device}`, serial);
  }

  // Apple's Wallet web service. Wallet calls these on its own; see
  // https://developer.apple.com/documentation/walletpasses/adding-a-web-service-to-update-passes
  async function passkit(req, res, parts, url) {
    const method = req.method;
    const [, kind, a, b, c, d] = parts; // parts[0] is "v1"

    if (kind === 'log' && method === 'POST') {
      const body = await readBody(req);
      for (const line of body?.logs ?? []) log.info?.(`Wallet: ${line}`);
      return send(res, 200);
    }

    const authorized = async (serial) => {
      const pass = await loadPass(serial);
      const header = req.headers.authorization ?? '';
      const ok = pass && header.startsWith('ApplePass ') && safeEqual(header.slice(10), pass.record.token);
      return ok ? pass : null;
    };

    // /v1/devices/{device}/registrations/{passType}/{serial}
    if (kind === 'devices' && b === 'registrations' && d !== undefined) {
      const [device, passType, serial] = [a, c, d];
      if (passType !== config.passTypeId) return send(res, 404);
      const pass = await authorized(serial);
      if (!pass) return send(res, 401);
      if (method === 'POST') {
        const body = await readBody(req);
        if (!body?.pushToken) return send(res, 400);
        await store.set(`push:${device}`, body.pushToken);
        const added = await store.sadd(`regs:${serial}`, device);
        await store.sadd(`device:${device}`, serial);
        return send(res, added ? 201 : 200);
      }
      if (method === 'DELETE') {
        await unregister(device, serial);
        return send(res, 200);
      }
    }

    // /v1/devices/{device}/registrations/{passType}?passesUpdatedSince=tag
    if (kind === 'devices' && b === 'registrations' && d === undefined && method === 'GET') {
      if (c !== config.passTypeId) return send(res, 404);
      const since = Number(url.searchParams.get('passesUpdatedSince') ?? 0) || 0;
      const serials = await store.smembers(`device:${a}`);
      const updated = [];
      let latest = since;
      for (const serial of serials) {
        const pass = await loadPass(serial);
        if (pass && pass.record.updatedAt > since) {
          updated.push(serial);
          latest = Math.max(latest, pass.record.updatedAt);
        }
      }
      if (updated.length === 0) return send(res, 204);
      return json(res, 200, { serialNumbers: updated, lastUpdated: String(latest) });
    }

    // /v1/passes/{passType}/{serial}
    if (kind === 'passes' && method === 'GET' && b !== undefined) {
      if (a !== config.passTypeId) return send(res, 404);
      const pass = await authorized(b);
      if (!pass) return send(res, 401);
      const since = Date.parse(req.headers['if-modified-since'] ?? '');
      if (since && Math.floor(pass.record.updatedAt / 1000) * 1000 <= since) return send(res, 304);
      return sendPass(res, await pkpass(pass), pass.record);
    }

    send(res, 404);
  }

  return async function handle(req, res) {
    try {
      const url = new URL(req.url, 'http://localhost');
      // vercel.json sends every path to /api/index?__path=…
      const forwarded = url.searchParams.get('__path');
      const path = forwarded !== null ? `/${forwarded}` : url.pathname;
      const parts = path.split('/').filter(Boolean).map(decodeURIComponent);
      const ip = String(req.headers['x-real-ip'] ?? req.headers['x-forwarded-for'] ?? req.socket?.remoteAddress ?? '?').split(',')[0].trim();

      try {
        if (path === '/health') return json(res, 200, { ok: true });

        // The app: a signed Wallet pass, or just the code to show on screen. Same coupon either way.
        if (path === '/passes' && req.method === 'POST') {
          const pass = await claim(req, ip);
          return sendPass(res, await pkpass(pass), pass.record);
        }
        if (path === '/coupons' && req.method === 'POST') return json(res, 200, couponJson(await claim(req, ip)));
        // The app checking whether its coupon has been used. Only the install it belongs to can ask.
        if (parts[0] === 'coupons' && parts.length === 2 && req.method === 'GET') {
          const pass = await loadPass(normalizeSerial(parts[1]));
          const installId = req.headers['x-install-id'] ?? '';
          if (!pass?.coupon || !installId || !safeEqual(installId, pass.record.installId)) return json(res, 404, { error: 'No such coupon.' });
          return json(res, 200, couponJson(pass));
        }
      } catch (error) {
        if (error instanceof HttpError) return json(res, error.status, { error: error.message });
        throw error;
      }

      if (parts[0] === 'r') {
        if (parts.length === 1) {
          const typed = url.searchParams.get('code');
          if (typed === null) return html(res, 200, lookupPage());
          const code = normalizeSerial(typed);
          return code ? send(res, 303, '', { location: `/r/${code}` }) : html(res, 400, lookupPage("That isn't a coupon code."));
        }
        const serial = normalizeSerial(parts[1]);
        if (!serial || parts.length > 2) return html(res, 404, notFoundPage());
        if (req.method === 'GET') return await redeemView(res, serial);
        if (req.method === 'POST') return await redeem(req, res, serial, ip);
      }
      if (path === '/shop') {
        if (req.method === 'GET') return html(res, 200, shopLoginPage());
        if (req.method === 'POST') return await shopStats(req, res, ip);
      }
      if (parts[0] === 'passkit' && parts[1] === 'v1') return await passkit(req, res, parts.slice(1), url);
      send(res, 404, 'Not found');
    } catch (error) {
      log.error?.(error);
      if (!res.headersSent) json(res, 500, { error: 'Something went wrong.' });
    }
  };
}
