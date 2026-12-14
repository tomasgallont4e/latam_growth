'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');

const ENV = ['LINKEDIN_ORG_ID', 'LINKEDIN_TOKEN', 'LINKEDIN_REFRESH_TOKEN', 'LINKEDIN_CLIENT_ID', 'LINKEDIN_CLIENT_SECRET', 'LINKEDIN_AD_ACCOUNT_ID', 'LINKEDIN_ADS_TOKEN', 'LINKEDIN_ADS_REFRESH_TOKEN', 'LINKEDIN_ADS_CLIENT_ID', 'LINKEDIN_ADS_CLIENT_SECRET'];
const withEnv = (t, values) => {
  const saved = { ...process.env };
  t.after(() => { process.env = saved; });
  for (const k of ENV) delete process.env[k];
  Object.assign(process.env, values);
};
const reply = (body, ok = true, status = 200) => ({ ok, status, text: async () => JSON.stringify(body) });
const day = (year, month, d) => ({ start: { year, month, day: d }, end: { year, month, day: d } });

test('page analytics and ads reporting are configured separately', (t) => {
  const { configured } = require('../lib/connectors');
  withEnv(t, {});
  assert.equal(configured('linkedin'), false);
  assert.equal(configured('linkedin_ads'), false);
  process.env.LINKEDIN_AD_ACCOUNT_ID = '558716366';
  assert.equal(configured('linkedin_ads'), false);
  process.env.LINKEDIN_ADS_TOKEN = 't';
  assert.equal(configured('linkedin_ads'), true);
  assert.equal(configured('linkedin'), false);
  withEnv(t, { LINKEDIN_ORG_ID: '129864039', LINKEDIN_TOKEN: 't' });
  assert.equal(configured('linkedin'), true);
  assert.equal(configured('linkedin_ads'), false);
  // The page token alone never unlocks ads reporting.
  process.env.LINKEDIN_AD_ACCOUNT_ID = '558716366';
  assert.equal(configured('linkedin_ads'), false);
});

