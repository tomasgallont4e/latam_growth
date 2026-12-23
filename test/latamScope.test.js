'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { separateRocket, ROCKET_SOURCE, ROCKET_SOURCES } = require('../lib/latamScope');
const { build } = require('../lib/executive');
const channels = require('../public/js/channels');

test('Rocket campaigns are their own channel and their own source on every ad platform; LATAM rows stay as they are', () => {
  assert.equal(channels.isRocketCampaign('from-rocket-search-en'), true);
  assert.equal(channels.isRocketCampaign('From_Rocket_Search_ES'), true);
  assert.equal(channels.isRocketCampaign('early_builders_co_202611'), false);
  assert.equal(channels.isRocketCampaign('from-rocketeer'), false);
  const rows = [
    { source: 'google_ads', metric: 'ad_spend', date: '2026-12-03', dim: 'campaign', dim_value: 'from-rocket-search-en', value: 40 },
    { source: 'google_ads', metric: 'ad_spend', date: '2026-12-03', dim: 'campaign', dim_value: 'latam_co_launch', value: 10 },
    { source: 'google_ads', metric: 'ad_spend_geo', date: '2026-12-03', dim: 'country', dim_value: 'Colombia', value: 5 },
    { source: 'meta', metric: 'ad_spend', date: '2026-12-03', dim: 'campaign', dim_value: 'from-rocket-meta', value: 7 },
    { source: 'meta', metric: 'ad_spend', date: '2026-12-03', dim: 'campaign', dim_value: 'launch_latam_202611', value: 3 },
    { source: 'meta', metric: 'ad_spend_geo', date: '2026-12-03', dim: 'country', dim_value: 'Colombia', value: 3 },
    { source: 'linkedin_ads', metric: 'ad_spend', date: '2026-12-03', dim: 'campaign', dim_value: 'from-rocket-li', value: 2 },
    { source: 'linkedin', metric: 'ad_spend', date: '2026-12-03', dim: 'campaign', dim_value: 'from-rocket-li', value: 2 },
    { source: 'ga4', metric: 'ga_sessions', date: '2026-12-03', dim: 'campaign', dim_value: 'from-rocket', value: 9 },
  ];
  const out = separateRocket(rows);
  assert.equal(ROCKET_SOURCE, 'google_ads_rocket');
  assert.deepEqual(out.map((r) => r.source), [ROCKET_SOURCE, 'google_ads', 'google_ads', ROCKET_SOURCES.meta, 'meta', 'meta', ROCKET_SOURCES.linkedin_ads, 'linkedin', 'ga4']);
  assert.deepEqual(ROCKET_SOURCES, { google_ads: 'google_ads_rocket', meta: 'meta_rocket', linkedin_ads: 'linkedin_ads_rocket', reddit_ads: 'reddit_ads_rocket', tiktok_ads: 'tiktok_ads_rocket' });
  assert.equal(rows[0].source, 'google_ads', 'the stored rows are not changed');
});

