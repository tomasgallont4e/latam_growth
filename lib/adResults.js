'use strict';
// Results per ad (asked 2026-12-16, analyst list item 5: "spend is stored only per campaign, so the cost of one sign-up
// from a single ad is unknown"). Joins two sides:
//   - the ad platforms' daily facts per ad (kind adday, lib/ingest.js): spend in US dollars, impressions, clicks;
//   - the site's facts by UTM tags: GA4 landing sessions (executive_landing_utm) and PostHog people by first-touch
//     source|medium|campaign|content (ph_signup_starts_utm, ph_accounts_utm, ph_builders_utm, ph_projects_utm,
//     ph_activated_utm).
// An ad meets its visits and accounts through utm_campaign + utm_content: the tags its link sends (lib/adRegister.js
// utmOf: written in the link, or the ad's own name when the link uses {{ad.name}}). Without tags in its link, utm_campaign
// is the campaign's link or name (lib/campaignLinks.js) and utm_content the ad's name on Meta and Reddit, whose links
// use the ad name; on Google Ads and LinkedIn Ads such an ad has no join. Several ads with the same tags (one ad name
// in several ad sets) are one row: the site cannot tell them apart, so their visits and accounts are read together.
// The PostHog parts are trimmed to 29 characters (lib/connectors.js accountUtmKey), so both sides compare on that.
const campaignLinks = require('./campaignLinks');
const adRegister = require('./adRegister');

const KIND = 'adday';
const BLANK = new Set(['', '(not set)', 'not set', '(not provided)', 'null', 'undefined']);
const key29 = (v) => String(v == null ? '' : v).trim().toLowerCase().replace(/\|/g, '/').slice(0, 29);
const blank = (v) => BLANK.has(String(v == null ? '' : v).trim().toLowerCase());
const round = (v) => Math.round((Number(v) || 0) * 100) / 100;
const SITE = [
  ['ph_signup_starts_utm', 'signups'], ['ph_accounts_utm', 'accounts'], ['ph_builders_utm', 'verified'],
  ['ph_projects_utm', 'projects'], ['ph_activated_utm', 'activated'],
];
const SITE_FIELDS = ['sessions', ...SITE.map(([, f]) => f)];
const NAME_FALLBACK = new Set(['meta', 'reddit_ads', 'tiktok_ads']);

// The latest chunked GA4 landing table (head executive_landing_utm, parts _1.._N of the same window).
function landingRows(snapshots) {
  const mine = (snapshots || []).filter((s) => s && s.source === 'ga4');
  const head = mine.filter((s) => s.key === 'executive_landing_utm').sort((a, b) => String(b.pulled_at || '').localeCompare(String(a.pulled_at || '')))[0];
  if (!head || !((head.rows || [])[0] || {}).available) return null;
  return mine.filter((s) => /^executive_landing_utm_\d+$/.test(String(s.key)) && s.from === head.from && s.to === head.to).flatMap((s) => s.rows || []);
}

