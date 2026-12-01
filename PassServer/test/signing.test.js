import { after, before, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { makeSigner } from '../src/sign.js';
import { makeTestCerts } from '../src/testcerts.js';
import { configFromEnv, readPem, BUNDLED_WWDR } from '../src/config.js';
import { couponEnds, isExpired, startOfLoganDay } from '../src/coupon.js';
import { COUPON, PASS_TYPE_ID, TEAM_ID, issue, readPass, startServer, testCerts } from './helpers.js';

let server;
before(async () => { server = await startServer(); });
after(() => server.close());

describe('signed pass', () => {
  test('has every file Wallet needs, and the manifest hashes match', async () => {
    const res = await issue(server.base);
    assert.equal(res.status, 200);
    assert.equal(res.headers.get('content-type'), 'application/vnd.apple.pkpass');
    const { files } = await readPass(res);
    for (const name of ['pass.json', 'manifest.json', 'signature', 'icon.png', 'icon@2x.png', 'icon@3x.png', 'logo.png']) {
      assert.ok(files[name], `missing ${name}`);
    }
    const manifest = JSON.parse(files['manifest.json']);
    const listed = Object.keys(manifest).sort();
    const present = Object.keys(files).filter((n) => n !== 'manifest.json' && n !== 'signature').sort();
    assert.deepEqual(listed, present);
    for (const [name, hash] of Object.entries(manifest)) {
      assert.equal(crypto.createHash('sha1').update(files[name]).digest('hex'), hash, name);
    }
  });

  test('signature is a detached PKCS #7 that verifies against the WWDR certificate', async () => {
    const { files } = await readPass(await issue(server.base));
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pkpass-'));
    try {
      fs.writeFileSync(path.join(dir, 'manifest.json'), files['manifest.json']);
      fs.writeFileSync(path.join(dir, 'signature'), files.signature);
      fs.writeFileSync(path.join(dir, 'ca.pem'), testCerts().wwdrPem);
      const out = execFileSync('openssl', [
        'cms', '-verify', '-binary', '-inform', 'DER',
        '-in', path.join(dir, 'signature'),
        '-content', path.join(dir, 'manifest.json'),
        '-CAfile', path.join(dir, 'ca.pem'), '-purpose', 'any', '-out', '/dev/null',
      ], { stdio: ['ignore', 'pipe', 'pipe'] });
      assert.ok(out !== undefined);

      // And a tampered manifest fails.
      fs.writeFileSync(path.join(dir, 'manifest.json'), Buffer.concat([files['manifest.json'], Buffer.from(' ')]));
      assert.throws(() => execFileSync('openssl', [
        'cms', '-verify', '-binary', '-inform', 'DER',
        '-in', path.join(dir, 'signature'),
        '-content', path.join(dir, 'manifest.json'),
        '-CAfile', path.join(dir, 'ca.pem'), '-purpose', 'any', '-out', '/dev/null',
      ], { stdio: 'pipe' }));
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  test('pass.json is a coupon with a QR code that opens the redeem page', async () => {
    const { pass } = await readPass(await issue(server.base));
    assert.equal(pass.formatVersion, 1);
    assert.equal(pass.passTypeIdentifier, PASS_TYPE_ID);
    assert.equal(pass.teamIdentifier, TEAM_ID);
    assert.match(pass.serialNumber, /^[0-9A-HJKMNP-TV-Z]{12}$/);
    assert.equal(pass.barcodes[0].format, 'PKBarcodeFormatQR');
    assert.equal(pass.barcodes[0].message, `https://passes.example.test/r/${pass.serialNumber}`);
    assert.equal(pass.barcodes[0].altText, pass.serialNumber);
    assert.equal(pass.coupon.primaryFields[0].value, COUPON.offer);
    assert.equal(pass.coupon.headerFields[0].value, 'Ready');
    assert.equal(pass.voided, false);
    assert.equal(pass.webServiceURL, 'https://passes.example.test/passkit');
    assert.ok(pass.authenticationToken.length >= 16);
    assert.equal(pass.expirationDate, '2027-07-01T00:00:00-06:00');
  });
});

describe('signer setup', () => {
  test('refuses a certificate for a different pass type or team, or the wrong key', () => {
    const certs = testCerts();
    assert.throws(() => makeSigner({ ...certs, passTypeId: 'pass.other', teamId: TEAM_ID }), /PASS_TYPE_ID/);
    assert.throws(() => makeSigner({ ...certs, passTypeId: PASS_TYPE_ID, teamId: 'OTHERTEAM1' }), /TEAM_ID/);
    const other = makeTestCerts({ passTypeId: PASS_TYPE_ID, teamId: TEAM_ID });
    assert.throws(() => makeSigner({ ...certs, keyPem: other.keyPem, passTypeId: PASS_TYPE_ID, teamId: TEAM_ID }), /not the key/);
  });

  test('bundles Apple WWDR G4', () => {
    assert.match(BUNDLED_WWDR, /BEGIN CERTIFICATE/);
    const cert = new crypto.X509Certificate(BUNDLED_WWDR);
    assert.match(cert.subject, /Apple Worldwide Developer Relations/);
    assert.match(cert.subject, /OU=G4/);
  });
});

describe('settings from env vars', () => {
  const certs = testCerts();
  const env = {
    PASS_TYPE_ID, TEAM_ID,
    PASS_CERT_PEM: Buffer.from(certs.certPem).toString('base64'),
    PASS_KEY_PEM: certs.keyPem.replace(/\n/g, '\\n'),
    COUPONS: JSON.stringify({ 'downtown-logan': COUPON }),
    SHOP_PINS: JSON.stringify({ 'test-shop': '24681012' }),
    KV_REST_API_URL: 'https://store.example.test', KV_REST_API_TOKEN: 'token',
    VERCEL_PROJECT_PRODUCTION_URL: 'logan-passes.vercel.app',
  };

  test('reads base64 and escaped PEMs, and the Vercel URL', () => {
    const config = configFromEnv(env);
    assert.equal(config.certPem, certs.certPem);
    assert.equal(config.keyPem, certs.keyPem);
    assert.equal(config.publicUrl, 'https://logan-passes.vercel.app');
    assert.equal(config.wwdrPem, BUNDLED_WWDR);
    assert.equal(readPem(certs.certPem), certs.certPem);
  });

  test('starts with no coupons yet, before any business signs on', () => {
    assert.deepEqual(configFromEnv({ ...env, COUPONS: '{}', SHOP_PINS: '{}' }).coupons, {});
  });

  test('names what is missing or wrong', () => {
    assert.throws(() => configFromEnv({ ...env, PASS_CERT_PEM: '' }), /Missing settings: PASS_CERT_PEM/);
    assert.throws(() => configFromEnv({ ...env, SHOP_PINS: '{"test-shop":"123456"}' }), /at least 8 digits/);
    assert.throws(() => configFromEnv({ ...env, SHOP_PINS: '{"elsewhere":"12345678"}' }), /no PIN/);
    assert.throws(() => configFromEnv({ ...env, COUPONS: '{"q":{"shop":"test-shop"}}' }), /needs "business"/);
    assert.throws(() => configFromEnv({ ...env, SHOP_PINS: '{"test-shop":"24681012","b":"24681012"}' }), /its own PIN/);
    assert.throws(() => configFromEnv({ ...env, COUPONS: JSON.stringify({ q: { ...COUPON, campaign: 'has spaces' } }) }), /campaign/);
    const noLon = JSON.stringify({ q: { ...COUPON, longitude: undefined, latitude: 41.7 } });
    assert.throws(() => configFromEnv({ ...env, COUPONS: noLon }), /both "latitude" and "longitude"/);
  });
});

describe('Logan dates', () => {
  test('a day starts at midnight Mountain Time, daylight saving or not', () => {
    assert.equal(startOfLoganDay('2026-12-31'), '2026-12-31T00:00:00-07:00');
    assert.equal(startOfLoganDay('2026-07-04'), '2026-07-04T00:00:00-06:00');
    assert.equal(startOfLoganDay('2026-03-08'), '2026-03-08T00:00:00-07:00'); // clocks go forward at 2 a.m.
    assert.equal(startOfLoganDay('2026-11-01'), '2026-11-01T00:00:00-06:00'); // clocks go back at 2 a.m.
  });

  test('a coupon works through the end of its last day', () => {
    const coupon = { lastDay: '2026-12-31' };
    assert.equal(couponEnds(coupon), '2027-01-01T00:00:00-07:00');
    assert.equal(isExpired(coupon, Date.parse('2026-12-31T23:59:59-07:00')), false);
    assert.equal(isExpired(coupon, Date.parse('2027-01-01T00:00:00-07:00')), true);
  });
});

describe('embedded assets', () => {
  test('src/assets.js matches model/ and certs/ (run `npm run assets` if not)', async () => {
    const { assetsSource } = await import('../scripts/embed-assets.js');
    assert.equal(fs.readFileSync(new URL('../src/assets.js', import.meta.url), 'utf8'), assetsSource());
  });
});
