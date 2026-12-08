'use strict';
// Where each campaign is serving (2026-12-08): rows of GA4, Google Ads, Meta and PostHog carry the country in different
// forms (GA4 and Meta a two-letter code, Google Ads a location id read to a code, PostHog a GeoIP country name). This
// reads all of them to one English name, so the same country of every source meets in one row of the campaign table.
const UNKNOWN = 'Unknown';
let display = null;
try { display = new Intl.DisplayNames(['en'], { type: 'region' }); } catch (e) { display = null; }

// A two-letter country code (BR, us) as its English name (Brazil, United States); anything else is Unknown.
function fromCode(code) {
  const c = String(code == null ? '' : code).trim().toUpperCase();
  if (!/^[A-Z]{2}$/.test(c) || c === 'ZZ') return UNKNOWN;
  try { const name = display ? display.of(c) : c; return name && name !== 'Unknown Region' ? name : c; } catch (e) { return c; }
}

// Every name fromCode gives, by its lower case, so a GeoIP name written the same way reads to the same name.
const BY_NAME = new Map();
for (let a = 65; a <= 90; a++) {
  for (let b = 65; b <= 90; b++) {
    const code = String.fromCharCode(a, b), name = fromCode(code);
    if (name !== code && name !== UNKNOWN) BY_NAME.set(name.toLowerCase(), name);
  }
}
// GeoIP (MaxMind) names that differ from the English names above.
const ALIASES = {
  turkey: 'TR', 'czech republic': 'CZ', 'russian federation': 'RU', 'republic of korea': 'KR', 'korea, republic of': 'KR',
  'viet nam': 'VN', 'iran, islamic republic of': 'IR', 'united states of america': 'US', 'the netherlands': 'NL',
  'hong kong': 'HK', macao: 'MO', macau: 'MO', 'republic of moldova': 'MD', 'republic of lithuania': 'LT',
  'bolivia, plurinational state of': 'BO', 'venezuela, bolivarian republic of': 'VE', 'côte d’ivoire': 'CI', "cote d'ivoire": 'CI',
};
// A country name as a source writes it (Brazil, Turkey, (not set)) as the English name fromCode gives, or Unknown.
function fromName(name) {
  const s = String(name == null ? '' : name).trim();
  if (!s || /^\(?(not set|none|unknown)\)?$/i.test(s)) return UNKNOWN;
  if (/^[A-Za-z]{2}$/.test(s)) return fromCode(s);
  const hit = BY_NAME.get(s.toLowerCase());
  if (hit) return hit;
  const alias = ALIASES[s.toLowerCase()];
  return alias ? fromCode(alias) : s;
}

// dim_value of the campaign × country rows: "<campaign key>|<country>" (rocket|Brazil). The campaign key is
// public/js/channels.js campaignKey, so LATAM is every campaign no other one claims, untagged included.
const DIM = 'campaign_country';
const key = (campaign, country) => `${campaign}|${country}`.slice(0, 120);

// Rows of one load with the same metric, day and campaign × country are one ingest key: add them up.
function sumRows(rows) {
  const out = new Map();
  for (const r of rows) {
    const k = `${r.metric}|${r.date}|${r.dim_value}`;
    if (out.has(k)) out.get(k).value += r.value;
    else out.set(k, { ...r });
  }
  return [...out.values()];
}

module.exports = { UNKNOWN, DIM, fromCode, fromName, key, sumRows };
