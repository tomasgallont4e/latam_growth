'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { campaignMap, logLines } = require('../lib/campaignMap');

const m = (source, metric, date, dim, dim_value, value) => ({ source, metric, date, dim, dim_value, value });

test('the campaign map puts every ad campaign of the last 3 days under the section that reads it', () => {
  const metrics = [
    m('google_ads', 'ad_spend', '2026-12-10', 'campaign', 'launch_search_co_202612', 5),
    m('google_ads', 'ad_impressions', '2026-12-10', 'campaign', 'launch_search_co_202612', 100),
    m('google_ads', 'ad_spend', '2026-12-09', 'campaign', 'from-anything-search-en', 20),
    m('google_ads', 'ad_clicks', '2026-12-09', 'campaign', 'from-anything-search-en', 4),
    m('meta', 'ad_spend', '2026-12-10', 'campaign', 'from-anything-meta', 7),
    m('meta', 'ad_spend', '2026-12-10', 'campaign', 'launch_meta_mx_202612', 9),
    // Outside the 3 days: left out.
    m('google_ads', 'ad_spend', '2026-12-07', 'campaign', 'launch_search_mx_202612', 50),
    m('ga4', 'ga_campaign_geo_sessions', '2026-12-10', 'campaign_country', 'anything|United States', 6),
    m('ga4', 'ga_campaign_geo_sessions', '2026-12-10', 'campaign_country', 'latam|Colombia', 10),
    m('posthog', 'ph_accounts_utm', '2026-12-10', 'utm', 'devto|community|from-anything|devto-guide-1', 2),
    m('posthog', 'ph_accounts_utm', '2026-12-10', 'utm', 'an|paid_social|launch_meta_co_202612|feed_02', 3),
    m('posthog', 'ph_accounts_utm', '2026-12-10', 'utm', 'reddit|post|ready-checklist|rls-post', 1),
  ];
  const snapshots = [
    { source: 'google_ads', key: 'ads_config', pulled_at: '2026-12-10T05:45:00Z', rows: [
      { campaign: 'from-anything-search-en', status: 'ENABLED', primary_status: 'ELIGIBLE', start: '2026-12-10', end: '', countries: [] },
      { campaign: 'launch_gmail_co_202612', status: 'ENABLED', primary_status: 'NOT_ELIGIBLE', start: '2026-12-10', end: '2026-12-16', countries: ['Colombia'] },
      { campaign: 'old_paused', status: 'PAUSED', countries: [] },
    ] },
    { source: 'google_ads', key: 'ads_config_ads', pulled_at: '2026-12-10T05:45:00Z', rows: [
      { campaign: 'from-anything-search-en', status: 'ENABLED', approval: 'APPROVED' },
      { campaign: 'launch_gmail_co_202612', status: 'ENABLED', approval: 'DISAPPROVED' },
    ] },
  ];
  const map = campaignMap({ metrics, snapshots, today: '2026-12-10' });
  assert.equal(map.from, '2026-12-08');
  const row = (platform, campaign) => map.ads.find((r) => r.platform === platform && r.campaign === campaign);
  assert.equal(row('google_ads', 'launch_search_co_202612').section, 'latam');
  assert.deepEqual(row('google_ads', 'from-anything-search-en'), { platform: 'google_ads', section: 'anything', campaign: 'from-anything-search-en', spend: 20, impressions: 0, clicks: 4 });
  assert.equal(row('meta', 'from-anything-meta').section, 'anything');
  assert.equal(row('meta', 'launch_meta_mx_202612').section, 'latam');
  assert.equal(row('google_ads', 'launch_search_mx_202612'), undefined, 'outside the 3 days');
  assert.deepEqual(map.sessions, { anything: 6, latam: 10 });
  assert.deepEqual(map.accounts, { anything: 2, latam: 3, lovable: 1 });
  assert.equal(map.accountCampaigns['lovable:ready-checklist'], 1);
  assert.deepEqual(map.google.map((c) => [c.section, c.campaign, c.status, c.countries[0], c.ads]), [
    ['anything', 'from-anything-search-en', 'ELIGIBLE', 'every country', { APPROVED: 1 }],
    ['latam', 'launch_gmail_co_202612', 'NOT_ELIGIBLE', 'Colombia', { DISAPPROVED: 1 }],
  ]);
  const lines = logLines(map);
  assert.match(lines[0], /^campaign map 2026-12-08\.\.2026-12-10 google_ads: anything = from-anything-search-en \(spend 20, 0 impr, 4 clicks\) \| latam = launch_search_co_202612/);
  assert.match(lines.find((l) => l.includes(' linkedin_ads:')), /no campaign rows/);
  assert.ok(lines.every((l) => !/@/.test(l)), 'no emails in the log');
});
