/** Logan keeps Mountain Time, and a coupon is good through the end of its last day there. */
export const LOGAN_TIME_ZONE = 'America/Denver';

/** "2026-12-31" → the instant that day starts in Logan, as "2026-12-31T00:00:00-07:00". */
export function startOfLoganDay(day) {
  // Logan's clocks change at 2 a.m., so the offset an hour after midnight UTC-7 is midnight's.
  const parts = new Intl.DateTimeFormat('en-US', { timeZone: LOGAN_TIME_ZONE, timeZoneName: 'longOffset' })
    .formatToParts(new Date(`${day}T07:00:00Z`));
  const offset = parts.find((p) => p.type === 'timeZoneName').value.replace('GMT', '') || '+00:00';
  return `${day}T00:00:00${offset}`;
}

function nextDay(day) {
  const date = new Date(`${day}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() + 1);
  return date.toISOString().slice(0, 10);
}

/** When the coupon stops working: midnight after its last day, Logan time. */
export function couponEnds(coupon) {
  return startOfLoganDay(nextDay(coupon.lastDay));
}

export function isExpired(coupon, now) {
  return now >= Date.parse(couponEnds(coupon));
}

/** "Dec 31, 2026", the way the app writes it. */
export function lastDayText(coupon) {
  return new Date(`${coupon.lastDay}T12:00:00Z`).toLocaleDateString('en-US', {
    timeZone: 'UTC', month: 'short', day: 'numeric', year: 'numeric',
  });
}

/** "2026-11" for the month it is in Logan at that instant. */
export function loganMonth(ms) {
  const parts = new Intl.DateTimeFormat('en-US', { timeZone: LOGAN_TIME_ZONE, year: 'numeric', month: '2-digit' })
    .formatToParts(new Date(ms));
  const get = (type) => parts.find((p) => p.type === type).value;
  return `${get('year')}-${get('month')}`;
}

/** "2026-11" → "2026-10" */
export function previousMonth(month) {
  const [year, m] = month.split('-').map(Number);
  return m === 1 ? `${year - 1}-12` : `${year}-${String(m - 1).padStart(2, '0')}`;
}

/** Checks the COUPONS env var's shape, so a typo fails at startup with a clear message. */
export function parseCoupons(json) {
  const coupons = JSON.parse(json);
  for (const [questId, c] of Object.entries(coupons)) {
    for (const field of ['shop', 'business', 'offer', 'terms', 'lastDay', 'questTitle']) {
      if (typeof c[field] !== 'string' || !c[field]) throw new Error(`COUPONS["${questId}"] needs "${field}".`);
    }
    if (!/^\d{4}-\d{2}-\d{2}$/.test(c.lastDay)) throw new Error(`COUPONS["${questId}"].lastDay must look like 2026-12-31.`);
    if (c.campaign !== undefined && (typeof c.campaign !== 'string' || !/^[A-Za-z0-9._-]{1,40}$/.test(c.campaign))) {
      throw new Error(`COUPONS["${questId}"].campaign must be a short label like "2027-spring".`);
    }
    const hasLat = c.latitude !== undefined, hasLon = c.longitude !== undefined;
    if (hasLat !== hasLon) throw new Error(`COUPONS["${questId}"] needs both "latitude" and "longitude", or neither.`);
    if (hasLat && !(Math.abs(c.latitude) <= 90 && Math.abs(c.longitude) <= 180)) {
      throw new Error(`COUPONS["${questId}"] latitude and longitude must be numbers, like 41.7355 and -111.8344.`);
    }
  }
  return coupons;
}

const NAVY = 'rgb(22, 56, 88)';
const GOLD = 'rgb(247, 189, 52)';
const CREAM = 'rgb(251, 243, 226)';

/**
 * The pass.json for one coupon. Staff scan the QR code (it opens the redeem page) or type the
 * code under it. Once redeemed, the pass is voided and says when.
 */
export function couponPassJson({ record, coupon, redemption, config }) {
  const redeemUrl = `${config.publicUrl}/r/${record.serial}`;
  const used = redemption
    ? `Used ${new Date(redemption.at).toLocaleString('en-US', { timeZone: LOGAN_TIME_ZONE, dateStyle: 'medium', timeStyle: 'short' })}`
    : null;
  return {
    formatVersion: 1,
    passTypeIdentifier: config.passTypeId,
    teamIdentifier: config.teamId,
    serialNumber: record.serial,
    organizationName: 'Logan Quests',
    description: `${coupon.business} coupon from Logan Quests`,
    logoText: 'Logan Quests',
    foregroundColor: CREAM,
    labelColor: GOLD,
    backgroundColor: NAVY,
    expirationDate: couponEnds(coupon),
    voided: Boolean(redemption),
    webServiceURL: `${config.publicUrl}/passkit`,
    authenticationToken: record.token,
    sharingProhibited: true,
    // Links the pass back to Logan Quests on the App Store.
    ...(config.appStoreId ? { associatedStoreIdentifiers: [config.appStoreId] } : {}),
    // Near the shop, the coupon shows up on the lock screen.
    ...(coupon.latitude !== undefined && !redemption ? {
      locations: [{
        latitude: coupon.latitude,
        longitude: coupon.longitude,
        relevantText: `Your ${coupon.business} coupon from Logan Quests`,
      }],
    } : {}),
    barcodes: [{
      format: 'PKBarcodeFormatQR',
      message: redeemUrl,
      messageEncoding: 'iso-8859-1',
      altText: record.serial,
    }],
    coupon: {
      headerFields: [{
        key: 'status', label: 'STATUS', value: redemption ? 'Used' : 'Ready',
        changeMessage: 'Your coupon is now %@.',
      }],
      primaryFields: [{ key: 'offer', label: coupon.business.toUpperCase(), value: coupon.offer }],
      secondaryFields: [{ key: 'quest', label: 'QUEST REWARD', value: `${coupon.questTitle} quest` }],
      auxiliaryFields: [{ key: 'expires', label: 'GOOD THROUGH', value: lastDayText(coupon) }],
      backFields: [
        ...(used ? [{ key: 'used', label: 'Redeemed', value: used }] : []),
        { key: 'terms', label: 'Terms', value: coupon.terms },
        {
          key: 'how', label: 'How to use it',
          value: `Show this pass at ${coupon.business}. Staff scan the code, or type ${record.serial} at ${config.publicUrl}/r, and enter the shop PIN. It works once.`,
        },
        { key: 'code', label: 'Coupon code', value: record.serial },
      ],
    },
  };
}
