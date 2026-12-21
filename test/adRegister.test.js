'use strict';
const test = require('node:test');
const assert = require('node:assert');
const adRegister = require('../lib/adRegister');
const adResults = require('../lib/adResults');
const adPlatforms = require('../lib/adPlatforms');
const changeLog = require('../lib/changeLog');

test('utmOf: the first link piece that sets a tag wins; {{ad.name}} is the ad name; unknown dynamic values stay unknown', () => {
  const ad = { id: '42', ad: 'feed_02', ad_set: 'CO', campaign: 'launch_meta_co_202612' };
  const m = adRegister.utmOf(ad, ['utm_source={{site_source_name}}&utm_medium=paid_social&utm_campaign={{campaign.name}}&utm_content={{ad.name}}', 'https://go.think4ever.com/?utm_content=other']);
  assert.deepEqual(m, { utm_source: null, utm_medium: 'paid_social', utm_campaign: 'launch_meta_co_202612', utm_content: 'feed_02', content_from: 'ad name' });
  const g = adRegister.utmOf({ id: '9' }, [null, 'utm_content=rsa-en-brand', 'utm_campaign=from-rocket-search-en&utm_content=campaign-level', 'https://go.think4ever.com/rocket?utm_source=google']);
  assert.equal(g.utm_content, 'rsa-en-brand', 'the ad group suffix before the campaign suffix');
  assert.equal(g.content_from, 'link');
  assert.equal(g.utm_campaign, 'from-rocket-search-en');
  assert.equal(g.utm_source, 'google');
  assert.equal(adRegister.utmOf({}, ['utm_content={{site_source_name}}']).content_from, 'dynamic');
  assert.equal(adRegister.utmOf({}, ['https://go.think4ever.com/start']).utm_content, null);
  assert.equal(adRegister.utmOf({}, ['https://x.test/?utm_content=a%20b+c']).utm_content, 'a b c');
});

test('google: the campaign register and the ads come from the stored Google Ads configuration', () => {
  const snapshots = [
    { source: 'google_ads', key: 'ads_config', pulled_at: '2026-12-16T10:00:00Z', rows: [{ campaign_id: '1', campaign: 'from-rocket-search-en', status: 'ENABLED', primary_status: 'ELIGIBLE', channel: 'SEARCH', bidding: 'MAXIMIZE_CLICKS', start: '2026-12-08', end: null, budget: 50, budget_period: 'DAILY', budget_usd: 35, currency: 'CAD', countries: ['United States'], excluded_countries: [], languages: ['English'], final_url_suffix: 'utm_campaign=from-rocket-search-en&utm_content=camp' }] },
    { source: 'google_ads', key: 'ads_config_ads', pulled_at: '2026-12-16T10:00:00Z', rows: [
      { campaign_id: '1', campaign: 'from-rocket-search-en', ad_group: 'Brand', ad_group_final_url_suffix: 'utm_content=rsa-en-rkt-brand', ad_id: '7', ad_name: null, status: 'ENABLED', approval: 'APPROVED', final_urls: ['https://go.think4ever.com/rocket'], headlines: ['Move off Rocket', 'Keep your code'], descriptions: ['Text'] },
      { campaign_id: '1', campaign: 'from-rocket-search-en', ad_group: 'Generic', ad_id: '8', status: 'PAUSED', final_urls: ['https://go.think4ever.com/rocket'], headlines: ['H'] },
    ] },
    { source: 'google_ads', key: 'ads_config_account', rows: [{ customer_id: '9311614388', final_url_suffix: 'utm_source=google&utm_medium=cpc' }] },
  ];
  const g = adRegister.google(snapshots);
  assert.equal(g.campaigns.length, 1);
  assert.deepEqual([g.campaigns[0].status, g.campaigns[0].daily_budget, g.campaigns[0].daily_budget_usd, g.campaigns[0].objective, g.campaigns[0].bid], ['Active', 50, 35, 'Search', 'Maximize clicks']);
  assert.equal(g.ads[0].utm_content, 'rsa-en-rkt-brand');
  assert.equal(g.ads[0].utm_campaign, 'from-rocket-search-en');
  assert.equal(g.ads[0].utm_source, 'google');
  assert.equal(g.ads[0].ad, 'Move off Rocket', 'an ad without a name is shown by its first headline');
  assert.equal(g.ads[1].utm_content, 'camp', 'without an ad group suffix the campaign one applies');
  assert.equal(g.ads[1].status, 'Paused');
});

