# App Store listing (draft)

Everything to fill in under App Store Connect → Logan Quest → Distribution before submitting
the first version for review. The text is ready to paste.

Version 1.0 launches with Easy only (its seven riddles are real; Medium and Hard say "Coming
Soon") and the Downtown Logan badge as the prize, since no business has signed on for the
coupon yet (Nikhil chose this on 2026-11-29). When a business does, put its coupon back in the
prize box and update the description, review notes, support page, privacy policy and content
rights answer below in the same commit.

Character limits are App Store Connect's. Everything below fits.

## App Information

| Field | Value |
| --- | --- |
| Name (30) | Logan Quest |
| Subtitle (30) | Scavenger hunts in Logan, Utah |
| Primary category | Travel |
| Secondary category | Entertainment |
| Content rights | **No**, it doesn't contain third-party content. Once a business is on a coupon, answer **Yes**: it's their name, shown with their permission. |
| Age rating | 4+ (answers below) |
| Privacy Policy URL | https://github.com/NikhilMath/Logan-Quest/blob/main/AppStore/privacy.md |

Travel is where most city scavenger-hunt and walking-tour apps are listed. Games would work
too (Adventure and Trivia), but games need a government license number to be sold in China
mainland, so leave China out if you go that way.

### Age rating answers

Apple's questionnaire comes out at 4+ with these answers:

- Parental controls, age assurance: **No**
- Unrestricted web access: **No**. Walking Directions opens the Apple Maps app; there's no
  browser in the app.
- User-generated content, messaging and chat: **No**
- Advertising: **No**. There are no ads or ad networks.
- Violence, profanity, sexual content, horror, alcohol, tobacco and drugs, mature themes,
  medical or wellness content: **None**
- Gambling, simulated gambling, loot boxes: **No / None**
- Contests: **None**. Everyone who finishes gets the same prize; nobody is drawn or ranked.

## Pricing and Availability

| Field | Value |
| --- | --- |
| Price | Free |
| Availability | United States (every quest is in Logan). All countries would also be fine. |

## App Privacy

| Question | Answer |
| --- | --- |
| Do you or your third-party partners collect data from this app? | **No, we do not collect data from this app** |
| Tracking | None |

Why "not collected": Apple counts data as collected only when it leaves the phone in a way
that lets the developer or a partner get at it. Logan Quest has no server, analytics, ads or
third-party code. Progress stays on the iPhone and, for players who sign in, in their own
iCloud key-value storage, which only that player's devices can read. The Sign in with Apple
identifier and first name stay on the phone the same way. The privacy policy says the same.

## iOS App Version

### Promotional text (170)

```
Walk downtown Logan, solve a riddle at every stop, and open the prize box at the end.
```

### Description (4000)

Change the walking times if the timed walks come out different from Apple Maps' estimates. Medium and
Hard are left out while the app says they're coming soon; add them back once they open.

```
Logan Quest turns a walk around downtown Logan, Utah, into a scavenger hunt.

Walk from stop to stop and solve a riddle at each one. Every answer is something you can only see when you're standing there, so you'll have to go and look. Stuck? Tap Show Hint to see the riddle asked as a plain question. Find every stop to open the prize box at the end.

DOWNTOWN LOGAN
Start and finish at the Logan Tabernacle: 7 stops, about 20 minutes. Along the way you'll pass the Old Cache County Courthouse, Laub Plaza, the Lucky Slice Mural, Center Street, the Thatcher-Young Mansion and the Ellen Eccles Theatre.

THE PRIZE BOX
Find every stop on your route and the prize box opens to reveal your Downtown Logan badge. Badges stay, even if you reset your progress and play again.

YOUR PROGRESS
• See every stop on a map, and get walking directions to it in Apple Maps.
• Sign in with Apple (optional) to keep your progress in iCloud on every iPhone you use.
• Your progress stays even if you delete the app and download it again.
• No ads, no tracking, and the app never asks for your location.
```

### Keywords (100)

```
scavenger hunt,walking tour,Cache Valley,downtown,history,landmarks,treasure hunt,USU,family,clues
```

"Logan", "Quest" and "Utah" are left out because the name and subtitle already count as
keywords.

### Everything else on the version page

| Field | Value |
| --- | --- |
| Support URL | https://github.com/NikhilMath/Logan-Quest/blob/main/AppStore/support.md |
| Marketing URL | Leave blank (optional) |
| Screenshots | The five in `AppStore/Screenshots`, in order in the required **iPhone with Dynamic Island (medium display)** size (6.3", 1206×2622) |
| iPhone Duo screenshots | The five in `AppStore/Screenshots/iPhone-Duo-outer` and the five in `AppStore/Screenshots/iPhone-Duo-inner`, in order, in the **iPhone Duo** section. These earn the "Made for iPhone Duo" badge. |
| Copyright | `2026 Nikhil Math` |
| Sign-in required | No (leave the user name and password blank: Sign in with Apple is optional) |
| App Review contact | Nikhil Math, his phone number, and erulemath@gmail.com (only Apple sees these) |
| App Review notes | Paste the text from `AppStore/review-notes.md` |
| Version release | **Automatically release this version** as soon as it's approved |

## When the coupon comes back: coupon codes and Apple Wallet

Once a business's coupon is back in the prize box and `CouponServer.productionServer` is set
(`PassServer/README.md`), the app talks to the coupon server. The "no server" lines in the
privacy policy, the App Privacy answers and the review notes stop being true, so change all three
in the same commit as the coupon. Nothing below applies while the prize is a badge, because the
app never contacts the server then.

**What the server gets**, and only when a coupon prize box is opened:

- the quest's ID and the coupon's wording;
- a random ID the app makes for itself, kept in the keychain;
- the network address the request comes from, used only to stop one network from taking
  hundreds of coupons.

It keeps the coupon's code, when it was given out and when a shop redeemed it. It never gets a
name, email, Apple Account, location or progress.

**Privacy policy.** Replace "The app has no server, no analytics, no ads and no tracking" with
"The app has no analytics, no ads and no tracking", then add this section after "Where it's
kept":

```markdown
## Coupons

When a quest's prize is a coupon from a Logan business, opening the prize box asks our coupon
server for your own copy, with a code that shop staff scan and redeem once. To give you one
coupon and not one per tap, the app sends a random ID it makes for itself (not your name, email,
Apple Account or location), the quest and the coupon. The server keeps your coupon's code, when
it was given out and when it was redeemed, so the shop can see how many coupons were used. If you
add the coupon to Apple Wallet, Wallet checks with the same server to show when it's been used.
```

Also change "We never receive any of this" to "We never receive any of this, except the coupon
details above."

**App Privacy** in App Store Connect:

| Question | Answer |
| --- | --- |
| Do you or your third-party partners collect data from this app? | **Yes** |
| Data type | Identifiers → **Device ID** (the random ID above) |
| Purpose | App Functionality |
| Linked to the user's identity? | No |
| Used for tracking? | No |

**Review notes.** Replace "The app has no server, so no account is created anywhere and nothing
is sent to us." with "No account is created anywhere. Opening a coupon prize asks our coupon
server for a one-time code, which shop staff redeem on a web page with the shop's PIN; reviewers
don't need to redeem it." Change THE PRIZE to describe the coupon, and keep "It isn't a contest,
sweepstakes or drawing".