test('Lovable campaigns are their own campaign, channel and source, apart from Rocket and LATAM (2026-12-08)', () => {
  const { separateCampaigns, CAMPAIGN_SOURCES, campaignOfRow } = require('../lib/latamScope');
  assert.equal(channels.campaignKey('from-lovable-meta'), 'lovable');
  assert.equal(channels.campaignKey('From_Lovable_Search_EN'), 'lovable');
  assert.equal(channels.campaignKey('from-lovableish'), 'latam');
  // 2026-12-16: the Emergent campaigns (from-emergent-search-en…) are their own campaign (they counted in Lovable on Dec 15).
  assert.equal(channels.campaignKey('from-emergent-search-en'), 'emergent');
  assert.equal(channels.campaignKey('ready-emergent'), 'lovable');
  assert.equal(channels.campaignKey('from-lovable-search-pt'), 'lovable');
  assert.equal(channels.campaignKey('from-emergentish'), 'latam');
  assert.equal(channels.campaignKey('from-rocket-search-en'), 'rocket');
  assert.equal(channels.campaignKey(''), 'latam');
  assert.equal(channels.landingKey('/lovable/es?utm_source=ig'), 'lovable');
  assert.equal(channels.landingKey('/rocket'), 'rocket');
  assert.equal(channels.landingKey('/'), 'latam');
  assert.equal(channels.isCampaign('latam', 'launch_latam_202611'), true);
  assert.equal(channels.isOtherCampaign('from-lovable'), true);
  assert.equal(channels.classify({ source: 'ig', medium: 'paid_social', campaign: 'from-lovable-meta' }), 'lovable');
  const rows = [
    { source: 'google_ads', metric: 'ad_spend', date: '2026-12-10', dim: 'campaign', dim_value: 'from-lovable-search-en', value: 40 },
    { source: 'meta', metric: 'ad_spend', date: '2026-12-10', dim: 'campaign', dim_value: 'from-lovable-meta', value: 7 },
    { source: 'linkedin_ads', metric: 'ad_spend', date: '2026-12-10', dim: 'campaign', dim_value: 'from-lovable-boost · Boost Post', value: 2 },
    { source: 'meta', metric: 'ad_spend', date: '2026-12-10', dim: 'campaign', dim_value: 'from-rocket-meta', value: 5 },
    { source: 'meta', metric: 'ad_spend', date: '2026-12-10', dim: 'campaign', dim_value: 'launch_latam_202611', value: 3 },
  ];
  assert.deepEqual(separateCampaigns(rows).map((r) => r.source), ['google_ads_lovable', 'meta_lovable', 'linkedin_ads_lovable', 'meta_rocket', 'meta']);
  assert.deepEqual(CAMPAIGN_SOURCES.lovable, { google_ads: 'google_ads_lovable', meta: 'meta_lovable', linkedin_ads: 'linkedin_ads_lovable', reddit_ads: 'reddit_ads_lovable', tiktok_ads: 'tiktok_ads_lovable' });
  assert.equal(campaignOfRow(rows[4]), null);
});

test('Anything.com campaigns (anything.com users moving over) are their own campaign, channel, landing and source, like Lovable (2026-12-08)', () => {
  const { separateCampaigns, CAMPAIGN_SOURCES } = require('../lib/latamScope');
  // from-anything, and Anything's former name (from-createanything) too.
  for (const c of ['from-anything', 'From_Anything_Search_EN', 'from-anything-meta', 'from-createanything', 'from-create-anything-search-en']) assert.equal(channels.campaignKey(c), 'anything', c);
  for (const c of ['from-anythingx', 'from-create', 'anything']) assert.equal(channels.campaignKey(c), 'latam', c);
  // Since 2026-12-11 the code in a launch_ campaign gives its region (test/globalRegion.test.js); one with no code follows
  // its page, and with no page it is Global launch, not Anything.com.
  assert.equal(channels.campaignKey('launch_anything_202612'), 'global');
  assert.equal(channels.campaignKey('launch_meta_glb_202612'), 'global');
  assert.equal(channels.campaignKey('from-lovable'), 'lovable');
  assert.equal(channels.landingKey('/anything'), 'anything');
  assert.equal(channels.landingKey('/anything/es?utm_source=ig'), 'anything');
  assert.equal(channels.landingKey('/createanything/'), 'anything');
  assert.equal(channels.landingKey('/anythings'), 'latam');
  assert.equal(channels.isOtherCampaign('from-anything'), true);
  assert.equal(channels.isCampaign('latam', 'from-anything'), false);
  // Its own channel, so PostHog first-touch accounts (accountOrigin = classify) land in its section.
  assert.equal(channels.classify({ source: 'google', medium: 'cpc', campaign: 'from-anything-search-en' }), 'anything');
  assert.equal(channels.label('anything'), 'Anything.com · from-anything');
  const rows = [
    { source: 'google_ads', metric: 'ad_spend', date: '2026-12-10', dim: 'campaign', dim_value: 'from-anything-search-en', value: 40 },
    { source: 'meta', metric: 'ad_spend', date: '2026-12-10', dim: 'campaign', dim_value: 'from-anything-meta', value: 7 },
    { source: 'linkedin_ads', metric: 'ad_spend', date: '2026-12-10', dim: 'campaign', dim_value: 'from-anything-boost · Boost Post', value: 2 },
  ];
  assert.deepEqual(separateCampaigns(rows).map((r) => r.source), ['google_ads_anything', 'meta_anything', 'linkedin_ads_anything']);
  // Every source name fits ingest's 30 characters.
  assert.ok(Object.values(CAMPAIGN_SOURCES.anything).every((v) => /^[a-z0-9_]{2,30}$/.test(v)));
});

