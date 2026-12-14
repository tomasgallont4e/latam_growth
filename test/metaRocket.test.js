'use strict';
// Rocket.new campaigns on every paid platform (added 2026-12-05): the Meta ad accounts read only for their Rocket
// campaigns (META_ROCKET_AD_ACCOUNT_IDS, lib/connectors.js metaRocketAccounts) and the GA4 paid sessions of each
// platform's Rocket campaigns, kept apart from LATAM under the names lib/latamScope.js gives their spend.
const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('crypto');

const date = '2026-12-03';
function env(t, values) {
  for (const [key, value] of Object.entries(values)) {
    const before = process.env[key];
    if (value === undefined) delete process.env[key]; else process.env[key] = value;
    t.after(() => { if (before === undefined) delete process.env[key]; else process.env[key] = before; });
  }
}
const response = (data) => ({ ok: true, text: async () => JSON.stringify(data) });
const failure = (status, text) => ({ ok: false, status, text: async () => text });
const accountOf = (url) => (String(url).match(/\/act_(\d+)/) || [])[1] || null;

// The main account runs a LATAM boost; the other account runs the Rocket campaign and a campaign of another program.
function graph(calls, { failRocket = false } = {}) {
  return async (url) => {
    calls.push(String(url));
    const u = new URL(url), act = accountOf(url);
    if (!act) return response({ data: [] }); // organic page and Instagram insights
    if (u.searchParams.get('fields') === 'currency') return response({ currency: 'USD' });
    if (act === '999' && failRocket) return failure(400, `{"error":{"message":"(#100) no permission","type":"OAuthException"}} access_token=${process.env.META_TOKEN}`);
    if (u.searchParams.get('breakdowns') === 'country') return response({ data: act === '123' ? [{ country: 'CO', date_start: date, spend: '20', impressions: '1000', inline_link_clicks: '10' }] : [] });
    if (/outbound_clicks/.test(u.searchParams.get('fields') || '')) return response({ data: [] });
    if (act === '123') return response({ data: [{ campaign_name: 'Boost LATAM', date_start: date, spend: '20', impressions: '1000', clicks: '30', inline_link_clicks: '10' }] });
    return response({ data: [
      { campaign_name: 'from-rocket-meta', date_start: date, spend: '12.5', impressions: '20000', clicks: '900', inline_link_clicks: '700', actions: [{ action_type: 'landing_page_view', value: '650' }] },
      { campaign_name: 'Canada brand', date_start: date, spend: '80', impressions: '5000', clicks: '40', inline_link_clicks: '20' },
    ] });
  };
}
const fresh = () => { delete require.cache[require.resolve('../lib/connectors')]; return require('../lib/connectors').connectors; };
const rowsOf = (load, metric, campaign) => load.metrics.filter((r) => r.metric === metric && (!campaign || r.dim_value === campaign));
const total = (rows) => rows.reduce((n, r) => n + Number(r.value || 0), 0);

test('without META_ROCKET_AD_ACCOUNT_IDS the Meta sync reads only the main account, as before', async (t) => {
  env(t, { META_TOKEN: 'test-token-123456', META_AD_ACCOUNT_ID: 'act_123', META_ROCKET_AD_ACCOUNT_IDS: undefined, META_PAGE_ID: undefined, META_IG_USER_ID: undefined });
  const calls = [];
  t.mock.method(global, 'fetch', graph(calls));
  const load = await fresh().meta();
  assert.ok(calls.every((u) => !accountOf(u) || accountOf(u) === '123'), 'no other ad account is called');
  assert.equal(total(rowsOf(load, 'ad_spend')), 20);
  assert.equal(load.snapshots.some((s) => s.key === 'rocket_ad_accounts'), false);
});

