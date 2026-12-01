// Runs the pass server on this Mac with a made-up sample coupon, throwaway certificates and an
// in-memory store, for trying the app's Add to Apple Wallet button in the simulator:
//
//   npm run dev
//   xcrun simctl launch booted com.nikhilmath.loganquest -LQScreen prizeOpen -LQFound 7 \
//     -LQSampleCoupon YES -LQPassServer http://127.0.0.1:3000
//
// Wallet won't add passes signed with these certificates (they aren't Apple's); the real ones
// only exist on Nikhil's Apple account. Everything else, including the staff redeem page at
// http://127.0.0.1:3000/r, works. The PIN is 12345678.
import http from 'node:http';
import { createApp } from './src/app.js';
import { loadImages } from './src/config.js';
import { makeSigner } from './src/sign.js';
import { memoryStore } from './src/store.js';
import { makeTestCerts } from './src/testcerts.js';

const port = Number(process.env.PORT ?? 3000);
const passTypeId = 'pass.com.example.logan-quests-dev';
const teamId = 'DEVTEAM000';
const certs = makeTestCerts({ passTypeId, teamId });

// Matches the app's debug-only sample coupon (-LQSampleCoupon). Not a real business or offer.
const config = {
  passTypeId,
  teamId,
  publicUrl: process.env.PUBLIC_URL ?? `http://127.0.0.1:${port}`,
  coupons: {
    'downtown-logan': {
      shop: 'sample',
      business: 'Sample Shop',
      offer: 'Sample offer',
      terms: 'One per person. Not a real coupon.',
      lastDay: '2027-12-31',
      questTitle: 'Downtown Logan',
    },
  },
  shopPins: { sample: '12345678' },
};

const app = createApp({
  config,
  store: memoryStore(),
  sign: makeSigner({ ...certs, passTypeId, teamId }),
  push: async (tokens) => tokens.map((token) => ({ token, status: 200 })),
  images: loadImages(),
});

http.createServer((req, res) => {
  res.on('finish', () => console.log(`${req.method} ${req.url} → ${res.statusCode}`));
  app(req, res);
}).listen(port, () => console.log(`Pass server (dev) on ${config.publicUrl}`));
