'use strict';
// The LATAM Growth dashboard measures the LATAM program. The Rocket.new Google Search campaigns (from-rocket-search-en
// since 2026-12-03, from-rocket-search-es from 2026-12-09) run worldwide on the same Google Ads account, so their
// rows are read under their own source, google_ads_rocket, and never add to LATAM spend, impressions, clicks or
// cost per account. The rows stay as stored (source google_ads): this only relabels them when a view reads them.
// The rule is the Rocket channel's (public/js/channels.js), so traffic and spend use the same campaign names.
const channels = require('../public/js/channels');

const ROCKET_SOURCE = 'google_ads_rocket';

function isRocketRow(r) {
  return !!r && r.source === 'google_ads' && r.dim === 'campaign' && channels.isRocketCampaign(r.dim_value);
}

function separateRocket(rows) {
  return (rows || []).map((r) => (isRocketRow(r) ? { ...r, source: ROCKET_SOURCE } : r));
}

module.exports = { ROCKET_SOURCE, isRocketRow, separateRocket };
