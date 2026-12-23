'use strict';
// Campaign register and ad register (asked 2026-12-16, analyst list items 2 and 5): one row per campaign and one per ad
// of every ad platform, with what each is set to today.
//   - Google Ads: built from the configuration the connector already stores (ads_config, ads_config_ads,
//     ads_config_account).
//   - Meta, LinkedIn Ads, Reddit Ads: each connector stores campaign_register and ads_register snapshots in the shape
//     below (lib/connectors.js).
// Campaign row: { platform, id, campaign, account, status, delivery, objective, optimization, bid, start, end,
//   daily_budget, total_budget, currency, daily_budget_usd, total_budget_usd, countries[], excluded_countries[],
//   languages[], audience, placements[], ad_sets, created_at }
// Ad row: { platform, id, ad, ad_set, ad_set_id, campaign, campaign_id, status, delivery, url, title, text, image,
//   created_at } plus, from utmOf(), utm_source, utm_medium, utm_campaign, utm_content and content_from.
// diff() compares two registers of one platform: LinkedIn Ads and Reddit Ads have no change history the dashboard can
// read, so each sync stores what changed since the previous sync (who: unknown, when: between the two syncs).
const crypto = require('crypto');

const PLATFORMS = ['google_ads', 'meta', 'linkedin_ads', 'reddit_ads', 'tiktok_ads'];
const NAME = { google_ads: 'Google Ads', meta: 'Meta', linkedin_ads: 'LinkedIn Ads', reddit_ads: 'Reddit Ads', tiktok_ads: 'TikTok Ads' };
const norm = (v) => String(v == null ? '' : v).trim().toLowerCase();
const cut = (v, n = 300) => { const s = String(v == null ? '' : v).trim(); return s.length > n ? `${s.slice(0, n - 1)}…` : s; };
const money = (v) => (v == null || v === '' || !Number.isFinite(Number(v)) ? null : Math.round(Number(v) * 100) / 100);
const hash = (o) => crypto.createHash('sha1').update(JSON.stringify(o)).digest('hex').slice(0, 12);
const list = (v) => (Array.isArray(v) ? v.filter((x) => x != null && x !== '').map(String) : []);

// ---------- UTM tags of an ad's link
// The parameters of a URL, a query string or a URL suffix ('utm_source=x&utm_content=y'), keys in lower case.
function params(s) {
  const out = new Map();
  let q = String(s || '').trim();
  if (!q) return out;
  const at = q.indexOf('?');
  if (at >= 0) q = q.slice(at + 1);
  else if (/^[a-z][a-z0-9+.-]*:\/\//i.test(q)) return out;
  q = q.split('#')[0];
  for (const part of q.split('&')) {
    if (!part) continue;
    const i = part.indexOf('=');
    const k = (i < 0 ? part : part.slice(0, i)).trim().toLowerCase();
    let v = i < 0 ? '' : part.slice(i + 1);
    try { v = decodeURIComponent(v.replace(/\+/g, ' ')); } catch (e) { /* keep as written */ }
    if (k) out.set(k, v.trim());
  }
  return out;
}
// Dynamic values the platforms fill when the ad serves: Meta {{ad.name}}, Google {creative} and the like.
const DYNAMIC = [
  [/\{\{\s*ad\.name\s*\}\}/gi, 'ad'], [/\{\{\s*ad\.id\s*\}\}/gi, 'id'], [/\{\{\s*adset\.name\s*\}\}/gi, 'ad_set'],
  [/\{\{\s*adset\.id\s*\}\}/gi, 'ad_set_id'], [/\{\{\s*campaign\.name\s*\}\}/gi, 'campaign'], [/\{\{\s*campaign\.id\s*\}\}/gi, 'campaign_id'],
  [/\{creative\}/gi, 'id'], [/\{adgroupid\}/gi, 'ad_set_id'], [/\{campaignid\}/gi, 'campaign_id'],
];
const UNKNOWN_DYNAMIC = /\{\{[^}]*\}\}|\{[a-z_]+\}/i;
function fill(v, ad) {
  let s = String(v || '');
  for (const [re, field] of DYNAMIC) s = s.replace(re, () => String(ad[field] == null ? '' : ad[field]));
  return s;
}
// The UTM tags an ad sends, from its link pieces in order of precedence (the first that sets a tag wins: the most
// specific URL suffix before the link itself). content_from says where utm_content came from: 'link' (written in the
// link), 'ad name' (Meta's {{ad.name}} and the like, filled with the ad's own name), 'dynamic' (a value the platform
// fills and the dashboard cannot know, like {{site_source_name}}), or null when the link has none.
function utmOf(ad, pieces) {
  const out = { utm_source: null, utm_medium: null, utm_campaign: null, utm_content: null, content_from: null };
  for (const p of pieces || []) {
    const m = params(p);
    for (const k of ['utm_source', 'utm_medium', 'utm_campaign', 'utm_content']) {
      if (out[k] != null || !m.has(k) || m.get(k) === '') continue;
      const raw = m.get(k), val = fill(raw, ad);
      out[k] = UNKNOWN_DYNAMIC.test(val) ? null : cut(val, 200) || null;
      if (k === 'utm_content') out.content_from = UNKNOWN_DYNAMIC.test(val) ? 'dynamic' : raw !== val ? 'ad name' : 'link';
    }
  }
  return out;
}