test('ads reporting: daily rows by campaign in the linkedin_ads source', async (t) => {
  withEnv(t, { LINKEDIN_AD_ACCOUNT_ID: '558716366', LINKEDIN_ADS_TOKEN: 'secret' });
  const { connectors } = require('../lib/connectors');
  const calls = [], geoUrls = [];
  t.mock.method(global, 'fetch', async (url, opts) => {
    calls.push({ url, opts });
    if (url.includes('/adCampaigns')) return reply({ elements: [{ id: 11, name: 'Boost A' }] });
    if (url.includes('/rest/geo?ids=')) return reply({ results: { 103644278: { id: 103644278, defaultLocalizedName: { value: 'United States' } } } });
    if (url.includes('pivot=MEMBER_COUNTRY_V2')) {
      // The country split: the MEMBER_ pivot alone, one campaign per call, only campaigns with rows in the slice.
      geoUrls.push(url);
      assert.ok(url.includes('q=analytics') && url.includes('timeGranularity=DAILY') && url.includes('start:(year:2026,month:10,day:1)'));
      if (!url.includes('campaigns=List(urn%3Ali%3AsponsoredCampaign%3A11)')) return reply({ elements: [] });
      // One known country and one id LinkedIn cannot name.
      return reply({ elements: [
        { dateRange: day(2026, 10, 17), pivotValues: ['urn:li:geo:103644278'], impressions: 700, landingPageClicks: 6, costInUsd: '3' },
        { dateRange: day(2026, 10, 17), pivotValues: ['urn:li:geo:999'], impressions: 250, landingPageClicks: 2, costInUsd: '1' },
      ] });
    }
    if (url.includes('/adAnalytics')) {
      // Only the first 30-day slice has data.
      if (!url.includes('start:(year:2026,month:10,day:1)')) return reply({ elements: [] });
      return reply({ elements: [
        { dateRange: day(2026, 10, 17), pivotValues: ['urn:li:sponsoredCampaign:11'], impressions: 1000, clicks: 12, landingPageClicks: 9, costInUsd: '4.25' },
        { dateRange: day(2026, 10, 18), pivotValues: ['urn:li:sponsoredCampaign:22'], impressions: 500, clicks: 3, costInUsd: '1.5' },
      ] });
    }
    throw new Error(`unexpected ${url}`);
  });
  const load = await connectors.linkedin_ads();
  assert.equal(load.source, 'linkedin_ads');
  // The connector owns the whole source: a successful sync replaces the CSV rows.
  assert.equal(load.owns, undefined);
  const row = (metric, date) => load.metrics.find((r) => r.metric === metric && r.date === date);
  assert.deepEqual(row('ad_impressions', '2026-10-17'), { metric: 'ad_impressions', date: '2026-10-17', dim: 'campaign', dim_value: 'Boost A', value: 1000 });
  // ad_clicks means clicks to the landing page, as for every other network; all clicks go apart.
  assert.equal(row('ad_clicks', '2026-10-17').value, 9);
  assert.equal(row('ad_clicks_all', '2026-10-17').value, 12);
  assert.equal(load.metrics.filter((r) => r.metric === 'ad_landing_clicks').length, 0);
  assert.equal(row('ad_spend', '2026-10-17').value, 4.25);
  // A campaign without a name keeps its id; a missing field is zero.
  assert.equal(row('ad_impressions', '2026-10-18').dim_value, 'Campaign 22');
  assert.equal(row('ad_clicks', '2026-10-18').value, 0);
  assert.equal(row('ad_clicks_all', '2026-10-18').value, 3);
  // 8 campaign rows, then 2 countries × 3 measures of the country split.
  assert.equal(load.metrics.filter((r) => r.dim === 'campaign').length, 8);
  const geo = (metric) => Object.fromEntries(load.metrics.filter((r) => r.metric === metric).map((r) => [r.dim_value, r.value]));
  assert.deepEqual(geo('ad_impressions_campaign_geo'), { 'latam|United States': 700, 'latam|Unknown': 250 });
  assert.deepEqual(geo('ad_clicks_campaign_geo'), { 'latam|United States': 6, 'latam|Unknown': 2 });
  assert.deepEqual(geo('ad_spend_campaign_geo'), { 'latam|United States': 3, 'latam|Unknown': 1 });
  assert.ok(load.metrics.filter((r) => /_campaign_geo$/.test(r.metric)).every((r) => r.dim === 'campaign_country' && r.date === '2026-10-17'));
  assert.equal(load.metrics.length, 14);
  assert.equal(load.snapshots[0].rows[0].geo_rows, 6);
  // Campaigns 11 and 22 had rows in the first slice only: two country calls.
  assert.equal(geoUrls.length, 2);
  assert.equal(load.snapshots[0].key, 'ads_coverage');
  assert.equal(load.snapshots[0].rows[0].campaigns, 2);
  // The page analytics endpoints are never called, and every call carries the ads token.
  assert.ok(calls.every((c) => !/organizational|networkSizes|\/posts/.test(c.url)));
  assert.ok(calls.every((c) => c.opts.headers.Authorization === 'Bearer secret'));
  const analytics = calls.find((c) => c.url.includes('/adAnalytics'));
  assert.ok(analytics.url.includes('accounts=List(urn%3Ali%3AsponsoredAccount%3A558716366)'));
  assert.ok(analytics.url.includes('pivot=CAMPAIGN') && analytics.url.includes('timeGranularity=DAILY'));
});

test('ads reporting: a field LinkedIn refuses with the country pivot is dropped, and a refused split keeps the campaign rows', async (t) => {
  withEnv(t, { LINKEDIN_AD_ACCOUNT_ID: '558716366', LINKEDIN_ADS_TOKEN: 'secret' });
  const { connectors } = require('../lib/connectors');
  let refuseAll = false;
  const geoUrls = [];
  t.mock.method(global, 'fetch', async (url) => {
    if (url.includes('/adCampaigns')) return reply({ elements: [{ id: 11, name: 'from-rocket-li' }] });
    if (url.includes('/rest/geo?ids=')) return reply({ results: { 101: { defaultLocalizedName: { value: 'India' } } } });
    if (url.includes('pivot=MEMBER_COUNTRY_V2')) {
      geoUrls.push(url);
      const bad = { message: 'Invalid param.', errorDetails: { inputErrors: [{ description: 'costInUsd is not available with demographic pivots' }] } };
      if (refuseAll || url.includes('costInUsd')) return reply(bad, false, 400);
      return reply({ elements: [{ dateRange: day(2026, 10, 2), pivotValues: ['urn:li:geo:101'], impressions: 5, landingPageClicks: 1 }] });
    }
    if (url.includes('/adAnalytics')) {
      if (!url.includes('start:(year:2026,month:10,day:1)')) return reply({ elements: [] });
      return reply({ elements: [{ dateRange: day(2026, 10, 2), pivotValues: ['urn:li:sponsoredCampaign:11'], impressions: 5, costInUsd: '0.5' }] });
    }
    throw new Error(`unexpected ${url}`);
  });
  let load = await connectors.linkedin_ads();
  // Asked with spend, refused, asked again without it: impressions and clicks by country, no spend rows read as 0.
  assert.equal(geoUrls.length, 2);
  assert.ok(!geoUrls[1].includes('costInUsd'));
  const geo = (metric) => load.metrics.filter((r) => r.metric === metric).map((r) => [r.date, r.dim_value, r.value]);
  assert.deepEqual(geo('ad_impressions_campaign_geo'), [['2026-10-02', 'rocket|India', 5]]);
  assert.deepEqual(geo('ad_clicks_campaign_geo'), [['2026-10-02', 'rocket|India', 1]]);
  assert.deepEqual(geo('ad_spend_campaign_geo'), []);
  // Every field set refused: no country rows, the campaign rows are there.
  refuseAll = true;
  load = await connectors.linkedin_ads();
  assert.equal(load.metrics.filter((r) => r.dim === 'campaign_country').length, 0);
  assert.equal(load.metrics.find((r) => r.metric === 'ad_impressions' && r.dim === 'campaign').value, 5);
});

