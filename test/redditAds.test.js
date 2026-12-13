'use strict';
// Reddit Ads connector (lib/connectors.js redditAds, source reddit_ads), added 2026-12-08 for from-rocket-reddit: the
// OAuth refresh, the ad account, the campaign names and the report by day and campaign, spend in micros converted to
// US dollars, and the Rocket campaign read apart from LATAM (lib/latamScope.js reddit_ads_rocket).
const test = require('node:test');
const assert = require('node:assert/strict');

const ENV = {
  REDDIT_ADS_ACCOUNT_ID: 'k5j5ji4bipnt', REDDIT_ADS_CLIENT_ID: 'app-id-123', REDDIT_ADS_CLIENT_SECRET: 'app-secret-456789',
  REDDIT_ADS_REFRESH_TOKEN: 'refresh-token-abcdef',
};
const NOW = () => '2026-12-09';
const response = (data) => ({ ok: true, status: 200, text: async () => JSON.stringify(data) });
const failure = (status, text) => ({ ok: false, status, text: async () => text });
const fresh = () => { delete require.cache[require.resolve('../lib/connectors')]; return require('../lib/connectors'); };

// A fake Reddit: token endpoint, ad account, two pages of campaigns and a report. opts changes one answer.
function reddit(calls, opts = {}) {
  return async (url, init = {}) => {
    const u = new URL(String(url));
    calls.push({ url: String(url), method: init.method || 'GET', headers: init.headers || {}, body: init.body });
    if (u.host === 'www.reddit.com' && u.pathname === '/api/v1/access_token') {
      return response(opts.token || { access_token: 'access-1', token_type: 'bearer', expires_in: 3600, scope: 'adsread', refresh_token: ENV.REDDIT_ADS_REFRESH_TOKEN });
    }
    if (u.host === 'api.frankfurter.dev') return response({ rates: { '2026-12-08': { USD: 0.72 } } });
    assert.equal(u.host, 'ads-api.reddit.com');
    const path = u.pathname.replace('/api/v3', '');
    if (/^\/ad_accounts\/[^/]+$/.test(path)) {
      if (opts.bareOnly && path.includes('a2_')) return failure(404, '{"error":{"message":"not found"}}');
      return response({ data: { id: path.split('/').pop(), name: 'Think4Ever Global Inc', currency: opts.currency || 'USD', time_zone_id: 'America/New_York' } });
    }
    if (path.endsWith('/campaigns')) {
      if (opts.noCampaigns) return response({ message: 'unexpected' });
      if (u.searchParams.get('page') === '2') return response({ data: [{ id: 'c3', name: 'from-lovable-reddit' }], pagination: {} });
      return response({ data: [{ id: 'c1', name: 'from-rocket-reddit' }, { id: 'c2', name: 'Reddit LATAM test' }], pagination: { next_url: `${u.origin}${u.pathname}?page=2` } });
    }
    if (path.endsWith('/ads')) {
      if (opts.ads) return response(opts.ads);
      return response({ data: [
        { id: 'a1', name: 'image-en-switch', campaign_id: 'c1', effective_status: 'ACTIVE', click_url: 'https://go.think4ever.com/rocket?utm_source=reddit&utm_medium=paid_social&utm_campaign=from-rocket-reddit&utm_content=image-en-switch' },
        { id: 'a2', name: 'image-es-switch', campaign_id: 'c4', configured_status: 'ACTIVE', post_id: 't3_x' },
      ], pagination: {} });
    }
    if (path.endsWith('/reports')) {
      if (opts.report) return response(opts.report);
      return response({ data: { metrics: [
        { date: '2026-12-08', campaign_id: 'c1', impressions: 12000, clicks: 85, spend: 23450000 },
        { date: '2026-12-09T00:00:00Z', campaign_id: 'c1', impressions: 3000, clicks: 20, spend: 6000000 },
        { date: '2026-12-08', campaign_id: 'c2', impressions: 500, clicks: 2, spend: 1000000 },
        { date: '2026-12-10', campaign_id: 'c1', impressions: 9, clicks: 9, spend: 9000000 }, // after the window: left out
      ] } });
    }
    throw new Error(`unexpected call ${url}`);
  };
}
const rowsOf = (load, metric, campaign) => load.metrics.filter((r) => r.metric === metric && (!campaign || r.dim_value === campaign));
const total = (rows) => Math.round(rows.reduce((n, r) => n + Number(r.value || 0), 0) * 100) / 100;

