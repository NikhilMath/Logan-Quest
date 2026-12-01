import { afterEach, beforeEach, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { loganMonth, previousMonth } from '../src/coupon.js';
import { OTHER_COUPON, OTHER_PIN, PIN, issue, issueBody, readPass, redeem, signIn, startServer } from './helpers.js';

let server;
beforeEach(async () => { server = await startServer(); });
afterEach(() => server.close());

const claimCode = async (overrides) => {
  const res = await issue(server.base, overrides, {}, '/coupons');
  assert.equal(res.status, 200);
  return res.json();
};

describe('in-app coupon code', () => {
  test('is the same coupon as the Wallet pass, and reports when it is used', async () => {
    const code = await claimCode();
    assert.match(code.code, /^[0-9A-HJKMNP-TV-Z]{12}$/);
    assert.equal(code.redeemUrl, `https://passes.example.test/r/${code.code}`);
    assert.equal(code.state, 'ready');
    assert.equal(code.redeemedAt, null);
    const { pass } = await readPass(await issue(server.base));
    assert.equal(pass.serialNumber, code.code);

    const status = (installId) => fetch(`${server.base}/coupons/${code.code}`, { headers: installId ? { 'x-install-id': installId } : {} });
    assert.equal((await status()).status, 404);
    assert.equal((await status('SOMEONE-ELSE-0000-0000')).status, 404);
    assert.equal((await (await status(issueBody().installId)).json()).state, 'ready');

    assert.equal((await redeem(server.base, code.code, PIN)).status, 200);
    const used = await (await status(issueBody().installId)).json();
    assert.equal(used.state, 'used');
    assert.ok(Date.parse(used.redeemedAt));
  });

  test('errors come back as JSON the app can show', async () => {
    const res = await issue(server.base, { offer: 'Changed' }, {}, '/coupons');
    assert.equal(res.status, 409);
    assert.deepEqual(await res.json(), { error: "This coupon isn't set up yet." });
    assert.equal((await issue(server.base, { questId: '__proto__' }, {}, '/coupons')).status, 404);
  });
});

describe('pass extras', () => {
  test('links to the App Store and shows on the lock screen near the shop until used', async () => {
    const { pass } = await readPass(await issue(server.base));
    assert.deepEqual(pass.associatedStoreIdentifiers, [6837729579]);
    assert.equal(pass.locations[0].latitude, 41.7355);
    assert.match(pass.locations[0].relevantText, /Test Shop/);
    await redeem(server.base, pass.serialNumber, PIN);
    const passUrl = `${server.base}/passkit/v1/passes/${pass.passTypeIdentifier}/${pass.serialNumber}`;
    const { pass: used } = await readPass(await fetch(passUrl, { headers: { authorization: `ApplePass ${pass.authenticationToken}` } }));
    assert.equal(used.locations, undefined);
  });
});

describe('shop numbers', () => {
  // Signs in on /shop and follows the redirect to the numbers page.
  const shop = async (pin, headers = {}) => {
    const { res, cookie } = await signIn(server.base, pin, { path: '/shop', headers });
    if (res.status !== 303) return res;
    return fetch(`${server.base}/shop`, { headers: { cookie } });
  };

  test('a shop sees only its own coupons given out and redeemed', async () => {
    const a = await claimCode();
    await claimCode({ installId: 'BBBBBBBB-0000-0000-0000-000000000001' });
    await claimCode({ questId: 'other-quest', ...OTHER_COUPON, installId: 'CCCCCCCC-0000-0000-0000-000000000001' });
    await redeem(server.base, a.code, PIN);

    const page = await (await shop(PIN)).text();
    assert.match(page, /Test Shop/);
    assert.doesNotMatch(page, /Other Shop/);
    assert.match(page, /Players who got the coupon<\/td><td class="n">2<\/td><td class="n">0<\/td><td class="n">2</);
    assert.match(page, /Redeemed at your counter<\/td><td class="n">1<\/td><td class="n">0<\/td><td class="n">1</);
    assert.match(page, new RegExp(a.code));

    const other = await (await shop(OTHER_PIN)).text();
    assert.match(other, /Other Shop/);
    assert.match(other, /Redeemed at your counter<\/td><td class="n">0</);
  });

  test('last month rolls over in Logan time', async () => {
    const a = await claimCode();
    await redeem(server.base, a.code, PIN);
    server.clock.now = Date.parse('2027-01-01T07:00:00Z'); // midnight Jan 1 in Logan
    const page = await (await shop(PIN)).text();
    assert.match(page, /<th class="n">JANUARY<\/th><th class="n">DECEMBER<\/th>/);
    assert.match(page, /Redeemed at your counter<\/td><td class="n">0<\/td><td class="n">1<\/td><td class="n">1</);
  });

  test('wrong PINs are refused and lock out after ten', async () => {
    const headers = { 'x-real-ip': '192.0.2.44' };
    assert.equal((await fetch(`${server.base}/shop`)).status, 200);
    for (let i = 0; i < 10; i++) assert.equal((await shop('000000', headers)).status, 403);
    assert.equal((await shop(PIN, headers)).status, 429);
    assert.equal((await shop('', {})).status, 403);
    // Signed out, /shop asks for the PIN.
    assert.match(await (await fetch(`${server.base}/shop`)).text(), /name="pin"/);
  });
});

test('Logan months', () => {
  assert.equal(loganMonth(Date.parse('2026-12-01T06:59:00Z')), '2026-11'); // still Nov 30 in Logan
  assert.equal(loganMonth(Date.parse('2026-12-01T07:00:00Z')), '2026-12');
  assert.equal(previousMonth('2027-01'), '2026-12');
  assert.equal(previousMonth('2026-11'), '2026-10');
});
