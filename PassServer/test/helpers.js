import http from 'node:http';
import JSZip from 'jszip';
import { createApp } from '../src/app.js';
import { loadImages } from '../src/config.js';
import { makeSigner } from '../src/sign.js';
import { memoryStore } from '../src/store.js';
import { makeTestCerts } from '../src/testcerts.js';

export const PASS_TYPE_ID = 'pass.com.example.test';
export const TEAM_ID = 'TEAM123456';
export const PIN = '24681012';

// Made-up coupon for tests. Not a real business or offer.
export const COUPON = {
  shop: 'test-shop',
  business: 'Test Shop',
  offer: 'Free test item',
  terms: 'One per person.',
  lastDay: '2027-06-30',
  questTitle: 'Downtown Logan',
  latitude: 41.7355,
  longitude: -111.8344,
};

export const OTHER_PIN = '13579911';
export const OTHER_COUPON = {
  shop: 'other-shop', business: 'Other Shop', offer: 'Other offer', terms: 'None.', lastDay: '2027-06-30', questTitle: 'Other',
};

let certs;
export function testCerts() {
  certs ??= makeTestCerts({ passTypeId: PASS_TYPE_ID, teamId: TEAM_ID });
  return certs;
}

/** Starts the app on a free port with a memory store, a settable clock and a recorded push. */
export async function startServer({ now = Date.parse('2026-12-01T18:00:00Z') } = {}) {
  const clock = { now };
  const pushes = [];
  const alerts = [];
  const store = memoryStore(() => clock.now);
  const config = {
    passTypeId: PASS_TYPE_ID,
    teamId: TEAM_ID,
    publicUrl: 'https://passes.example.test',
    appStoreId: 6837729579,
    coupons: { 'downtown-logan': COUPON, 'other-quest': OTHER_COUPON },
    shopPins: { 'test-shop': PIN, 'other-shop': OTHER_PIN },
  };
  const app = createApp({
    config,
    store,
    sign: makeSigner({ ...testCerts(), passTypeId: PASS_TYPE_ID, teamId: TEAM_ID }),
    push: async (tokens) => { pushes.push(tokens); return tokens.map((token) => ({ token, status: 200 })); },
    images: loadImages(),
    now: () => clock.now,
    alert: async (text) => { alerts.push(text); },
    log: {},
  });
  const server = http.createServer(app);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  return { base, clock, pushes, alerts, store, config, close: () => new Promise((r) => server.close(r)) };
}

export function issueBody(overrides = {}) {
  return {
    questId: 'downtown-logan',
    installId: '8F14E45F-CEEA-467A-9575-0F4B2B6C8A11',
    business: COUPON.business,
    offer: COUPON.offer,
    lastDay: COUPON.lastDay,
    ...overrides,
  };
}

export async function issue(base, overrides = {}, headers = {}, path = '/passes') {
  return fetch(`${base}${path}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...headers },
    body: JSON.stringify(issueBody(overrides)),
  });
}

export async function readPass(response) {
  const zip = await JSZip.loadAsync(Buffer.from(await response.arrayBuffer()));
  const files = {};
  for (const name of Object.keys(zip.files)) files[name] = await zip.file(name).async('nodebuffer');
  return { files, pass: JSON.parse(files['pass.json']) };
}

export function redeem(base, serial, pin, headers = {}) {
  return fetch(`${base}/r/${serial}`, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded', ...headers },
    body: new URLSearchParams({ pin }).toString(),
    redirect: 'manual',
  });
}

/** Signs a shop phone in with its PIN. Returns the cookie, or null and the response. */
export async function signIn(base, pin, { path = '/scan/login', headers = {} } = {}) {
  const res = await fetch(`${base}${path}`, {
    method: 'POST', redirect: 'manual',
    headers: { 'content-type': 'application/x-www-form-urlencoded', ...headers },
    body: new URLSearchParams({ pin }).toString(),
  });
  const cookie = res.headers.get('set-cookie')?.split(';')[0] ?? null;
  return { res, cookie };
}

/** A scanner call (check or redeem) from a signed-in shop phone. */
export async function scan(base, action, code, cookie, headers = {}) {
  return fetch(`${base}/scan/${action}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...(cookie ? { cookie } : {}), ...headers },
    body: JSON.stringify({ code }),
  });
}
