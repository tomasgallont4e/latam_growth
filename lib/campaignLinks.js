'use strict';
// Campaign links (asked 2026-12-16): which utm_campaign an ad campaign's visits, sign-ups and accounts carry. Until then
// an ad campaign joined its sessions, forms and accounts only when both names were identical (case aside), so
// from-rocket-meta-lead (Meta) never met the tag from-rocket-meta, nor from-rocket-reddit-us-es (Reddit) the tag
// from-rocket-reddit.
//   - A link is set by a person on the Campaign links page and stored as kind campaignlink, key = the ad campaign name in
//     lower case: { campaign, utm_campaign, platform, by, at }. Who set it and when stay with it.
//   - Without a link the identical name still joins (rule "same name"). A link is never inferred: the page suggests the
//     longest utm_campaign seen in GA4, HubSpot or PostHog that the ad campaign name starts with (followed by - or _),
//     and a person confirms it.
//   - joinKey(links) gives the key both sides join on: the linked utm_campaign, else the name itself.
const KIND = 'campaignlink';
const PLATFORMS = ['google_ads', 'meta', 'linkedin_ads', 'reddit_ads', 'tiktok_ads'];
const NAME = { google_ads: 'Google Ads', meta: 'Meta', linkedin_ads: 'LinkedIn Ads', reddit_ads: 'Reddit Ads', tiktok_ads: 'TikTok Ads' };
const BLANK = new Set(['', '(not set)', 'not set', '(not provided)', 'null', 'undefined', '(no utm campaign)']);
const norm = (v) => String(v == null ? '' : v).trim().toLowerCase();
const clean = (v, n = 200) => String(v == null ? '' : v).trim().slice(0, n);
const blank = (v) => BLANK.has(norm(v));
// The ad platform of a stored source key: google_ads_rocket -> google_ads.
const platformOf = (source) => PLATFORMS.find((p) => source === p || String(source || '').startsWith(`${p}_`)) || null;

// links: store.list(KIND) rows. (ad campaign name) -> join key in lower case.
function joinKey(links) {
  const map = new Map();
  for (const l of links || []) if (l && !blank(l.campaign) && !blank(l.utm_campaign)) map.set(norm(l.campaign), norm(l.utm_campaign));
  return (name) => map.get(norm(name)) || norm(name);
}
// The label of a join key: the utm_campaign as written in the link, else the ad campaign name.
function labelOf(links) {
  const map = new Map();
  for (const l of links || []) if (l && !blank(l.campaign) && !blank(l.utm_campaign)) map.set(norm(l.campaign), clean(l.utm_campaign));
  return (name) => map.get(norm(name)) || name;
}

// The longest utm_campaign the ad campaign name starts with, followed by - or _ (from-rocket-meta-lead -> from-rocket-meta).
function suggest(name, utms) {
  const n = norm(name);
  let best = null;
  for (const u of utms) {
    const k = norm(u);
    if (k && k !== n && (n.startsWith(`${k}-`) || n.startsWith(`${k}_`)) && (!best || k.length > norm(best).length)) best = u;
  }
  return best;
}

// Every utm_campaign the dashboard holds: PostHog and GA4 facts by UTM (dim utm: source|medium|campaign|content), the GA4
// landing table, HubSpot forms and the PostHog identity cohort.
function utmCampaigns({ metrics = [], snapshots = [], events = [] } = {}) {
  const out = new Map();
  const add = (v) => { if (!blank(v) && !out.has(norm(v))) out.set(norm(v), clean(v)); };
  for (const r of metrics) if (r && r.dim === 'utm') add(String(r.dim_value || '').split('|')[2]);
  for (const s of snapshots) {
    if (!s || !/^(executive_landing_utm|identity_cohort)_\d+$/.test(String(s.key || ''))) continue;
    for (const r of s.rows || []) add(r && (r.campaign != null ? r.campaign : r.utm_campaign));
  }
  for (const e of events) if (e && e.source === 'hubspot') { add(e.first_utm_campaign); add(e.utm_campaign); }
  return [...out.values()].sort();
}

// The page's table: one row per ad campaign with spend in the last `days` days, its platforms, and how it joins.
// how: 'linked' (a person set the tag), 'same' (a tag with the identical name exists), 'suggested' or 'none'.
function view({ metrics = [], snapshots = [], events = [], links = [], now = new Date(), days = 60 } = {}) {
  const since = new Date(now.getTime() - days * 864e5).toISOString().slice(0, 10);
  const utms = utmCampaigns({ metrics, snapshots, events });
  const utmSet = new Set(utms.map(norm));
  const linkBy = new Map((links || []).filter((l) => l && !blank(l.campaign)).map((l) => [norm(l.campaign), l]));
  const ads = new Map();
  for (const r of metrics) {
    const p = r && r.dim === 'campaign' && (r.metric === 'ad_spend' || r.metric === 'ad_impressions') ? platformOf(r.source) : null;
    if (!p || blank(r.dim_value) || String(r.date || '') < since) continue;
    const k = norm(r.dim_value);
    const a = ads.get(k) || { campaign: clean(r.dim_value), platforms: new Set(), spend: 0, impressions: 0, last_day: '' };
    a.platforms.add(p);
    if (r.metric === 'ad_spend') a.spend += Number(r.value) || 0; else a.impressions += Number(r.value) || 0;
    if (r.date > a.last_day) a.last_day = r.date;
    ads.set(k, a);
  }
  // A link whose campaign had no spend in the window still shows, so it can be read and removed.
  for (const [k, l] of linkBy) if (!ads.has(k)) ads.set(k, { campaign: clean(l.campaign), platforms: new Set(l.platform ? [l.platform] : []), spend: 0, impressions: 0, last_day: '' });
  const rows = [...ads.entries()].map(([k, a]) => {
    const l = linkBy.get(k);
    const how = l && !blank(l.utm_campaign) ? 'linked' : utmSet.has(k) ? 'same' : suggest(a.campaign, utms) ? 'suggested' : 'none';
    return {
      campaign: a.campaign, platforms: [...a.platforms].map((p) => NAME[p] || p), spend: Math.round(a.spend * 100) / 100, impressions: a.impressions, last_day: a.last_day,
      how, utm_campaign: how === 'linked' ? clean(l.utm_campaign) : how === 'same' ? a.campaign : null,
      suggestion: how === 'suggested' || how === 'none' ? suggest(a.campaign, utms) : null,
      by: l ? l.by || '' : '', at: l ? l.at || '' : '',
    };
  }).sort((a, b) => ({ none: 0, suggested: 1, linked: 2, same: 3 }[a.how] - { none: 0, suggested: 1, linked: 2, same: 3 }[b.how]) || b.spend - a.spend);
  return { since, rows, utm_campaigns: utms };
}

// A PUT body checked: { campaign, utm_campaign (empty removes the link), platform? }.
function parse(body) {
  const b = body || {};
  const campaign = clean(b.campaign);
  if (blank(campaign)) return { error: 'campaign is required' };
  const utm = clean(b.utm_campaign);
  if (utm && !/^[\p{L}\p{N}][\p{L}\p{N} ._+:/()-]{0,199}$/u.test(utm)) return { error: 'utm_campaign has characters a UTM tag does not use' };
  return { key: norm(campaign), campaign, utm_campaign: utm, platform: PLATFORMS.includes(b.platform) ? b.platform : '' };
}

module.exports = { KIND, joinKey, labelOf, suggest, utmCampaigns, view, parse, platformOf };
