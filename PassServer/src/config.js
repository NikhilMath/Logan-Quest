import { parseCoupons } from './coupon.js';
import { makeSigner } from './sign.js';
import { makeApns } from './apns.js';
import { upstashStore } from './store.js';
import { createApp } from './app.js';
import { IMAGES, WWDR_G4_PEM } from './assets.js';

/** Apple's WWDR G4 intermediate certificate (certs/). It's public, so it ships with the server. */
export const BUNDLED_WWDR = WWDR_G4_PEM;

/** The pass's icon and logo (model/), drawn from the app icon. */
export function loadImages() {
  return Object.fromEntries(Object.entries(IMAGES).map(([name, b64]) => [name, Buffer.from(b64, 'base64')]));
}

/** A PEM can be pasted as is, with "\n" written out, or base64-encoded. */
export function readPem(value) {
  if (!value) return value;
  const text = value.includes('-----BEGIN') ? value : Buffer.from(value, 'base64').toString('utf8');
  return text.replace(/\\n/g, '\n');
}

const REQUIRED = ['PASS_TYPE_ID', 'TEAM_ID', 'PASS_CERT_PEM', 'PASS_KEY_PEM', 'COUPONS', 'SHOP_PINS'];

/** Every setting comes from env vars; nothing secret is in the repo. */
export function configFromEnv(env = process.env) {
  const storeUrl = env.KV_REST_API_URL ?? env.UPSTASH_REDIS_REST_URL;
  const storeToken = env.KV_REST_API_TOKEN ?? env.UPSTASH_REDIS_REST_TOKEN;
  const vercelHost = env.VERCEL_PROJECT_PRODUCTION_URL;
  const publicUrl = (env.PUBLIC_URL ?? (vercelHost ? `https://${vercelHost}` : '')).replace(/\/$/, '');
  const missing = REQUIRED.filter((name) => !env[name]);
  if (!storeUrl || !storeToken) missing.push('KV_REST_API_URL and KV_REST_API_TOKEN (or UPSTASH_REDIS_REST_URL and _TOKEN)');
  if (!publicUrl) missing.push('PUBLIC_URL');
  if (missing.length) throw new Error(`Missing settings: ${missing.join(', ')}`);

  const shopPins = JSON.parse(env.SHOP_PINS);
  for (const [shop, pin] of Object.entries(shopPins)) {
    if (!/^\d{8,}$/.test(String(pin))) throw new Error(`SHOP_PINS["${shop}"] must be at least 8 digits.`);
    shopPins[shop] = String(pin);
  }
  // A shop signs in to /shop with just its PIN, so no two shops can share one.
  if (new Set(Object.values(shopPins)).size !== Object.keys(shopPins).length) throw new Error('Each shop in SHOP_PINS needs its own PIN.');
  const coupons = parseCoupons(env.COUPONS);
  for (const [questId, coupon] of Object.entries(coupons)) {
    if (!shopPins[coupon.shop]) throw new Error(`COUPONS["${questId}"] is for shop "${coupon.shop}", which has no PIN in SHOP_PINS.`);
  }

  return {
    passTypeId: env.PASS_TYPE_ID,
    // Logan Quests on the App Store (apps.apple.com/app/id6837729579). Public, so it has a default.
    appStoreId: Number(env.APP_STORE_ID ?? 6837729579),
    teamId: env.TEAM_ID,
    publicUrl,
    coupons,
    shopPins,
    certPem: readPem(env.PASS_CERT_PEM),
    keyPem: readPem(env.PASS_KEY_PEM),
    passphrase: env.PASS_KEY_PASSPHRASE || undefined,
    wwdrPem: readPem(env.WWDR_CERT_PEM) || BUNDLED_WWDR,
    storeUrl,
    storeToken,
    // Optional: a Slack or Discord webhook that hears about a wave of wrong PINs.
    alertWebhookUrl: env.ALERT_WEBHOOK_URL || undefined,
    // Optional: who shops contact about a lost PIN, printed on the shop guide.
    supportContact: env.SUPPORT_CONTACT || undefined,
  };
}

/** The production handler: Upstash for storage, Apple's push service for pass updates. */
export function appFromEnv(env = process.env) {
  const config = configFromEnv(env);
  const { certPem, keyPem, passphrase, wwdrPem, passTypeId, teamId } = config;
  return createApp({
    config,
    store: upstashStore(config.storeUrl, config.storeToken),
    sign: makeSigner({ certPem, keyPem, passphrase, wwdrPem, passTypeId, teamId }),
    push: makeApns({ certPem, keyPem, passphrase, topic: passTypeId }),
    images: loadImages(),
    alert: async (text) => {
      if (!config.alertWebhookUrl) return;
      // "text" for Slack, "content" for Discord.
      await fetch(config.alertWebhookUrl, {
        method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ text, content: text }),
      });
    },
  });
}
