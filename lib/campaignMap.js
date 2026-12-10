'use strict';
// What each campaign section reads, written to the service logs after every sync. Added 2026-12-10, the day LATAM
// wave 1 and Anything.com launched, so anyone with the logs can check that every new campaign lands in the right tab:
//   - ad platforms: every campaign with spend, impressions or clicks in the last 3 days, under the section
//     lib/latamScope.js reads it in (LATAM when no other campaign claims it);
//   - Google Ads setup: the enabled campaigns, their dates, countries and how many ads are approved or disapproved;
//   - GA4 sessions and PostHog accounts per section (public/js/channels.js campaignKey), and the first-touch campaigns
//     behind the accounts, to spot a campaign name that no rule knows.
// Campaign names and sums only: no people, emails or ids.
const channels = require('../public/js/channels');
const { separateCampaigns } = require('./latamScope');

const PLATFORMS = ['google_ads', 'meta', 'linkedin_ads', 'reddit_ads'];
const AD_METRICS = { ad_spend: 'spend', ad_impressions: 'impressions', ad_clicks: 'clicks' };
const DAY = 864e5;
const iso = (t) => new Date(t).toISOString().slice(0, 10);
const round = (n) => Math.round((Number(n) || 0) * 100) / 100;

// The newest stored snapshot of a source and key (one per sync window).
function latestSnapshot(snapshots, source, key) {
  return (snapshots || []).filter((s) => s && s.source === source && s.key === key && Array.isArray(s.rows))
    .sort((a, b) => String(b.pulled_at || b.to || '').localeCompare(String(a.pulled_at || a.to || '')))[0] || null;
}

function campaignMap({ metrics = [], snapshots = [], today = iso(Date.now()), days = 3 } = {}) {
  const from = iso(Date.parse(`${today}T00:00:00Z`) - (days - 1) * DAY);
  const inWindow = (r) => r && r.date >= from && r.date <= today;

  const ads = new Map();
  const adRows = metrics.filter((r) => inWindow(r) && PLATFORMS.includes(r.source) && r.dim === 'campaign' && AD_METRICS[r.metric]);
  for (const r of separateCampaigns(adRows)) {
    const platform = PLATFORMS.find((p) => r.source === p || r.source.startsWith(`${p}_`));
    const section = r.source === platform ? 'latam' : r.source.slice(platform.length + 1);
    const k = `${platform}|${section}|${r.dim_value}`;
    const row = ads.get(k) || { platform, section, campaign: r.dim_value, spend: 0, impressions: 0, clicks: 0 };
    row[AD_METRICS[r.metric]] += Number(r.value) || 0;
    ads.set(k, row);
  }

  const sumBy = (metric, dim, keyOf) => {
    const out = {};
    for (const r of metrics) {
      if (!inWindow(r) || r.metric !== metric || r.dim !== dim) continue;
      const key = keyOf(String(r.dim_value || ''));
      if (key) out[key] = (out[key] || 0) + (Number(r.value) || 0);
    }
    return out;
  };
  // ga_campaign_geo_sessions: dim_value "<campaign key>|<country>"; ph_accounts_utm: "source|medium|campaign|content".
  const sessions = sumBy('ga_campaign_geo_sessions', 'campaign_country', (v) => v.split('|')[0]);
  const accounts = sumBy('ph_accounts_utm', 'utm', (v) => channels.campaignKey(v.split('|')[2]));
  const accountCampaigns = sumBy('ph_accounts_utm', 'utm', (v) => `${channels.campaignKey(v.split('|')[2])}:${v.split('|')[2] || '(none)'}`);

  const config = latestSnapshot(snapshots, 'google_ads', 'ads_config');
  const configAds = latestSnapshot(snapshots, 'google_ads', 'ads_config_ads');
  const approvals = new Map();
  for (const a of (configAds && configAds.rows) || []) {
    if (!a || !a.campaign || a.status === 'REMOVED') continue;
    const e = approvals.get(a.campaign) || {};
    const st = a.approval || 'UNKNOWN';
    e[st] = (e[st] || 0) + 1;
    approvals.set(a.campaign, e);
  }
  const google = ((config && config.rows) || []).filter((c) => c && c.campaign && c.status === 'ENABLED').map((c) => ({
    section: channels.campaignKey(c.campaign), campaign: c.campaign, status: c.primary_status || c.status,
    start: c.start || '', end: c.end || '', countries: (c.countries || []).length ? c.countries : ['every country'],
    ads: approvals.get(c.campaign) || {},
  }));

  const order = (a, b) => a.platform.localeCompare(b.platform) || a.section.localeCompare(b.section) || b.spend - a.spend || b.impressions - a.impressions;
  return { from, to: today, ads: [...ads.values()].sort(order), sessions, accounts, accountCampaigns, google };
}

// One log line per ad platform, then the Google Ads setup, sessions and accounts.
function logLines(map) {
  const head = `campaign map ${map.from}..${map.to}`;
  const fmt = (r) => `${r.campaign} (spend ${round(r.spend)}, ${Math.round(r.impressions)} impr, ${Math.round(r.clicks)} clicks)`;
  const lines = PLATFORMS.map((p) => {
    const rows = map.ads.filter((r) => r.platform === p);
    if (!rows.length) return `${head} ${p}: no campaign rows`;
    const sections = [...new Set(rows.map((r) => r.section))];
    return `${head} ${p}: ${sections.map((s) => `${s} = ${rows.filter((r) => r.section === s).map(fmt).join('; ')}`).join(' | ')}`;
  });
  const g = map.google.map((c) => `${c.section}: ${c.campaign} ${c.status} ${c.start}..${c.end} [${c.countries.join(', ')}] ads ${Object.entries(c.ads).map(([k, n]) => `${k} ${n}`).join(', ') || 'none'}`);
  lines.push(`${head} google_ads enabled campaigns: ${g.join('; ') || 'none'}`);
  lines.push(`${head} GA4 sessions by section: ${JSON.stringify(map.sessions)} | PostHog accounts by section: ${JSON.stringify(map.accounts)}`);
  lines.push(`${head} PostHog accounts by first-touch campaign: ${JSON.stringify(map.accountCampaigns)}`);
  return lines;
}

module.exports = { campaignMap, logLines, latestSnapshot };