test('an empty ads answer fails, so nothing stored is cleared', async (t) => {
  withEnv(t, { LINKEDIN_AD_ACCOUNT_ID: '558716366', LINKEDIN_ADS_TOKEN: 'secret' });
  const { connectors } = require('../lib/connectors');
  t.mock.method(console, 'warn', () => {});
  t.mock.method(global, 'fetch', async () => reply({ elements: [] }));
  await assert.rejects(connectors.linkedin_ads(), /returned no rows for ad account 558716366/);
});

test('page analytics owns only its own facts in the linkedin source', async (t) => {
  withEnv(t, { LINKEDIN_ORG_ID: '129864039', LINKEDIN_TOKEN: 'page' });
  const { connectors } = require('../lib/connectors');
  t.mock.method(global, 'fetch', async (url) => {
    assert.ok(!url.includes('adAnalytics'));
    if (url.includes('networkSizes')) return reply({ firstDegreeSize: 120 });
    return reply({ elements: [] });
  });
  const load = await connectors.linkedin();
  assert.equal(load.source, 'linkedin');
  assert.deepEqual(load.owns, { metrics: ['followers', 'new_followers', 'post_', 'page_views'], snapshots: ['posts'] });
  assert.equal(load.metrics.find((r) => r.metric === 'followers').value, 120);
});

test('ingest clears only the prefixes a connector owns, after writing the new facts', async (t) => {
  const store = require('../lib/store');
  const ingest = require('../lib/ingest');
  const stored = {
    metric: ['linkedin|post_impressions|2026-12-01||', 'linkedin|post_impressions|2026-12-02||', 'linkedin|followers|2026-12-01||', 'linkedin_ads|ad_spend|2026-12-01|campaign|A'],
    snapshot: ['linkedin|posts|2026-10-01|2026-12-01', 'linkedin|locations|2026-10-01|2026-12-01', 'linkedin_ads|ads|2026-10-01|2026-12-01'],
  };
  const steps = [];
  t.mock.method(store, 'keys', async (kind, prefix) => stored[kind].filter((k) => k.startsWith(prefix)));
  t.mock.method(store, 'removeKeys', async (kind, keys) => { steps.push(`remove ${kind}: ${keys.join(', ')}`); });
  t.mock.method(store, 'upsert', async (kind, k) => { if (kind === 'metric' || kind === 'snapshot') steps.push(`write ${kind}: ${k}`); });
  t.mock.method(store, 'list', async () => []);
  await ingest({ source: 'linkedin', metrics: [{ metric: 'post_impressions', date: '2026-12-02', value: 5 }], snapshots: [{ key: 'posts', from: '2026-10-01', to: '2026-12-02', rows: [] }], owns: { metrics: ['post_', 'bad prefix|'], snapshots: ['posts'] } }, 'connector');
  assert.deepEqual(steps, [
    'write metric: linkedin|post_impressions|2026-12-02||',
    'write snapshot: linkedin|posts|2026-10-01|2026-12-02',
    'remove metric: linkedin|post_impressions|2026-12-01||',
    'remove snapshot: linkedin|posts|2026-10-01|2026-12-01',
  ], 'the new facts first, then only the stale ones of the owned prefixes; followers and locations stay');
  steps.length = 0;
  await ingest({ source: 'linkedin_ads', metrics: [], snapshots: [] }, 'connector');
  assert.deepEqual(steps, ['remove metric: linkedin_ads|ad_spend|2026-12-01|campaign|A', 'remove snapshot: linkedin_ads|ads|2026-10-01|2026-12-01']);
  steps.length = 0;
  await ingest({ source: 'linkedin', metrics: [], owns: { metrics: ['post_'], snapshots: [] } }, 'csv');
  assert.deepEqual(steps, []);
});
