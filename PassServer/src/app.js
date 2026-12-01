import crypto from 'node:crypto';
import { buildPkpass } from './pkpass.js';
import { couponPassJson, isExpired, loganMonth, previousMonth } from './coupon.js';
import {
  guidePage, lookupPage, notFoundPage, redeemPage, scanLoginPage, scannerPage, shopLoginPage, shopStatsPage,
} from './pages.js';
import { JS_QR, SCANNER_JS, IMAGES } from './assets.js';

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

export const LIMITS = {
  newCouponsPerIpPerHour: 60, // a campus shares a few IPs, so this is loose
  wrongPinsPerCoupon: 5,
  wrongPinsPerIp: 10,
  // Across every phone and network: stops someone guessing from thousands of IPs at once.
  // Signed-in scanners keep working while it's locked; only typing a PIN waits.
  wrongPinsEverywhere: 100,
  lockSeconds: 15 * 60,
  sessionDays: 90,
};

const SESSION_COOKIE = 'lq_shop';

function sha256(text) {
  return crypto.createHash('sha256').update(String(text)).digest();
}

function safeEqual(a, b) {
  return crypto.timingSafeEqual(sha256(a), sha256(b));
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

function cookies(req) {
  return Object.fromEntries(String(req.headers.cookie ?? '').split(';').map((part) => {
    const at = part.indexOf('=');
    return at < 0 ? [part.trim(), ''] : [part.slice(0, at).trim(), part.slice(at + 1).trim()];
  }));
}

function send(res, status, body = '', headers = {}) {
  res.statusCode = status;
  for (const [k, v] of Object.entries(headers)) res.setHeader(k, v);
  res.end(body);
}
const json = (res, status, value, headers = {}) => send(res, status, JSON.stringify(value), {
  'content-type': 'application/json',
  'cache-control': 'no-store',
  ...headers,
});
const html = (res, status, text, { scripts = false, headers = {} } = {}) => send(res, status, text, {
  'content-type': 'text/html; charset=utf-8',
  'cache-control': 'no-store',
  'x-frame-options': 'DENY',
  'referrer-policy': 'no-referrer',
  'content-security-policy': scripts
    ? "default-src 'none'; script-src 'self'; connect-src 'self'; style-src 'unsafe-inline'; img-src 'self' data: blob:; media-src 'self' blob: mediastream:; form-action 'self'"
    : "default-src 'none'; style-src 'unsafe-inline'; img-src 'self'; form-action 'self'",
  ...headers,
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
export function createApp({
  config, store, sign, push, images, now = () => Date.now(), log = console, alert = async () => {},
}) {
  const passKey = (serial) => `pass:${serial}`;
  const redeemedKey = (serial) => `redeemed:${serial}`;
  const secureCookie = config.publicUrl.startsWith('https://');
  const publicOrigin = new URL(config.publicUrl).origin;

  async function loadPass(serial) {
    const raw = serial && await store.get(passKey(serial));
    if (!raw) return null;
    const record = JSON.parse(raw);
    const redeemedRaw = await store.get(redeemedKey(serial));
    return { record, coupon: config.coupons[record.questId], redemption: redeemedRaw ? JSON.parse(redeemedRaw) : null };
  }

  /** A coupon from an earlier campaign of the same quest can't be used any more. */
  const retired = ({ record, coupon }) => (record.campaign ?? '') !== (coupon.campaign ?? '');

  function stateOf(pass) {
    if (pass.redemption) return 'used';
    return retired(pass) || isExpired(pass.coupon, now()) ? 'expired' : 'ready';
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

  // ---- Wrong-PIN limits -------------------------------------------------------------------

  const everywhere = ['fails:all', LIMITS.wrongPinsEverywhere];

  async function pinLocked(limits) {
    const all = [...limits, everywhere];
    const counts = await Promise.all(all.map(([key]) => store.get(key)));
    return all.some(([, limit], i) => Number(counts[i]) >= limit);
  }

  async function countWrongPin(limits) {
    for (const [key, limit] of [...limits, everywhere]) {
      const n = await store.incr(key);
      if (n === 1) await store.expire(key, LIMITS.lockSeconds);
      if (key === everywhere[0] && n === limit) {
        const message = `Logan Quests: ${limit} wrong shop PINs in 15 minutes. PIN entry is paused for 15 minutes. If this keeps happening, someone may be guessing PINs.`;
        log.error?.(message);
        try { await alert(message); } catch (error) { log.error?.(`Alert failed: ${error.message}`); }
      }
    }
  }

  /** The shop whose PIN this is, or null. Checks every PIN so timing doesn't hint at a match. */
  function shopForPin(typed) {
    const text = String(typed ?? '').trim();
    let shop = null;
    for (const [name, pin] of Object.entries(config.shopPins)) {
      if (safeEqual(text, pin) && text) shop = name;
    }
    return shop;
  }

  // ---- Shop sessions: a shop's phone signs in once, then scans without typing the PIN -----

  /** Changing a shop's PIN signs out every phone that signed in with the old one. */
  const pinTag = (shop) => sha256(`${shop}:${config.shopPins[shop]}`).toString('hex').slice(0, 16);

  async function signedInShop(req) {
    const token = cookies(req)[SESSION_COOKIE];
    if (!token || !/^[A-Za-z0-9_-]{32}$/.test(token)) return null;
    const raw = await store.get(`session:${token}`);
    if (!raw) return null;
    const { shop, tag } = JSON.parse(raw);
    return config.shopPins[shop] && tag === pinTag(shop) ? shop : null;
  }

  async function startSession(shop) {
    const token = crypto.randomBytes(24).toString('base64url');
    await store.set(`session:${token}`, JSON.stringify({ shop, tag: pinTag(shop), at: now() }), { ex: LIMITS.sessionDays * 86400 });
    return `${SESSION_COOKIE}=${token}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${LIMITS.sessionDays * 86400}${secureCookie ? '; Secure' : ''}`;
  }

  const endSession = `${SESSION_COOKIE}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0${secureCookie ? '; Secure' : ''}`;

  /** The scanner's JSON calls must come from our own pages. */
  function sameOrigin(req) {
    const origin = req.headers.origin;
    const type = req.headers['content-type'] ?? '';
    return (!origin || origin === publicOrigin) && type.includes('application/json');
  }

  // ---- Coupons for the app ------------------------------------------------------------------

  /**
   * Finds or makes this install's coupon. Body: {questId, installId, business, offer, lastDay}.
   * The same install asking again gets the same coupon (same code), never a second one, until
   * the quest's coupon moves to a new campaign.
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

    const campaign = coupon.campaign ?? '';
    const installKey = campaign ? `install:${questId}:${campaign}:${installId}` : `install:${questId}:${installId}`;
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
          serial, questId, installId, campaign,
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

  // ---- Redeeming ------------------------------------------------------------------------------

  /** Uses the coupon up, exactly once. Returns {won: true, at} or {won: false, at} if it already was. */
  async function useCoupon({ record, coupon }) {
    const serial = record.serial;
    const at = now();
    // NX makes this the one place a coupon gets used, even if two phones submit at once.
    const won = await store.set(redeemedKey(serial), JSON.stringify({ at, shop: coupon.shop }), { nx: true });
    if (!won) return { won: false, at: JSON.parse(await store.get(redeemedKey(serial))).at };
    record.updatedAt = at;
    await store.set(passKey(serial), JSON.stringify(record));
    await store.del(`fails:coupon:${serial}`);
    await store.sadd(`shop:redeemed:${coupon.shop}`, serial);
    await count(`count:redeemed:${coupon.shop}:${loganMonth(at)}`, `count:redeemed:${coupon.shop}:all`);
    await notifyDevices(serial);
    return { won: true, at };
  }

  // The staff page for one coupon. A signed-in shop phone gets a Redeem button without a PIN.
  async function redeemView(req, res, serial) {
    const pass = await loadPass(serial);
    if (!pass?.coupon) return html(res, 404, notFoundPage());
    const shop = await signedInShop(req);
    html(res, 200, redeemPage({
      coupon: pass.coupon, serial, state: stateOf(pass), redeemedAt: pass.redemption?.at,
      signedIn: shop === pass.coupon.shop,
    }));
  }

  async function redeem(req, res, serial, ip) {
    const pass = await loadPass(serial);
    if (!pass?.coupon) return html(res, 404, notFoundPage());
    const { coupon } = pass;
    const signedIn = (await signedInShop(req)) === coupon.shop;
    const show = (status, state, extra = {}) => html(res, status, redeemPage({ coupon, serial, state, signedIn, ...extra }));

    if (pass.redemption) return show(409, 'used', { redeemedAt: pass.redemption.at });
    if (stateOf(pass) === 'expired') return show(410, 'expired');

    if (!signedIn) {
      const limits = [[`fails:coupon:${serial}`, LIMITS.wrongPinsPerCoupon], [`fails:ip:${ip}`, LIMITS.wrongPinsPerIp]];
      if (await pinLocked(limits)) return show(429, 'locked');
      const body = (await readBody(req)) ?? {};
      const pin = config.shopPins[coupon.shop];
      if (!pin || !safeEqual(String(body.pin ?? '').trim(), pin)) {
        await countWrongPin(limits);
        return show(403, 'wrongPin');
      }
    }

    const result = await useCoupon(pass);
    if (!result.won) return show(409, 'used', { redeemedAt: result.at });
    show(200, 'redeemed');
  }

  // ---- The shop scanner ------------------------------------------------------------------------

  async function scanLogin(req, res, ip, then) {
    const limits = [[`fails:ip:${ip}`, LIMITS.wrongPinsPerIp]];
    const page = then === '/shop' ? shopLoginPage : scanLoginPage;
    if (await pinLocked(limits)) return html(res, 429, page('Too many wrong PINs. Wait 15 minutes and try again.'));
    const body = (await readBody(req)) ?? {};
    const shop = shopForPin(body.pin);
    if (!shop) {
      await countWrongPin(limits);
      return html(res, 403, page("That PIN isn't right."));
    }
    send(res, 303, '', { location: then, 'set-cookie': await startSession(shop), 'cache-control': 'no-store' });
  }

  /** What the scanner shows for a code: the coupon, and whether this shop can use it now. */
  function scanJson(pass, shop) {
    if (!pass?.coupon) return { state: 'notFound' };
    const { coupon } = pass;
    return {
      code: pass.record.serial,
      state: coupon.shop !== shop ? 'otherShop' : stateOf(pass),
      business: coupon.business,
      offer: coupon.offer,
      terms: coupon.terms,
      questTitle: coupon.questTitle,
      lastDay: coupon.lastDay,
      redeemedAt: pass.redemption ? new Date(pass.redemption.at).toISOString() : null,
    };
  }

  async function scanApi(req, res, action) {
    if (!sameOrigin(req)) return json(res, 403, { error: 'Not allowed.' });
    const shop = await signedInShop(req);
    if (!shop) return json(res, 401, { error: 'Sign in again.' });
    const body = (await readBody(req)) ?? {};
    const serial = normalizeSerial(body.code);
    const pass = serial ? await loadPass(serial) : null;
    const view = scanJson(pass, shop);
    if (action === 'check' || view.state !== 'ready') return json(res, 200, view);
    const result = await useCoupon(pass);
    const after = await loadPass(serial);
    json(res, 200, { ...scanJson(after, shop), state: result.won ? 'redeemed' : 'used' });
  }

  // ---- Shop numbers ----------------------------------------------------------------------------

  async function shopStats(res, shop) {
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

  // ---- Wallet ----------------------------------------------------------------------------------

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

  // ---- Routes ----------------------------------------------------------------------------------

  const staticFiles = {
    '/scan.js': ['text/javascript; charset=utf-8', SCANNER_JS],
    '/jsqr.js': ['text/javascript; charset=utf-8', JS_QR],
    '/apple-touch-icon.png': ['image/png', Buffer.from(IMAGES['icon@3x.png'], 'base64')],
    '/favicon.ico': ['image/png', Buffer.from(IMAGES['icon.png'], 'base64')],
  };

  return async function handle(req, res) {
    try {
      const url = new URL(req.url, 'http://localhost');
      // vercel.json sends every path to /api/index?__path=…
      const forwarded = url.searchParams.get('__path');
      const path = forwarded !== null ? `/${forwarded}` : url.pathname;
      const parts = path.split('/').filter(Boolean).map(decodeURIComponent);
      const ip = String(req.headers['x-real-ip'] ?? req.headers['x-forwarded-for'] ?? req.socket?.remoteAddress ?? '?').split(',')[0].trim();
      const method = req.method;

      try {
        if (path === '/health') return json(res, 200, { ok: true });

        // The app: a signed Wallet pass, or just the code to show on screen. Same coupon either way.
        if (path === '/passes' && method === 'POST') {
          const pass = await claim(req, ip);
          return sendPass(res, await pkpass(pass), pass.record);
        }
        if (path === '/coupons' && method === 'POST') return json(res, 200, couponJson(await claim(req, ip)));
        // Whether a coupon has been used. Only the install it belongs to can ask.
        if (parts[0] === 'coupons' && parts.length === 2 && method === 'GET') {
          const pass = await loadPass(normalizeSerial(parts[1]));
          const installId = req.headers['x-install-id'] ?? '';
          if (!pass?.coupon || !installId || !safeEqual(installId, pass.record.installId)) return json(res, 404, { error: 'No such coupon.' });
          return json(res, 200, couponJson(pass));
        }
      } catch (error) {
        if (error instanceof HttpError) return json(res, error.status, { error: error.message });
        throw error;
      }

      if (method === 'GET' && staticFiles[path]) {
        const [type, body] = staticFiles[path];
        return send(res, 200, body, { 'content-type': type, 'cache-control': 'public, max-age=3600' });
      }

      if (path === '/guide' && method === 'GET') {
        const shop = await signedInShop(req);
        const offers = shop ? Object.values(config.coupons).filter((c) => c.shop === shop) : [];
        return html(res, 200, guidePage({ publicUrl: config.publicUrl, offers, contact: config.supportContact }));
      }
      if (path === '/scan') {
        if (method !== 'GET') return send(res, 405);
        const shop = await signedInShop(req);
        if (!shop) return html(res, 200, scanLoginPage());
        const business = Object.values(config.coupons).find((c) => c.shop === shop)?.business ?? shop;
        return html(res, 200, scannerPage({ business }), { scripts: true });
      }
      if (path === '/scan/login' && method === 'POST') return await scanLogin(req, res, ip, '/scan');
      if (path === '/scan/logout' && method === 'POST') {
        const token = cookies(req)[SESSION_COOKIE];
        if (token) await store.del(`session:${token}`);
        return send(res, 303, '', { location: '/scan', 'set-cookie': endSession });
      }
      if (path === '/scan/check' && method === 'POST') return await scanApi(req, res, 'check');
      if (path === '/scan/redeem' && method === 'POST') return await scanApi(req, res, 'redeem');

      if (parts[0] === 'r') {
        if (parts.length === 1) {
          const typed = url.searchParams.get('code');
          if (typed === null) return html(res, 200, lookupPage());
          const code = normalizeSerial(typed);
          return code ? send(res, 303, '', { location: `/r/${code}` }) : html(res, 400, lookupPage("That isn't a coupon code."));
        }
        const serial = normalizeSerial(parts[1]);
        if (!serial || parts.length > 2) return html(res, 404, notFoundPage());
        if (method === 'GET') return await redeemView(req, res, serial);
        if (method === 'POST') return await redeem(req, res, serial, ip);
      }
      if (path === '/shop') {
        const shop = await signedInShop(req);
        if (method === 'GET') return shop ? await shopStats(res, shop) : html(res, 200, shopLoginPage());
        if (method === 'POST') return await scanLogin(req, res, ip, '/shop');
      }
      if (parts[0] === 'passkit' && parts[1] === 'v1') return await passkit(req, res, parts.slice(1), url);
      send(res, 404, 'Not found');
    } catch (error) {
      log.error?.(error);
      if (!res.headersSent) json(res, 500, { error: 'Something went wrong.' });
    }
  };
}
