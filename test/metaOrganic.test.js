'use strict';
// Organic views of the Facebook page and the Instagram accounts (lib/connectors.js metaOrganic, 2026-12-14): the page is
// read with its own Page token, Instagram views come as range totals (metric_type=total_value) split into days, and
// days read in an earlier sync are not asked again.
const test = require('node:test');
const assert = require('node:assert/strict');
const { metaOrganic, organicIgIds } = require('../lib/connectors');
const { buildCampaignFunnel } = require('../lib/campaignFunnel');

const BASE = 'https://graph.facebook.com/v26.0';
const FROM = '2026-11-01';
const TO = '2026-12-14';
const SYSTEM = 'system-user-token-abcdef';
const PAGE = 'page-own-token-123456';
const response = (data) => ({ ok: true, status: 200, text: async () => JSON.stringify(data) });
const failure = (status, text) => ({ ok: false, status, text: async () => text });
const shift = (d, n) => { const x = new Date(`${d}T12:00:00Z`); x.setUTCDate(x.getUTCDate() + n); return x.toISOString().slice(0, 10); };
const total = (load, metric, dimValue) => load.metrics.filter((r) => r.metric === metric && (!dimValue || r.dim_value === dimValue)).reduce((n, r) => n + r.value, 0);
const store = (metrics = [], snapshots = []) => ({ async list(kind) { return kind === 'metric' ? metrics : kind === 'snapshot' ? snapshots : []; } });
const ENV = { META_PAGE_TOKEN: SYSTEM, META_PAGE_ID: '777', META_IG_ORGANIC_IDS: '111, 222 333' };

// Fake Graph API with the behavior seen on 2026-12-14: page insights only with the Page token, page_impressions gone,
// Instagram views only as metric_type=total_value (the total of since..until-1, exact sums).
function graph({ views = {}, pageViews = {}, calls = [], failIg = null } = {}) {
  return async (url) => {
    calls.push(String(url));
    const u = new URL(url);
    const tok = u.searchParams.get('access_token');
    const parts = u.pathname.split('/').filter(Boolean);
    const id = parts[1];
    if (id === '777' && parts.length === 2) return response({ id: '777', access_token: PAGE });
    if (id === '777') {
      if (tok !== PAGE) return failure(400, '{"error":{"message":"(#190) This method must be called with a Page Access Token","code":190}}');
      if (u.searchParams.get('metric') !== 'page_media_view') return failure(400, '{"error":{"message":"(#100) The value must be a valid insights metric","code":100}}');
      const values = [];
      for (let d = u.searchParams.get('since'); d < u.searchParams.get('until'); d = shift(d, 1)) if (pageViews[d]) values.push({ value: pageViews[d], end_time: `${shift(d, 1)}T08:00:00+0000` });
      return response({ data: [{ name: 'page_media_view', period: 'day', values }] });
    }
    if (parts.length === 2) return response({ id, username: `think4ever.${id}` });
    if (failIg) { const f = failIg(id, u); if (f) return f; }
    if (u.searchParams.get('metric_type') !== 'total_value') return failure(400, '{"error":{"message":"(#100) The following metrics (views) should be specified with parameter metric_type total_value","code":100}}');
    let sum = 0;
    for (let d = u.searchParams.get('since'); d < u.searchParams.get('until'); d = shift(d, 1)) sum += (views[id] || {})[d] || 0;
    return response({ data: [{ name: 'views', period: 'day', total_value: { value: sum } }] });
  };
}

test('the Facebook page is read with its own Page token and only with page_media_view', async (t) => {
  const calls = [];
  t.mock.method(global, 'fetch', graph({ calls, pageViews: { '2026-12-01': 120, '2026-12-13': 80 } }));
  const load = await metaOrganic({ from: FROM, to: TO, base: BASE, env: { ...ENV, META_IG_ORGANIC_IDS: '' }, store: store() });
  assert.deepEqual(load.coverage.facebook, { available: true, metric: 'page_media_view' });
  assert.equal(total(load, 'organic_views', 'Facebook'), 200);
  assert.deepEqual(load.metrics.filter((r) => r.dim_value === 'Facebook').map((r) => r.date).sort(), ['2026-12-01', '2026-12-13']);
  assert.ok(calls.filter((c) => /\/777\/insights/.test(c)).every((c) => c.includes(`access_token=${PAGE}`)), 'insights use the Page token');
  assert.ok(!calls.some((c) => /page_impressions/.test(c)), 'page_impressions no longer exists');
  assert.equal(load.coverage.instagram.available, false);
});