test('Executive LATAM spend leaves out the worldwide Rocket campaigns', async () => {
  const rows = {
    metric: [
      { source: 'posthog', metric: 'ph_exec_accounts', date: '2026-11-02', dim: 'account_type', dim_value: 'External', value: 5 },
      { source: 'posthog', metric: 'ph_exec_accounts_geo', date: '2026-11-02', dim: 'country', dim_value: 'Colombia', value: 5 },
      { source: 'ga4', metric: 'ga_exec_geo_sessions', date: '2026-11-02', dim: 'country', dim_value: 'Colombia', value: 335 },
      { source: 'meta', metric: 'ad_spend', date: '2026-11-02', dim: 'campaign', dim_value: 'Boost', value: 20 },
      { source: 'meta', metric: 'ad_impressions', date: '2026-11-02', dim: 'campaign', dim_value: 'Boost', value: 1000 },
      { source: 'meta', metric: 'ad_spend', date: '2026-11-02', dim: 'campaign', dim_value: 'from-rocket-meta', value: 15 },
      { source: 'meta', metric: 'ad_impressions', date: '2026-11-02', dim: 'campaign', dim_value: 'from-rocket-meta', value: 20000 },
      { source: 'google_ads', metric: 'ad_spend', date: '2026-11-02', dim: 'campaign', dim_value: 'early_builders_co_202611', value: 30 },
      { source: 'google_ads', metric: 'ad_impressions', date: '2026-11-02', dim: 'campaign', dim_value: 'early_builders_co_202611', value: 500 },
      { source: 'google_ads', metric: 'ad_spend', date: '2026-11-02', dim: 'campaign', dim_value: 'from-rocket-search-en', value: 400 },
      { source: 'google_ads', metric: 'ad_impressions', date: '2026-11-02', dim: 'campaign', dim_value: 'from-rocket-search-en', value: 9000 },
    ],
    event: [],
    snapshot: [
      { source: 'posthog', key: 'executive_accounts', from: '2026-10-01', to: '2026-11-30', pulled_at: '2026-11-02T11:00:00.000Z', rows: [{ available: true, country_available: true, external_accounts: 1, country_assigned: 1, country_missing: 0, excluded_host_accounts: 0 }] },
      { source: 'ga4', key: 'executive_landing', from: '2026-10-01', to: '2026-11-30', pulled_at: '2026-11-02T11:05:00.000Z', rows: [{ available: true, country_available: true, form_start_available: true }] },
    ],
    goal_plan: [{ _k: 'latam', countries: {} }],
    source: [{ _k: 'google_ads', state: 'connected', window: '2026-10-01 to 2026-11-30' }, { _k: 'meta', state: 'connected', window: '2026-10-01 to 2026-11-30' }],
  };
  const store = { list: async (kind) => rows[kind] || [], upsert: async () => {} };
  const data = await build(store, '2026-11', new Date('2026-11-04T17:00:00.000Z'));
  assert.equal(data.view.channels.google_ads.spend, 30);
  assert.equal(data.view.channels.google_ads.impressions, 500);
  assert.equal(data.view.channels.meta.spend, 20, 'the Rocket Meta campaign stays out of LATAM Meta spend');
  assert.equal(data.view.channels.meta.impressions, 1000);
});
