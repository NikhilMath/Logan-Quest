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
<p class="meta" style="margin-top:22px">Tip: in Safari, tap Share, then Add to Home Screen, so the scanner opens like an app. <a style="color:inherit" href="/guide">How it works</a></p>`);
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
<div class="meta" style="margin-top:26px;display:flex;gap:18px;align-items:center"><a style="color:inherit" href="/shop">Your numbers</a><a style="color:inherit" href="/guide">How it works</a>
<form method="post" action="/scan/logout" style="margin:0"><button class="linkbtn" type="submit">Sign out</button></form></div>`,
  '<meta name="apple-mobile-web-app-capable" content="yes"><meta name="mobile-web-app-capable" content="yes"><script src="/jsqr.js" defer></script><script src="/scan.js" defer></script>');
}

/**
 * The one-page shop guide at /guide: setting up the scanner and redeeming at the counter. Prints
 * on one page. A signed-in shop phone also sees its own offer.
 */
export function guidePage({ publicUrl, offers = [], contact }) {
  const host = publicUrl.replace(/^https?:\/\//, '');
  const step = (n, title, text) => `<li><span class="n">${n}</span><div><b>${title}</b><br>${text}</div></li>`;
  return page('Shop guide', `<style>
  main { max-width: 720px; }
  h1 { font-size: 34px; }
  h2 { font-size: 20px; margin: 26px 0 10px; color: var(--gold); letter-spacing: .04em; }
  ol { list-style: none; padding: 0; margin: 0; }
  li { display: flex; gap: 14px; align-items: flex-start; margin: 0 0 14px; font-size: 18px; }
  .n { flex: 0 0 34px; height: 34px; border-radius: 17px; background: var(--gold); color: var(--navy); font-weight: 800; display: flex; align-items: center; justify-content: center; }
  .url { font-family: Menlo, monospace; font-size: 20px; font-weight: 700; color: var(--gold); word-break: break-all; }
  .grid { display: grid; grid-template-columns: 1fr 1fr; gap: 10px 18px; font-size: 17px; }
  .red { border-left: 6px solid var(--bad); padding-left: 10px; }
  .green { border-left: 6px solid var(--ok); padding-left: 10px; }
  .box { border: 2px solid rgba(255,255,255,.2); border-radius: 14px; padding: 14px 16px; margin-top: 10px; }
  @media print {
    @page { size: letter; margin: 0.5in; }
    :root { --navy: #fff; --cream: #111; --gold: #8a5a00; }
    body { background: #fff; color: #111; font-size: 12pt; }
    main { padding: 0; max-width: none; }
    .brand { color: #8a5a00; }
    .n { background: #111; color: #fff; }
    .box { border-color: #999; }
    .noprint { display: none; }
    h1 { font-size: 20pt; margin: 4px 0 2px; }
    h2 { font-size: 11pt; margin: 14px 0 6px; }
    li { font-size: 10.5pt; margin: 0 0 7px; gap: 10px; }
    .n { flex-basis: 22px; height: 22px; font-size: 10pt; }
    .url { font-size: 11pt; }
    .grid { font-size: 10pt; gap: 6px 14px; }
    .meta { font-size: 9.5pt; }
  }
</style>
<h1>How to redeem Logan Quests coupons</h1>
<p class="meta">Players earn your coupon by finishing a walking quest downtown. Each player gets one code, and each code works once.</p>
${offers.length ? `<div class="box">${offers.map((o) => `<b>Your coupon:</b> ${esc(o.offer)} · ${esc(o.terms)} · good through ${esc(o.lastDay)}`).join('<br>')}</div>` : ''}

<h2>SET UP ONCE (MANAGER)</h2>
<ol>
${step(1, 'Open the scanner on the counter phone or iPad', `<span class="url">${esc(host)}/scan</span>`)}
${step(2, 'Add it to the home screen', 'In Safari, tap Share, then Add to Home Screen. It opens like an app.')}
${step(3, 'Sign in with your shop PIN', 'It stays signed in for 90 days. Keep the PIN to yourself; staff never need it.')}
</ol>

<h2>AT THE COUNTER (STAFF)</h2>
<ol>
${step(1, 'The customer shows their code', 'A QR code in the Logan Quests app or in Apple Wallet.')}
${step(2, 'Open the Logan Quests scanner and point it at the code', 'Use the scanner, not the regular camera app.')}
${step(3, 'Green? Tap Redeem coupon, then give the reward', "Ring it up the way you ring up any comp or discount.")}
</ol>

<h2>WHAT THE SCANNER SAYS</h2>
<div class="grid">
  <div class="green"><b>Good to use</b><br>Tap Redeem coupon.</div>
  <div class="green"><b>✓ Redeemed</b><br>Give the reward.</div>
  <div class="red"><b>Already used</b><br>Don't accept it.</div>
  <div class="red"><b>Expired</b><br>Don't accept it.</div>
  <div class="red"><b>For another shop</b><br>Don't accept it here.</div>
  <div class="red"><b>Not a Logan Quests coupon</b><br>Don't accept it.</div>
</div>

<h2>GOOD TO KNOW</h2>
<ol>
${step('!', "Don't accept a screenshot of a “redeemed” page", 'Only the scanner on your own phone can say a coupon is good.')}
${step('?', "QR code won't scan?", 'Type the 12-character code printed under it into the scanner.')}
${step('…', 'No signal?', "Write the code down and redeem it once you're back online. If it then says Already used, it was used before.")}
${step('#', 'See your numbers', `Coupons given out and redeemed, by month: <span class="url">${esc(host)}/shop</span>`)}
</ol>
${contact ? `<p class="meta" style="margin-top:20px">Questions or a lost PIN: ${esc(contact)}</p>` : ''}
<p class="meta noprint" style="margin-top:18px">Print this page and keep it by the register.</p>`);
}
