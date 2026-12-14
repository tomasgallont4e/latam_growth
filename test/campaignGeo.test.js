'use strict';
// Where each campaign is serving (2026-12-08): campaign × country rows from Google Ads, Meta, GA4 and PostHog
// (lib/geo.js, dim campaign_country) and the country table of each campaign's Acquisition tab (views/campaignGeo.js).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const crypto = require('node:crypto');
const geo = require('../lib/geo');

function env(t, values) {
  for (const [key, value] of Object.entries(values)) {
    const before = process.env[key]; process.env[key] = value;
    t.after(() => { if (before === undefined) delete process.env[key]; else process.env[key] = before; });
  }
}
const response = (data) => ({ ok: true, text: async () => JSON.stringify(data) });
const rowsOf = (load, metric) => load.metrics.filter((r) => r.metric === metric);
const byWhere = (rows) => Object.fromEntries(rows.map((r) => [r.dim_value, r.value]));

test('every source reads a country to the same English name', () => {
  assert.equal(geo.fromCode('BR'), 'Brazil');
  assert.equal(geo.fromCode('us'), 'United States');
  assert.equal(geo.fromCode(''), 'Unknown');
  assert.equal(geo.fromCode('(not set)'), 'Unknown');
  assert.equal(geo.fromCode('ZZ'), 'Unknown');
  assert.equal(geo.fromName('Brazil'), 'Brazil');
  assert.equal(geo.fromName('brazil'), 'Brazil');
  assert.equal(geo.fromName('Turkey'), geo.fromCode('TR'));
  assert.equal(geo.fromName('Czech Republic'), geo.fromCode('CZ'));
  assert.equal(geo.fromName('(not set)'), 'Unknown');
  assert.equal(geo.fromName(''), 'Unknown');
  assert.equal(geo.fromName('MX'), 'Mexico');
  assert.equal(geo.key('rocket', 'Brazil'), 'rocket|Brazil');
});

test('Meta: country insights also give campaign × country rows, apart from the country goal rows', async (t) => {
  env(t, { META_TOKEN: 'test-token', META_AD_ACCOUNT_ID: 'act_123' });
  delete process.env.META_ROCKET_AD_ACCOUNT_IDS;
  const { connectors } = require('../lib/connectors');
  t.mock.method(global, 'fetch', async (url) => {
    const u = new URL(url);
    if (u.searchParams.get('breakdowns') === 'country') {
      assert.match(u.searchParams.get('fields'), /campaign_name/);
      return response({ data: [
        { campaign_name: 'launch_latam_202611', country: 'CO', date_start: '2026-12-01', spend: '60', impressions: '6000', inline_link_clicks: '50' },
        { campaign_name: 'launch_latam_202611_b', country: 'CO', date_start: '2026-12-01', spend: '40', impressions: '4000', inline_link_clicks: '30' },
        { campaign_name: 'from-rocket-meta', country: 'IN', date_start: '2026-12-01', spend: '5', impressions: '900', inline_link_clicks: '9' },
        { campaign_name: 'from-anything-meta', country: '', date_start: '2026-12-01', spend: '1', impressions: '10', inline_link_clicks: '0' },
      ] });
    }
    if (u.searchParams.get('fields') === 'currency') return response({ currency: 'USD' });
    return response({ data: [] });
  });
  const load = await connectors.meta();
  assert.deepEqual(byWhere(rowsOf(load, 'ad_impressions_campaign_geo')), { 'latam|Colombia': 10000, 'rocket|India': 900, 'anything|Unknown': 10 });
  assert.deepEqual(byWhere(rowsOf(load, 'ad_spend_campaign_geo')), { 'latam|Colombia': 100, 'rocket|India': 5, 'anything|Unknown': 1 });
  assert.deepEqual(byWhere(rowsOf(load, 'ad_clicks_campaign_geo')), { 'latam|Colombia': 80, 'rocket|India': 9, 'anything|Unknown': 0 });
  assert.ok(rowsOf(load, 'ad_spend_campaign_geo').every((r) => r.dim === 'campaign_country'));
  // The country goal rows are unchanged: every campaign of the account, by country.
  assert.equal(rowsOf(load, 'ad_impressions_geo').reduce((n, r) => n + r.value, 0), 10910);
});

