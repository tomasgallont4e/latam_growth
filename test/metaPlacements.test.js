'use strict';
// Meta by placement (2026-12-14): campaign × placement rows from breakdowns=publisher_platform.
const test = require('node:test');
const assert = require('node:assert/strict');
const { metaPlacementRows } = require('../lib/connectors');

const page = (data, next) => ({ data, paging: next ? { next } : {} });
const row = (campaign_name, publisher_platform, date_start, spend, impressions, inline_link_clicks) =>
  ({ campaign_name, publisher_platform, date_start, spend: String(spend), impressions: String(impressions), inline_link_clicks: String(inline_link_clicks) });

test('rows are keyed by campaign key and placement, summed per day, across pages', async () => {
  const pages = {
    first: page([
      row('launch_meta_glb_202612', 'audience_network', '2026-12-14', 7.5, 1100, 1250),
      row('launch_meta_arabic_202612', 'audience_network', '2026-12-14', 0.5, 40, 20),
      row('launch_meta_glb_202612', 'facebook', '2026-12-14', 0.3, 30, 3),
    ], 'second'),
    second: page([row('launch_meta_mx_202612', 'instagram', '2026-12-14', 2, 200, 10)]),
  };
  const seen = [];
  const rows = await metaPlacementRows({ base: 'https://graph', accountId: '1', token: 't', from: '2026-12-13', to: '2026-12-14',
    httpFn: async (url) => { seen.push(url); return url.startsWith('https://graph') ? pages.first : pages[url]; } });
  assert.match(seen[0], /breakdowns=publisher_platform/);
  const get = (metric, dv) => (rows.find((r) => r.metric === metric && r.dim_value === dv) || {}).value;
  assert.equal(get('ad_impressions_campaign_placement', 'global|Audience Network'), 1140);
  assert.equal(get('ad_clicks_campaign_placement', 'global|Audience Network'), 1270);
  assert.equal(get('ad_spend_campaign_placement', 'global|Facebook'), 0.3);
  assert.equal(get('ad_impressions_campaign_placement', 'latam|Instagram'), 200);
  assert.ok(rows.every((r) => r.dim === 'campaign_placement' && r.date === '2026-12-14'));
});

test('keep leaves out the campaigns of another section', async () => {
  const rows = await metaPlacementRows({ base: 'b', accountId: '1', token: 't', from: '2026-12-14', to: '2026-12-14', keep: (n) => n.startsWith('from-rocket'),
    httpFn: async () => page([row('from-rocket-meta-lead', 'audience_network', '2026-12-14', 1, 10, 5), row('launch_meta_co_202612', 'facebook', '2026-12-14', 1, 10, 5)]) });
  assert.deepEqual([...new Set(rows.map((r) => r.dim_value))], ['rocket|Audience Network']);
});