test('campaignView: spend to date, ads, landing pages, tags and who created each campaign', () => {
  const snapshots = [
    { source: 'meta', key: 'campaign_register', pulled_at: '2026-12-16T10:00:00Z', rows: [{ id: '5', campaign: 'launch_meta_co_202612', status: 'Active', countries: ['Colombia'] }, { id: '6', campaign: 'old', status: 'Paused' }] },
    { source: 'meta', key: 'ads_register', pulled_at: '2026-12-16T10:00:00Z', rows: [
      { id: 'a1', ad: 'feed_01', campaign: 'launch_meta_co_202612', campaign_id: '5', status: 'Active', url: 'https://go.think4ever.com/start/es?x=1', utm_campaign: 'launch_meta_co_202612' },
      { id: 'a2', ad: 'feed_02', campaign: 'launch_meta_co_202612', campaign_id: '5', status: 'Paused', url: 'https://go.think4ever.com/start/es' },
    ] },
  ];
  const metrics = [
    { source: 'meta', metric: 'ad_spend', date: '2026-12-10', dim: 'campaign', dim_value: 'launch_meta_co_202612', value: 10 },
    { source: 'meta', metric: 'ad_spend', date: '2026-12-12', dim: 'campaign', dim_value: 'launch_meta_co_202612', value: 5.5 },
    { source: 'meta_rocket', metric: 'ad_spend', date: '2026-12-11', dim: 'campaign', dim_value: 'launch_meta_co_202612', value: 1 },
    { source: 'meta', metric: 'ad_clicks', date: '2026-12-12', dim: 'campaign', dim_value: 'launch_meta_co_202612', value: 99 },
  ];
  const changes = [{ platform: 'meta', who: 'Ana', action: 'Created campaign', object_type: 'Campaign', object: 'launch_meta_co_202612', at: '2026-12-09T15:00:00Z' }];
  const v = adRegister.campaignView({ snapshots, metrics, changes, links: [] });
  const r = v.rows.find((x) => x.campaign === 'launch_meta_co_202612');
  assert.deepEqual([r.spend_usd, r.first_day, r.last_day, r.ads, r.ads_active, r.created_by], [16.5, '2026-12-10', '2026-12-12', 2, 1, 'Ana']);
  assert.deepEqual(r.landing_pages, ['go.think4ever.com/start/es']);
  assert.deepEqual(r.utm_campaigns, ['launch_meta_co_202612']);
  assert.equal(v.rows[0].campaign, 'launch_meta_co_202612', 'active campaigns first');
  assert.equal(v.read.meta, '2026-12-16T10:00:00Z');
});

test('diff: what changed between two syncs, with no person and the window of the two syncs', () => {
  const prev = { campaigns: [{ id: '1', campaign: 'from-rocket-reddit', status: 'Active', daily_budget: 20, countries: ['United States'] }, { id: '2', campaign: 'gone', status: 'Paused' }],
    ads: [{ id: 'x', ad: 'image-en-switch', campaign: 'from-rocket-reddit', status: 'Active', url: 'https://a?utm_content=1' }] };
  const next = { campaigns: [{ id: '1', campaign: 'from-rocket-reddit', status: 'Paused', daily_budget: 30, countries: ['United States'] }],
    ads: [{ id: 'x', ad: 'image-en-switch', campaign: 'from-rocket-reddit', status: 'Active', url: 'https://a?utm_content=1' }, { id: 'y', ad: 'image-en-new', campaign: 'from-rocket-reddit', status: 'Active' }] };
  const out = adRegister.diff('reddit_ads', prev, next, { prevAt: '2026-12-16T06:00:00.000Z', at: '2026-12-16T12:00:00.000Z' });
  const changed = out.find((c) => c.action === 'Changed');
  assert.deepEqual(changed.changes, [{ field: 'Status', from: 'Active', to: 'Paused' }, { field: 'Daily budget', from: '20', to: '30' }]);
  assert.equal(changed.who, '');
  assert.equal(changed.detected, true);
  assert.match(changed.detail, /2026-12-16 06:00 and 2026-12-16 12:00 UTC/);
  assert.deepEqual(out.map((c) => `${c.action} ${c.object_type} ${c.object}`).sort(), ['Added Ad image-en-new', 'Changed Campaign from-rocket-reddit', 'No longer listed Campaign gone']);
  assert.equal(new Set(out.map((c) => c.id)).size, out.length, 'one id per change');
  assert.deepEqual(adRegister.diff('reddit_ads', null, next, { at: 'x' }), [], 'nothing to compare on the first sync');
  assert.deepEqual(adRegister.diff('reddit_ads', prev, prev, { prevAt: '2026-12-16T06:00:00Z', at: '2026-12-16T12:00:00Z' }), [], 'no change, no row');
});