// ---------- Google Ads, from the configuration snapshots
const GOOGLE_STATUS = { ENABLED: 'Active', PAUSED: 'Paused', REMOVED: 'Removed' };
const words = (s) => String(s || '').toLowerCase().replace(/_/g, ' ').replace(/^\w/, (c) => c.toUpperCase());
function google(snapshots) {
  const latest = (key) => (snapshots || []).filter((s) => s && s.source === 'google_ads' && s.key === key)
    .sort((a, b) => String(b.pulled_at || b.to || '').localeCompare(String(a.pulled_at || a.to || '')))[0];
  const camps = ((latest('ads_config') || {}).rows || []).filter((r) => r && r.campaign);
  const adRows = ((latest('ads_config_ads') || {}).rows || []).filter((r) => r && (r.ad_id || r.ad_name));
  const acct = ((latest('ads_config_account') || {}).rows || [])[0] || {};
  const campById = new Map(camps.map((c) => [String(c.campaign_id), c]));
  const campaigns = camps.map((c) => ({
    platform: 'google_ads', id: String(c.campaign_id || ''), campaign: c.campaign, account: acct.customer_id ? String(acct.customer_id) : null,
    status: GOOGLE_STATUS[c.status] || words(c.status), delivery: c.primary_status ? words(c.primary_status) : c.serving_status ? words(c.serving_status) : null,
    objective: [words(c.channel), c.channel_sub_type && c.channel_sub_type !== 'UNSPECIFIED' ? words(c.channel_sub_type) : ''].filter(Boolean).join(' · ') || null,
    optimization: null, bid: c.bidding ? words(c.bidding) : null, start: c.start || null, end: c.end || null,
    daily_budget: c.budget_period === 'DAILY' || (c.budget != null && !c.budget_period) ? money(c.budget) : null, total_budget: money(c.budget_total),
    currency: c.currency || null, daily_budget_usd: c.budget_period === 'DAILY' || (c.budget != null && !c.budget_period) ? money(c.budget_usd) : null, total_budget_usd: money(c.budget_total_usd),
    countries: list(c.countries), excluded_countries: list(c.excluded_countries), languages: list(c.languages), audience: null, placements: [],
    ad_sets: null, created_at: null,
  }));
  const ads = adRows.map((a) => {
    const c = campById.get(String(a.campaign_id)) || {};
    const ad = { platform: 'google_ads', id: String(a.ad_id || ''), ad: a.ad_name || (a.headlines && a.headlines[0]) || `Ad ${a.ad_id}`, ad_set: a.ad_group || null, ad_set_id: null,
      campaign: a.campaign || c.campaign || null, campaign_id: a.campaign_id ? String(a.campaign_id) : null,
      status: GOOGLE_STATUS[a.status] || words(a.status), delivery: a.approval ? words(a.approval) : null, url: (a.final_urls || [])[0] || null,
      title: cut((a.headlines || []).slice(0, 3).join(' | '), 200) || null, text: cut((a.descriptions || [])[0] || '', 300) || null,
      image: ((a.images || [])[0] || (a.square_images || [])[0] || {}).url || null, created_at: null };
    return { ...ad, ...utmOf(ad, [a.final_url_suffix, a.ad_group_final_url_suffix, c.final_url_suffix, acct.final_url_suffix, ad.url]) };
  });
  return { campaigns, ads };
}