test('Google Ads: user locations by campaign, location ids read to country names', async (t) => {
  env(t, { GOOGLE_ADS_DEVELOPER_TOKEN: 'd', GOOGLE_ADS_CUSTOMER_ID: '931-161-4388', GOOGLE_ADS_CLIENT_ID: 'c', GOOGLE_ADS_CLIENT_SECRET: 's', GOOGLE_ADS_REFRESH_TOKEN: 'r' });
  const { connectors } = require('../lib/connectors');
  t.mock.method(global, 'fetch', async (url, opts) => {
    if (url.includes('oauth2.googleapis.com')) return response({ access_token: 'test' });
    const q = JSON.parse(opts.body).query;
    if (/customer\.currency_code/.test(q)) return response([{ results: [{ customer: { currencyCode: 'USD' } }] }]);
    if (/FROM geo_target_constant WHERE geo_target_constant\.resource_name IN/.test(q) && /country_code/.test(q)) {
      assert.match(q, /'geoTargetConstants\/2840'/);
      return response([{ results: [{ geoTargetConstant: { id: '2840', countryCode: 'US' } }, { geoTargetConstant: { id: '2356', countryCode: 'IN' } }] }]);
    }
    if (/campaign\.name, user_location_view/.test(q)) {
      return response([{ results: [
        { segments: { date: '2026-12-04' }, campaign: { name: 'from-rocket-search-en' }, userLocationView: { countryCriterionId: '2840' }, metrics: { costMicros: '2000000', impressions: '300', clicks: '12' } },
        { segments: { date: '2026-12-04' }, campaign: { name: 'from-rocket-search-es' }, userLocationView: { countryCriterionId: '2840' }, metrics: { costMicros: '1000000', impressions: '100', clicks: '3' } },
        { segments: { date: '2026-12-04' }, campaign: { name: 'from-rocket-search-en' }, userLocationView: { countryCriterionId: '2356' }, metrics: { costMicros: '500000', impressions: '50', clicks: '1' } },
        { segments: { date: '2026-12-04' }, campaign: { name: 'Gmail' }, userLocationView: { countryCriterionId: '9999' }, metrics: { costMicros: '0', impressions: '7', clicks: '0' } },
      ] }]);
    }
    if (/user_location_view/.test(q)) return response([{ results: [] }]);
    return response([{ results: [] }]);
  });
  const load = await connectors.google_ads();
  assert.deepEqual(byWhere(rowsOf(load, 'ad_impressions_campaign_geo')), { 'rocket|United States': 400, 'rocket|India': 50, 'latam|Unknown': 7 });
  assert.deepEqual(byWhere(rowsOf(load, 'ad_spend_campaign_geo')), { 'rocket|United States': 3, 'rocket|India': 0.5, 'latam|Unknown': 0 });
  assert.deepEqual(byWhere(rowsOf(load, 'ad_clicks_campaign_geo')), { 'rocket|United States': 15, 'rocket|India': 1, 'latam|Unknown': 0 });
});

