import http2 from 'node:http2';

/**
 * Makes the function that tells iPhones a pass changed, so Wallet fetches the new one. Apple's
 * push service takes the Pass Type ID certificate itself as the client certificate, the pass
 * type as the topic, and an empty payload. Resolves to [{ token, status }] (status 0 when the
 * request never got an answer).
 */
export function makeApns({ certPem, keyPem, passphrase, topic, host = 'https://api.push.apple.com' }) {
  return async function push(tokens) {
    if (tokens.length === 0) return [];
    const client = http2.connect(host, { cert: certPem, key: keyPem, passphrase });
    client.on('error', () => {}); // each request reports its own failure
    try {
      return await Promise.all(tokens.map((token) => new Promise((resolve) => {
        const req = client.request({
          ':method': 'POST',
          ':path': `/3/device/${token}`,
          'apns-topic': topic,
          'content-type': 'application/json',
        });
        req.setTimeout(10_000, () => req.close(http2.constants.NGHTTP2_CANCEL));
        let status = 0;
        req.on('response', (headers) => { status = headers[':status']; });
        req.on('close', () => resolve({ token, status }));
        req.on('error', () => resolve({ token, status: 0 }));
        req.resume();
        req.end('{}');
      })));
    } finally {
      client.close();
    }
  };
}