test('a page error is reported without the token and does not stop Instagram', async (t) => {
  t.mock.method(console, 'warn', () => {});
  const calls = [];
  const fake = graph({ calls, views: { 111: { '2026-12-10': 5 } } });
  t.mock.method(global, 'fetch', async (url) => (/\/777\/insights/.test(url) ? failure(400, `{"error":{"message":"(#10) no access ${PAGE}","code":10}}`) : fake(url)));
  const load = await metaOrganic({ from: FROM, to: TO, base: BASE, env: { ...ENV, META_IG_ORGANIC_IDS: '111' }, store: store() });
  assert.equal(load.coverage.facebook.available, false);
  assert.ok(!load.coverage.facebook.error.includes(PAGE), 'the page token is scrubbed');
  assert.equal(total(load, 'organic_views', 'Instagram'), 5);
});

test('Instagram range totals become exact daily rows per account and their sum per day', async (t) => {
  const views = {
    111: { '2026-11-03': 40, '2026-12-08': 7930, '2026-12-09': 3713, '2026-12-14': 146 },
    222: { '2026-12-11': 41 },
    333: {},
  };
  const calls = [];
  t.mock.method(global, 'fetch', graph({ calls, views }));
  const load = await metaOrganic({ from: FROM, to: TO, base: BASE, env: ENV, store: store() });
  const rows = (id) => Object.fromEntries(load.metrics.filter((r) => r.metric === 'organic_views_account' && r.dim_value === id).map((r) => [r.date, r.value]));
  assert.deepEqual(rows('111'), views[111]);
  assert.deepEqual(rows('222'), views[222]);
  assert.deepEqual(rows('333'), {});
  assert.equal(total(load, 'organic_views', 'Instagram'), 40 + 7930 + 3713 + 146 + 41);
  assert.equal(load.metrics.find((r) => r.metric === 'organic_views' && r.date === '2026-12-08').value, 7930);
  const ig = load.coverage.instagram;
  assert.equal(ig.available, true);
  assert.equal(ig.complete, true);
  assert.deepEqual(ig.accounts.map((a) => [a.id, a.username, a.read_from, a.read_to]), [['111', 'think4ever.111', FROM, TO], ['222', 'think4ever.222', FROM, TO], ['333', 'think4ever.333', FROM, TO]]);
  const igCalls = calls.filter((c) => /metric=views/.test(c));
  assert.ok(igCalls.every((c) => c.includes(`access_token=${SYSTEM}`)), 'Instagram is read with the system user token');
  // 44 days and 3 accounts: day by day would be 132 calls. The empty account costs one call per 30-day range.
  assert.equal(calls.filter((c) => /\/333\/insights/.test(c)).length, 2);
  assert.ok(igCalls.length < 40, `${igCalls.length} Instagram calls`);
});