test('Reddit Ads reads impressions, clicks and spend by day and campaign, spend from micros to US dollars', async (t) => {
  const calls = [];
  t.mock.method(global, 'fetch', reddit(calls));
  const load = await fresh().redditAds({ env: ENV, now: NOW });
  assert.equal(load.from, '2026-12-01');
  assert.equal(load.to, '2026-12-09');
  assert.equal(total(rowsOf(load, 'ad_spend', 'from-rocket-reddit')), 29.45, '23.45 + 6.00; the day after the window is left out');
  assert.equal(total(rowsOf(load, 'ad_impressions', 'from-rocket-reddit')), 15000);
  assert.equal(total(rowsOf(load, 'ad_clicks', 'from-rocket-reddit')), 105);
  assert.equal(total(rowsOf(load, 'ad_spend', 'Reddit LATAM test')), 1);
  assert.deepEqual([...new Set(load.metrics.map((r) => r.date))].sort(), ['2026-12-08', '2026-12-09']);
  assert.ok(load.metrics.every((r) => r.dim === 'campaign'));

  // OAuth: refresh token with the app id and secret in Basic auth, a User-Agent, then the access token as Bearer.
  const tok = calls[0];
  assert.equal(tok.method, 'POST');
  assert.equal(tok.headers.Authorization, `Basic ${Buffer.from('app-id-123:app-secret-456789').toString('base64')}`);
  assert.ok(tok.headers['User-Agent']);
  assert.deepEqual(Object.fromEntries(new URLSearchParams(tok.body)), { grant_type: 'refresh_token', refresh_token: 'refresh-token-abcdef' });
  const api = calls.filter((c) => c.url.startsWith('https://ads-api.reddit.com/api/v3/'));
  assert.ok(api.every((c) => c.headers.Authorization === 'Bearer access-1'));
  assert.ok(api[0].url.endsWith('/ad_accounts/a2_k5j5ji4bipnt'), 'the account is asked with its a2_ id');
  assert.equal(api.filter((c) => c.url.includes('/campaigns')).length, 2, 'both campaign pages');

  // One report call for the window, by day and campaign, in the account's time zone.
  const reports = api.filter((c) => c.url.endsWith('/reports'));
  assert.equal(reports.length, 1);
  assert.equal(reports[0].method, 'POST');
  assert.deepEqual(JSON.parse(reports[0].body), { data: {
    breakdowns: ['DATE', 'CAMPAIGN_ID'], fields: ['IMPRESSIONS', 'CLICKS', 'SPEND'],
    starts_at: '2026-12-01T00:00:00Z', ends_at: '2026-12-10T00:00:00Z', time_zone_id: 'America/New_York' } });

  const cov = load.snapshots.find((s) => s.key === 'ads_coverage').rows[0];
  assert.equal(cov.available, true);
  assert.equal(cov.account, 'a2_k5j5ji4bipnt');
  assert.equal(cov.unnamed, 0);
  assert.equal(cov.refresh_token_rotated, false);
  assert.equal(load.snapshots.find((s) => s.key === 'spend_currency').rows[0].currency, 'USD');
  assert.doesNotMatch(JSON.stringify(load), /app-secret-456789|refresh-token-abcdef|access-1/, 'no credential is stored');
});

