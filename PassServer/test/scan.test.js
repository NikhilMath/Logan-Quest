import { afterEach, beforeEach, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { LIMITS } from '../src/app.js';
import { COUPON, OTHER_COUPON, OTHER_PIN, PIN, issue, redeem, scan, signIn, startServer } from './helpers.js';

let server;
beforeEach(async () => { server = await startServer(); });
afterEach(() => server.close());

const claimCode = async (overrides) => (await issue(server.base, overrides, {}, '/coupons')).json();

describe('shop scanner sign-in', () => {
  test('a wrong PIN is refused; the right one signs the phone in for 90 days', async () => {
    assert.equal((await signIn(server.base, '00000000')).res.status, 403);
    const { res, cookie } = await signIn(server.base, PIN);
    assert.equal(res.status, 303);
    assert.equal(res.headers.get('location'), '/scan');
    const set = res.headers.get('set-cookie');
    assert.match(set, /HttpOnly/);
    assert.match(set, /SameSite=Lax/);
    assert.match(set, /Max-Age=7776000/);
    assert.match(set, /Secure/); // the test server's public URL is https

    const page = await fetch(`${server.base}/scan`, { headers: { cookie } });
    const text = await page.text();
    assert.match(text, /Test Shop/);
    assert.match(text, /src="\/scan.js"/);
    assert.match(page.headers.get('content-security-policy'), /script-src 'self'/);
    assert.match(await (await fetch(`${server.base}/scan`)).text(), /name="pin"/);
  });

  test('signing out, or changing the shop PIN, ends the session', async () => {
    const { cookie } = await signIn(server.base, PIN);
    const out = await fetch(`${server.base}/scan/logout`, { method: 'POST', headers: { cookie }, redirect: 'manual' });
    assert.equal(out.status, 303);
    assert.match(out.headers.get('set-cookie'), /Max-Age=0/);
    assert.equal((await scan(server.base, 'check', 'X', cookie)).status, 401);

    const again = (await signIn(server.base, PIN)).cookie;
    assert.equal((await scan(server.base, 'check', 'X', again)).status, 200);
    server.config.shopPins['test-shop'] = '99887766';
    assert.equal((await scan(server.base, 'check', 'X', again)).status, 401);
  });

  test('serves the scanner script and jsQR', async () => {
    for (const [path, text] of [['/scan.js', 'getUserMedia'], ['/jsqr.js', 'jsQR']]) {
      const res = await fetch(`${server.base}${path}`);
      assert.equal(res.status, 200);
      assert.match(res.headers.get('content-type'), /javascript/);
      assert.ok((await res.text()).includes(text));
    }
    assert.equal((await fetch(`${server.base}/apple-touch-icon.png`)).headers.get('content-type'), 'image/png');
  });
});

describe('scanning', () => {
  test('check, then one tap redeems; a second tap says already used', async () => {
    const { code } = await claimCode();
    const { cookie } = await signIn(server.base, PIN);
    const checked = await (await scan(server.base, 'check', code.toLowerCase(), cookie)).json();
    assert.equal(checked.state, 'ready');
    assert.equal(checked.offer, COUPON.offer);
    assert.equal((await (await scan(server.base, 'redeem', code, cookie)).json()).state, 'redeemed');
    const twice = await (await scan(server.base, 'redeem', code, cookie)).json();
    assert.equal(twice.state, 'used');
    assert.ok(Date.parse(twice.redeemedAt));
  });

  test("another shop's coupon, or a made-up code, can't be redeemed here", async () => {
    const other = await claimCode({ questId: 'other-quest', ...OTHER_COUPON, installId: 'CCCCCCCC-0000-0000-0000-000000000009' });
    const { cookie } = await signIn(server.base, PIN);
    assert.equal((await (await scan(server.base, 'redeem', other.code, cookie)).json()).state, 'otherShop');
    assert.equal((await (await scan(server.base, 'check', '0000000000AB', cookie)).json()).state, 'notFound');
    assert.equal((await (await scan(server.base, 'check', 'not a code', cookie)).json()).state, 'notFound');
    // Still good at its own shop.
    const otherCookie = (await signIn(server.base, OTHER_PIN)).cookie;
    assert.equal((await (await scan(server.base, 'redeem', other.code, otherCookie)).json()).state, 'redeemed');
  });

  test('refuses calls that are signed out, from another website, or not JSON', async () => {
    const { code } = await claimCode();
    const { cookie } = await signIn(server.base, PIN);
    assert.equal((await scan(server.base, 'redeem', code, null)).status, 401);
    assert.equal((await scan(server.base, 'redeem', code, cookie, { origin: 'https://evil.example' })).status, 403);
    const form = await fetch(`${server.base}/scan/redeem`, {
      method: 'POST', headers: { cookie, 'content-type': 'application/x-www-form-urlencoded' }, body: `code=${code}`,
    });
    assert.equal(form.status, 403);
    assert.equal((await (await scan(server.base, 'check', code, cookie)).json()).state, 'ready');
  });

  test('a signed-in shop phone redeems from the /r page without the PIN', async () => {
    const { code } = await claimCode();
    const { cookie } = await signIn(server.base, PIN);
    const page = await (await fetch(`${server.base}/r/${code}`, { headers: { cookie } })).text();
    assert.doesNotMatch(page, /name="pin"/);
    assert.match(page, /signed in as the shop/);
    const res = await fetch(`${server.base}/r/${code}`, { method: 'POST', headers: { cookie } });
    assert.equal(res.status, 200);
    assert.match(await res.text(), /Redeemed/);
  });
});

describe('guessing PINs from many networks', () => {
  test('100 wrong PINs anywhere pause PIN entry for everyone, and send one alert', async () => {
    const scanner = (await signIn(server.base, PIN, { headers: { 'x-real-ip': '10.0.0.1' } })).cookie;
    const { code } = await claimCode();
    for (let i = 0; i < LIMITS.wrongPinsEverywhere; i++) {
      const { res } = await signIn(server.base, '11111111', { headers: { 'x-real-ip': `198.18.${i >> 8}.${i & 255}` } });
      assert.equal(res.status, 403);
    }
    assert.equal(server.alerts.length, 1);
    assert.match(server.alerts[0], /100 wrong shop PINs/);
    // Even the right PIN, from a fresh network, waits.
    assert.equal((await signIn(server.base, PIN, { headers: { 'x-real-ip': '10.9.9.9' } })).res.status, 429);
    assert.equal((await redeem(server.base, code, PIN, { 'x-real-ip': '10.9.9.8' })).status, 429);
    // A phone that's already signed in keeps scanning.
    assert.equal((await (await scan(server.base, 'redeem', code, scanner)).json()).state, 'redeemed');
    // After 15 minutes, PINs work again.
    server.clock.now += LIMITS.lockSeconds * 1000;
    assert.equal((await signIn(server.base, PIN, { headers: { 'x-real-ip': '10.9.9.9' } })).res.status, 303);
  });
});

describe('campaigns', () => {
  test('a new campaign gives the same phone a fresh code; the old one stops working', async () => {
    const first = await claimCode();
    assert.equal((await claimCode()).code, first.code);
    server.config.coupons['downtown-logan'] = { ...COUPON, campaign: '2027-spring' };
    const second = await claimCode();
    assert.notEqual(second.code, first.code);
    assert.equal(second.state, 'ready');
    assert.equal((await claimCode()).code, second.code);

    const { cookie } = await signIn(server.base, PIN);
    assert.equal((await (await scan(server.base, 'redeem', first.code, cookie)).json()).state, 'expired');
    assert.equal((await redeem(server.base, first.code, PIN)).status, 410);
    assert.equal((await (await scan(server.base, 'redeem', second.code, cookie)).json()).state, 'redeemed');
  });
});

describe('shop guide', () => {
  test('explains setup and redeeming with this server address; a signed-in shop sees its offer', async () => {
    const page = await (await fetch(`${server.base}/guide`)).text();
    assert.match(page, /passes\.example\.test\/scan/);
    assert.match(page, /passes\.example\.test\/shop/);
    assert.match(page, /Add to Home Screen/);
    assert.match(page, /Don't accept a screenshot/);
    assert.doesNotMatch(page, /Your coupon:/);
    const { cookie } = await signIn(server.base, PIN);
    assert.match(await (await fetch(`${server.base}/guide`, { headers: { cookie } })).text(), /Your coupon:<\/b> Free test item/);
  });
});
