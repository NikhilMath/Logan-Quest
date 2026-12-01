# Pass server: coupon codes and Apple Wallet

When a player opens a prize box that holds a coupon, the app gets that player's own copy of it
from this server. Each copy has a one-time code, shown in the app as a QR code. **Add to Apple
Wallet** puts the same coupon in Wallet as a signed pass. Shop staff scan either one and redeem it
once. Each redemption is counted, and each shop can see its numbers.

It is a small Node app for Vercel, with a hosted Upstash Redis database as its store. Everything
secret (the certificate, its key and the shop PINs) lives in Vercel's environment variables. None
of it is in this repo.

```
App ──POST /coupons──▶ server ──▶ code + QR shown in the app
App ──POST /passes───▶ server ──▶ the same coupon as a signed .pkpass ──▶ Wallet
                          │
Staff phone ──scan QR──▶ /r/<code> ──PIN──▶ used (once) ──▶ app and Wallet show "Used"
Shop ──────────────────▶ /shop ──PIN──▶ coupons given out and redeemed, by month
```

## What it does

| Path | Who calls it | What happens |
|---|---|---|
| `POST /coupons` | The app, when the prize box opens | Checks the coupon matches `COUPONS` and hasn't expired, then returns this install's code. One coupon per install: asking again returns the same code. |
| `GET /coupons/<code>` | The app | Whether that code has been used. Only the install it belongs to can ask. |
| `POST /passes` | The app's Add to Apple Wallet button | The same coupon as a signed `.pkpass`. |
| `GET /r/<code>` | Staff, by scanning the QR code | Shows the coupon and whether it's ready, used or expired. |
| `POST /r/<code>` | Staff, entering the shop PIN | Redeems it exactly once (a Redis `SET NX`, so two phones can't both win), then tells Wallet to update. |
| `GET /r` | Staff | A box for typing the code printed under the QR code. |
| `/shop` | Each shop | Signs in with the shop PIN. Shows coupons given out and redeemed this month, last month and all time, plus the latest redemptions. |
| `/passkit/v1/...` | Wallet itself | Apple's [pass web service](https://developer.apple.com/documentation/walletpasses/adding-a-web-service-to-update-passes): registration, updates, logs. After redeeming, the pass in Wallet turns to **Used** and is voided. |
| `GET /health` | You | `{"ok":true}` |

Limits:
- Five wrong PINs lock that coupon for 15 minutes.
- Ten wrong PINs lock that phone's network for 15 minutes.
- One network can get 60 new coupons an hour.

## Settings (env vars)

| Name | What |
|---|---|
| `PASS_TYPE_ID` | The Pass Type ID, such as `pass.com.nikhilmath.loganquest.coupon` |
| `TEAM_ID` | `A5SDFXT5VB` |
| `PASS_CERT_PEM` | The Pass Type ID certificate (PEM). Paste it as is, or base64 it. |
| `PASS_KEY_PEM` | Its private key (PEM). Same. |
| `PASS_KEY_PASSPHRASE` | Only if the key is encrypted |
| `COUPONS` | JSON: each quest's coupon, matching `LoganQuest/Quest.swift` exactly (see below) |
| `SHOP_PINS` | JSON: each shop's PIN, 6+ digits, such as `{"handles":"583920"}` |
| `KV_REST_API_URL`, `KV_REST_API_TOKEN` | Set for you by Vercel's Upstash for Redis integration. `UPSTASH_REDIS_REST_URL` and `UPSTASH_REDIS_REST_TOKEN` also work. |
| `PUBLIC_URL` | Optional. Defaults to the Vercel production URL. Set it if you add a custom domain. |
| `APP_STORE_ID` | Optional. Defaults to Logan Quests' App Store ID, 6837729579, which links the pass back to the app. |

`COUPONS` looks like this:

```json
{
  "downtown-logan": {
    "shop": "example-shop",
    "business": "Example Shop",
    "offer": "Example offer",
    "terms": "One per person.",
    "lastDay": "2027-06-30",
    "questTitle": "Downtown Logan",
    "latitude": 41.7355,
    "longitude": -111.8344
  }
}
```

- The key is the quest's `id`.
- `business`, `offer` and `lastDay` must match the `Coupon` in `Quest.swift` exactly. The app sends
  them, and the server refuses a mismatch ("This coupon isn't set up for Wallet yet"). That way, a
  pass never shows an offer the app doesn't.
- `shop` names the PIN in `SHOP_PINS` that redeems it. Each shop needs its own PIN.
- `latitude` and `longitude` are optional: the shop's door. Near it, the Wallet pass shows up on
  the lock screen. Get them from Apple Maps with `Tools/walk_time.swift "<shop name> Logan"`.

Apple's WWDR G4 intermediate certificate is public, so it ships in `certs/`. Set `WWDR_CERT_PEM`
only if Apple replaces it.

If a setting is missing or wrong, every request returns 503 with a message that names it, never
its value. The Vercel logs show it too.

## One-time setup (Nikhil, on the Apple account)

### 1. Make the Pass Type ID and its certificate

1. Go to [developer.apple.com](https://developer.apple.com/account/resources/identifiers/list/passTypeId),
   then **Identifiers**, then **+**, then **Pass Type IDs**. Enter the description
   `Logan Quests coupons` and the identifier `pass.com.nikhilmath.loganquest.coupon`. Register it.
2. Make a private key and a certificate request on your Mac. The key never leaves your Mac, except
   to go into Vercel:

   ```bash
   mkdir -p ~/LoganQuestPass && cd ~/LoganQuestPass
   openssl req -new -newkey rsa:2048 -nodes -keyout pass-key.pem -out pass.csr \
     -subj "/CN=Logan Quests coupons"
   ```

3. Back on the website, click the Pass Type ID, then **Create Certificate**. Upload `pass.csr`, then
   download `pass.cer` into `~/LoganQuestPass`. Convert it:

   ```bash
   openssl x509 -inform DER -in pass.cer -out pass-cert.pem
   ```

The certificate lasts about a year. When it runs out, Wallet stops accepting new passes, so put a
reminder on your calendar to renew it.

### 2. Deploy to Vercel

1. In [vercel.com](https://vercel.com/new), go to **Add New**, then **Project**, and import
   `NikhilMath/Logan-Quest`. Set **Root Directory** to `PassServer` and **Framework Preset** to
   **Other**.
2. In the project, open **Storage**, add **Upstash for Redis** (free tier is plenty), and connect
   it to the project. That sets `KV_REST_API_URL` and `KV_REST_API_TOKEN`.
3. In **Settings**, then **Environment Variables**, add the rest for Production:

   ```bash
   # From ~/LoganQuestPass, copy each value to the clipboard, then paste it into Vercel:
   pbcopy < pass-cert.pem    # PASS_CERT_PEM
   pbcopy < pass-key.pem     # PASS_KEY_PEM
   ```

   - `PASS_TYPE_ID`: `pass.com.nikhilmath.loganquest.coupon`
   - `TEAM_ID`: `A5SDFXT5VB`
   - `COUPONS`: the agreed coupon, matching `Quest.swift`
   - `SHOP_PINS`: a 6-digit PIN per shop. Give each shop its PIN in person.
4. Redeploy so the settings take effect. Check it:

   ```bash
   curl https://<your-project>.vercel.app/health      # {"ok":true}
   ```

5. Once `pass-key.pem` is in Vercel, keep `~/LoganQuestPass` somewhere safe, such as a password
   manager. You can also delete it and make a new certificate next year.

### 3. Point the app at it

In `LoganQuest/CouponServer.swift`, set `productionServer` to the Vercel URL. While it's `nil`, the
code and the Wallet button stay hidden. They only show on a prize box that holds a coupon.

### 4. Tell each shop

Each shop needs three things:

- its PIN;
- the page staff use if a QR code won't scan: `https://<your-project>.vercel.app/r`;
- the page for its numbers: `https://<your-project>.vercel.app/shop`.

Staff scan the customer's QR code with the iPhone camera, type the PIN, and tap **Redeem coupon**.

### 5. Update the privacy text

Once the app talks to this server, its privacy policy, App Privacy answers and review notes need
changing. The ready-to-paste text is in `AppStore/listing.md`, under "When the coupon comes back".
Make those changes in the same commit that puts the coupon back in the prize box.

## Working on it

```bash
cd PassServer
npm install
npm test        # signing, redeeming and the Wallet web service, against throwaway certificates
npm run dev     # a local server with a made-up sample coupon; the shop PIN is 123456
```

To see the code and the button in the simulator against `npm run dev`, use a Debug build:

```bash
xcrun simctl launch booted com.nikhilmath.loganquest -LQScreen prizeOpen -LQFound 7 \
  -LQSampleCoupon YES -LQPassServer http://127.0.0.1:3000
```

- Add `-LQTapWallet YES` to press the button by itself.
- The simulator's Wallet refuses passes from `npm run dev` with "isn't valid", because only
  Apple's certificate makes a pass Wallet trusts. Use the deployed server and a real iPhone to see
  a pass go into Wallet.
- The staff page runs locally at http://127.0.0.1:3000/r.

## Not done yet

- **App Attest.** The server can't yet tell a real Logan Quests install from a script that makes
  up install IDs, so it relies on the per-network limit. App Attest would close that gap, but it
  needs the App Attest entitlement, which is a change to the app's entitlements.
- **Proof the quest was finished.** The server trusts the app on this. App Attest is the first step
  here too.
- **Sign in with Apple as the limit.** It would make it one coupon per Apple Account instead of per
  install, but it needs a sign-in before the prize can be claimed. That's Nikhil's call.
