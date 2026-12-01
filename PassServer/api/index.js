// Vercel runs this for every request (vercel.json routes everything here).
import { appFromEnv } from '../src/config.js';

let app;
let setupError;

export default async function handler(req, res) {
  if (!app && !setupError) {
    try {
      app = appFromEnv();
    } catch (error) {
      setupError = error;
    }
  }
  if (setupError) {
    // Names what's missing or wrong, never a value.
    console.error(setupError.message);
    res.statusCode = 503;
    res.setHeader('content-type', 'application/json');
    return res.end(JSON.stringify({ error: 'The pass server is not set up.', detail: setupError.message }));
  }
  return app(req, res);
}
