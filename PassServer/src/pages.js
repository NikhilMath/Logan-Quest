// The staff pages: what someone at the counter sees after scanning a customer's coupon.
// Plain HTML, big type, no scripts, so it works on any phone.

const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

function page(title, body) {
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex">
<title>${esc(title)} · Logan Quests</title>
<style>
  :root { color-scheme: light dark; --navy: #163858; --gold: #f7bd34; --cream: #fbf3e2; --ok: #1f7a3a; --bad: #b3261e; }
  body { margin: 0; font: 18px/1.4 -apple-system, system-ui, sans-serif; background: var(--navy); color: var(--cream); }
  main { max-width: 460px; margin: 0 auto; padding: 28px 20px 40px; }
  .brand { color: var(--gold); font-weight: 800; letter-spacing: .08em; font-size: 13px; }
  h1 { font-size: 30px; margin: 6px 0 2px; }
  .offer { font-size: 22px; font-weight: 700; color: var(--gold); border: 2px dashed var(--gold); border-radius: 10px; padding: 12px 14px; margin: 14px 0; }
  .meta { opacity: .75; font-size: 15px; }
  .banner { border-radius: 14px; padding: 18px; margin: 18px 0; font-size: 22px; font-weight: 800; text-align: center; }
  .ok { background: var(--ok); color: #fff; }
  .bad { background: var(--bad); color: #fff; }
  .note { background: rgba(255,255,255,.1); }
  label { display: block; font-weight: 700; margin: 18px 0 6px; }
  input { width: 100%; box-sizing: border-box; font-size: 28px; padding: 12px; border-radius: 10px; border: 0; letter-spacing: .2em; text-align: center; }
  button { width: 100%; margin-top: 14px; font-size: 22px; font-weight: 800; padding: 16px; border: 0; border-radius: 12px; background: var(--gold); color: var(--navy); }
  code { font-size: 17px; }
</style>
</head>
<body><main><div class="brand">LOGAN QUESTS · COUPON CHECK</div>${body}</main></body>
</html>`;
}

function couponCard(coupon, serial) {
  return `<h1>${esc(coupon.business)}</h1>
<div class="offer">${esc(coupon.offer)}</div>
<div class="meta">${esc(coupon.terms)}<br>Code <code>${esc(serial)}</code></div>`;
}

const when = (ms) => new Date(ms).toLocaleString('en-US', { timeZone: 'America/Denver', dateStyle: 'medium', timeStyle: 'short' });

/** The coupon and its state, with the PIN form while it can still be used. */
export function redeemPage({ coupon, serial, state, message, redeemedAt }) {
  const banners = {
    ready: '',
    redeemed: `<div class="banner ok">✓ Redeemed. Give the customer their reward.</div>`,
    used: `<div class="banner bad">Already used${redeemedAt ? ` ${esc(when(redeemedAt))}` : ''}. Don't accept it.</div>`,
    expired: `<div class="banner bad">This coupon has expired. Don't accept it.</div>`,
    wrongPin: `<div class="banner bad">That PIN isn't right. Try again.</div>`,
    locked: `<div class="banner bad">Too many wrong PINs. Wait 15 minutes and try again.</div>`,
  };
  const form = ['ready', 'wrongPin'].includes(state)
    ? `<form method="post" action="/r/${esc(serial)}" autocomplete="off">
<label for="pin">Shop PIN</label>
<input id="pin" name="pin" type="password" inputmode="numeric" autocomplete="off" required autofocus>
<button type="submit">Redeem coupon</button>
</form>
<p class="meta">Redeeming uses the coupon up. It can't be undone.</p>`
    : '';
  return page(coupon.business, `${banners[state] ?? ''}${message ? `<div class="banner note">${esc(message)}</div>` : ''}${couponCard(coupon, serial)}${form}`);
}

/** For typing a code in when the QR code won't scan. */
export function lookupPage(message) {
  return page('Check a coupon', `<h1>Check a coupon</h1>
${message ? `<div class="banner bad">${esc(message)}</div>` : ''}
<form method="get" action="/r">
<label for="code">Code under the QR code</label>
<input id="code" name="code" autocapitalize="characters" autocomplete="off" required>
<button type="submit">Look it up</button>
</form>`);
}

export function notFoundPage() {
  return page('Not found', `<div class="banner bad">No coupon has that code.</div><p><a style="color:inherit" href="/r">Type a code instead</a></p>`);
}
