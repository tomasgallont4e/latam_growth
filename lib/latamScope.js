'use strict';
// The Growth dashboard reads each campaign apart (public/js/channels.js CAMPAIGNS). Rocket.new (every campaign starting
// with from-rocket: Google Search since 2026-12-03, Meta and LinkedIn Ads too) and Lovable (from-lovable…, from
// 2026-12-10) run worldwide on the same ad accounts as LATAM, so their campaign rows are read under their own source
// (google_ads_rocket, meta_rocket, linkedin_ads_rocket; google_ads_lovable, meta_lovable, linkedin_ads_lovable) and never
// add to LATAM spend, impressions, clicks or cost per account. The rows stay as stored (source google_ads, meta,
// linkedin_ads): this only relabels them when a view reads them. Meta and LinkedIn Ads added 2026-12-05, Lovable
// 2026-12-08. The rule is the campaign channel's (public/js/channels.js), so traffic and spend use the same names.
const channels = require('../public/js/channels');

// Reddit Ads added 2026-12-08 (from-rocket-reddit): reddit_ads_rocket, reddit_ads_lovable.
const PLATFORMS = ['google_ads', 'meta', 'linkedin_ads', 'reddit_ads'];
const CAMPAIGN_SOURCES = Object.freeze(Object.fromEntries(channels.CAMPAIGNS.filter((c) => c.sources).map((c) => [c.key, Object.freeze({ ...c.sources })])));
const ROCKET_SOURCES = CAMPAIGN_SOURCES.rocket;
const ROCKET_SOURCE = ROCKET_SOURCES.google_ads;

// The campaign ('rocket', 'lovable') a stored ad-platform campaign row belongs to, or null for LATAM.
function campaignOfRow(r) {
  if (!r || !PLATFORMS.includes(r.source) || r.dim !== 'campaign') return null;
  const key = channels.campaignKey(r.dim_value);
  // A campaign with no source for this platform (Communities has no paid media) leaves the row as LATAM's, so spend is never lost.
  return key !== 'latam' && CAMPAIGN_SOURCES[key] && CAMPAIGN_SOURCES[key][r.source] ? key : null;
}
function isRocketRow(r) { return campaignOfRow(r) === 'rocket'; }

function separateCampaigns(rows) {
  return (rows || []).map((r) => { const key = campaignOfRow(r); return key ? { ...r, source: CAMPAIGN_SOURCES[key][r.source] } : r; });
}
// Kept for the callers written before Lovable: it separates every campaign, not only Rocket.
const separateRocket = separateCampaigns;

module.exports = { ROCKET_SOURCE, ROCKET_SOURCES, CAMPAIGN_SOURCES, campaignOfRow, isRocketRow, separateCampaigns, separateRocket };
