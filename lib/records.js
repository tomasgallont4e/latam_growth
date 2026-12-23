'use strict';
// Records people keep by hand (asked 2026-12-16, analyst list group C), because no ad platform or tool holds them:
//   - change_reason (item 1): why a change of the Change log was made, one per change id.
//   - campaign_meta (item 2): owner and business goal of an ad campaign, one per platform and campaign name.
//   - budget_plan (item 9): planned budget of a channel or a campaign for some dates, compared with the stored spend by
//     week or month (planVsSpend).
//   - mkt_record (items 10 and 11): marketing work outside the ad accounts (posts, groups, events, hackathons, e-mails,
//     partners) and every marketing cost that is not ad spend (prizes, agencies, freelancers, tools, content). One list,
//     so a cost is entered once; marketingCosts() adds the ad spend.
//   - landing_change (item 12): what changed on a landing page and when, with the sign-up rate of the days before and
//     after it (landingHistory, from the GA4 sessions by entry page and the GA4 sign-up steps on the landing).
// Every record keeps who saved it (the signed-in e-mail) and when.
const channels = require('../public/js/channels');
const { campaignOfRow } = require('./latamScope');

const KIND = { reason: 'change_reason', meta: 'campaign_meta', plan: 'budget_plan', mkt: 'mkt_record', landing: 'landing_change' };
const PLATFORMS = { google_ads: 'Google Ads', meta: 'Meta', linkedin_ads: 'LinkedIn Ads', reddit_ads: 'Reddit Ads', tiktok_ads: 'TikTok Ads' };
const SECTIONS = [['all', 'All programs'], ...channels.CAMPAIGNS.map((c) => [c.key, c.name])];
// Marketing work outside the ad accounts (item 10) and costs that are not ad spend (item 11).
const MKT_TYPES = [
  ['x_post', 'X post', 'activity'], ['medium', 'Medium article', 'activity'], ['saashub', 'SaaSHub or directory listing', 'activity'],
  ['community', 'Community post (Reddit, forum)', 'activity'], ['facebook_group', 'Facebook group post', 'activity'],
  ['linkedin_post', 'LinkedIn post', 'activity'], ['event', 'Event', 'activity'], ['hackathon', 'Hackathon', 'activity'],
  ['email', 'E-mail send', 'activity'], ['partner', 'Partner', 'activity'], ['other_activity', 'Other activity', 'activity'],
  ['prize', 'Prize', 'cost'], ['agency', 'Agency', 'cost'], ['freelancer', 'Freelancer', 'cost'], ['tool', 'Tool or software', 'cost'],
  ['content', 'Content production', 'cost'], ['other_cost', 'Other cost', 'cost'],
];
const DAY = /^\d{4}-\d{2}-\d{2}$/;
const norm = (v) => String(v == null ? '' : v).trim().toLowerCase();
const text = (v, n) => String(v == null ? '' : v).replace(/\s+/g, ' ').trim().slice(0, n);
const usd = (v) => { if (v == null || v === '') return null; const n = Number(String(v).replace(/[$,\s]/g, '')); return Number.isFinite(n) && n >= 0 && n < 1e8 ? Math.round(n * 100) / 100 : NaN; };
const round = (v) => Math.round(v * 100) / 100;
const addDays = (d, n) => new Date(Date.parse(`${d}T00:00:00Z`) + n * 864e5).toISOString().slice(0, 10);
const daysBetween = (a, b) => Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 864e5) + 1;
const okLink = (v) => { const s = text(v, 500); if (!s) return ''; return /^https?:\/\/[^\s]+$/i.test(s) ? s : null; };
// A landing page as a path: '/es/start' from 'https://go.think4ever.com/es/start/?x=1', 'go.think4ever.com/es/start' or 'es/start'.
function pagePath(v) {
  let s = String(v == null ? '' : v).trim();
  if (!s) return '';
  s = s.replace(/^https?:\/\//i, '').replace(/[?#].*$/, '');
  if (/^[a-z0-9-]+(\.[a-z0-9-]+)+(\/|$)/i.test(s)) s = s.slice(s.indexOf('/') === -1 ? s.length : s.indexOf('/'));
  if (!s.startsWith('/')) s = `/${s}`;
  s = s.replace(/\/{2,}/g, '/');
  return s.length > 1 ? s.replace(/\/$/, '').toLowerCase() : '/';
}
const newId = (prefix) => `${prefix}-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;

// ---------- Validation. Each returns { error } or { key, row } (row without by/at, which the server adds).
function parseReason(b = {}) {
  const id = text(b.id, 250);
  if (!id) return { error: 'id of the change is required' };
  return { key: id, row: { id, reason: text(b.reason, 500) } };
}
const metaKey = (platform, campaign) => `${platform}|${norm(campaign)}`.slice(0, 250);
function parseMeta(b = {}) {
  const platform = String(b.platform || ''), campaign = text(b.campaign, 240);
  if (!PLATFORMS[platform]) return { error: 'platform must be google_ads, meta, linkedin_ads, reddit_ads or tiktok_ads' };
  if (!campaign) return { error: 'campaign is required' };
  return { key: metaKey(platform, campaign), row: { platform, campaign, owner: text(b.owner, 120), goal: text(b.goal, 300) } };
}
function parsePlan(b = {}, id) {
  const platform = String(b.platform || ''), section = String(b.section || 'all');
  if (!PLATFORMS[platform]) return { error: 'channel must be Google Ads, Meta, LinkedIn Ads, Reddit Ads or TikTok Ads' };
  if (!SECTIONS.some(([k]) => k === section)) return { error: 'program is not known' };
  if (!DAY.test(b.from || '') || !DAY.test(b.to || '') || b.from > b.to) return { error: 'from and to are required dates, from not after to' };
  if (daysBetween(b.from, b.to) > 400) return { error: 'a plan line covers 400 days at most' };
  const amount = usd(b.amount_usd);
  if (amount == null || Number.isNaN(amount) || amount <= 0) return { error: 'planned amount in US dollars is required' };
  const key = id || newId('plan');
  return { key, row: { id: key, platform, section, campaign: text(b.campaign, 240), from: b.from, to: b.to, amount_usd: amount, owner: text(b.owner, 120), note: text(b.note, 300) } };
}
function parseMkt(b = {}, id) {
  const type = MKT_TYPES.find((t) => t[0] === b.type);
  if (!type) return { error: 'type is not known' };
  if (!DAY.test(b.date || '')) return { error: 'date is required' };
  if (b.end && (!DAY.test(b.end) || b.end < b.date)) return { error: 'end must be a date on or after the date' };
  const title = text(b.title, 200);
  if (!title) return { error: 'what was done is required' };
  const link = okLink(b.link);
  if (link === null) return { error: 'link must start with http:// or https://' };
  const cost = usd(b.cost_usd);
  if (Number.isNaN(cost)) return { error: 'cost must be a number of US dollars' };
  if (type[2] === 'cost' && !(cost > 0)) return { error: 'a cost needs its amount in US dollars' };
  const section = SECTIONS.some(([k]) => k === b.section) ? b.section : 'all';
  const key = id || newId('mkt');
  return { key, row: { id: key, type: type[0], date: b.date, end: b.end || '', title, link, owner: text(b.owner, 120), audience: text(b.audience, 200), section, cost_usd: cost, result: text(b.result, 300) } };
}
function parseLanding(b = {}, id) {
  if (!DAY.test(b.date || '')) return { error: 'date is required' };
  const page = pagePath(b.page);
  if (!page || page.length > 200) return { error: 'landing page is required (for example /es/start)' };
  const change = text(b.change, 400);
  if (!change) return { error: 'what changed is required' };
  const link = okLink(b.link);
  if (link === null) return { error: 'link must start with http:// or https://' };
  const key = id || newId('landing');
  return { key, row: { id: key, date: b.date, page, change, person: text(b.person, 120), link } };
}
const PARSE = { plan: parsePlan, mkt: parseMkt, landing: parseLanding };

// ---------- Merges for pages that already exist.
// Change log rows (lib/changeLog.js between) with their reason.
function withReasons(view, reasons) {
  const by = new Map((reasons || []).filter((r) => r && r.id && r.reason).map((r) => [r.id, r]));
  return { ...view, changes: (view.changes || []).map((c) => { const r = by.get(c.id); return r ? { ...c, reason: r.reason, reason_by: r.by || '', reason_at: r.at || '' } : c; }) };
}
// Campaign register rows (lib/adRegister.js campaignView) with owner and goal.
function withMeta(view, metas) {
  const by = new Map((metas || []).filter((m) => m && m.platform && m.campaign).map((m) => [metaKey(m.platform, m.campaign), m]));
  return { ...view, rows: (view.rows || []).map((r) => { const m = by.get(metaKey(r.platform, r.campaign)); return m ? { ...r, owner: m.owner || '', goal: m.goal || '', meta_by: m.by || '', meta_at: m.at || '' } : r; }) };
}

// ---------- Plan next to spend (item 9).
// Stored ad spend rows (metric ad_spend, dim campaign, US dollars, raw sources) as { platform, section, campaign, date, v }.
function spendRows(metrics) {
  const out = [];
  for (const r of metrics || []) {
    if (!r || r.metric !== 'ad_spend' || r.dim !== 'campaign') continue;
    const platform = Object.keys(PLATFORMS).find((p) => r.source === p || String(r.source || '').startsWith(`${p}_`));
    const v = Number(r.value) || 0;
    if (!platform || !v || !DAY.test(r.date || '')) continue;
    out.push({ platform, section: campaignOfRow({ ...r, source: platform }) || 'latam', campaign: String(r.dim_value || ''), date: r.date, v });
  }
  return out;
}
// A plan line's campaign: empty = every campaign of the channel (and program), 'name' = that campaign, 'prefix*' = every
// campaign whose name starts with prefix.
function matches(line, s) {
  if (s.platform !== line.platform) return false;
  if (line.section && line.section !== 'all' && s.section !== line.section) return false;
  const c = norm(line.campaign);
  if (!c) return true;
  return c.endsWith('*') ? norm(s.campaign).startsWith(c.slice(0, -1)) : norm(s.campaign) === c;
}
const monday = (d) => { const w = new Date(`${d}T00:00:00Z`).getUTCDay(); return addDays(d, -((w + 6) % 7)); };
const monthEnd = (m) => { const [y, mo] = m.split('-').map(Number); return new Date(Date.UTC(y, mo, 0)).toISOString().slice(0, 10); };
function buckets(from, to, grain) {
  const out = [];
  let start = grain === 'week' ? monday(from) : `${from.slice(0, 7)}-01`;
  while (start <= to) {
    const end = grain === 'week' ? addDays(start, 6) : monthEnd(start.slice(0, 7));
    out.push({ key: grain === 'week' ? `W${start}` : start.slice(0, 7), start, end, from: start < from ? from : start, to: end > to ? to : end });
    start = addDays(end, 1);
  }
  return out;
}
const overlap = (a1, a2, b1, b2) => { const s = a1 > b1 ? a1 : b1, e = a2 < b2 ? a2 : b2; return s > e ? 0 : daysBetween(s, e); };
function planVsSpend({ plans = [], metrics = [], from, to, grain = 'month' } = {}) {
  const spend = spendRows(metrics);
  const bs = buckets(from, to, grain === 'week' ? 'week' : 'month');
  const lastSpend = {};
  for (const s of spend) if (!lastSpend[s.platform] || s.date > lastSpend[s.platform]) lastSpend[s.platform] = s.date;
  const lines = (plans || []).filter((p) => p && p.id && PLATFORMS[p.platform]).map((p) => {
    const days = daysBetween(p.from, p.to), perDay = p.amount_usd / days;
    // Spend of the line's channel, program and campaign on the days of the line and of the dates picked.
    const mine = spend.filter((s) => s.date >= from && s.date <= to && s.date >= p.from && s.date <= p.to && matches(p, s));
    const rows = bs.map((b) => {
      const planned = perDay * overlap(p.from, p.to, b.from, b.to);
      const spent = mine.filter((s) => s.date >= b.from && s.date <= b.to).reduce((n, s) => n + s.v, 0);
      return { key: b.key, start: b.start, end: b.end, from: b.from, to: b.to, planned: round(planned), spend: round(spent), diff: round(spent - planned), used: planned > 0 ? spent / planned : null };
    }).filter((r) => r.planned > 0 || r.spend > 0);
    const planned = rows.reduce((n, r) => n + r.planned, 0), spent = rows.reduce((n, r) => n + r.spend, 0);
    const campaigns = [...new Set(mine.map((s) => s.campaign))].sort();
    return { ...p, platform_name: PLATFORMS[p.platform], days, per_day: round(perDay), planned: round(planned), spend: round(spent), diff: round(spent - planned), used: planned > 0 ? spent / planned : null,
      campaigns: campaigns.slice(0, 12), campaigns_more: Math.max(0, campaigns.length - 12), buckets: rows };
  }).sort((a, b) => a.platform.localeCompare(b.platform) || (a.campaign ? 1 : 0) - (b.campaign ? 1 : 0) || a.from.localeCompare(b.from));
  // Spend in the dates that no plan line covers (its channel, program and campaign, on that day).
  const open = new Map();
  for (const s of spend) {
    if (s.date < from || s.date > to) continue;
    if ((plans || []).some((p) => p && PLATFORMS[p.platform] && s.date >= p.from && s.date <= p.to && matches(p, s))) continue;
    const k = `${s.platform}|${s.section}|${s.campaign}`;
    const o = open.get(k) || { platform: s.platform, platform_name: PLATFORMS[s.platform], section: s.section, campaign: s.campaign, spend: 0, first: s.date, last: s.date };
    o.spend += s.v; if (s.date < o.first) o.first = s.date; if (s.date > o.last) o.last = s.date;
    open.set(k, o);
  }
  const unplanned = [...open.values()].map((o) => ({ ...o, spend: round(o.spend) })).filter((o) => o.spend >= 0.01).sort((a, b) => b.spend - a.spend);
  return { from, to, grain: grain === 'week' ? 'week' : 'month', buckets: bs, lines, unplanned, unplanned_total: round(unplanned.reduce((n, o) => n + o.spend, 0)), last_spend: lastSpend };
}

// ---------- All marketing costs (item 11): ad spend by channel plus the costs of mkt_record, by month.
function marketingCosts({ records = [], metrics = [], from, to } = {}) {
  const months = buckets(from, to, 'month');
  const spend = spendRows(metrics).filter((s) => s.date >= from && s.date <= to);
  const typeOf = new Map(MKT_TYPES.map((t) => [t[0], t]));
  const rows = months.map((m) => {
    const ads = {};
    for (const s of spend) if (s.date >= m.from && s.date <= m.to) ads[s.platform] = (ads[s.platform] || 0) + s.v;
    const other = {};
    for (const r of records) {
      if (!r || !(r.cost_usd > 0) || r.date < m.from || r.date > m.to) continue;
      other[r.type] = (other[r.type] || 0) + r.cost_usd;
    }
    const adTotal = Object.values(ads).reduce((n, v) => n + v, 0), otherTotal = Object.values(other).reduce((n, v) => n + v, 0);
    return { month: m.key, from: m.from, to: m.to,
      ads: Object.fromEntries(Object.entries(ads).map(([k, v]) => [k, round(v)])), ad_total: round(adTotal),
      other: Object.entries(other).map(([k, v]) => ({ type: k, name: (typeOf.get(k) || [k, k])[1], usd: round(v) })).sort((a, b) => b.usd - a.usd), other_total: round(otherTotal),
      total: round(adTotal + otherTotal) };
  });
  return { from, to, months: rows, ad_total: round(rows.reduce((n, r) => n + r.ad_total, 0)), other_total: round(rows.reduce((n, r) => n + r.other_total, 0)), total: round(rows.reduce((n, r) => n + r.total, 0)) };
}

// ---------- Landing page history (item 12): sessions and sign-up steps on the page in the days before and after.
// GA4 rows of a snapshot and its numbered parts (utm_attribution, utm_attribution_2..N; inapp_signup, inapp_signup_2..N).
function parts(snapshots, key) {
  const main = (snapshots || []).filter((s) => s && s.source === 'ga4' && s.key === key).sort((a, b) => String(b.pulled_at || b._at || '').localeCompare(String(a.pulled_at || a._at || '')))[0];
  if (!main) return { rows: [], from: null, to: null };
  const more = (snapshots || []).filter((s) => s && s.source === 'ga4' && new RegExp(`^${key}_\\d+$`).test(s.key) && s.from === main.from && s.to === main.to);
  return { rows: [main, ...more].flatMap((s) => s.rows || []), from: main.from || null, to: main.to || null };
}
const TRY = { google_clicked: 'tries', signup_submitted: 'tries', auth_completed: 'confirmed' };
function landingHistory({ changes = [], snapshots = [], days = 7, today } = {}) {
  const n = Math.min(28, Math.max(3, Number(days) || 7));
  const visits = parts(snapshots, 'utm_attribution'), steps = parts(snapshots, 'inapp_signup');
  const pair = (s, c) => `${norm(s)}|${norm(c)}`;
  const testPairs = new Set(), sessions = new Map(), tries = new Map();
  for (const r of visits.rows) {
    if (!r || !r.date) continue;
    if (channels.isTest({ source: r.source, medium: r.medium, campaign: r.campaign })) { testPairs.add(pair(r.source, r.campaign)); continue; }
    const k = `${pagePath(r.landing_page)}|${r.date}`;
    sessions.set(k, (sessions.get(k) || 0) + (Number(r.sessions) || 0));
  }
  // Rows synced before 2026-12-07 have no entry page: the steps of a page are known only from the first row that has one.
  let stepsFrom = null;
  for (const r of steps.rows) {
    if (!r || !r.date || r.landing == null) continue;
    if (!stepsFrom || r.date < stepsFrom) stepsFrom = r.date;
    if (!TRY[r.event] || testPairs.has(pair(r.source, r.campaign))) continue;
    const k = `${pagePath(r.landing)}|${r.date}`;
    const t = tries.get(k) || { tries: 0, confirmed: 0 };
    t[TRY[r.event]] += Number(r.users) || 0;
    tries.set(k, t);
  }
  const dataTo = [visits.to, steps.to].filter(Boolean).sort()[0] || today || null;
  const sessionsFrom = visits.from;
  const window = (page, a, b) => {
    const w = { from: a, to: b, days: 0, sessions: 0, tries: 0, confirmed: 0, steps_known: true };
    if (!dataTo || a > dataTo) return { ...w, days: 0, rate: null, confirm_rate: null };
    const end = b > dataTo ? dataTo : b;
    for (let d = a; d <= end; d = addDays(d, 1)) {
      w.days += 1;
      w.sessions += sessions.get(`${page}|${d}`) || 0;
      const t = tries.get(`${page}|${d}`);
      if (t) { w.tries += t.tries; w.confirmed += t.confirmed; }
    }
    w.to = end;
    if (!stepsFrom || a < stepsFrom) w.steps_known = false;
    if (sessionsFrom && a < sessionsFrom) w.sessions_partial = true;
    return { ...w, rate: w.sessions && w.steps_known ? w.tries / w.sessions : null, confirm_rate: w.sessions && w.steps_known ? w.confirmed / w.sessions : null };
  };
  const rows = (changes || []).filter((c) => c && c.date && c.page).map((c) => {
    const before = window(c.page, addDays(c.date, -n), addDays(c.date, -1));
    const after = window(c.page, addDays(c.date, 1), addDays(c.date, n));
    return { ...c, before, after, diff: before.rate != null && after.rate != null && after.days ? after.rate - before.rate : null };
  }).sort((a, b) => b.date.localeCompare(a.date) || String(b.at || '').localeCompare(String(a.at || '')));
  const pages = [...new Set([...sessions.keys()].map((k) => k.split('|')[0]))].filter((p) => p && p !== '/(not set)');
  return { days: n, data_to: dataTo, sessions_from: sessionsFrom, steps_from: stepsFrom, rows, pages: pages.sort() };
}

module.exports = { KIND, PLATFORMS, SECTIONS, MKT_TYPES, PARSE, pagePath, metaKey, parseReason, parseMeta, parsePlan, parseMkt, parseLanding,
  withReasons, withMeta, spendRows, planVsSpend, marketingCosts, landingHistory };
