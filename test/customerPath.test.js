'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const CP = require('../lib/customerPath');

const utmKey = (s, m, c, t) => [s, m, c, t].map((v) => String(v == null ? '' : v).trim().slice(0, 29)).join('|');
// One PostHog result row: day, source, medium, campaign, content, then FIELDS in order.
const res = (d, c, t, nums) => [d, 'meta', 'paid_social', c, t, ...CP.FIELDS.map((f) => nums[f] || 0)];
const head = (extra = {}) => ({ source: 'posthog', key: CP.KEY, from: '2026-10-01', to: '2026-12-15', pulled_at: '2026-12-16T12:00:00Z', rows: [{ available: true, rows: 3, parts: 1, day: 'UTC', ...extra }] });

test('customerPath: SQL has a LIMIT, the steps and the return windows', () => {
  const sql = CP.pathSql({ from: '2026-12-01', to: '2026-12-15', accountType: "'Customer'", firstTouchUtm: (f) => `'x' AS ${f}`, notTestUtm: '1' });
  assert.match(sql, /LIMIT \d+/);
  for (const e of ['account_verified', 'idea_submitted', 'analysis_ready', 'ui_built', 'deploy_completed', 'subscription_started']) assert.ok(sql.includes(e), e);
  assert.match(sql, /86400/);
  assert.match(sql, /backfill/, 'backfilled subscriptions are not payments');
  assert.deepEqual(CP.STEPS.map((s) => s.id), ['visits', 'started', 'accounts', 'verified', 'workspace', 'idea', 'blueprint', 'screens', 'published', 'paid']);
});

test('customerPath: result rows fold by day and tags, tests left out', () => {
  const rows = CP.rowsFrom([
    res('2026-12-10', 'launch_meta_mx_202612', 'feed_01', { accounts: 3, verified: 2, d1_eligible: 3, d1_back: 1 }),
    res('2026-12-10', 'launch_meta_mx_202612', 'feed_01', { accounts: 1, published: 1 }),
    ['2026-12-10', 'qa-source', 'test', 'qa', '', 9],
    ['not a day', 'meta', 'x', 'y', 'z', 1],
  ], utmKey, (t) => t.source === 'qa-source');
  assert.equal(rows.length, 1);
  assert.equal(rows[0].utm, 'meta|paid_social|launch_meta_mx_202612|feed_01');
  assert.equal(rows[0].accounts, 4);
  assert.equal(rows[0].verified, 2);
  assert.equal(rows[0].published, 1);
  assert.equal(rows[0].d1_back, 1);
});

test('customerPath: stored needs an available head and reads parts of the same window', () => {
  assert.equal(CP.stored([]).rows, null);
  assert.equal(CP.stored([{ ...head({ available: false }) }]).rows, null);
  const part = { source: 'posthog', key: `${CP.KEY}_1`, from: '2026-10-01', to: '2026-12-15', rows: [{ date: '2026-12-10', utm: 'a|b|c|d', accounts: 1 }] };
  const old = { source: 'posthog', key: `${CP.KEY}_1`, from: '2026-09-01', to: '2026-12-01', rows: [{ date: '2026-11-10', utm: 'a|b|c|d', accounts: 5 }] };
  const st = CP.stored([head(), part, old]);
  assert.equal(st.rows.length, 1);
  assert.equal(st.coverage.pulled_at, '2026-12-16T12:00:00Z');
});

