// The shop scanner (served at /scan.js). Reads a customer's QR code with the camera, asks the
// server about the code, and redeems it with one tap. It only ever takes the 12-character code out
// of a QR code and checks it with our own server, so a QR code pointing at some other website does
// nothing here. jsQR (/jsqr.js) does the decoding, since Safari has no built-in QR reader for pages.
(() => {
  const $ = (id) => document.getElementById(id);
  const video = $('video');
  const canvas = document.createElement('canvas');
  const context = canvas.getContext('2d', { willReadFrequently: true });
  let scanning = false;
  let current = null;

  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
  const when = (iso) => new Date(iso).toLocaleString('en-US', { timeZone: 'America/Denver', dateStyle: 'medium', timeStyle: 'short' });

  /** The code inside a scanned QR code: ours look like https://…/r/ABCD1234EFGH. */
  function codeFrom(text) {
    const link = /\/r\/([0-9A-Za-z]{12})(?:[/?#]|$)/.exec(text);
    if (link) return link[1];
    const bare = String(text).replace(/[\s-]/g, '');
    return /^[0-9A-Za-z]{12}$/.test(bare) ? bare : null;
  }

  async function call(path, code) {
    const res = await fetch(path, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ code }),
      credentials: 'same-origin',
    });
    if (res.status === 401) { location.reload(); throw new Error('signed out'); }
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return res.json();
  }

  function show(view) {
    current = view;
    scanning = false;
    $('scanning').style.display = 'none';
    $('result').style.display = 'block';
    const banner = $('banner');
    const messages = {
      ready: ['note', 'Good to use. Tap Redeem, then give the reward.'],
      redeemed: ['ok', '✓ Redeemed. Give the customer their reward.'],
      used: ['bad', `Already used${view.redeemedAt ? ` ${when(view.redeemedAt)}` : ''}. Don't accept it.`],
      expired: ['bad', "This coupon has expired. Don't accept it."],
      otherShop: ['bad', `This coupon is for ${view.business}, not this shop.`],
      notFound: ['bad', "That isn't a Logan Quests coupon. Don't accept it."],
      error: ['bad', "Couldn't check that code. Check your connection and try again."],
    };
    const [kind, text] = messages[view.state] ?? messages.error;
    banner.className = `banner ${kind}`;
    banner.textContent = text;
    $('card').innerHTML = view.offer
      ? `<div class="offer">${esc(view.offer)}</div><div class="meta">${esc(view.terms)}<br>Code <code>${esc(view.code)}</code> · ${esc(view.questTitle)} quest</div>`
      : '';
    $('redeem').style.display = view.state === 'ready' ? 'block' : 'none';
    if (navigator.vibrate) navigator.vibrate(view.state === 'redeemed' || view.state === 'ready' ? 60 : [80, 60, 80]);
  }

  async function check(code) {
    try {
      show(await call('/scan/check', code));
    } catch (error) {
      if (error.message !== 'signed out') show({ state: 'error', code });
    }
  }

  function scanAgain() {
    current = null;
    $('result').style.display = 'none';
    $('scanning').style.display = 'block';
    $('code').value = '';
    scanning = true;
    requestAnimationFrame(tick);
  }

  function tick() {
    if (!scanning) return;
    if (video.readyState >= 2 && window.jsQR) {
      const width = 480;
      const height = Math.round((video.videoHeight / video.videoWidth) * width) || width;
      canvas.width = width;
      canvas.height = height;
      context.drawImage(video, 0, 0, width, height);
      const found = window.jsQR(context.getImageData(0, 0, width, height).data, width, height, { inversionAttempts: 'attemptBoth' });
      if (found) {
        const code = codeFrom(found.data);
        if (code) { scanning = false; check(code); return; }
        $('hint').textContent = "That QR code isn't a Logan Quests coupon.";
      }
    }
    requestAnimationFrame(tick);
  }

  async function startCamera() {
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' }, audio: false });
      video.srcObject = stream;
      await video.play();
      scanning = true;
      requestAnimationFrame(tick);
    } catch {
      $('hint').textContent = 'Camera is off. Allow camera access in Settings, or type the code below.';
    }
  }

  $('typed').addEventListener('submit', (event) => {
    event.preventDefault();
    const code = codeFrom($('code').value);
    if (code) { scanning = false; check(code); } else { $('code').value = ''; $('code').placeholder = 'Codes are 12 letters and numbers'; }
  });
  $('redeem').addEventListener('click', async () => {
    if (!current) return;
    $('redeem').disabled = true;
    try {
      show(await call('/scan/redeem', current.code));
    } catch (error) {
      if (error.message !== 'signed out') show({ ...current, state: 'error' });
    } finally {
      $('redeem').disabled = false;
    }
  });
  $('next').addEventListener('click', scanAgain);
  startCamera();
})();