test('ad results: ads join their sessions and people by utm_campaign and utm_content; shared tags are one row', () => {
  const adDays = [
    { source: 'meta', date: '2026-12-10', ad_id: 'm1', ad: 'feed_02', ad_set: 'CO', campaign: 'launch_meta_otros_202612', spend: 10, impressions: 1000, clicks: 20 },
    { source: 'meta', date: '2026-12-11', ad_id: 'm2', ad: 'feed_02', ad_set: 'PE', campaign: 'launch_meta_otros_202612', spend: 5, impressions: 500, clicks: 10 },
    { source: 'meta', date: '2026-12-09', ad_id: 'm2', ad: 'feed_02', ad_set: 'PE', campaign: 'launch_meta_otros_202612', spend: 100, impressions: 1, clicks: 1 },
    { source: 'reddit_ads', date: '2026-12-10', ad_id: 'r1', ad: 'image-en-continue', campaign: 'from-rocket-reddit-us-es', spend: 6, impressions: 300, clicks: 3 },
    { source: 'google_ads', date: '2026-12-10', ad_id: 'g1', ad: '', ad_set: 'Brand', campaign: 'from-rocket-search-en', spend: 8, impressions: 80, clicks: 4 },
  ];
  const snapshots = [
    { source: 'ga4', key: 'executive_landing_utm', from: '2026-10-01', to: '2026-12-16', pulled_at: 'x', rows: [{ available: true, chunks: 1 }] },
    { source: 'ga4', key: 'executive_landing_utm_1', from: '2026-10-01', to: '2026-12-16', rows: [
      { date: '2026-12-10', campaign: 'launch_meta_otros_202612', content: 'feed_02', sessions: 40 },
      { date: '2026-12-10', campaign: 'launch_meta_otros_202612', content: 'feed_09', sessions: 7 },
      { date: '2026-12-10', campaign: 'from-rocket-reddit', content: 'image-en-continue', sessions: 2 },
    ] },
    { source: 'reddit_ads', key: 'ads_register', pulled_at: 'x', rows: [{ id: 'r1', ad: 'image-en-continue', campaign: 'from-rocket-reddit-us-es', url: 'https://go.think4ever.com/rocket?utm_campaign=from-rocket-reddit&utm_content=image-en-continue', utm_campaign: 'from-rocket-reddit', utm_content: 'image-en-continue', content_from: 'link' }] },
  ];
  const metrics = [
    { source: 'posthog', metric: 'ph_accounts_utm', date: '2026-12-10', dim: 'utm', dim_value: 'an|paid_social|launch_meta_otros_202612|feed_02', value: 4 },
    { source: 'posthog', metric: 'ph_accounts_utm', date: '2026-12-11', dim: 'utm', dim_value: 'fb|paid_social|launch_meta_otros_202612|feed_02', value: 1 },
    { source: 'posthog', metric: 'ph_activated_utm', date: '2026-12-11', dim: 'utm', dim_value: 'fb|paid_social|launch_meta_otros_202612|feed_02', value: 1 },
    { source: 'posthog', metric: 'ph_accounts_utm', date: '2026-12-10', dim: 'utm', dim_value: 'an|paid_social|launch_meta_otros_202612|feed_09', value: 2 },
    { source: 'posthog', metric: 'ph_accounts_utm', date: '2026-12-01', dim: 'utm', dim_value: 'an|paid_social|launch_meta_otros_202612|feed_02', value: 50 },
  ];
  const r = adResults.build({ adDays, snapshots, metrics, links: [], from: '2026-12-10', to: '2026-12-16' });
  const feed = r.rows.find((x) => x.utm_content === 'feed_02');
  assert.deepEqual([feed.spend, feed.ads.length, feed.sessions, feed.accounts, feed.activated, feed.cost_per_account, feed.content_from], [15, 2, 40, 5, 1, 3, 'ad name (assumed)']);
  const reddit = r.rows.find((x) => x.platforms.includes('reddit_ads'));
  assert.deepEqual([reddit.utm_campaign, reddit.sessions, reddit.content_from], ['from-rocket-reddit', 2, 'link'], 'the link tags join even when the campaign name differs');
  const google = r.rows.find((x) => x.platforms.includes('google_ads'));
  assert.equal(google.joinable, false, 'a Google ad without tags in a read link has no join');
  assert.equal(google.accounts, null);
  assert.deepEqual(r.unclaimed.map((u) => [u.utm_content, u.accounts, u.sessions]), [['feed_09', 2, 7]]);
  assert.deepEqual([r.totals.spend, r.totals.joined_spend, r.totals.accounts, r.totals.ads], [29, 21, 5, 4]);
});

