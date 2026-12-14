'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { plan, mergeDelta, logLine } = require('../lib/adsSync');

const NOW = Date.parse('2026-12-14T15:00:00Z');

test('plan: ad platforms read a full load first and every 30 days, a 7-day delta otherwise; other sources are untouched', () => {
  assert.equal(plan('ga4', {}, { now: NOW }), null);
  assert.deepEqual(plan('meta', {}, { now: NOW }), { mode: 'full', reason: 'no full load on record' });
  const recent = { last_full: '2026-12-10T08:00:00Z', full_from: '2026-10-01' };
  assert.deepEqual(plan('meta', recent, { now: NOW }), { mode: 'delta', from: '2026-12-08', last_full: '2026-12-10' });
  assert.equal(plan('google_ads', recent, { now: NOW, full: true }).mode, 'full', 'Full reload');
  assert.equal(plan('reddit_ads', { last_full: '2026-11-14T08:00:00Z', full_from: '2026-12-08' }, { now: NOW }).mode, 'full', '30 days after the last full');
  assert.equal(plan('linkedin_ads', { last_full: '2026-12-10T08:00:00Z' }, { now: NOW }).mode, 'full', 'no start date on record');
  assert.equal(plan('meta', recent, { now: NOW, env: { ADS_DELTA_DAYS: '3' } }).from, '2026-12-12');
  assert.equal(plan('meta', recent, { now: NOW, env: { ADS_FULL_EVERY_DAYS: '2' } }).mode, 'full');
});

test('mergeDelta: parts, dated rows, boosts and coverage keep the stored history before the delta', () => {
  const from = '2026-12-08';
  const stored = [
    { source: 'google_ads', key: 'ad_click_detail', from: '2026-10-01', to: '2026-12-13', pulled_at: '2026-12-13T10:00:00Z', rows: [{ available: true, rows: 3, chunks: 1, truncated: false }] },
    { source: 'google_ads', key: 'ad_click_detail_1', from: '2026-10-01', to: '2026-12-13', note: 'detail', rows: [{ date: '2026-11-02', clicks: 1 }, { date: '2026-12-07', clicks: 2 }, { date: '2026-12-09', clicks: 9 }] },
    { source: 'google_ads', key: 'ad_click_detail_1', from: '2026-10-01', to: '2026-12-12', rows: [{ date: '2026-11-01', clicks: 99 }] },
    { source: 'google_ads', key: 'daily', from: '2026-10-01', to: '2026-12-13', rows: [{ date: '2026-12-01', n: 1 }, { date: '2026-12-10', n: 5 }] },
    { source: 'google_ads', key: 'rocket_boosts', from: '2026-10-01', to: '2026-12-13', rows: [{ campaign_id: '1', post_urn: 'old' }, { campaign_id: '2', post_urn: 'b' }] },
    { source: 'google_ads', key: 'ads_coverage', from: '2026-10-01', to: '2026-12-13', rows: [{ available: true }] },
    { source: 'google_ads', key: 'outbound_coverage', from: '2026-10-01', to: '2026-12-13', rows: [{ available: false, reason: 'failed' }] },
    { source: 'google_ads', key: 'spend_currency', from: '2026-10-01', to: '2026-12-13', rows: [{ currency: 'USD' }] },
  ];
  const delta = [
    { key: 'ad_click_detail', from, to: '2026-12-14', rows: [{ available: true, rows: 2, chunks: 1, truncated: false }] },
    { key: 'ad_click_detail_1', from, to: '2026-12-14', note: 'detail', rows: [{ date: '2026-12-09', clicks: 4 }, { date: '2026-12-14', clicks: 1 }] },
    { key: 'daily', from, to: '2026-12-14', rows: [{ date: '2026-12-10', n: 6 }] },
    { key: 'rocket_boosts', from, to: '2026-12-14', rows: [{ campaign_id: '1', post_urn: 'new' }] },
    { key: 'ads_coverage', from, to: '2026-12-14', rows: [{ available: true }] },
    { key: 'outbound_coverage', from, to: '2026-12-14', rows: [{ available: true }] },
    { key: 'spend_currency', from, to: '2026-12-14', rows: [{ currency: 'USD', method: 'none' }] },
    { key: 'social_accounts', from: '2026-10-16', to: '2026-12-14', rows: [{ account: 'x' }] },
  ];
  const out = mergeDelta(delta, stored, from);
  const get = (k) => out.find((s) => s.key === k);
  assert.deepEqual(get('ad_click_detail'), { key: 'ad_click_detail', from: '2026-10-01', to: '2026-12-14', note: undefined, rows: [{ available: true, rows: 4, chunks: 1, truncated: false }] });
  assert.deepEqual(get('ad_click_detail_1').rows.map((r) => `${r.date} ${r.clicks}`), ['2026-12-09 4', '2026-12-14 1', '2026-11-02 1', '2026-12-07 2'], 'the delta, then the stored rows before it (only the parts of the stored head)');
  assert.equal(get('ad_click_detail_1').from, '2026-10-01');
  assert.deepEqual(get('daily'), { key: 'daily', from: '2026-10-01', to: '2026-12-14', note: undefined, rows: [{ date: '2026-12-10', n: 6 }, { date: '2026-12-01', n: 1 }] });
  assert.deepEqual(get('rocket_boosts').rows, [{ campaign_id: '1', post_urn: 'new' }, { campaign_id: '2', post_urn: 'b' }]);
  assert.equal(get('ads_coverage').from, '2026-10-01', 'coverage over the whole stored window');
  assert.equal(get('outbound_coverage').from, from, 'the full load could not read it: only the delta days are covered');
  assert.deepEqual([get('spend_currency').from, get('spend_currency').rows[0].method], ['2026-10-01', 'none']);
  assert.equal(get('social_accounts').from, '2026-10-16', 'a table with its own window stays as it is');
  assert.equal(out.filter((s) => s.key === 'ad_click_detail_1').length, 1);
});