// The latest campaign_register and ads_register rows of one platform (Meta, LinkedIn Ads, Reddit Ads).
function stored(snapshots, platform, key) {
  const s = (snapshots || []).filter((x) => x && x.source === platform && x.key === key)
    .sort((a, b) => String(b.pulled_at || b.to || '').localeCompare(String(a.pulled_at || a.to || '')))[0];
  return s ? { rows: (s.rows || []).filter((r) => r && r.id != null && r.ok !== false), at: s.pulled_at || null } : { rows: [], at: null };
}
// Every platform's campaigns and ads, with when each register was read.
function registers(snapshots) {
  const g = google(snapshots);
  const out = { campaigns: [...g.campaigns], ads: [...g.ads], read: {} };
  const gs = (snapshots || []).find((s) => s && s.source === 'google_ads' && s.key === 'ads_config');
  out.read.google_ads = gs ? gs.pulled_at || null : null;
  for (const p of ['meta', 'linkedin_ads', 'reddit_ads', 'tiktok_ads']) {
    const c = stored(snapshots, p, 'campaign_register'), a = stored(snapshots, p, 'ads_register');
    out.campaigns.push(...c.rows.map((r) => ({ ...r, platform: p })));
    out.ads.push(...a.rows.map((r) => ({ ...r, platform: p })));
    out.read[p] = c.at || a.at;
  }
  return out;
}

// ---------- The Campaign register page: the registers plus spend, ads and links from the stored facts.
// metrics: store.list('metric') rows (raw sources). changes: store.list('adchange') rows. links: campaign links.
function campaignView({ snapshots = [], metrics = [], changes = [], links = [] } = {}) {
  const { campaigns, ads, read } = registers(snapshots);
  const platformOf = (source) => PLATFORMS.find((p) => source === p || String(source || '').startsWith(`${p}_`)) || null;
  const spend = new Map();
  for (const r of metrics) {
    if (!r || r.dim !== 'campaign' || r.metric !== 'ad_spend') continue;
    const p = platformOf(r.source);
    if (!p) continue;
    const k = `${p}|${norm(r.dim_value)}`;
    const s = spend.get(k) || { spend: 0, first: '', last: '' };
    const v = Number(r.value) || 0;
    s.spend += v;
    if (v > 0 && (!s.first || r.date < s.first)) s.first = r.date;
    if (v > 0 && r.date > s.last) s.last = r.date;
    spend.set(k, s);
  }
  // Who created a campaign, from the change log (Google Ads and Meta keep 30 days; older campaigns have none).
  const created = new Map();
  for (const ch of changes) {
    if (!ch || !ch.who || ch.object_type !== 'Campaign' || !/^creat/i.test(String(ch.action || ''))) continue;
    const k = `${ch.platform}|${norm(ch.object)}`;
    if (!created.has(k) || ch.at < created.get(k).at) created.set(k, { who: ch.who, at: ch.at });
  }
  const linkOf = new Map((links || []).filter((l) => l && l.campaign && l.utm_campaign).map((l) => [norm(l.campaign), l.utm_campaign]));
  const adsBy = new Map();
  for (const a of ads) {
    const k = `${a.platform}|${a.campaign_id || ''}|${norm(a.campaign)}`;
    (adsBy.get(k) || adsBy.set(k, []).get(k)).push(a);
  }
  const rows = campaigns.map((c) => {
    const mine = adsBy.get(`${c.platform}|${c.id || ''}|${norm(c.campaign)}`) || [];
    const s = spend.get(`${c.platform}|${norm(c.campaign)}`) || { spend: 0, first: '', last: '' };
    const cr = created.get(`${c.platform}|${norm(c.campaign)}`);
    const pages = [...new Set(mine.map((a) => { try { const u = new URL(a.url); return `${u.host}${u.pathname.replace(/\/$/, '')}`; } catch (e) { return null; } }).filter(Boolean))];
    const tags = [...new Set(mine.map((a) => a.utm_campaign).filter(Boolean))];
    return {
      ...c, platform_name: NAME[c.platform] || c.platform,
      ads: mine.length, ads_active: mine.filter((a) => /^(active|enabled)$/i.test(String(a.status || ''))).length,
      landing_pages: pages.slice(0, 6), utm_campaigns: tags.slice(0, 6), utm_link: linkOf.get(norm(c.campaign)) || null,
      spend_usd: Math.round(s.spend * 100) / 100, first_day: s.first || null, last_day: s.last || null,
      created_by: cr ? cr.who : null, created_logged: cr ? cr.at : null,
    };
  });
  rows.sort((a, b) => (a.status === 'Active' ? 0 : 1) - (b.status === 'Active' ? 0 : 1) || String(b.last_day || '').localeCompare(String(a.last_day || '')) || b.spend_usd - a.spend_usd);
  return { rows, read };
}