test('Reddit ad URLs are read for the campaign map, and a bad URL or an unreadable list is flagged, not fatal', async (t) => {
  t.mock.method(global, 'fetch', reddit([]));
  const load = await fresh().redditAds({ env: ENV, now: NOW });
  const urls = load.snapshots.find((s) => s.key === 'ads_urls').rows;
  assert.deepEqual(urls.map((r) => [r.campaign, r.ad, r.status, !!r.url, r.fields || '']), [
    ['from-rocket-reddit', 'image-en-switch', 'ACTIVE', true, ''],
    ['Campaign c4', 'image-es-switch', 'ACTIVE', false, 'campaign_id,configured_status,id,name,post_id'],
  ]);
  const { campaignMap, logLines } = require('../lib/campaignMap');
  const snap = (rows) => [{ source: 'reddit_ads', key: 'ads_urls', pulled_at: '2026-12-13T22:00:00Z', rows }];
  const line = (rows) => logLines(campaignMap({ snapshots: snap(rows), today: '2026-12-13' })).find((l) => l.includes('reddit_ads tracking'));
  assert.match(line(urls), /rocket: from-rocket-reddit \[ACTIVE\] 1 ad -> go\.think4ever\.com\/rocket utm reddit\/paid_social\/from-rocket-reddit\/image-en-switch OK/);
  assert.match(line(urls), /no URL \(fields: campaign_id,configured_status,id,name,post_id\)/);
  // The us-es campaign sending its ads with the other campaign's name.
  assert.match(line([{ campaign: 'from-rocket-reddit-us-es', ad: 'x', status: 'ACTIVE', url: 'https://go.think4ever.com/rocket/es?utm_source=reddit&utm_medium=paid_social&utm_campaign=from-rocket-reddit' }]),
    /utm_campaign from-rocket-reddit differs from the campaign name/);
  assert.match(line([{ campaign: 'from-rocket-reddit-us-es', ad: 'x', status: 'ACTIVE', url: 'https://go.think4ever.com/rocket' }]), /no utm_campaign; utm_source or utm_medium missing/);

  t.mock.method(global, 'fetch', reddit([], { ads: { message: 'unexpected' } }));
  const bad = await fresh().redditAds({ env: ENV, now: NOW });
  assert.equal(total(rowsOf(bad, 'ad_clicks', 'from-rocket-reddit')), 105, 'the report is still stored');
  assert.equal(bad.snapshots.find((s) => s.key === 'ads_urls').rows[0].available, false);
  assert.match(line(bad.snapshots.find((s) => s.key === 'ads_urls').rows), /reddit_ads tracking: not read \(Reddit Ads ad list not recognized\)/);
});

test('the connector is reddit_ads, needs the four service variables, and its Rocket campaign is read apart from LATAM', async (t) => {
  for (const [k, v] of Object.entries(ENV)) { const before = process.env[k]; process.env[k] = v; t.after(() => { if (before === undefined) delete process.env[k]; else process.env[k] = before; }); }
  t.mock.method(global, 'fetch', reddit([]));
  const C = fresh();
  assert.equal(C.configured('reddit_ads'), true);
  const load = await C.connectors.reddit_ads();
  assert.equal(load.source, 'reddit_ads');
  const { separateCampaigns } = require('../lib/latamScope');
  const read = separateCampaigns(load.metrics.map((r) => ({ ...r, source: load.source })));
  const spend = (source) => total(read.filter((r) => r.source === source && r.metric === 'ad_spend'));
  // The real today ends the window here, so the Rocket total is what the load holds for it (23.45 on Dec 8 at least).
  assert.equal(spend('reddit_ads_rocket'), total(rowsOf(load, 'ad_spend', 'from-rocket-reddit')), 'from-rocket-reddit is Rocket spend');
  assert.ok(spend('reddit_ads_rocket') >= 23.45);
  assert.equal(spend('reddit_ads'), 1, 'only the other campaign stays as LATAM Reddit spend');
  const before = process.env.REDDIT_ADS_REFRESH_TOKEN;
  delete process.env.REDDIT_ADS_REFRESH_TOKEN;
  assert.equal(C.configured('reddit_ads'), false);
  process.env.REDDIT_ADS_REFRESH_TOKEN = before;
});

