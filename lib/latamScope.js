'use strict';
// The LATAM Growth dashboard measures the LATAM program. The Rocket.new campaigns (every campaign starting with
// from-rocket: Google Search since 2026-12-03, Meta and LinkedIn Ads too) run worldwide on the same ad accounts, so
// their campaign rows are read under their own source (ROCKET_SOURCES: google_ads_rocket, meta_rocket,
// linkedin_ads_rocket) and never add to LATAM spend, impressions, clicks or cost per account. The rows stay as stored
// (source google_ads, meta, linkedin_ads): this only relabels them when a view reads them. Meta and LinkedIn Ads added
// 2026-12-05, when Direction asked for every paid Rocket campaign in the Rocket view.
// The rule is the Rocket channel's (public/js/channels.js), so traffic and spend use the same campaign names.
const channels = require('../public/js/channels');

const ROCKET_SOURCES = Object.freeze({ google_ads: 'google_ads_rocket', meta: 'meta_rocket', linkedin_ads: 'linkedin_ads_rocket' });
const ROCKET_SOURCE = ROCKET_SOURCES.google_ads;

function isRocketRow(r) {
  return !!r && Object.prototype.hasOwnProperty.call(ROCKET_SOURCES, r.source) && r.dim === 'campaign' && channels.isRocketCampaign(r.dim_value);
}

function separateRocket(rows) {
  return (rows || []).map((r) => (isRocketRow(r) ? { ...r, source: ROCKET_SOURCES[r.source] } : r));
}

module.exports = { ROCKET_SOURCE, ROCKET_SOURCES, isRocketRow, separateRocket };
