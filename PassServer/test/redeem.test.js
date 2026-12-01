import { afterEach, beforeEach, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { normalizeSerial } from '../src/app.js';
import { PASS_TYPE_ID, PIN, issue, readPass, redeem, startServer } from './helpers.js';

let server;
beforeEach(async () => { server = await startServer(); });
afterEach(() => server.close());

async function newPass(overrides) {
  const res = await issue(server.base, overrides);
  assert.equal(res.status, 200);
  return (await readPass(res)).pass;
}

describe('issuing', () => {
  test('the same install gets the same coupon back, another install a new one', async () => {
    const first = await newPass();
    const again = await newPass();
    const other = await newPass({ installId: 'AAAAAAAA-BBBB-CCCC-DDDD-EEEEEEEEEEEE' });
    assert.equal(again.serialNumber, first.serialNumber);
    assert.equal(again.authenticationToken, first.authenticationToken);
    assert.notEqual(other.serialNumber, first.serialNumber);
  });

  test('refuses unknown quests, mismatched coupons, bad install IDs and expired coupons', async () => {
    assert.equal((await issue(server.base, { questId: 'nowhere' })).status, 404);
    assert.equal((await issue(server.base, { offer: 'Something else' })).status, 409);
    assert.equal((await issue(server.base, { installId: 'short' })).status, 400);
    server.clock.now = Date.parse('2027-07-01T06:00:00Z'); // midnight after the last day, Logan time
    assert.equal((await issue(server.base)).status, 410);
  });

  test('limits how many new coupons one network can get in an hour', async () => {
    const headers = { 'x-real-ip': '203.0.113.9' };
    for (let i = 0; i < 60; i++) {
      const id = `00000000-0000-0000-0000-${String(i).padStart(12, '0')}`;
      assert.equal((await issue(server.base, { installId: id }, headers)).status, 200);
    }
    assert.equal((await issue(server.base, { installId: 'FFFFFFFF-0000-0000-0000-000000000000' }, headers)).status, 429);
    // Asking again for a coupon it already has still works.
    assert.equal((await issue(server.base, { installId: '00000000-0000-0000-0000-000000000000' }, headers)).status, 200);
  });
});

describe('redeeming', () => {
  test('the staff page shows a fresh coupon with the PIN form', async () => {
    const { serialNumber } = await newPass();
    const res = await fetch(`${server.base}/r/${serialNumber}`);
    assert.equal(res.status, 200);
    const page = await res.text();
    assert.match(page, /Test Shop/);
    assert.match(page, /Free test item/);
    assert.match(page, /name="pin"/);
    assert.match(res.headers.get('cache-control'), /no-store/);
  });

  test('a wrong PIN is refused; the right one redeems it exactly once', async () => {
    const { serialNumber } = await newPass();
    assert.equal((await redeem(server.base, serialNumber, '000000')).status, 403);
    const ok = await redeem(server.base, serialNumber, PIN);
    assert.equal(ok.status, 200);
    assert.match(await ok.text(), /Redeemed/);
    const twice = await redeem(server.base, serialNumber, PIN);
    assert.equal(twice.status, 409);
    assert.match(await twice.text(), /Already used/);
    const page = await (await fetch(`${server.base}/r/${serialNumber}`)).text();
    assert.match(page, /Already used/);
    assert.doesNotMatch(page, /name="pin"/);
  });

  test('two phones redeeming at the same moment: only one wins', async () => {
    const { serialNumber } = await newPass();
    const results = await Promise.all(Array.from({ length: 8 }, () => redeem(server.base, serialNumber, PIN)));
    const statuses = results.map((r) => r.status).sort();
    assert.deepEqual(statuses, [200, 409, 409, 409, 409, 409, 409, 409]);
  });

  test('five wrong PINs lock the coupon for 15 minutes', async () => {
    const { serialNumber } = await newPass();
    for (let i = 0; i < 5; i++) assert.equal((await redeem(server.base, serialNumber, '111111')).status, 403);
    assert.equal((await redeem(server.base, serialNumber, PIN)).status, 429);
    server.clock.now += 15 * 60 * 1000;
    assert.equal((await redeem(server.base, serialNumber, PIN)).status, 200);
  });

  test('ten wrong PINs from one phone lock it out across coupons', async () => {
    const headers = { 'x-real-ip': '198.51.100.7' };
    const serials = [];
    for (let i = 0; i < 3; i++) serials.push((await newPass({ installId: `11111111-0000-0000-0000-00000000000${i}` })).serialNumber);
    for (let i = 0; i < 10; i++) await redeem(server.base, serials[i % 2], '999999', headers);
    assert.equal((await redeem(server.base, serials[2], PIN, headers)).status, 429);
    assert.equal((await redeem(server.base, serials[2], PIN)).status, 200); // another phone is fine
  });

  test('an expired coupon cannot be redeemed', async () => {
    const { serialNumber } = await newPass();
    server.clock.now = Date.parse('2027-07-02T00:00:00Z');
    assert.equal((await redeem(server.base, serialNumber, PIN)).status, 410);
  });

  test('unknown codes, typed codes and tidy-up', async () => {
    assert.equal((await redeem(server.base, '0000000000AB', PIN)).status, 404);
    const { serialNumber } = await newPass();
    const typed = serialNumber.toLowerCase().replace(/(.{4})/g, '$1 ');
    const res = await fetch(`${server.base}/r?code=${encodeURIComponent(typed)}`, { redirect: 'manual' });
    assert.equal(res.status, 303);
    assert.equal(res.headers.get('location'), `/r/${serialNumber}`);
    assert.equal(normalizeSerial('oil1-ABCD-EFGH'), '0111ABCDEFGH');
    assert.equal(normalizeSerial('too-short'), null);
  });
});

describe('Wallet web service', () => {
  const device = 'device-library-1';
  const auth = (pass) => ({ authorization: `ApplePass ${pass.authenticationToken}` });
  const regUrl = (pass) => `${server.base}/passkit/v1/devices/${device}/registrations/${PASS_TYPE_ID}/${pass.serialNumber}`;

  test('registers, lists updates, pushes on redeem, and serves the used pass', async () => {
    const pass = await newPass();
    const register = () => fetch(regUrl(pass), {
      method: 'POST', headers: { ...auth(pass), 'content-type': 'application/json' },
      body: JSON.stringify({ pushToken: 'push-token-1' }),
    });
    assert.equal((await fetch(regUrl(pass), { method: 'POST', body: '{"pushToken":"x"}' })).status, 401);
    assert.equal((await register()).status, 201);
    assert.equal((await register()).status, 200);

    const list = await fetch(`${server.base}/passkit/v1/devices/${device}/registrations/${PASS_TYPE_ID}?passesUpdatedSince=0`);
    assert.equal(list.status, 200);
    const { serialNumbers, lastUpdated } = await list.json();
    assert.deepEqual(serialNumbers, [pass.serialNumber]);
    const none = await fetch(`${server.base}/passkit/v1/devices/${device}/registrations/${PASS_TYPE_ID}?passesUpdatedSince=${lastUpdated}`);
    assert.equal(none.status, 204);

    const passUrl = `${server.base}/passkit/v1/passes/${PASS_TYPE_ID}/${pass.serialNumber}`;
    const fresh = await fetch(passUrl, { headers: auth(pass) });
    assert.equal(fresh.status, 200);
    const lastModified = fresh.headers.get('last-modified');
    assert.equal((await fetch(passUrl, { headers: { ...auth(pass), 'if-modified-since': lastModified } })).status, 304);

    server.clock.now += 60_000;
    assert.equal((await redeem(server.base, pass.serialNumber, PIN)).status, 200);
    assert.deepEqual(server.pushes, [['push-token-1']]);

    const changed = await fetch(`${server.base}/passkit/v1/devices/${device}/registrations/${PASS_TYPE_ID}?passesUpdatedSince=${lastUpdated}`);
    assert.deepEqual((await changed.json()).serialNumbers, [pass.serialNumber]);
    const used = await fetch(passUrl, { headers: { ...auth(pass), 'if-modified-since': lastModified } });
    assert.equal(used.status, 200);
    const { pass: usedPass } = await readPass(used);
    assert.equal(usedPass.voided, true);
    assert.equal(usedPass.coupon.headerFields[0].value, 'Used');
    assert.equal(usedPass.serialNumber, pass.serialNumber);
  });

  test('refuses a wrong token or pass type, and unregisters', async () => {
    const pass = await newPass();
    const passUrl = `${server.base}/passkit/v1/passes/${PASS_TYPE_ID}/${pass.serialNumber}`;
    assert.equal((await fetch(passUrl, { headers: { authorization: 'ApplePass wrong-token-0000000' } })).status, 401);
    assert.equal((await fetch(`${server.base}/passkit/v1/passes/pass.other/${pass.serialNumber}`, { headers: auth(pass) })).status, 404);
    await fetch(regUrl(pass), { method: 'POST', headers: auth(pass), body: JSON.stringify({ pushToken: 't' }) });
    assert.equal((await fetch(regUrl(pass), { method: 'DELETE', headers: auth(pass) })).status, 200);
    const list = await fetch(`${server.base}/passkit/v1/devices/${device}/registrations/${PASS_TYPE_ID}`);
    assert.equal(list.status, 204);
    assert.equal((await fetch(`${server.base}/passkit/v1/log`, { method: 'POST', body: '{"logs":["hi"]}' })).status, 200);
  });
});
