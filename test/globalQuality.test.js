'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { campaignMap, logLines } = require('../lib/campaignMap');

test('Global launch quality by country joins GA4 engagement, PostHog accounts and ad clicks', () => {
  const snapshots = [{ source: 'ga4', key: 'global_country_quality', from: '2026-11-15', to: '2026-12-14', pulled_at: '2026-12-14T13:00:00Z', rows: [
    { country: 'India', sessions: 700, engaged: 70, seconds: 1400, an_sessions: 690, an_engaged: 60, an_seconds: 1200 },
    { country: 'Japan', sessions: 20, engaged: 12, seconds: 400, an_sessions: 0, an_engaged: 0, an_seconds: 0 },
  ] }];
  const metrics = [
    { source: 'posthog', metric: 'ph_accounts_campaign_geo', date: '2026-12-14', dim: 'campaign_country', dim_value: 'global|India', value: 35 },
    { source: 'posthog', metric: 'ph_accounts_campaign_geo', date: '2026-12-12', dim: 'campaign_country', dim_value: 'global|India', value: 9 },
    { source: 'posthog', metric: 'ph_accounts_campaign_geo', date: '2026-12-14', dim: 'campaign_country', dim_value: 'latam|India', value: 4 },
    { source: 'meta', metric: 'ad_clicks_campaign_geo', date: '2026-12-13', dim: 'campaign_country', dim_value: 'global|India', value: 300 },
    { source: 'google_ads', metric: 'ad_clicks_campaign_geo', date: '2026-12-14', dim: 'campaign_country', dim_value: 'global|India', value: 5 },
    { source: 'posthog', metric: 'ph_accounts_campaign_geo', date: '2026-12-14', dim: 'campaign_country', dim_value: 'global|Brazil', value: 2 },
  ];
  const map = campaignMap({ metrics, snapshots, today: '2026-12-14' });
  const india = map.globalCountries.rows.find((r) => r.country === 'India');
  assert.deepEqual([india.accounts, india.clicks, india.meta_clicks], [35, 305, 300], 'only Global, only from the launch day');
  assert.equal(map.globalCountries.rows.find((r) => r.country === 'Brazil').accounts, 2, 'a country with accounts and no sessions still shows');
  const line = logLines(map).find((l) => /Global launch by country/.test(l));
  assert.match(line, /^campaign map 2026-12-13\.\.2026-12-14 Global launch by country/);
  assert.match(line, /TOTAL 720 \(11%, 3 s\) \| an 690 \(9%, 2 s\) \| 37 accounts \(5\.1\) \| 305 clicks, Meta 300/);
  assert.match(line, /; India 700 \(10%, 2 s\) \| an 690 \(9%, 2 s\) \| 35 accounts \(5\.0\) \| 305 clicks, Meta 300; Japan 20 \(60%, 20 s\) \| 0 accounts \(0\.0\) \| 0 clicks, Meta 0; Brazil 0 \(-, -\) \| 2 accounts \| 0 clicks, Meta 0$/);
  assert.match(logLines(campaignMap({ metrics: [], snapshots: [], today: '2026-12-14' })).find((l) => /Global launch by country/.test(l)), /: not read yet$/);
});