test('mergeDelta: a table the delta could not read while the stored one could stops the sync', () => {
  const stored = [
    { key: 'ads_coverage', from: '2026-10-01', to: '2026-12-13', rows: [{ available: true }] },
    { key: 'ad_click_detail', from: '2026-10-01', to: '2026-12-13', rows: [{ available: true, rows: 0, chunks: 0 }] },
  ];
  assert.throws(() => mergeDelta([{ key: 'ads_coverage', from: '2026-12-08', to: '2026-12-14', rows: [{ available: false, reason: 'boom' }] }], stored, '2026-12-08'), /ads_coverage could not be read .*boom.*stays as it was/);
  assert.throws(() => mergeDelta([{ key: 'ad_click_detail', from: '2026-12-08', to: '2026-12-14', rows: [{ available: false, reason: 'gaql' }] }], stored, '2026-12-08'), /ad_click_detail could not be read/);
  // Nothing stored yet: the delta's own window.
  const first = mergeDelta([{ key: 'ad_click_detail', from: '2026-12-08', to: '2026-12-14', rows: [{ available: true, rows: 1, chunks: 1 }] }, { key: 'ad_click_detail_1', from: '2026-12-08', to: '2026-12-14', rows: [{ date: '2026-12-09' }] }], [], '2026-12-08');
  assert.deepEqual(first.map((s) => `${s.key} ${s.from}`), ['ad_click_detail 2026-12-08', 'ad_click_detail_1 2026-12-08']);
});

test('ingest: a delta replaces only the daily facts from its first day on and records the mode', async (t) => {
  const store = require('../lib/store');
  const ingest = require('../lib/ingest');
  const stored = {
    metric: ['meta|ad_spend|2026-12-01|campaign|A', 'meta|ad_spend|2026-12-08|campaign|A', 'meta|ad_spend|2026-12-09|campaign|B', 'meta|ad_clicks_campaign_geo|2026-12-02|campaign_country|global|India'],
    snapshot: ['meta|ads_coverage|2026-10-01|2026-12-13'],
  };
  const steps = [];
  let status = null;
  t.mock.method(store, 'keys', async (kind, prefix) => stored[kind].filter((k) => k.startsWith(prefix)));
  t.mock.method(store, 'removeKeys', async (kind, keys) => { steps.push(`remove ${kind}: ${keys.join(', ')}`); });
  t.mock.method(store, 'upsert', async (kind, k, row) => { if (kind === 'metric' || kind === 'snapshot') steps.push(`write ${kind}: ${k}`); if (kind === 'source') status = row; });
  t.mock.method(store, 'list', async () => []);
  const r = await ingest({ source: 'meta', from: '2026-10-01', to: '2026-12-14', range: { from: '2026-12-08' }, sync: { mode: 'delta', from: '2026-12-08', last_full: '2026-12-10' },
    metrics: [{ metric: 'ad_spend', date: '2026-12-08', dim: 'campaign', dim_value: 'A', value: 3 }],
    snapshots: [{ key: 'ads_coverage', from: '2026-10-01', to: '2026-12-14', rows: [{ available: true }] }] }, 'connector');
  assert.deepEqual(steps, [
    'write metric: meta|ad_spend|2026-12-08|campaign|A',
    'write snapshot: meta|ads_coverage|2026-10-01|2026-12-14',
    'remove metric: meta|ad_spend|2026-12-09|campaign|B',
    'remove snapshot: meta|ads_coverage|2026-10-01|2026-12-13',
  ], 'December 1 and 2 stay; December 9 is gone from the platform, so it goes');
  assert.equal(r.mode, 'delta');
  assert.deepEqual([status.sync_mode, status.delta_from, status.last_full, status.window], ['delta', '2026-12-08', undefined, '2026-10-01 to 2026-12-14']);
  await ingest({ source: 'meta', from: '2026-10-01', to: '2026-12-14', sync: { mode: 'full', reason: 'asked' }, metrics: [], snapshots: [] }, 'connector');
  assert.deepEqual([status.sync_mode, status.delta_from, status.full_from, status.last_full === status.last_sync], ['full', '', '2026-10-01', true]);
});

test('logLine names the mode and the window', () => {
  assert.equal(logLine('meta', { mode: 'delta', from: '2026-12-08', last_full: '2026-12-10' }, { from: '2026-10-01', to: '2026-12-14' }, { metrics: 10, snapshots: 2 }),
    'ads sync meta delta 2026-12-08..2026-12-14 (last full 2026-12-10): 10 daily rows, 2 tables');
  assert.equal(logLine('ga4', null, {}, {}), null);
});
