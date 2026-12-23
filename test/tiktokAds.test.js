'use strict';
// TikTok Ads connector (lib/connectors.js tiktokAds, source tiktok_ads), added 2026-12-21 for launch_tiktok_glb_202612: the
// ad account, the campaigns and the report by day, spend converted to US dollars, the ads with their links, and the
// campaign read in Global launch, apart from LATAM (tiktok_ads_global).
const test = require('node:test');
const assert = require('node:assert/strict');

const ENV = { TIKTOK_ADS_ACCESS_TOKEN: 'tiktok-secret-token', TIKTOK_ADS_ADVERTISER_ID: '7000000000000000001', TIKTOK_ADS_SINCE: '2026-12-20' };
const NOW = () => '2026-12-23';
const NAME = 'launch_tiktok_glb_202612';
const response = (data) => ({ ok: true, status: 200, text: async () => JSON.stringify(data) });
const fresh = () => { delete require.cache[require.resolve('../lib/connectors')]; return require('../lib/connectors'); };
const LINK = 'https://think4ever.ai/start?utm_source=tiktok&utm_medium=paid_social&utm_campaign=__CAMPAIGN_NAME__&utm_term=__AID_NAME__&utm_content=__CID_NAME__';

// A fake TikTok. opts.answers replaces the answer of a path; opts.pages splits the campaigns in two pages.
function tiktok(calls, opts = {}) {
  return async (url, init = {}) => {
    const u = new URL(String(url));
    calls.push({ url: String(url), method: init.method || 'GET', headers: init.headers || {}, q: Object.fromEntries(u.searchParams) });
    if (u.host === 'api.frankfurter.dev') return response({ rates: { '2026-12-22': { USD: 0.72 } } });
    assert.equal(u.host, 'business-api.tiktok.com');
    const path = u.pathname.replace('/open_api/v1.3', '');
    const list = (rows, total = 1) => response({ code: 0, message: 'OK', data: { list: rows, page_info: { page: Number(u.searchParams.get('page') || 1), total_page: total } } });
    if (opts.answers && opts.answers[path]) return response(opts.answers[path]);
    if (path === '/advertiser/info/') return list([{ advertiser_id: ENV.TIKTOK_ADS_ADVERTISER_ID, name: 'Think4Ever Global', currency: opts.currency || 'USD', timezone: 'Etc/GMT+5', display_timezone: 'America/Bogota' }]);
    if (path === '/campaign/get/') {
      const one = { campaign_id: 'c1', campaign_name: NAME, objective_type: 'TRAFFIC', budget_mode: 'BUDGET_MODE_DYNAMIC_DAILY_BUDGET', budget: 60, operation_status: 'ENABLE', secondary_status: 'CAMPAIGN_STATUS_ENABLE', create_time: '2026-12-21 14:00:00' };
      const two = { campaign_id: 'c2', campaign_name: 'TikTok LATAM test', operation_status: 'DISABLE', budget_mode: 'BUDGET_MODE_INFINITE', budget: 0 };
      if (opts.pages) return list(u.searchParams.get('page') === '2' ? [two] : [one], 2);
      return list([one, two]);
    }
    if (path === '/adgroup/get/') return list([{ adgroup_id: 'g1', adgroup_name: 'builders', campaign_id: 'c1', operation_status: 'ENABLE', budget_mode: 'BUDGET_MODE_INFINITE', budget: 0, schedule_type: 'SCHEDULE_START_END', schedule_start_time: '2026-12-22 05:22:00', schedule_end_time: '2027-01-06 04:59:00', optimization_goal: 'CLICK', bid_type: 'BID_TYPE_NO_BID', age_groups: ['AGE_25_34'], gender: 'GENDER_UNLIMITED', languages: ['en'], placements: ['PLACEMENT_TIKTOK'] }]);
    if (path === '/ad/get/') return list([{ ad_id: 'a1', ad_name: 'taco 01', adgroup_id: 'g1', adgroup_name: 'builders', campaign_id: 'c1', campaign_name: NAME, ad_text: 'Build it today', landing_page_url: LINK, operation_status: 'ENABLE', secondary_status: 'AD_STATUS_DELIVERY_OK', create_time: '2026-12-21 14:10:00' }]);
    if (path === '/report/integrated/get/') {
      const day = (date, id, spend, impressions, clicks) => ({ dimensions: { stat_time_day: `${date} 00:00:00`, [u.searchParams.get('data_level') === 'AUCTION_AD' ? 'ad_id' : 'campaign_id']: id }, metrics: { spend, impressions, clicks, campaign_name: id === 'c2' ? 'TikTok LATAM test' : NAME, ad_name: 'taco 01', adgroup_name: 'builders' } });
      if (u.searchParams.get('data_level') === 'AUCTION_AD') return list([day('2026-12-22', 'a1', '50.5', '9000', '80')]);
      return list([day('2026-12-22', 'c1', '50.50', '9000', '80'), day('2026-12-23', 'c1', '10.00', '1000', '9'), day('2026-12-22', 'c2', '1.00', '100', '1')]);
    }
    throw new Error(`unexpected call ${url}`);
  };
}
const total = (load, metric, campaign) => Math.round(load.metrics.filter((r) => r.metric === metric && r.dim_value === campaign).reduce((n, r) => n + Number(r.value), 0) * 100) / 100;
const snap = (load, key) => load.snapshots.find((s) => s.key === key);