test('customerPath: build joins spend, visits, starts and the cohort steps by campaign; costs per step', () => {
  const part = { source: 'posthog', key: `${CP.KEY}_1`, from: '2026-10-01', to: '2026-12-15', rows: [
    { date: '2026-12-10', utm: 'meta|paid_social|launch_meta_mx_202612|feed_01', accounts: 4, verified: 2, published: 1, d1_eligible: 4, d1_back: 2, d7_eligible: 0, d7_back: 0 },
    { date: '2026-12-11', utm: 'google|cpc|from-rocket-search-en|', accounts: 2, d1_eligible: 2, d1_back: 0 },
    { date: '2026-11-01', utm: 'meta|paid_social|launch_meta_mx_202612|feed_01', accounts: 50 },
  ] };
  const landHead = { source: 'ga4', key: 'executive_landing_utm', from: '2026-12-01', to: '2026-12-15', pulled_at: '2026-12-16T12:00:00Z', rows: [{ available: true }] };
  const land = { source: 'ga4', key: 'executive_landing_utm_1', from: '2026-12-01', to: '2026-12-15', rows: [{ date: '2026-12-10', campaign: 'launch_meta_mx_202612', sessions: 100 }] };
  const metrics = [
    { source: 'meta', metric: 'ad_spend', dim: 'campaign', dim_value: 'launch_meta_mx_202612', date: '2026-12-10', value: 40 },
    { source: 'google_ads_rocket', metric: 'ad_spend', dim: 'campaign', dim_value: 'from-rocket-search-en', date: '2026-12-11', value: 10 },
    { source: 'posthog', metric: 'ph_signup_starts_utm', dim_value: 'meta|paid_social|launch_meta_mx_202612|feed_01', date: '2026-12-10', value: 8 },
  ];
  const all = CP.build({ snapshots: [head(), part, landHead, land], metrics, from: '2026-12-01', to: '2026-12-15' });
  assert.equal(all.available, true);
  const mx = all.campaigns.find((c) => c.campaign === 'launch_meta_mx_202612');
  assert.equal(mx.spend, 40);
  assert.equal(mx.visits, 100);
  assert.equal(mx.started, 8);
  assert.equal(mx.accounts, 4, 'the November account is outside the dates');
  assert.equal(mx.cost.accounts, 10);
  assert.equal(mx.cost.published, 40);
  assert.equal(mx.cost.idea, null, 'no one at the step: no cost');
  assert.equal(mx.d1_rate, 0.5);
  assert.deepEqual(mx.platforms, ['meta']);
  const rocket = all.campaigns.find((c) => c.campaign === 'from-rocket-search-en');
  assert.deepEqual(rocket.platforms, ['google_ads']);
  assert.equal(all.totals.spend, 50);
  assert.equal(all.totals.accounts, 6);
  const only = CP.build({ snapshots: [head(), part], metrics, from: '2026-12-01', to: '2026-12-15', program: 'rocket' });
  assert.deepEqual(only.campaigns.map((c) => c.campaign), ['from-rocket-search-en']);
});

test('customerPath: no stored table still shows spend, visits and starts', () => {
  const metrics = [{ source: 'meta', metric: 'ad_spend', dim: 'campaign', dim_value: 'launch_meta_co_202612', date: '2026-12-10', value: 12.345 }];
  const b = CP.build({ snapshots: [], metrics, from: '2026-12-01', to: '2026-12-15' });
  assert.equal(b.available, false);
  assert.equal(b.campaigns[0].spend, 12.35);
  assert.equal(b.campaigns[0].accounts, 0);
});

test('customerPath: retention by campaign and program', () => {
  const part = { source: 'posthog', key: `${CP.KEY}_1`, from: '2026-10-01', to: '2026-12-15', rows: [
    { date: '2026-12-01', utm: 'a|b|launch_meta_mx_202612|x', accounts: 10, d1_eligible: 10, d1_back: 4, d7_eligible: 10, d7_back: 2 },
    { date: '2026-12-02', utm: 'a|b|from-rocket-meta|x', accounts: 5, d1_eligible: 5, d1_back: 5, d7_eligible: 0, d7_back: 0 },
  ] };
  const r = CP.retention({ snapshots: [head(), part] });
  assert.equal(r.total.accounts, 15);
  assert.equal(r.total.d1_rate, 0.6);
  assert.equal(r.total.d7_rate, 0.2);
  assert.equal(r.campaigns[0].campaign, 'launch_meta_mx_202612');
  const rk = CP.retention({ snapshots: [head(), part], program: 'rocket' });
  assert.equal(rk.total.accounts, 5);
  assert.equal(rk.total.d7_rate, null, 'no account old enough: no rate');
  assert.equal(CP.retention({ snapshots: [] }).available, false);
});
