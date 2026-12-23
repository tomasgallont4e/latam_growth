'use strict';
// Spend, clicks, visits and accounts by hour for the last 7 days (asked 2026-12-16, analyst list item 17: "shows the exact
// moment when a campaign started, stopped or lost traffic").
//
// Each connector stores one snapshot 'hourly' with its own 7-day window:
//   google_ads  campaign × hour: spend (US dollars), clicks, impressions, in the Google Ads account's time zone
//   meta        campaign × hour (hourly_stats_aggregated_by_advertiser_time_zone): spend, link clicks, impressions, in the
//               ad account's time zone; every ad account the Meta sync reads, with the same campaign filter
//   ga4         sessions by sessionManualCampaignName (utm_campaign) × hour, in the GA4 property's time zone
//   posthog     accounts created by first-touch utm_campaign × hour, America/Bogota
// LinkedIn Ads has no hourly report and Reddit Ads is not read by hour yet; the page says so.
// Row 0 is a coverage row ({ available, time_zone, fields }); the next rows are one per day and campaign with an array
// of 24 values per field. The coverage row keeps lib/adsSync.js mergeDelta from adding older rows to the table: a delta
// load replaces it whole. A failed read keeps the last stored table, marked stale (keepStored).
// view() puts every source on the America/Bogota clock and finds the moments: spend started, spend stopped, and paid
// clicks without visits.
const channels = require('../public/js/channels');
const campaignLinks = require('./campaignLinks');

const KEY = 'hourly';
const DAYS = 7;
const VIEW_TZ = 'America/Bogota';
const MAX_ROWS = 999;
const SOURCES = { google_ads: 'Google Ads', meta: 'Meta', ga4: 'GA4', posthog: 'PostHog' };