test('another Meta ad account adds only its Rocket campaigns, in US dollars, next to the main account', async (t) => {
  env(t, { META_TOKEN: 'test-token-123456', META_AD_ACCOUNT_ID: 'act_123', META_ROCKET_AD_ACCOUNT_IDS: 'act_999, 123', META_PAGE_ID: undefined, META_IG_USER_ID: undefined });
  const calls = [];
  t.mock.method(global, 'fetch', graph(calls));
  const load = await fresh().meta();
  assert.equal(load.source, 'meta');
  assert.equal(total(rowsOf(load, 'ad_spend', 'from-rocket-meta')), 12.5);
  assert.equal(total(rowsOf(load, 'ad_impressions', 'from-rocket-meta')), 20000);
  assert.equal(total(rowsOf(load, 'ad_link_clicks', 'from-rocket-meta')), 700);
  assert.equal(total(rowsOf(load, 'ad_clicks', 'from-rocket-meta')), 700, 'clicks are link clicks, like the main account');
  assert.equal(total(rowsOf(load, 'ad_platform_clicks', 'from-rocket-meta')), 900);
  assert.equal(total(rowsOf(load, 'ad_landing_page_views', 'from-rocket-meta')), 650);
  assert.equal(rowsOf(load, 'ad_spend', 'Canada brand').length, 0, 'a campaign of another program never reaches the dashboard');
  assert.equal(total(rowsOf(load, 'ad_spend', 'Boost LATAM')), 20, 'the main account is unchanged');
  assert.equal(total(rowsOf(load, 'ad_spend_geo')), 20, 'the other account adds nothing to the LATAM country split');
  // Since 2026-12-08 the main account's country insights also ask for campaign_name (campaign × country rows), and since 2026-12-14
  // its placement insights too (campaign × placement rows), so calls with a breakdown are not counted here.
  assert.equal(calls.filter((u) => accountOf(u) === '123' && !/breakdowns=/.test(u) && /fields=campaign_name%2Cspend|fields=campaign_name,spend/.test(u)).length, 1, 'the main account listed again is not read twice');
  const snap = load.snapshots.find((s) => s.key === 'rocket_ad_accounts');
  assert.deepEqual(snap.rows, [{ account: 'act_999', available: true, campaigns: ['from-rocket-meta'], currency: 'USD' }]);
  // Read for the dashboard, the Rocket rows are their own source, never LATAM Meta.
  const { separateRocket } = require('../lib/latamScope');
  const read = separateRocket(load.metrics.map((r) => ({ ...r, source: 'meta' })));
  assert.equal(total(read.filter((r) => r.source === 'meta' && r.metric === 'ad_spend')), 20);
  assert.equal(total(read.filter((r) => r.source === 'meta_rocket' && r.metric === 'ad_spend')), 12.5);
});

test('an extra Meta ad account that fails is skipped with its reason, never the token, and the main rows stay', async (t) => {
  env(t, { META_TOKEN: 'test-token-123456', META_AD_ACCOUNT_ID: 'act_123', META_ROCKET_AD_ACCOUNT_IDS: '999', META_PAGE_ID: undefined, META_IG_USER_ID: undefined });
  t.mock.method(console, 'warn', () => {});
  t.mock.method(global, 'fetch', graph([], { failRocket: true }));
  const load = await fresh().meta();
  assert.equal(total(rowsOf(load, 'ad_spend')), 20);
  const row = load.snapshots.find((s) => s.key === 'rocket_ad_accounts').rows[0];
  assert.equal(row.account, 'act_999');
  assert.equal(row.available, false);
  assert.match(row.reason, /no permission/);
  assert.doesNotMatch(row.reason, /test-token-123456/);
});