test('GA4: sessions by campaign and country, tests left out; with no UTM the entry page decides', async (t) => {
  const { privateKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
  env(t, { GA4_PROPERTY_ID: '123', GA4_SERVICE_ACCOUNT: JSON.stringify({ client_email: 'test@example.test', private_key: privateKey.export({ type: 'pkcs8', format: 'pem' }) }) });
  const { connectors } = require('../lib/connectors');
  // Global launch visits count from launch.COUNT_FROM (Dec 13, 6:00 pm), so the rows are dated after it.
  const row = (source, medium, campaign, country, sessions, landing = '/latam') => ({ dimensionValues: ['20261214', source, medium, campaign, country, landing].map((value) => ({ value })), metricValues: [{ value: String(sessions) }] });
  t.mock.method(global, 'fetch', async (url, opts) => {
    if (url.includes('oauth2.googleapis.com')) return response({ access_token: 'test' });
    const body = JSON.parse(opts.body);
    if ((body.dimensions || []).map((d) => d.name).join(',') === 'date,sessionManualSource,sessionManualMedium,sessionManualCampaignName,countryId,landingPage,city') {
      return response({ rowCount: 9, rows: body.offset ? [row('google', 'qa', 'from-rocket', 'US', 99), row('(direct)', '(none)', '(not set)', 'MX', 4),
        // No UTM: /start and /fr/start are the global launch, /es/start LATAM, /rocket Rocket. A LATAM code wins on /fr/start.
        row('(direct)', '(none)', '(not set)', 'US', 6, '/start'), row('(direct)', '(none)', '(not set)', 'FR', 3, '/fr/start'), row('(direct)', '(none)', '(not set)', 'CO', 2, '/es/start'),
        row('(direct)', '(none)', '(not set)', 'IN', 1, '/rocket'), row('an', 'paid_social', 'launch_meta_co_202612', 'CO', 8, '/fr/start')]
        : [row('google', 'cpc', 'from-rocket-search-en', 'US', 30, '/rocket'), row('g2', 'referral', 'from-rocket', 'US', 5), row('instagram', 'paid_social', 'launch_latam_202611', '(not set)', 7)] });
    }
    return response({ rows: [] });
  });
  const load = await connectors.ga4();
  assert.deepEqual(byWhere(rowsOf(load, 'ga_campaign_geo_sessions')), { 'rocket|United States': 35, 'latam|Unknown': 7, 'latam|Mexico': 4,
    'global|United States': 6, 'global|France': 3, 'latam|Colombia': 10, 'rocket|India': 1 });
});

// The country table, drawn in the same harness as test/earlyBuilders.test.js.
const FILES = ['paid.js', 'clickSplit.js', 'channels.js', 'measurement.js', 'ui.js', 'charts.js', 'funnels.js', 'aggregate.js', 'views/campaignGeo.js', 'app.js'];
function dashboard() {
  const elements = new Map();
  const App = { views: {}, render() {}, store: () => undefined, resolve: (x) => x, api: () => new Promise(() => {}), targets: { ensure() {}, strip: () => '' } };
  const context = vm.createContext({ window: { App }, location: { hash: '' }, document: {
    getElementById(id) {
      if (!elements.has(id)) elements.set(id, { options: [{ value: 'day' }], addEventListener() {} });
      return elements.get(id);
    },
  } });
  for (const file of FILES) vm.runInContext(fs.readFileSync(path.join(__dirname, '../public/js', file), 'utf8'), context, { filename: file });
  App.S.from = '2026-12-01'; App.S.to = '2026-12-08'; App.S.exInt = true;
  App.S.data = { metrics: [], snapshots: [], events: [], sources: [] };
  return App;
}
const m = (source, metric, dim_value, value, date = '2026-12-04') => ({ source, metric, date, dim: 'campaign_country', dim_value, value });

test('Acquisition country table: one row per country for the campaign, sources not synced yet said so', () => {
  const A = dashboard();
  const rocket = A.channels.campaign('rocket');
  assert.match(A.campaignGeo(rocket), /Waiting for the next sync/);
  A.S.data.metrics = [
    m('google_ads', 'ad_impressions_campaign_geo', 'rocket|United States', 400), m('google_ads', 'ad_clicks_campaign_geo', 'rocket|United States', 15), m('google_ads', 'ad_spend_campaign_geo', 'rocket|United States', 3),
    m('meta', 'ad_impressions_campaign_geo', 'rocket|India', 900), m('meta', 'ad_spend_campaign_geo', 'rocket|India', 5),
    m('meta', 'ad_impressions_campaign_geo', 'rocket|Unknown', 10000),
    m('ga4', 'ga_campaign_geo_sessions', 'rocket|United States', 35), m('ga4', 'ga_campaign_geo_sessions', 'rocket|Brazil', 2),
    m('meta', 'ad_impressions_campaign_geo', 'latam|Colombia', 10000),
    m('google_ads', 'ad_impressions_campaign_geo', 'rocket|Canada', 99, '2026-11-20'),
  ];
  const html = A.campaignGeo(rocket);
  const order = ['India', 'United States', 'Brazil', 'Unknown (no location)'].map((c) => html.indexOf(`<td class="">${c}</td>`));
  assert.ok(order.every((i) => i > 0), 'every country of the campaign has a row');
  assert.deepEqual([...order].sort((a, b) => a - b), order, 'most impressions first, Unknown last');
  assert.ok(!html.includes('Colombia'), 'another campaign stays out');
  assert.ok(!html.includes('Canada'), 'dates outside the window stay out');
  assert.match(html, /<b>Total<\/b><\/td><td class="td-num[^"]*">11,300<\/td>/);
  assert.match(html, /ads seen in 2 countries · 37 sessions · 0 accounts/);
  assert.match(html, /LinkedIn Ads, PostHog have not sent countries yet/);
  // Unknown keeps its own row even when more than 15 countries fold into "Other countries".
  A.S.data.metrics.push(...Array.from({ length: 16 }, (_, i) => m('ga4', 'ga_campaign_geo_sessions', `rocket|${['Chile', 'Peru', 'Spain', 'France', 'Italy', 'Japan', 'Kenya', 'Ghana', 'Nepal', 'Iraq', 'Oman', 'Qatar', 'Cuba', 'Fiji', 'Mali', 'Chad'][i]}`, 1)));
  const many = A.campaignGeo(rocket);
  assert.match(many, /Other \d+ countries/);
  assert.match(many, /<td class="">Unknown \(no location\)<\/td><td class="td-num[^"]*">10,000<small>/);
  const empty = A.campaignGeo(A.channels.campaign('anything'));
  assert.match(empty, /No Anything\.com countries in these dates/);
});

test('Acquisition country layers: the picked layer orders the table and the bars, LinkedIn Ads joins the ad columns', () => {
  const A = dashboard();
  const rocket = A.channels.campaign('rocket');
  A.S.data.metrics = [
    m('meta', 'ad_impressions_campaign_geo', 'rocket|India', 900), m('meta', 'ad_clicks_campaign_geo', 'rocket|India', 4),
    m('linkedin_ads', 'ad_impressions_campaign_geo', 'rocket|United States', 300), m('linkedin_ads', 'ad_clicks_campaign_geo', 'rocket|United States', 12), m('linkedin_ads', 'ad_spend_campaign_geo', 'rocket|United States', 20),
    m('ga4', 'ga_campaign_geo_sessions', 'rocket|Egypt', 50), m('ga4', 'ga_campaign_geo_sessions', 'rocket|India', 5),
  ];
  const rowOrder = (html, names) => names.map((c) => html.indexOf(`<td class="">${c}</td>`));
  const sorted = (a) => a.every((i) => i > 0) && [...a].sort((x, y) => x - y).join() === a.join();
  // Default layer: impressions, with the LinkedIn impressions in the split column.
  let html = A.campaignGeo(rocket);
  assert.match(html, /data-geo-layer="impressions" aria-pressed="true"/);
  assert.ok(sorted(rowOrder(html, ['India', 'United States', 'Egypt'])));
  assert.match(html, /<td class="">United States<\/td><td class="td-num[^"]*">300<small> · 25%<\/small><\/td>.*?<td class="td-num">0 · 0 · 300<\/td>/);
  assert.match(html, /Ad impressions by country/);
  // Clicks layer: the United States leads, and the split column shows clicks.
  A.store = (k) => (k === 't4e-growth-geo-layer' ? 'clicks' : undefined);
  html = A.campaignGeo(rocket);
  assert.match(html, /data-geo-layer="clicks" aria-pressed="true"/);
  assert.ok(sorted(rowOrder(html, ['United States', 'India', 'Egypt'])));
  assert.match(html, /Top countries · Clicks/);
  assert.match(html, /Google · Meta · LinkedIn \(clicks\)/);
  // Sessions layer: Egypt leads.
  A.store = (k) => (k === 't4e-growth-geo-layer' ? 'sessions' : undefined);
  html = A.campaignGeo(rocket);
  assert.ok(sorted(rowOrder(html, ['Egypt', 'India', 'United States'])));
  assert.match(html, /data-geo-map data-geo-key="rocket" data-from="2026-12-01" data-to="2026-12-08" data-layer="sessions"/);
  // A layer with nothing in the dates says so instead of drawing an empty map.
  A.store = (k) => (k === 't4e-growth-geo-layer' ? 'accounts' : undefined);
  assert.match(A.campaignGeo(rocket), /No accounts in these dates/);
});

test('Country rates: each one against the campaign average, few data left out, cost per account lower is better', () => {
  const A = dashboard();
  const rocket = A.channels.campaign('rocket');
  const country = (name, impressions, clicks, spend, sessions, accounts) => [
    m('google_ads', 'ad_impressions_campaign_geo', `rocket|${name}`, impressions), m('google_ads', 'ad_clicks_campaign_geo', `rocket|${name}`, clicks),
    m('google_ads', 'ad_spend_campaign_geo', `rocket|${name}`, spend), m('ga4', 'ga_campaign_geo_sessions', `rocket|${name}`, sessions),
    m('posthog', 'ph_accounts_campaign_geo', `rocket|${name}`, accounts),
  ];
  // Averages over the known countries: CTR 600 / 35,000 = 1.71%, click → account 57 / 600 = 9.5%, cost per account $380 / 57 = $6.67.
  A.S.data.metrics = [...country('United States', 20000, 440, 200, 300, 40), ...country('India', 10000, 100, 150, 60, 5), ...country('Brazil', 5000, 60, 30, 40, 12),
    m('meta', 'ad_impressions_campaign_geo', 'rocket|Unknown', 9000), m('posthog', 'ph_accounts_campaign_geo', 'rocket|Unknown', 30)];
  const { judge, RATES } = A.campaignGeo;
  const R = Object.fromEntries(RATES.map((r) => [r.key, r]));
  const { list } = A.campaignGeo.countries('rocket', A.S.from, A.S.to);
  const known = list.filter((r) => r.country !== 'Unknown');
  const avg = known.reduce((t, r) => { for (const f of ['impressions', 'clicks', 'spend', 'sessions', 'accounts']) t[f] += r[f]; return t; }, { impressions: 0, clicks: 0, spend: 0, sessions: 0, accounts: 0 });
  const row = (n) => known.find((r) => r.country === n);
  assert.deepEqual([judge(R.ctr, row('United States'), avg).tone, judge(R.ctr, row('United States'), avg).step], ['better', 2], '2.2% vs 1.71% is 28% better');
  assert.equal(judge(R.ctr, row('India'), avg).tone, 'worse');
  assert.equal(judge(R.acct, row('United States'), avg).tone, 'near', '9.1% vs 9.5% is within 10%');
  assert.equal(judge(R.cpa, row('India'), avg).tone, 'few', '5 accounts are under the minimum of 10');
  assert.equal(judge(R.cpa, row('United States'), avg).tone, 'better', '$5.00 per account under the $6.67 average is better');

  // With nothing kept in the browser, the block opens on click → account, since some country has 50 clicks.
  const html = A.campaignGeo(rocket);
  assert.match(html, /data-layer="acct"/);
  assert.match(html, /Rate vs Rocket average/);
  assert.match(html, /Click → account by country/);
  assert.match(html, /Brazil is the best at 20%/);
  assert.match(html, /India is the lowest at 5\.0%/);
  // The table: each count with its rate under it, and the total row with the average.
  assert.match(html, /2\.20% CTR <span class="geo-d better">▲ \+0\.49 pts<\/span>/);
  assert.match(html, /<b>Total<\/b>.*1\.71% CTR <span class="geo-d near">average<\/span>/s);
  assert.match(html, /The averages leave out the row with no location/);

  // Cost per account: India has too few accounts and is listed apart; a cheaper country reads blue with a ▼.
  A.store = (k, v) => (v === undefined ? 'cpa' : null);
  const cpa = A.campaignGeo(rocket);
  assert.match(cpa, /Cost per account vs Rocket average/);
  assert.match(cpa, /Few data, not compared \(under 10 accounts\): India \(5\)/);
  assert.match(cpa, /\$5\.00 per account <span class="geo-d better">▼ −\$1\.67<\/span>/);
  assert.match(cpa, /Brazil is the best at \$2\.50/);
});