test('TikTok Ads reads impressions, clicks and spend by day and campaign, in the days of the ad account', async (t) => {
  const calls = [];
  t.mock.method(global, 'fetch', tiktok(calls));
  const load = await fresh().tiktokAds({ env: ENV, now: NOW });
  assert.equal(load.from, '2026-12-20');
  assert.equal(load.to, '2026-12-23');
  assert.equal(load.tz, 'America/Bogota');
  assert.equal(total(load, 'ad_spend', NAME), 60.5);
  assert.equal(total(load, 'ad_impressions', NAME), 10000);
  assert.equal(total(load, 'ad_clicks', NAME), 89);
  const api = calls.filter((c) => c.url.includes('business-api.tiktok.com'));
  assert.ok(api.every((c) => c.method === 'GET' && c.headers['Access-Token'] === ENV.TIKTOK_ADS_ACCESS_TOKEN), 'read only, token in the header');
  assert.ok(calls.every((c) => !c.url.includes(ENV.TIKTOK_ADS_ACCESS_TOKEN)), 'never in the URL');
  assert.doesNotMatch(JSON.stringify(load), /tiktok-secret-token/, 'no credential is stored');
  const report = api.find((c) => c.q.data_level === 'AUCTION_CAMPAIGN').q;
  assert.deepEqual(JSON.parse(report.dimensions), ['campaign_id', 'stat_time_day']);
  assert.deepEqual(JSON.parse(report.filtering), [{ field_name: 'campaign_status', filter_type: 'IN', filter_value: '["STATUS_ALL"]' }], 'deleted campaigns keep their spend');
});

test('the campaign is Global launch: tiktok_ads_global, apart from LATAM, and its visits are paid TikTok', async (t) => {
  t.mock.method(global, 'fetch', tiktok([]));
  const load = await fresh().tiktokAds({ env: ENV, now: NOW });
  const { separateCampaigns } = require('../lib/latamScope');
  const read = separateCampaigns(load.metrics.map((r) => ({ ...r, source: 'tiktok_ads' })));
  const spend = (s) => read.filter((r) => r.source === s && r.metric === 'ad_spend').reduce((n, r) => n + r.value, 0);
  assert.equal(spend('tiktok_ads_global'), 60.5);
  assert.equal(spend('tiktok_ads'), 1);
  const paid = require('../public/js/paid');
  assert.equal(paid.platform('tiktok', 'paid_social'), 'tiktok');
  assert.equal(paid.platform('tiktok', 'social'), null, 'organic posts are not ads');
});

test('the registers hold the campaign, its budget, and the ad with the UTM its visits carry', async (t) => {
  t.mock.method(global, 'fetch', tiktok([]));
  const load = await fresh().tiktokAds({ env: ENV, now: NOW });
  const c = snap(load, 'campaign_register').rows.find((r) => r.id === 'c1');
  assert.equal(c.status, 'Active');
  assert.equal(c.daily_budget, 60);
  assert.equal(c.start, '2026-12-22');
  assert.equal(c.end, '2027-01-05', '04:59 UTC of January 6 is still January 5 in the ad account');
  const ad = snap(load, 'ads_register').rows[0];
  assert.equal(ad.delivery, 'Active');
  assert.equal(ad.utm_campaign, NAME);
  assert.equal(ad.utm_content, 'taco 01');
  assert.match(snap(load, 'ads_urls').rows[0].url, /utm_campaign=launch_tiktok_glb_202612&utm_term=builders&utm_content=taco%2001$/);
  assert.equal(load.ad_days.length, 1);
  assert.equal(load.ad_days[0].spend, 50.5);
  const { tiktokUrl } = require('../lib/adPlatforms');
  assert.equal(tiktokUrl({ landing_page_url: 'https://x.co/a?utm_source=tiktok#top', utm_params: [{ key: 'utm_source', value: 'other' }, { key: 'utm_campaign', value: '__CAMPAIGN_NAME__' }] }, NAME), `https://x.co/a?utm_source=tiktok&utm_campaign=${NAME}#top`);
  assert.equal(tiktokUrl({ landing_page_url: 'https://x.co/?p=__PLACEMENT__' }, NAME), 'https://x.co/?p=__PLACEMENT__');
});