// LATAM wave 1 (2026-12-08): the LATAM Meta campaigns run in the Rocket account, next to Rocket and another program.
function graphWithLatam(calls) {
  return async (url) => {
    calls.push(String(url));
    const u = new URL(url), act = accountOf(url);
    if (!act) return response({ data: [] });
    if (u.searchParams.get('fields') === 'currency') return response({ currency: 'USD' });
    if (u.searchParams.get('breakdowns') === 'country') {
      return response({ data: act === '123'
        ? [{ country: 'CO', date_start: date, spend: '20', impressions: '1000', inline_link_clicks: '10' }]
        : [
          { campaign_name: 'launch_meta_co_202612', country: 'CO', date_start: date, spend: '30', impressions: '4000', inline_link_clicks: '40', actions: [{ action_type: 'offsite_conversion.fb_pixel_complete_registration', value: '2' }] },
          { campaign_name: 'launch_meta_mx_202612', country: 'MX', date_start: date, spend: '45', impressions: '6000', inline_link_clicks: '55' },
          { campaign_name: 'from-rocket-meta', country: 'EG', date_start: date, spend: '12.5', impressions: '20000', inline_link_clicks: '700' },
          { campaign_name: 'Canada brand', country: 'CA', date_start: date, spend: '80', impressions: '5000', inline_link_clicks: '20' },
        ] });
    }
    if (/outbound_clicks/.test(u.searchParams.get('fields') || '')) {
      return response({ data: act === '123' ? [] : [
        { campaign_name: 'launch_meta_co_202612', date_start: date, outbound_clicks: [{ action_type: 'outbound_click', value: '35' }] },
        { campaign_name: 'from-rocket-meta', date_start: date, outbound_clicks: [{ action_type: 'outbound_click', value: '600' }] },
      ] });
    }
    if (act === '123') return response({ data: [{ campaign_name: 'Boost LATAM', date_start: date, spend: '20', impressions: '1000', clicks: '30', inline_link_clicks: '10' }] });
    return response({ data: [
      { campaign_name: 'from-rocket-meta', date_start: date, spend: '12.5', impressions: '20000', clicks: '900', inline_link_clicks: '700' },
      { campaign_name: 'launch_meta_co_202612', date_start: date, spend: '30', impressions: '4000', clicks: '60', inline_link_clicks: '40', actions: [{ action_type: 'offsite_conversion.fb_pixel_complete_registration', value: '2' }] },
      { campaign_name: 'launch_meta_mx_202612', date_start: date, spend: '45', impressions: '6000', clicks: '70', inline_link_clicks: '55' },
      { campaign_name: 'Canada brand', date_start: date, spend: '80', impressions: '5000', clicks: '40', inline_link_clicks: '20' },
    ] });
  };
}

test('the LATAM launch campaigns of the Rocket account count as LATAM Meta, with their country split and outbound clicks', async (t) => {
  env(t, { META_TOKEN: 'test-token-123456', META_AD_ACCOUNT_ID: 'act_123', META_ROCKET_AD_ACCOUNT_IDS: 'act_999', META_PAGE_ID: undefined, META_IG_USER_ID: undefined });
  t.mock.method(global, 'fetch', graphWithLatam([]));
  const load = await fresh().meta();
  assert.equal(total(rowsOf(load, 'ad_spend', 'launch_meta_co_202612')), 30);
  assert.equal(total(rowsOf(load, 'ad_spend', 'launch_meta_mx_202612')), 45);
  assert.equal(total(rowsOf(load, 'ad_results', 'launch_meta_co_202612')), 2);
  assert.equal(rowsOf(load, 'ad_spend', 'Canada brand').length, 0, 'a campaign of another program still never reaches the dashboard');
  assert.equal(total(rowsOf(load, 'ad_outbound_clicks', 'launch_meta_co_202612')), 35);
  assert.equal(rowsOf(load, 'ad_outbound_clicks', 'from-rocket-meta').length, 0, 'Rocket keeps only its campaign rows');
  const geo = (metric, country) => total(load.metrics.filter((r) => r.metric === metric && r.dim === 'country' && r.dim_value === country));
  assert.equal(geo('ad_spend_geo', 'Colombia'), 50, 'main account 20 plus the LATAM campaign 30, one row per country and day');
  assert.equal(load.metrics.filter((r) => r.metric === 'ad_spend_geo' && r.dim_value === 'Colombia').length, 1);
  assert.equal(geo('ad_spend_geo', 'Mexico'), 45);
  assert.equal(geo('ad_results_geo', 'Colombia'), 2);
  assert.equal(geo('ad_spend_geo', 'EG') + geo('ad_spend_geo', 'Canada'), 0, 'Rocket and other programs add nothing to the LATAM country split');
  const where = (key) => total(load.metrics.filter((r) => r.metric === 'ad_spend_campaign_geo' && r.dim_value === key));
  assert.equal(where('latam|Colombia'), 50, 'campaign x country: the LATAM rows of both accounts meet in one row');
  assert.equal(where('latam|Mexico'), 45);
  assert.equal(where('latam|Canada'), 0, 'a campaign of another program has no campaign x country row');
  const snap = load.snapshots.find((s) => s.key === 'rocket_ad_accounts');
  assert.deepEqual(snap.rows, [{ account: 'act_999', available: true, campaigns: ['from-rocket-meta'], currency: 'USD', latam_campaigns: ['launch_meta_co_202612', 'launch_meta_mx_202612'] }]);
  const { separateRocket } = require('../lib/latamScope');
  const read = separateRocket(load.metrics.map((r) => ({ ...r, source: 'meta' })));
  assert.equal(total(read.filter((r) => r.source === 'meta' && r.metric === 'ad_spend')), 95, 'LATAM Meta: boost 20 + Colombia 30 + Mexico 45');
  assert.equal(total(read.filter((r) => r.source === 'meta_rocket' && r.metric === 'ad_spend')), 12.5);
});