const DAY = /^\d{4}-\d{2}-\d{2}$/;
const shiftDay = (iso, n) => { const d = new Date(`${iso}T12:00:00Z`); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
const windowOf = (to) => ({ from: shiftDay(to, -(DAYS - 1)), to });
const round = (v) => Math.round((Number(v) || 0) * 100) / 100;

// Rows { date, hour, campaign, time_zone?, <field>: number } -> the snapshot.
function pack({ rows, fields, from, to, time_zone = null, note = '' }) {
  const by = new Map();
  for (const r of rows || []) {
    const h = Number(r && r.hour);
    if (!r || !DAY.test(String(r.date || '')) || !Number.isInteger(h) || h < 0 || h > 23) continue;
    const campaign = String(r.campaign == null || r.campaign === '' ? '(not set)' : r.campaign).slice(0, 120);
    const tz = r.time_zone && r.time_zone !== time_zone ? String(r.time_zone) : null;
    const k = `${r.date}|${campaign}|${tz || ''}`;
    const row = by.get(k) || { date: r.date, campaign, ...(tz ? { time_zone: tz } : {}), ...Object.fromEntries(fields.map((f) => [f, Array(24).fill(0)])) };
    for (const f of fields) row[f][h] += Number(r[f]) || 0;
    by.set(k, row);
  }
  const sum = (r) => r[fields[0]].reduce((a, b) => a + b, 0);
  const list = [...by.values()].map((r) => { for (const f of fields) r[f] = r[f].map(round); return r; })
    .sort((a, b) => b.date.localeCompare(a.date) || sum(b) - sum(a)).slice(0, MAX_ROWS);
  return { key: KEY, from, to, note, rows: [{ available: true, time_zone, fields, days: DAYS, rows: by.size, truncated: by.size > MAX_ROWS }, ...list] };
}

// The last stored table of a source, marked stale, so a failed read does not empty the page. Null when there is none.
function keepStored(stored, source, reason) {
  const s = (stored || []).filter((x) => x && x.source === source && x.key === KEY && x.rows && x.rows[0] && x.rows[0].available)
    .sort((a, b) => String(b.pulled_at || '').localeCompare(String(a.pulled_at || '')))[0];
  if (!s) return null;
  return { key: KEY, from: s.from, to: s.to, note: s.note || '', rows: [{ ...s.rows[0], stale: true, last_good_pulled_at: s.rows[0].last_good_pulled_at || s.pulled_at || null, stale_reason: String(reason || '').slice(0, 200) }, ...s.rows.slice(1)] };
}

// ---------- readers (one per source; the connectors pass their own request helpers)

// gaql: async (query) => result rows. fx: lib/fx.js. Spend converted to US dollars like the daily rows.
async function google({ gaql, from, to, currency, http, fx }) {
  const res = await gaql(`SELECT segments.date, segments.hour, campaign.name, metrics.cost_micros, metrics.impressions, metrics.clicks FROM campaign WHERE segments.date BETWEEN '${from}' AND '${to}'`);
  const raw = res.map((r) => ({ metric: 'ad_spend', date: r.segments && r.segments.date, hour: Number(r.segments && r.segments.hour), campaign: (r.campaign && r.campaign.name) || 'Campaign',
    value: Number((r.metrics && r.metrics.costMicros) || 0) / 1e6, clicks: Number((r.metrics && r.metrics.clicks) || 0), impressions: Number((r.metrics && r.metrics.impressions) || 0) }))
    .filter((r) => r.value || r.clicks || r.impressions);
  const usd = await fx.convertSpendToUsd({ metrics: raw, currency, from, to, http });
  return usd.metrics.map((m) => ({ date: m.date, hour: m.hour, campaign: m.campaign, spend: m.value, clicks: m.clicks, impressions: m.impressions }));
}

// Every Meta ad account in ids; keep(id, campaign) is the Meta sync's own campaign filter. clean() hides the token.
async function meta({ base, token, ids, keep, from, to, http, fx, clean = (t) => String(t || '').slice(0, 200) }) {
  const rows = [], zones = new Set(), errors = [];
  for (const id of ids) {
    try {
      const acct = await http(`${base}/act_${id}?fields=currency,timezone_name&access_token=${encodeURIComponent(token)}`);
      const found = [];
      let url = `${base}/act_${id}/insights?level=campaign&time_increment=1&breakdowns=hourly_stats_aggregated_by_advertiser_time_zone`
        + `&fields=campaign_name,spend,impressions,inline_link_clicks&time_range=${encodeURIComponent(JSON.stringify({ since: from, until: to }))}&limit=500&access_token=${encodeURIComponent(token)}`;
      while (url) {
        const res = await http(url);
        for (const r of res.data || []) {
          if (!keep(id, r.campaign_name)) continue;
          const hour = Number(String(r.hourly_stats_aggregated_by_advertiser_time_zone || '').slice(0, 2));
          const v = { metric: 'ad_spend', date: r.date_start, hour, campaign: r.campaign_name || 'Campaign', value: Number(r.spend || 0), clicks: Number(r.inline_link_clicks || 0), impressions: Number(r.impressions || 0) };
          if (v.value || v.clicks || v.impressions) found.push(v);
        }
        url = res.paging && res.paging.next;
      }
      const usd = await fx.convertSpendToUsd({ metrics: found, currency: acct && acct.currency, from, to, http });
      const tz = (acct && acct.timezone_name) || null;
      if (tz) zones.add(tz);
      rows.push(...usd.metrics.map((m) => ({ date: m.date, hour: m.hour, campaign: m.campaign, time_zone: tz, spend: m.value, clicks: m.clicks, impressions: m.impressions })));
    } catch (e) { errors.push(`act_${id}: ${clean(e && e.message)}`); }
  }
  if (errors.length && !rows.length) throw new Error(errors.join('; ').slice(0, 300));
  return { rows, time_zone: [...zones][0] || null, errors };
}

// run: the GA4 connector's runReport helper (host filter included).
async function ga4({ run, from, to }) {
  const rows = [];
  let offset = 0, rep;
  do {
    rep = await run({ dateRanges: [{ startDate: from, endDate: to }], dimensions: [{ name: 'dateHour' }, { name: 'sessionManualCampaignName' }], metrics: [{ name: 'sessions' }], limit: 10000, offset });
    const page = rep.rows || [];
    for (const r of page) {
      const dh = String((r.dimensionValues[0] || {}).value || '');
      rows.push({ date: `${dh.slice(0, 4)}-${dh.slice(4, 6)}-${dh.slice(6, 8)}`, hour: Number(dh.slice(8, 10)), campaign: (r.dimensionValues[1] || {}).value || '(not set)', sessions: Number((r.metricValues[0] || {}).value || 0) });
    }
    if (!page.length) break;
    offset += page.length;
  } while (offset < Number(rep.rowCount || 0) && offset < 50000);
  return { rows, time_zone: (rep && rep.metadata && rep.metadata.timeZone) || null };
}

// PostHog accounts by hour: the people of ph_accounts (first account_created or $identify since `launch`), External and
// Unknown, tests left out, whose account falls in the last 7 days on the America/Bogota clock.
function posthogSql({ launch, from, to, accountType, firstTouchUtm, notTestUtm }) {
  const local = `toTimeZone(first_at, '${VIEW_TZ}')`;
  return `SELECT toString(toDate(${local})) AS d, toHour(${local}) AS h, campaign, count() AS n FROM (SELECT person_id,
      min(timestamp) AS first_at, argMin(${accountType}, tuple(timestamp, uuid)) AS account_type,
      any(${firstTouchUtm('utm_source')}) AS source, any(${firstTouchUtm('utm_medium')}) AS medium, any(${firstTouchUtm('utm_campaign')}) AS campaign
    FROM events WHERE event IN ('$identify', 'account_created') AND timestamp >= toDate('${launch}') AND timestamp < addDays(toDate('${to}'), 1)
      AND person.created_at >= toDate('${launch}') AND coalesce(toString(properties.qa_probe), '') NOT IN ('true', '1')
    GROUP BY person_id) WHERE account_type != 'Internal' AND ${notTestUtm} AND toDate(${local}) >= toDate('${from}')
    GROUP BY d, h, campaign ORDER BY d LIMIT 10000`;
}
const posthogRows = (results) => (results || []).map(([d, h, campaign, n]) => ({ date: String(d), hour: Number(h), campaign, accounts: Number(n) || 0 }));

// ---------- view

// Minutes the zone is ahead of UTC at that instant (America/Bogota: -300).
function offsetMinutes(tz, utcMs) {
  const p = new Intl.DateTimeFormat('en-US', { timeZone: tz, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' }).formatToParts(new Date(utcMs));
  const g = (t) => Number((p.find((x) => x.type === t) || {}).value);
  return (Date.UTC(g('year'), g('month') - 1, g('day'), g('hour'), g('minute')) - utcMs) / 60000;
}
// The UTC instant of a local day and hour in a zone (a zone the runtime does not know is read as America/Bogota).
function localToUtc(date, hour, tz) {
  const guess = Date.UTC(Number(date.slice(0, 4)), Number(date.slice(5, 7)) - 1, Number(date.slice(8, 10)), hour);
  let zone = tz || VIEW_TZ;
  try { offsetMinutes(zone, guess); } catch { zone = VIEW_TZ; }
  let t = guess - offsetMinutes(zone, guess) * 60000;
  const again = guess - offsetMinutes(zone, t) * 60000;
  if (again !== t) t = again;
  return t;
}
const bogotaDay = (ms) => new Date(ms + offsetMinutes(VIEW_TZ, ms) * 60000).toISOString().slice(0, 10);

function latest(snapshots, source) {
  return (snapshots || []).filter((s) => s && s.source === source && s.key === KEY && s.rows && s.rows[0])
    .sort((a, b) => String(b.pulled_at || '').localeCompare(String(a.pulled_at || '')))[0] || null;
}

const GAP = 6;        // hours without spend that make a start or a stop
const LOST = 3;       // hours in a row with paid clicks and no visits
// The moments of one campaign. horizon: the last slot each side can have read (the pull time of its table).
function moments(c, horizon, label) {
  const out = [];
  const zero = (arr, a, b) => arr.slice(Math.max(0, a), b).every((v) => !v);
  if (horizon.ads != null) {
    for (let i = GAP; i <= horizon.ads; i++) if (c.spend[i] > 0 && zero(c.spend, i - GAP, i)) out.push({ slot: i, kind: 'started', text: `Spend started at ${label(i)} after ${GAP}+ hours without spend.` });
    for (let i = 0; i + GAP <= horizon.ads; i++) if (c.spend[i] > 0 && zero(c.spend, i + 1, i + 1 + GAP)) out.push({ slot: i, kind: 'stopped', text: `Spend stopped after ${label(i)}: no spend in the next ${GAP} hours.` });
  }
  // Paid clicks with no visits: only for a campaign that did get visits in the week (a lead form never sends any).
  if (horizon.ga4 != null && c.sessions.some((v) => v > 0)) {
    let run = 0;
    for (let i = 0; i <= Math.min(horizon.ga4, horizon.ads == null ? horizon.ga4 : horizon.ads); i++) {
      if (c.clicks[i] > 0 && !c.sessions[i]) run++;
      else { if (run >= LOST) out.push({ slot: i - run, kind: 'lost', hours: run, text: `${run} hours from ${label(i - run)} with paid clicks and no visits.` }); run = 0; }
    }
    if (run >= LOST) { const i = Math.min(horizon.ga4, horizon.ads == null ? horizon.ga4 : horizon.ads) + 1; out.push({ slot: i - run, kind: 'lost', hours: run, open: true, text: `${run} hours from ${label(i - run)} with paid clicks and no visits (still the case at the last hour read).` }); }
  }
  return out.sort((a, b) => a.slot - b.slot);
}

// The hourly page: every campaign on one America/Bogota timeline of the last 7 days ending today (nowMs).
// links: campaign links (lib/campaignLinks.js) to put an ad campaign under its utm_campaign. program: '' or a campaign key.
function view({ snapshots = [], links = [], program = '', nowMs = Date.now() } = {}) {
  const today = bogotaDay(nowMs);
  const first = shiftDay(today, -(DAYS - 1));
  const start = localToUtc(first, 0, VIEW_TZ), N = DAYS * 24;
  const slotOf = (ms) => Math.floor((ms - start) / 3600e3);
  const labels = Array.from({ length: N }, (_, i) => {
    const ms = start + i * 3600e3, local = new Date(ms + offsetMinutes(VIEW_TZ, ms) * 60000).toISOString();
    return `${local.slice(0, 10)} ${local.slice(11, 13)}:00`;
  });
  const label = (i) => labels[Math.max(0, Math.min(N - 1, i))];
  const joinOf = campaignLinks.joinKey(links);
  const keyOf = (name) => String(name == null ? '' : name).trim().toLowerCase().slice(0, 60) || '(not set)';
  const camps = new Map();
  const camp = (k, name) => {
    if (!camps.has(k)) camps.set(k, { key: k, campaign: name, program: channels.campaignKey(name), platforms: new Set(), spend: Array(N).fill(0), clicks: Array(N).fill(0), impressions: Array(N).fill(0), sessions: Array(N).fill(0), accounts: Array(N).fill(0) });
    return camps.get(k);
  };
  const site = { sessions: Array(N).fill(0), accounts: Array(N).fill(0) };
  const sources = {};
  const horizon = {};
  for (const src of Object.keys(SOURCES)) {
    const s = latest(snapshots, src);
    const head = s ? s.rows[0] : null;
    sources[src] = { name: SOURCES[src], available: !!(head && head.available), time_zone: head ? head.time_zone || null : null, pulled_at: s ? s.pulled_at || null : null,
      stale: !!(head && head.stale), ...(head && head.stale_reason ? { stale_reason: head.stale_reason } : {}), ...(head && head.truncated ? { truncated: true } : {}) };
    if (!head || !head.available) continue;
    const pulled = s.pulled_at ? Date.parse(s.pulled_at) : null;
    // The hour in progress at the pull is incomplete, so the last whole hour is the one before it.
    const h = pulled ? Math.min(N - 1, slotOf(pulled) - 1) : N - 1;
    const side = src === 'ga4' ? 'ga4' : src === 'posthog' ? 'posthog' : 'ads';
    horizon[side] = horizon[side] == null ? h : Math.min(horizon[side], h);
    for (const r of s.rows.slice(1)) {
      if (!r || !DAY.test(String(r.date || ''))) continue;
      const isAd = side === 'ads';
      const name = isAd ? joinOf(r.campaign) : r.campaign;
      if (program && channels.campaignKey(name) !== program && channels.campaignKey(r.campaign) !== program) continue;
      const c = camp(keyOf(name), isAd ? name : String(r.campaign));
      if (isAd) c.platforms.add(src);
      for (let hr = 0; hr < 24; hr++) {
        const i = slotOf(localToUtc(r.date, hr, r.time_zone || head.time_zone));
        if (i < 0 || i >= N) continue;
        if (isAd) { c.spend[i] += Number((r.spend || [])[hr]) || 0; c.clicks[i] += Number((r.clicks || [])[hr]) || 0; c.impressions[i] += Number((r.impressions || [])[hr]) || 0; }
        if (side === 'ga4') { const v = Number((r.sessions || [])[hr]) || 0; c.sessions[i] += v; site.sessions[i] += v; }
        if (side === 'posthog') { const v = Number((r.accounts || [])[hr]) || 0; c.accounts[i] += v; site.accounts[i] += v; }
      }
    }
  }
  // GA4 shows an hour 2 to 4 hours late, so its hours read run to the last hour with any visit to the site; the hours
  // after it are not read yet rather than hours without visits. ga4_read: the last whole hour before the pull.
  if (horizon.ga4 != null) {
    let last = horizon.ga4;
    while (last >= 0 && !site.sessions[last]) last -= 1;
    horizon.ga4_read = horizon.ga4;
    if (last >= 0) horizon.ga4 = last;
  }
  const sum = (a) => a.reduce((n, v) => n + v, 0);
  const campaigns = [...camps.values()].map((c) => {
    const out = { ...c, platforms: [...c.platforms], spend: c.spend.map(round) };
    out.totals = { spend: round(sum(c.spend)), clicks: sum(c.clicks), impressions: sum(c.impressions), sessions: sum(c.sessions), accounts: sum(c.accounts) };
    out.moments = out.platforms.length ? moments(out, horizon, label) : [];
    return out;
  }).filter((c) => c.totals.spend || c.totals.sessions || c.totals.accounts)
    .sort((a, b) => b.totals.spend - a.totals.spend || b.totals.sessions - a.totals.sessions);
  return { time_zone: VIEW_TZ, from: first, to: today, labels, horizon, sources, site, campaigns, rules: { gap_hours: GAP, lost_hours: LOST },
    missing: ['LinkedIn Ads has no hourly report.', 'Reddit Ads is not read by hour yet.', 'TikTok Ads is not read by hour yet.'] };
}

module.exports = { KEY, DAYS, VIEW_TZ, windowOf, shiftDay, pack, keepStored, google, meta, ga4, posthogSql, posthogRows, offsetMinutes, localToUtc, bogotaDay, moments, view };