test('a Reddit account billed in another currency is converted to US dollars at the day rate', async (t) => {
  t.mock.method(global, 'fetch', reddit([], { currency: 'CAD' }));
  const load = await fresh().redditAds({ env: ENV, now: () => '2026-12-08' });
  assert.equal(total(rowsOf(load, 'ad_spend', 'from-rocket-reddit')), 16.88, '23.45 CAD x 0.72');
  assert.equal(load.snapshots.find((s) => s.key === 'spend_currency').rows[0].currency, 'CAD');
});

test('the bare ad account id is tried when the API does not know the a2_ form, and spend_micro is read too', async (t) => {
  const calls = [];
  t.mock.method(global, 'fetch', reddit(calls, { bareOnly: true, report: { data: { metrics: [{ date: '2026-12-08', campaign_id: 'c1', impressions: 10, clicks: 1, spend_micro: 2500000 }] } } }));
  const load = await fresh().redditAds({ env: ENV, now: NOW });
  assert.ok(calls.some((c) => c.url.endsWith('/ad_accounts/k5j5ji4bipnt')));
  assert.ok(calls.some((c) => c.url.endsWith('/ad_accounts/k5j5ji4bipnt/reports')));
  assert.equal(total(rowsOf(load, 'ad_spend', 'from-rocket-reddit')), 2.5);
  const { redditAdsAccountIds, redditSpend } = fresh();
  assert.deepEqual(redditAdsAccountIds('a2_k5j5ji4bipnt'), ['a2_k5j5ji4bipnt', 'k5j5ji4bipnt']);
  assert.deepEqual(redditAdsAccountIds('https://ads.reddit.com/x'), []);
  assert.equal(redditSpend({ spend: 1234567 }), 1.234567);
});

test('a refused token, an unreadable report or campaign list fail the sync instead of storing zeros', async (t) => {
  t.mock.method(global, 'fetch', reddit([], { token: { error: 'invalid_grant' } }));
  await assert.rejects(fresh().redditAds({ env: ENV, now: NOW }), (e) => /token refresh failed \(invalid_grant\)/.test(e.message) && !/app-secret|refresh-token-abc/.test(e.message));
  t.mock.restoreAll();
  t.mock.method(global, 'fetch', reddit([], { report: { rows: [] } }));
  await assert.rejects(fresh().redditAds({ env: ENV, now: NOW }), /report not recognized/);
  t.mock.restoreAll();
  t.mock.method(global, 'fetch', reddit([], { noCampaigns: true }));
  await assert.rejects(fresh().redditAds({ env: ENV, now: NOW }), /campaign list not recognized/);
  t.mock.restoreAll();
  t.mock.method(global, 'fetch', reddit([], { report: { data: { metrics: [{ campaign_id: 'c1', impressions: 1 }] } } }));
  await assert.rejects(fresh().redditAds({ env: ENV, now: NOW }), /without a date/);
});

test('an account with no delivery yet is an empty load, and a refresh token Reddit replaced is flagged', async (t) => {
  t.mock.method(global, 'fetch', reddit([], { report: { data: { metrics: [] } }, token: { access_token: 'a', refresh_token: 'new-refresh-token' } }));
  const load = await fresh().redditAds({ env: ENV, now: NOW });
  assert.equal(load.metrics.length, 0);
  const cov = load.snapshots.find((s) => s.key === 'ads_coverage').rows[0];
  assert.equal(cov.rows, 0);
  assert.equal(cov.refresh_token_rotated, true);
});

test('reddit with a paid medium is the Reddit platform; organic Reddit posts are not', () => {
  const paid = require('../public/js/paid');
  assert.equal(paid.platform('reddit', 'paid_social'), 'reddit');
  assert.equal(paid.platform('Reddit', 'cpc'), 'reddit');
  assert.equal(paid.platform('reddit', 'community'), null);
  const channels = require('../public/js/channels');
  assert.equal(channels.campaign('rocket').sources.reddit_ads, 'reddit_ads_rocket');
  assert.equal(channels.campaign('lovable').sources.reddit_ads, 'reddit_ads_lovable');
});