test('if the country split of the LATAM campaigns fails, their campaign rows stay and the reason is kept without the token', async (t) => {
  env(t, { META_TOKEN: 'test-token-123456', META_AD_ACCOUNT_ID: 'act_123', META_ROCKET_AD_ACCOUNT_IDS: 'act_999', META_PAGE_ID: undefined, META_IG_USER_ID: undefined });
  t.mock.method(console, 'warn', () => {});
  const base = graphWithLatam([]);
  t.mock.method(global, 'fetch', async (url) => {
    const u = new URL(url);
    if (accountOf(url) === '999' && u.searchParams.get('breakdowns') === 'country') return failure(500, `{"error":{"message":"temporary"}} access_token=${process.env.META_TOKEN}`);
    return base(url);
  });
  const load = await fresh().meta();
  assert.equal(total(rowsOf(load, 'ad_spend', 'launch_meta_co_202612')), 30);
  const row = load.snapshots.find((s) => s.key === 'rocket_ad_accounts').rows[0];
  assert.equal(row.available, true);
  assert.match(row.latam_detail_error, /temporary/);
  assert.doesNotMatch(row.latam_detail_error, /test-token-123456/);
});

test('GA4 paid sessions of every Rocket campaign get their platform\'s Rocket name; LATAM keeps the rest', async (t) => {
  const { privateKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
  env(t, { GA4_PROPERTY_ID: '123', GA4_SERVICE_ACCOUNT: JSON.stringify({ client_email: 'test@example.test', private_key: privateKey.export({ type: 'pkcs8', format: 'pem' }) }) });
  t.mock.method(console, 'warn', () => {});
  const row = (source, medium, campaign, sessions) => ({ dimensionValues: ['20261203', source, medium, campaign].map((value) => ({ value })), metricValues: [{ value: String(sessions) }] });
  t.mock.method(global, 'fetch', async (url, opts) => {
    if (String(url).includes('oauth2.googleapis.com')) return response({ access_token: 'test' });
    const body = JSON.parse((opts && opts.body) || '{}');
    if ((body.dimensions || []).map((d) => d.name).join(',') === 'date,sessionManualSource,sessionManualMedium,sessionManualCampaignName,countryId,city') {
      return response({ rowCount: 6, rows: [row('google', 'cpc', 'from-rocket-search-en', 20), row('ig', 'paid_social', 'from-rocket-meta', 600), row('fb', 'paid_social', 'from-rocket-meta', 90),
        row('linkedin', 'paid_social', 'from-rocket', 3), row('instagram', 'paid_social', 'launch_latam_202611', 50), row('google', 'cpc', 'latam_search', 40)] });
    }
    return response({ rows: [] });
  });
  const load = await fresh().ga4();
  const paid = Object.fromEntries(load.metrics.filter((r) => r.metric === 'ga_paid_sessions').map((r) => [r.dim_value, r.value]));
  assert.deepEqual(paid, { google_ads_rocket: 20, meta_rocket: 690, linkedin_ads_rocket: 3, meta: 50, google_ads: 40 });
});
