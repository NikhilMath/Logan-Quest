// The production wiring end to end: settings from env vars, the Upstash REST client, and paths
// arriving the way vercel.json rewrites them (/api/index?__path=…). Upstash is faked with a
// small server that runs each command on the in-memory store.
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { appFromEnv } from '../src/config.js';
import { memoryStore } from '../src/store.js';
import { COUPON, PASS_TYPE_ID, PIN, TEAM_ID, issueBody, readPass, testCerts } from './helpers.js';

let fakeUpstash, app, base;
const TOKEN = 'upstash-token';

before(async () => {
  const store = memoryStore();
  fakeUpstash = http.createServer(async (req, res) => {
    const chunks = [];
    for await (const c of req) chunks.push(c);
    if (req.headers.authorization !== `Bearer ${TOKEN}`) {
      res.statusCode = 401;
      return res.end(JSON.stringify({ error: 'Unauthorized' }));
    }
    const [command, key, ...rest] = JSON.parse(Buffer.concat(chunks));
    const run = {
      GET: () => store.get(key),
      SET: () => store.set(key, rest[0], { nx: rest.includes('NX'), ex: rest.includes('EX') ? Number(rest[rest.indexOf('EX') + 1]) : undefined }),
      DEL: () => store.del(key),
      INCR: () => store.incr(key),
      EXPIRE: () => store.expire(key, Number(rest[0])),
      SADD: () => store.sadd(key, rest[0]),
      SREM: () => store.srem(key, rest[0]),
      SMEMBERS: () => store.smembers(key),
    }[command];
    res.end(JSON.stringify(run ? { result: await run() } : { error: `ERR unknown command ${command}` }));
  });
  await new Promise((r) => fakeUpstash.listen(0, '127.0.0.1', r));

  const certs = testCerts();
  const handler = appFromEnv({
    PASS_TYPE_ID, TEAM_ID,
    PASS_CERT_PEM: certs.certPem,
    PASS_KEY_PEM: certs.keyPem,
    WWDR_CERT_PEM: certs.wwdrPem,
    COUPONS: JSON.stringify({ 'downtown-logan': COUPON }),
    SHOP_PINS: JSON.stringify({ 'test-shop': PIN }),
    KV_REST_API_URL: `http://127.0.0.1:${fakeUpstash.address().port}`,
    KV_REST_API_TOKEN: TOKEN,
    PUBLIC_URL: 'https://passes.example.test/',
  });
  app = http.createServer(handler);
  await new Promise((r) => app.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${app.address().port}/api/index?__path=`;
});

after(async () => {
  await new Promise((r) => app.close(r));
  await new Promise((r) => fakeUpstash.close(r));
});

test('issues and redeems through the Upstash client and Vercel paths', async () => {
  const res = await fetch(`${base}passes`, {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(issueBody()),
  });
  assert.equal(res.status, 200);
  const { pass } = await readPass(res);
  assert.equal(pass.barcodes[0].message, `https://passes.example.test/r/${pass.serialNumber}`);

  const again = await readPass(await fetch(`${base}passes`, {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(issueBody()),
  }));
  assert.equal(again.pass.serialNumber, pass.serialNumber);

  const redeem = () => fetch(`${base}r/${pass.serialNumber}`, {
    method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: `pin=${PIN}`,
  });
  assert.equal((await redeem()).status, 200);
  assert.equal((await redeem()).status, 409);

  const list = await fetch(`${base}passkit/v1/devices/d1/registrations/${PASS_TYPE_ID}&passesUpdatedSince=0`);
  assert.equal(list.status, 204); // no device registered
});