// ---------- Changes found by comparing two registers of one platform (LinkedIn Ads, Reddit Ads).
const CAMPAIGN_FIELDS = [['status', 'Status'], ['delivery', 'Delivery'], ['objective', 'Objective'], ['optimization', 'Optimization'], ['bid', 'Bid'],
  ['start', 'Start'], ['end', 'End'], ['daily_budget', 'Daily budget'], ['total_budget', 'Total budget'], ['countries', 'Countries'], ['languages', 'Languages'], ['audience', 'Audience']];
const AD_FIELDS = [['status', 'Status'], ['delivery', 'Delivery'], ['url', 'Link'], ['title', 'Headline'], ['text', 'Text'], ['ad_set', 'Ad set']];
const show = (v) => (Array.isArray(v) ? v.join(', ') : v == null ? '' : String(v));
// prev/next: { campaigns: rows, ads: rows } of one platform; prevAt/at: ISO times of the two syncs.
function diff(platform, prev, next, { prevAt, at, account = null } = {}) {
  if (!prev || !next || !prevAt) return [];
  const out = [];
  const between = `Changed between the syncs of ${prevAt.slice(0, 16).replace('T', ' ')} and ${String(at).slice(0, 16).replace('T', ' ')} UTC`;
  const one = (type, fields, before, after) => {
    const p = new Map((before || []).map((r) => [String(r.id), r])), n = new Map((after || []).map((r) => [String(r.id), r]));
    if (!p.size) return;
    for (const [id, r] of n) {
      const o = p.get(id);
      const name = type === 'Campaign' ? r.campaign : r.ad;
      const base = { platform, at, account, who: '', via: 'Found by comparing two syncs', detected: true, object_type: type, object: cut(name, 120),
        campaign: type === 'Campaign' ? null : r.campaign || null, ad_group: type === 'Campaign' ? null : r.ad_set || null, more: 0, detail: between };
      if (!o) { out.push({ ...base, id: `${at}|${hash([platform, type, id, 'added', at])}`, action: 'Added', changes: [] }); continue; }
      const changes = fields.map(([f, label]) => ({ field: label, from: cut(show(o[f]), 160), to: cut(show(r[f]), 160) })).filter((c) => c.from !== c.to);
      if (changes.length) out.push({ ...base, id: `${at}|${hash([platform, type, id, changes, prevAt])}`, action: 'Changed', changes });
    }
    for (const [id, o] of p) {
      if (n.has(id)) continue;
      const name = type === 'Campaign' ? o.campaign : o.ad;
      out.push({ platform, at, account, who: '', via: 'Found by comparing two syncs', detected: true, object_type: type, object: cut(name, 120),
        campaign: type === 'Campaign' ? null : o.campaign || null, ad_group: type === 'Campaign' ? null : o.ad_set || null, more: 0, detail: between,
        id: `${at}|${hash([platform, type, id, 'gone', at])}`, action: 'No longer listed', changes: [] });
    }
  };
  one('Campaign', CAMPAIGN_FIELDS, prev.campaigns, next.campaigns);
  one('Ad', AD_FIELDS, prev.ads, next.ads);
  return out;
}

module.exports = { PLATFORMS, NAME, params, utmOf, google, registers, campaignView, diff, money, cut };