// adDays: store.list('adday') rows. snapshots, metrics: store lists. links: campaign links. from/to: YYYY-MM-DD.
function build({ adDays = [], snapshots = [], metrics = [], links = [], from, to } = {}) {
  const joinOf = campaignLinks.joinKey(links);
  const reg = adRegister.registers(snapshots);
  const regBy = new Map(reg.ads.map((a) => [`${a.platform}|${a.id}`, a]));
  const inWindow = (d) => (!from || d >= from) && (!to || d <= to);

  // Platform side: one entry per platform and ad.
  const ads = new Map();
  for (const r of adDays) {
    if (!r || !r.ad_id || !inWindow(String(r.date || ''))) continue;
    const k = `${r.source}|${r.ad_id}`;
    const a = ads.get(k) || { platform: r.source, ad_id: String(r.ad_id), ad: r.ad, ad_set: r.ad_set, campaign: r.campaign, spend: 0, impressions: 0, clicks: 0, first: r.date, last: r.date };
    a.spend += Number(r.spend) || 0; a.impressions += Number(r.impressions) || 0; a.clicks += Number(r.clicks) || 0;
    if (r.date < a.first) a.first = r.date;
    if (r.date >= a.last) { a.last = r.date; a.ad = r.ad || a.ad; a.ad_set = r.ad_set || a.ad_set; a.campaign = r.campaign || a.campaign; }
    ads.set(k, a);
  }

  // Each ad's tags and its group (utm_campaign + utm_content).
  const groups = new Map();
  for (const a of ads.values()) {
    const r = regBy.get(`${a.platform}|${a.ad_id}`) || null;
    let utmCampaign = r && r.utm_campaign ? r.utm_campaign : null, campaignFrom = utmCampaign ? 'link' : null;
    if (!utmCampaign && !blank(a.campaign)) { utmCampaign = joinOf(a.campaign); campaignFrom = 'campaign'; }
    let content = r && r.utm_content ? r.utm_content : null, contentFrom = content ? r.content_from : null;
    if (!content && (!r || r.content_from !== 'dynamic') && NAME_FALLBACK.has(a.platform) && !blank(a.ad)) { content = a.ad; contentFrom = 'ad name (assumed)'; }
    const joinable = !!(utmCampaign && content);
    const gk = joinable ? `${key29(utmCampaign)}|${key29(content)}` : `none|${a.platform}|${a.ad_id}`;
    const g = groups.get(gk) || { key: gk, joinable, utm_campaign: utmCampaign, utm_content: content, campaign_from: campaignFrom, content_from: contentFrom,
      platforms: new Set(), campaigns: new Set(), ads: [], spend: 0, impressions: 0, clicks: 0, ...Object.fromEntries(SITE_FIELDS.map((f) => [f, joinable ? 0 : null])) };
    g.platforms.add(a.platform); if (a.campaign) g.campaigns.add(a.campaign);
    g.ads.push({ platform: a.platform, ad_id: a.ad_id, ad: a.ad || (r && r.ad) || `Ad ${a.ad_id}`, ad_set: a.ad_set || (r && r.ad_set) || null, campaign: a.campaign,
      spend: round(a.spend), impressions: a.impressions, clicks: a.clicks, first: a.first, last: a.last,
      status: r ? r.status || null : null, delivery: r ? r.delivery || null : null, title: r ? r.title || null : null, text: r ? r.text || null : null,
      image: r ? r.image || null : null, url: r ? r.url || null : null, registered: !!r });
    g.spend += a.spend; g.impressions += a.impressions; g.clicks += a.clicks;
    groups.set(gk, g);
  }

  // Site side, by the same key.
  const site = new Map();
  const bump = (campaign, content, field, v) => {
    if (blank(campaign) || blank(content)) return;
    const k = `${key29(campaign)}|${key29(content)}`;
    const s = site.get(k) || { utm_campaign: campaign, utm_content: content, ...Object.fromEntries(SITE_FIELDS.map((f) => [f, 0])) };
    s[field] += Number(v) || 0;
    site.set(k, s);
  };
  const landing = landingRows(snapshots);
  for (const r of landing || []) if (r && inWindow(String(r.date || ''))) bump(r.campaign, r.content, 'sessions', r.sessions);
  const fieldOf = new Map(SITE);
  for (const m of metrics) {
    if (!m || m.source !== 'posthog' || m.dim !== 'utm' || !fieldOf.has(m.metric) || !inWindow(String(m.date || ''))) continue;
    const parts = String(m.dim_value || '').split('|');
    bump(parts[2], parts[3], fieldOf.get(m.metric), m.value);
  }
  const claimed = new Set();
  for (const g of groups.values()) {
    if (!g.joinable) continue;
    const s = site.get(g.key);
    if (s) { for (const f of SITE_FIELDS) g[f] = s[f]; claimed.add(g.key); }
  }

  const rows = [...groups.values()].map((g) => ({
    ...g, platforms: [...g.platforms], campaigns: [...g.campaigns], spend: round(g.spend),
    cost_per_account: g.accounts ? round(g.spend / g.accounts) : null,
    cost_per_activated: g.activated ? round(g.spend / g.activated) : null,
    ads: g.ads.sort((a, b) => b.spend - a.spend),
  })).sort((a, b) => b.spend - a.spend || (b.accounts || 0) - (a.accounts || 0));

  // Site results of an advertised utm_campaign whose utm_content no ad of the window claims (an ad paused before the
  // window, a link typed by hand, a tag changed): shown apart, so they are not lost.
  const advertised = new Set(rows.filter((r) => r.joinable).map((r) => key29(r.utm_campaign)));
  const unclaimed = [...site.entries()].filter(([k]) => !claimed.has(k) && advertised.has(k.split('|')[0]))
    .map(([, s]) => s).filter((s) => s.sessions || s.accounts || s.signups).sort((a, b) => b.accounts - a.accounts || b.sessions - a.sessions).slice(0, 50);

  const sum = (list, f) => list.reduce((n, r) => n + (Number(r[f]) || 0), 0);
  const joined = rows.filter((r) => r.joinable);
  const totals = {
    ads: rows.reduce((n, r) => n + r.ads.length, 0), spend: round(sum(rows, 'spend')), impressions: sum(rows, 'impressions'), clicks: sum(rows, 'clicks'),
    joined_spend: round(sum(joined, 'spend')), ...Object.fromEntries(SITE_FIELDS.map((f) => [f, sum(joined, f)])),
  };
  totals.cost_per_account = totals.accounts ? round(totals.joined_spend / totals.accounts) : null;
  const platforms = [...new Set([...adDays.map((r) => r && r.source).filter(Boolean)])];
  return { from: from || null, to: to || null, rows, unclaimed, totals, platforms, landing_ready: !!landing, registers_read: reg.read };
}

module.exports = { KIND, build, key29, landingRows };