test('days read in an earlier sync come from the store; only new days and the last 3 are asked again', async (t) => {
  const views = { 111: { '2026-11-03': 40, '2026-12-12': 10, '2026-12-14': 146 } };
  const calls = [];
  t.mock.method(global, 'fetch', graph({ calls, views }));
  const before = store(
    [{ source: 'meta', metric: 'organic_views_account', date: '2026-11-03', dim: 'ig_account', dim_value: '111', value: 40 },
      { source: 'meta', metric: 'organic_views_account', date: '2026-12-12', dim: 'ig_account', dim_value: '111', value: 4 },
      { source: 'meta', metric: 'organic_views_account', date: '2026-11-04', dim: 'ig_account', dim_value: '999', value: 9 }],
    [{ source: 'meta', key: 'organic_coverage', from: FROM, to: '2026-12-12', rows: [{ instagram: { accounts: [{ id: '111', username: 'think4ever.latam', read_from: FROM, read_to: '2026-12-12' }] } }] }],
  );
  const load = await metaOrganic({ from: FROM, to: TO, base: BASE, env: { ...ENV, META_IG_ORGANIC_IDS: '111' }, store: before });
  const igCalls = calls.filter((c) => /\/111\//.test(c));
  assert.ok(igCalls.every((c) => new URL(c).searchParams.get('since') >= '2026-12-12'), 'nothing before the refresh days is asked again');
  assert.ok(!calls.some((c) => /\/111\?fields=username/.test(c)), 'a known username is not asked again');
  const rows = Object.fromEntries(load.metrics.filter((r) => r.metric === 'organic_views_account').map((r) => [r.date, r.value]));
  assert.deepEqual(rows, { '2026-11-03': 40, '2026-12-12': 10, '2026-12-14': 146 }, 'an old day is kept and a refreshed day takes the new value');
  assert.equal(load.coverage.instagram.accounts[0].username, 'think4ever.latam');
  assert.ok(!load.metrics.some((r) => r.dim_value === '999'), 'an account no longer configured is dropped');
});

test('the call limit stops a sync where it is, and the next sync goes on from there', async (t) => {
  const views = { 111: { '2026-11-10': 3, '2026-12-01': 5, '2026-12-13': 8 } };
  t.mock.method(global, 'fetch', graph({ views }));
  // 9 calls: the username, 6 for November (one day with views) and 2 of December's range, which is left unfinished.
  const env = { ...ENV, META_IG_ORGANIC_IDS: '111', META_ORGANIC_MAX_CALLS: '9' };
  const first = await metaOrganic({ from: FROM, to: TO, base: BASE, env, store: store() });
  const acc = first.coverage.instagram.accounts[0];
  assert.equal(acc.read_to, '2026-11-30', 'only whole ranges count as read');
  assert.deepEqual(first.metrics.filter((r) => r.metric === 'organic_views_account').map((r) => r.date), ['2026-11-10']);
  assert.match(acc.error, /Call limit/);
  assert.equal(first.coverage.instagram.complete, false);
  const kept = first.metrics.filter((r) => r.metric === 'organic_views_account');
  const second = await metaOrganic({ from: FROM, to: TO, base: BASE, env: { ...env, META_ORGANIC_MAX_CALLS: '' }, store: store(kept.map((r) => ({ source: 'meta', ...r })), [{ source: 'meta', key: 'organic_coverage', from: FROM, to: TO, rows: [first.coverage] }]) });
  assert.deepEqual(Object.fromEntries(second.metrics.filter((r) => r.metric === 'organic_views_account').map((r) => [r.date, r.value])), views[111]);
  assert.equal(second.coverage.instagram.complete, true);
});

test('a Meta rate limit stops every account and keeps what was read before', async (t) => {
  const calls = [];
  t.mock.method(global, 'fetch', graph({ calls, views: { 111: { '2026-12-13': 8 } }, failIg: () => failure(400, '{"error":{"message":"(#4) Application request limit reached","code":4}}') }));
  const before = store(
    [{ source: 'meta', metric: 'organic_views_account', date: '2026-11-20', dim: 'ig_account', dim_value: '111', value: 12 }],
    [{ source: 'meta', key: 'organic_coverage', from: FROM, to: '2026-12-10', rows: [{ instagram: { accounts: [{ id: '111', username: 'a', read_from: FROM, read_to: '2026-12-10' }, { id: '222', username: 'b', read_from: FROM, read_to: '2026-12-10' }] } }] }],
  );
  const load = await metaOrganic({ from: FROM, to: TO, base: BASE, env: { ...ENV, META_IG_ORGANIC_IDS: '111 222' }, store: before });
  assert.equal(total(load, 'organic_views', 'Instagram'), 12);
  assert.ok(load.coverage.instagram.accounts.every((a) => /rate limit/.test(a.error) && a.read_to === '2026-12-10'));
  // Accounts are read in parallel, so each may have one call out when the first rate limit answer arrives.
  assert.ok(calls.filter((c) => /metric=views/.test(c)).length <= 2, 'no call after the rate limit');
});

test('the accounts list falls back to META_IG_USER_ID, which the ad loader keeps as one id', () => {
  assert.deepEqual(organicIgIds({ META_IG_ORGANIC_IDS: '1, 2;2 x 3' }), ['1', '2', '3']);
  assert.deepEqual(organicIgIds({ META_IG_USER_ID: '17841480742057329' }), ['17841480742057329']);
  assert.deepEqual(organicIgIds({}), []);
});

test('the Executive funnel names the Instagram accounts read', () => {
  const funnel = buildCampaignFunnel({
    from: '2026-12-01', to: '2026-12-14', monthEnd: '2026-12-31', sources: [], monthTarget: {}, eventRows: [],
    metricRows: [{ source: 'meta', metric: 'organic_views', date: '2026-12-08', dim: 'platform', dim_value: 'Instagram', value: 7930 }],
    snapshots: [{ source: 'meta', key: 'organic_coverage', from: '2026-10-01', to: '2026-12-14', rows: [{
      facebook: { available: false, reason: 'META_PAGE_ID is not configured.' },
      instagram: { available: true, accounts: [{ id: '1', read_to: '2026-12-14' }, { id: '2', read_to: '2026-12-14' }, { id: '3', read_to: null }] },
    }] }],
  });
  const rows = funnel.stages.find((s) => s.id === 'impressions').breakdowns.find((x) => x.title === 'By network and platform').rows;
  const ig = rows.find((r) => /Instagram/.test(r.network));
  assert.equal(ig.network, 'Instagram accounts (2)');
  assert.equal(ig.value, 7930);
});
