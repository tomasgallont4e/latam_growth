'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { campaignMap, logLines } = require('../lib/campaignMap');

test('Builders by section and per ad campaign with spend per builder in the campaign map log', () => {
  const metrics = [
    { source: 'google_ads', metric: 'ad_spend', date: '2026-12-14', dim: 'campaign', dim_value: 'from-rocket-search-en', value: 100 },
    { source: 'google_ads', metric: 'ad_clicks', date: '2026-12-14', dim: 'campaign', dim_value: 'from-rocket-search-en', value: 40 },
    { source: 'meta', metric: 'ad_spend', date: '2026-12-13', dim: 'campaign', dim_value: 'launch_meta_co_202612', value: 60 },
    { source: 'posthog', metric: 'ph_activated_utm', date: '2026-12-14', dim: 'utm', dim_value: 'google|cpc|from-rocket-search-en|rsa-en-rkt-brand', value: 3 },
    { source: 'posthog', metric: 'ph_activated_utm', date: '2026-12-13', dim: 'utm', dim_value: 'google|cpc|from-rocket-search-en|rsa-en-rkt-export', value: 1 },
    // Outside the 3-day window: not counted.
    { source: 'posthog', metric: 'ph_activated_utm', date: '2026-12-01', dim: 'utm', dim_value: 'google|cpc|from-rocket-search-en|rsa-en-rkt-brand', value: 9 },
    { source: 'posthog', metric: 'ph_activated_utm', date: '2026-12-14', dim: 'utm', dim_value: '(not set)|(not set)|(not set)|(not set)', value: 2 },
  ];
  const map = campaignMap({ metrics, snapshots: [], today: '2026-12-14' });
  assert.deepEqual(map.builders, { rocket: 4, latam: 2 }, 'no UTM counts in LATAM, like accounts');
  const lines = logLines(map);
  assert.match(lines.find((l) => /GA4 sessions by section/.test(l)), /PostHog builders by section: \{"rocket":4,"latam":2\}/);
  const funnel = lines.find((l) => /ad clicks -> GA4 sessions -> PostHog accounts by utm_campaign/.test(l));
  assert.match(funnel, /from-rocket-search-en: 40 clicks -> 0 GA4 sessions -> 0 accounts -> 4 builders \(spend 100, 25 per builder\)/);
  assert.match(funnel, /launch_meta_co_202612: 0 clicks -> 0 GA4 sessions -> 0 accounts -> 0 builders \(spend 60\)/);
});