test('sumDays adds up two rows of one ad and day; dateOf reads the platforms\' dates', () => {
  const out = adPlatforms.sumDays([{ date: '2026-12-10', ad_id: 1, spend: 1, impressions: 2, clicks: 0 }, { date: '2026-12-10', ad_id: '1', spend: 2, impressions: 3, clicks: 1 }, { date: 'bad', ad_id: '2' }]);
  assert.deepEqual(out.map((r) => [r.ad_id, r.spend, r.impressions, r.clicks]), [['1', 3, 5, 1]]);
  assert.equal(adPlatforms.dateOf(Date.parse('2026-12-08T05:00:00Z')), '2026-12-08');
  assert.equal(adPlatforms.dateOf('2026-12-08T10:00:00-0500'), '2026-12-08');
  assert.equal(adPlatforms.dateOf(''), null);
  assert.equal(adPlatforms.metaAudience({ age_min: 25, age_max: 54, custom_audiences: [{ name: 'Visitors' }], targeting_automation: { advantage_audience: 1 } }), 'Age 25-54 · Audiences: Visitors · Advantage+ audience');
  assert.deepEqual(adPlatforms.metaPlacements({}), ['Advantage+ placements (automatic)']);
});

test('changeLog.between: every change of the Bogota days asked, newest first', () => {
  const rows = [{ at: '2026-12-16T04:30:00Z', _k: 'a' }, { at: '2026-12-16T06:00:00Z' }, { at: '2026-11-02T12:00:00Z' }, { at: 'bad' }];
  const v = changeLog.between(rows, { from: '2026-12-16', to: '2026-12-16' });
  assert.deepEqual(v.changes.map((r) => r.at), ['2026-12-16T06:00:00Z'], '04:30 UTC is Dec 15 in Bogota');
  assert.equal(v.kept_since, '2026-11-02T12:00:00Z');
  assert.equal(changeLog.between(rows, {}).total, 3);
  assert.equal(changeLog.between(rows, { max: 1 }).truncated, true);
});

test('ingest: ad days replace the days a load covers; a load without them keeps what is stored', async (t) => {
  const store = require('../lib/store');
  const ingest = require('../lib/ingest');
  const keys = ['meta|2026-12-01|old', 'meta|2026-12-10|m1', 'meta|2026-12-10|m9', 'google_ads|2026-12-10|g'];
  const steps = [];
  t.mock.method(store, 'keys', async (kind, prefix) => (kind === 'adday' ? keys.filter((k) => k.startsWith(prefix)) : []));
  t.mock.method(store, 'removeKeys', async (kind, ks) => { steps.push(`remove ${kind}: ${ks.join(', ')}`); });
  t.mock.method(store, 'upsert', async (kind, k, row) => { if (kind === 'adday') steps.push(`write ${k} ${row.spend}`); });
  t.mock.method(store, 'list', async () => []);
  await ingest({ source: 'meta', from: '2026-10-01', to: '2026-12-16', range: { from: '2026-12-08' }, metrics: [], snapshots: [],
    ad_days: [{ date: '2026-12-10', ad_id: 'm1', spend: 1.234 }, { date: '2026-12-05', ad_id: 'before', spend: 1 }, { date: 'x', ad_id: 'y' }] }, 'connector');
  assert.deepEqual(steps, ['write meta|2026-12-10|m1 1.23', 'remove adday: meta|2026-12-10|m9']);
  steps.length = 0;
  await ingest({ source: 'meta', from: '2026-10-01', to: '2026-12-16', metrics: [], snapshots: [] }, 'connector');
  assert.deepEqual(steps, [], 'no ad_days: nothing written or removed');
});