test('spend in another currency is converted at the day rate, and every page is read', async (t) => {
  t.mock.method(global, 'fetch', tiktok([], { currency: 'CAD', pages: true }));
  const load = await fresh().tiktokAds({ env: ENV, now: () => '2026-12-22' });
  assert.equal(total(load, 'ad_spend', NAME), 36.36, '50.50 CAD x 0.72; the day after the window is left out');
  assert.equal(snap(load, 'spend_currency').rows[0].currency, 'CAD');
  assert.equal(snap(load, 'ads_coverage').rows[0].named, 2);
});

test('a window over 30 days is asked in parts that do not overlap', async (t) => {
  const calls = [];
  t.mock.method(global, 'fetch', tiktok(calls));
  await fresh().tiktokAds({ env: ENV, now: () => '2027-02-05' });
  const parts = calls.filter((c) => c.q.data_level === 'AUCTION_CAMPAIGN').map((c) => [c.q.start_date, c.q.end_date]);
  assert.deepEqual(parts, [['2026-12-20', '2027-01-18'], ['2027-01-19', '2027-02-05']]);
});

test('an error TikTok sends with HTTP 200 fails the sync instead of storing zeros, without showing the token', async (t) => {
  const run = async (answers) => { t.mock.restoreAll(); t.mock.method(global, 'fetch', tiktok([], { answers })); return fresh().tiktokAds({ env: ENV, now: NOW }); };
  await assert.rejects(run({ '/advertiser/info/': { code: 40105, message: `Access token tiktok-secret-token is incorrect` } }), (e) => /40105/.test(e.message) && !/tiktok-secret-token/.test(e.message));
  await assert.rejects(run({ '/report/integrated/get/': { code: 40002, message: 'bad' } }), /40002/);
  await assert.rejects(run({ '/report/integrated/get/': { code: 0, data: {} } }), /without a list/);
  await assert.rejects(run({ '/report/integrated/get/': { code: 0, data: { list: [{ dimensions: { campaign_id: 'c1' }, metrics: {} }] } } }), /without its day/);
  await assert.rejects(run({ '/report/integrated/get/': { code: 0, data: { list: [{ dimensions: { campaign_id: 'c1', stat_time_day: '2026-12-22' }, metrics: {} }] } } }), /without its spend/);
  await assert.rejects(run({ '/campaign/get/': { code: 0, data: { list: Array.from({ length: 1000 }, (_, i) => ({ campaign_id: String(i) })) } } }), /without its page count/);
  t.mock.restoreAll();
  t.mock.method(global, 'fetch', async () => ({ ok: false, status: 500, text: async () => 'bad token tiktok-secret-token' }));
  await assert.rejects(fresh().tiktokAds({ env: ENV, now: NOW }), (e) => /500/.test(e.message) && !/tiktok-secret-token/.test(e.message));
  await assert.rejects(run({ '/advertiser/info/': { code: 0, data: { list: [] } } }), /did not return the ad account/);
  await assert.rejects(fresh().tiktokAds({ env: { ...ENV, TIKTOK_ADS_ADVERTISER_ID: 'abc' }, now: NOW }), /not a TikTok ad account id/);
});

test('no delivery yet is an empty load, and unreadable ads never lose the campaign rows', async (t) => {
  t.mock.method(global, 'fetch', tiktok([], { answers: { '/report/integrated/get/': { code: 0, data: { list: [], page_info: { total_page: 1 } } } } }));
  assert.equal((await fresh().tiktokAds({ env: ENV, now: NOW })).metrics.length, 0);
  t.mock.restoreAll();
  t.mock.method(global, 'fetch', tiktok([], { answers: { '/ad/get/': { code: 40001, message: 'no permission' }, '/adgroup/get/': { code: 40001, message: 'no permission' } } }));
  const load = await fresh().tiktokAds({ env: ENV, now: NOW });
  assert.equal(total(load, 'ad_spend', NAME), 60.5);
  assert.equal(load.change_log.available, false);
});

test('tiktok_ads needs its two service variables', (t) => {
  const keys = ['TIKTOK_ADS_ACCESS_TOKEN', 'TIKTOK_ADS_ADVERTISER_ID'], before = keys.map((k) => process.env[k]);
  t.after(() => keys.forEach((k, i) => { if (before[i] === undefined) delete process.env[k]; else process.env[k] = before[i]; }));
  for (const k of keys) process.env[k] = ENV[k];
  assert.equal(fresh().configured('tiktok_ads'), true);
  delete process.env.TIKTOK_ADS_ACCESS_TOKEN;
  assert.equal(fresh().configured('tiktok_ads'), false);
});
