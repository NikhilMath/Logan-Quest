// The staff pages: what someone at the counter sees after scanning a customer's coupon.
// Plain HTML, big type, no scripts, so it works on any phone.

const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

function page(title, body, head = '') {
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex">
<title>${esc(title)} · Logan Quests</title>
<link rel="apple-touch-icon" href="/apple-touch-icon.png">${head}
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
export function redeemPage({ coupon, serial, state, message, redeemedAt, signedIn = false }) {
  const banners = {
    ready: '',
    redeemed: `<div class="banner ok">✓ Redeemed. Give the customer their reward.</div>`,
    used: `<div class="banner bad">Already used${redeemedAt ? ` ${esc(when(redeemedAt))}` : ''}. Don't accept it.</div>`,
    expired: `<div class="banner bad">This coupon has expired. Don't accept it.</div>`,
    wrongPin: `<div class="banner bad">That PIN isn't right. Try again.</div>`,
    locked: `<div class="banner bad">Too many wrong PINs. Wait 15 minutes and try again.</div>`,
  };
  const signedInForm = `<form method="post" action="/r/${esc(serial)}">
<button type="submit">Redeem coupon</button>
</form>
<p class="meta">This phone is signed in as the shop. Redeeming uses the coupon up. It can't be undone.</p>`;
  const form = !['ready', 'wrongPin'].includes(state) ? '' : signedIn ? signedInForm
    : `<form method="post" action="/r/${esc(serial)}" autocomplete="off">
<label for="pin">Shop PIN</label>
<input id="pin" name="pin" type="password" inputmode="numeric" autocomplete="off" required autofocus>
<button type="submit">Redeem coupon</button>
</form>
<p class="meta">Redeeming uses the coupon up. It can't be undone.</p>
<p class="meta">Shop staff: scan with <a style="color:inherit" href="/scan">the shop scanner</a> instead, and you won't need the PIN each time.</p>`;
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

/** Where a shop signs in with its PIN to see its numbers. */
export function shopLoginPage(message) {
  return page('Shop numbers', `<h1>Your coupon numbers</h1>
${message ? `<div class="banner bad">${esc(message)}</div>` : ''}
<form method="post" action="/shop" autocomplete="off">
<label for="pin">Shop PIN</label>
<input id="pin" name="pin" type="password" inputmode="numeric" autocomplete="off" required autofocus>
<button type="submit">Show my numbers</button>
</form>`);
}

const monthName = (month) => new Date(`${month}-15T12:00:00Z`).toLocaleDateString('en-US', { timeZone: 'UTC', month: 'long', year: 'numeric' });

/** A shop's coupons: how many players got one and how many came in to use it. */
export function shopStatsPage({ coupons, redeemed, recent, month, lastMonth }) {
  const row = (label, n) => `<tr><td>${esc(label)}</td><td class="n">${n.month}</td><td class="n">${n.lastMonth}</td><td class="n">${n.all}</td></tr>`;
  const issued = coupons.reduce((sum, c) => ({
    month: sum.month + c.issued.month, lastMonth: sum.lastMonth + c.issued.lastMonth, all: sum.all + c.issued.all,
  }), { month: 0, lastMonth: 0, all: 0 });
  const offers = coupons.map(({ coupon }) => `<div class="offer">${esc(coupon.offer)}<div class="meta">${esc(coupon.questTitle)} quest · good through ${esc(coupon.lastDay)}</div></div>`).join('');
  const list = recent.length
    ? `<ul class="recent">${recent.map((r) => `<li><span>${esc(when(r.at))}</span><code>${esc(r.serial)}</code></li>`).join('')}</ul>`
    : '<p class="meta">None yet.</p>';
  return page('Shop numbers', `<style>
  table { width: 100%; border-collapse: collapse; margin: 14px 0; font-size: 16px; }
  th, td { padding: 8px 4px; border-bottom: 1px solid rgba(255,255,255,.15); text-align: left; }
  th { font-size: 12px; letter-spacing: .06em; color: var(--gold); }
  .n { text-align: right; font-variant-numeric: tabular-nums; font-weight: 700; }
  .recent { list-style: none; padding: 0; margin: 0; font-size: 15px; }
  .recent li { display: flex; justify-content: space-between; padding: 6px 0; border-bottom: 1px solid rgba(255,255,255,.1); }
</style>
<h1>${esc(coupons[0]?.coupon.business ?? 'Your shop')}</h1>
${offers}
<table>
<tr><th></th><th class="n">${esc(monthName(month).split(' ')[0].toUpperCase())}</th><th class="n">${esc(monthName(lastMonth).split(' ')[0].toUpperCase())}</th><th class="n">ALL TIME</th></tr>
${row('Players who got the coupon', issued)}
${row('Redeemed at your counter', redeemed)}
</table>
<h2 style="font-size:18px;margin:22px 0 6px">Latest redemptions</h2>
${list}
<div class="meta" style="margin-top:22px;display:flex;gap:18px;align-items:center">Months are Logan time. <a style="color:inherit" href="/scan">Scanner</a><form method="post" action="/scan/logout" style="margin:0"><button style="background:none;color:inherit;text-decoration:underline;font-size:15px;font-weight:400;padding:0;width:auto;margin:0" type="submit">Sign out</button></form></div>`);
}

/** Signing a shop's phone in to the scanner, once. */
export function scanLoginPage(message) {
  return page('Shop scanner', `<h1>Shop scanner</h1>
<p class="meta">Sign this phone in once with your shop PIN. Then scan customers' coupons with no PIN to type.</p>
${message ? `<div class="banner bad">${esc(message)}</div>` : ''}
<form method="post" action="/scan/login" autocomplete="off">
<label for="pin">Shop PIN</label>
<input id="pin" name="pin" type="password" inputmode="numeric" autocomplete="off" required autofocus>
<button type="submit">Sign in</button>
</form>
<p class="meta" style="margin-top:22px">Tip: in Safari, tap Share, then Add to Home Screen, so the scanner opens like an app.</p>`);
}

/** The scanner: the camera reads a customer's code, and one tap redeems it. Script in scanner/scan.js. */
export function scannerPage({ business }) {
  return page('Shop scanner', `<style>
  .cam { position: relative; border-radius: 16px; overflow: hidden; background: #000; aspect-ratio: 1; margin: 14px 0; }
  .cam video { width: 100%; height: 100%; object-fit: cover; display: block; }
  .cam .frame { position: absolute; inset: 14%; border: 4px solid var(--gold); border-radius: 18px; box-shadow: 0 0 0 999px rgba(0,0,0,.35); }
  .cam .hint { position: absolute; left: 0; right: 0; bottom: 10px; text-align: center; font-size: 15px; color: #fff; text-shadow: 0 1px 3px #000; }
  #result { display: none; }
  .row { display: flex; gap: 10px; }
  .row input { flex: 1; letter-spacing: .08em; font-size: 22px; }
  .row button { width: auto; margin-top: 0; padding: 12px 18px; font-size: 18px; }
  .secondary { background: rgba(255,255,255,.15); color: var(--cream); }
  .linkbtn { background: none; color: inherit; text-decoration: underline; font-size: 15px; font-weight: 400; padding: 0; width: auto; margin: 0; }
</style>
<h1>${esc(business)}</h1>
<div id="scanning">
  <div class="cam"><video id="video" playsinline muted></video><div class="frame"></div><div class="hint" id="hint">Point at the customer's QR code</div></div>
  <form id="typed" class="row" autocomplete="off"><input id="code" placeholder="Or type the code" autocapitalize="characters"><button type="submit" class="secondary">Check</button></form>
</div>
<div id="result">
  <div id="banner" class="banner"></div>
  <div id="card"></div>
  <button id="redeem" type="button">Redeem coupon</button>
  <button id="next" type="button" class="secondary">Scan the next one</button>
</div>
<div class="meta" style="margin-top:26px;display:flex;gap:18px;align-items:center"><a style="color:inherit" href="/shop">Your numbers</a>
<form method="post" action="/scan/logout" style="margin:0"><button class="linkbtn" type="submit">Sign out</button></form></div>`,
  '<meta name="apple-mobile-web-app-capable" content="yes"><meta name="mobile-web-app-capable" content="yes"><script src="/jsqr.js" defer></script><script src="/scan.js" defer></script>');
}
