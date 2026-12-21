'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const R = require('../lib/records');

test('records: validation of each type', () => {
  assert.equal(R.parseReason({}).error, 'id of the change is required');
  assert.deepEqual(R.parseReason({ id: 'x|1', reason: '  Lowered   CPC  ' }).row, { id: 'x|1', reason: 'Lowered CPC' });
  assert.ok(R.parseMeta({ platform: 'tiktok', campaign: 'a' }).error);
  const m = R.parseMeta({ platform: 'meta', campaign: 'Launch_Meta_MX', owner: 'Ana', goal: '300 accounts' });
  assert.equal(m.key, 'meta|launch_meta_mx');
  assert.ok(R.parsePlan({ platform: 'meta', from: '2026-12-10', to: '2026-12-01', amount_usd: 10 }).error);
  assert.ok(R.parsePlan({ platform: 'meta', from: '2026-12-01', to: '2026-12-10', amount_usd: 0 }).error);
  assert.ok(R.parsePlan({ platform: 'meta', section: 'mars', from: '2026-12-01', to: '2026-12-10', amount_usd: 5 }).error);
  const p = R.parsePlan({ platform: 'meta', section: 'latam', from: '2026-12-01', to: '2026-12-10', amount_usd: '$1,000' }, 'p1');
  assert.equal(p.row.amount_usd, 1000);
  assert.equal(p.key, 'p1');
  assert.ok(R.parseMkt({ type: 'prize', date: '2026-12-01', title: 'Prize' }).error, 'a cost needs an amount');
  assert.ok(R.parseMkt({ type: 'x_post', date: '2026-12-01', title: 'Post', link: 'javascript:alert(1)' }).error);
  const x = R.parseMkt({ type: 'x_post', date: '2026-12-01', title: 'Launch thread', link: 'https://x.com/a/1', section: 'nope' }, 'm1');
  assert.equal(x.row.section, 'all');
  assert.equal(x.row.cost_usd, null);
  assert.ok(R.parseLanding({ date: '2026-12-01', page: '', change: 'x' }).error);
  assert.equal(R.parseLanding({ date: '2026-12-01', page: 'https://go.think4ever.com/ES/Start/?a=1', change: 'Hero' }, 'l1').row.page, '/es/start');
});

test('records: landing page paths', () => {
  assert.equal(R.pagePath('go.think4ever.com/rocket/es/'), '/rocket/es');
  assert.equal(R.pagePath('es/start'), '/es/start');
  assert.equal(R.pagePath('https://go.think4ever.com'), '/');
  assert.equal(R.pagePath('/start#top'), '/start');
});

test('records: reasons and owner/goal merge into the existing views', () => {
  const v = R.withReasons({ total: 2, changes: [{ id: 'a' }, { id: 'b' }] }, [{ id: 'b', reason: 'CPA too high', by: 'x@think4ever.com', at: '2026-12-16T20:00:00Z' }]);
  assert.equal(v.changes[0].reason, undefined);
  assert.equal(v.changes[1].reason, 'CPA too high');
  assert.equal(v.changes[1].reason_by, 'x@think4ever.com');
  const r = R.withMeta({ rows: [{ platform: 'meta', campaign: 'Launch_Meta_MX' }, { platform: 'google_ads', campaign: 'Launch_Meta_MX' }] }, [{ platform: 'meta', campaign: 'launch_meta_mx', owner: 'Ana', goal: 'g' }]);
  assert.equal(r.rows[0].owner, 'Ana');
  assert.equal(r.rows[1].owner, undefined);
});

const spend = (source, campaign, date, value) => ({ source, metric: 'ad_spend', dim: 'campaign', dim_value: campaign, date, value });

test('records: plan next to spend by week and month, with spend outside any plan', () => {
  const metrics = [
    spend('meta', 'launch_meta_mx_202612', '2026-12-10', 40), spend('meta', 'launch_meta_mx_202612', '2026-12-11', 60),
    spend('meta', 'launch_meta_mx_202612', '2026-12-08', 25), // before the line's dates: no plan line covers it
    spend('meta', 'from-rocket-meta-lead', '2026-12-10', 30), // Rocket: not in a LATAM line
    spend('google_ads', 'launch_search_in_202612', '2026-12-15', 20), spend('google_ads', 'launch_search_de_202612', '2026-12-15', 10),
    { source: 'meta', metric: 'ad_clicks', dim: 'campaign', dim_value: 'launch_meta_mx_202612', date: '2026-12-10', value: 99 },
  ];
  const plans = [
    R.parsePlan({ platform: 'meta', section: 'latam', from: '2026-12-10', to: '2026-12-19', amount_usd: 100 }, 'p1').row,
    R.parsePlan({ platform: 'google_ads', campaign: 'launch_search_*', from: '2026-12-14', to: '2026-12-15', amount_usd: 40 }, 'p2').row,
  ];
  const v = R.planVsSpend({ plans, metrics, from: '2026-12-01', to: '2026-12-16', grain: 'week' });
  const meta = v.lines.find((l) => l.id === 'p1');
  assert.equal(meta.planned, 70); // 10 a day, Dec 10..16 in the dates picked
  assert.equal(meta.spend, 100);
  assert.equal(meta.diff, 30);
  assert.deepEqual(meta.buckets.map((b) => [b.key, b.planned, b.spend]), [['W2026-12-07', 40, 100], ['W2026-12-14', 30, 0]]);
  const g = v.lines.find((l) => l.id === 'p2');
  assert.equal(g.spend, 30);
  assert.deepEqual(g.campaigns, ['launch_search_de_202612', 'launch_search_in_202612']);
  assert.deepEqual(v.unplanned.map((o) => [o.campaign, o.section, o.spend]).sort(), [['from-rocket-meta-lead', 'rocket', 30], ['launch_meta_mx_202612', 'latam', 25]]);
  const month = R.planVsSpend({ plans, metrics, from: '2026-11-20', to: '2026-12-16' });
  assert.deepEqual(month.buckets.map((b) => b.key), ['2026-11', '2026-12']);
});

test('records: all marketing costs add ad spend and recorded costs by month', () => {
  const metrics = [spend('meta', 'a', '2026-11-30', 10), spend('reddit_ads', 'b', '2026-12-02', 5.5), spend('meta', 'a', '2026-12-03', 4.5)];
  const recs = [R.parseMkt({ type: 'prize', date: '2026-12-05', title: 'Hackathon prize', cost_usd: 500 }, 'm1').row, R.parseMkt({ type: 'x_post', date: '2026-12-06', title: 'Thread' }, 'm2').row];
  const c = R.marketingCosts({ records: recs, metrics, from: '2026-11-01', to: '2026-12-16' });
  assert.deepEqual(c.months.map((m) => [m.month, m.ad_total, m.other_total, m.total]), [['2026-11', 10, 0, 10], ['2026-12', 10, 500, 510]]);
  assert.deepEqual(c.months[1].ads, { reddit_ads: 5.5, meta: 4.5 });
  assert.equal(c.total, 520);
});

test('records: landing history compares the sign-up rate before and after a change', () => {
  const rows = [];
  for (let d = 1; d <= 16; d += 1) {
    const date = `2026-12-${String(d).padStart(2, '0')}`;
    rows.push({ date, source: 'an', medium: 'paid_social', campaign: 'x', content: 'c', landing_page: '/es/start', sessions: 100 });
    rows.push({ date, source: 'qa', medium: 'test', campaign: 'qa_run', content: '', landing_page: '/es/start', sessions: 50 });
  }
  const steps = [];
  for (let d = 3; d <= 16; d += 1) {
    const date = `2026-12-${String(d).padStart(2, '0')}`;
    steps.push({ date, event: 'google_clicked', users: d < 10 ? 5 : 10, source: 'an', landing: '/es/start', campaign: 'x' });
    steps.push({ date, event: 'auth_completed', users: 2, source: 'an', landing: '/es/start', campaign: 'x' });
    steps.push({ date, event: 'google_clicked', users: 7, source: 'qa', landing: '/es/start', campaign: 'qa_run' });
  }
  const snapshots = [
    { source: 'ga4', key: 'utm_attribution', from: '2026-12-01', to: '2026-12-16', rows: rows.slice(0, 20) },
    { source: 'ga4', key: 'utm_attribution_2', from: '2026-12-01', to: '2026-12-16', rows: rows.slice(20) },
    { source: 'ga4', key: 'inapp_signup', from: '2026-12-01', to: '2026-12-16', rows: steps },
  ];
  const changes = [R.parseLanding({ date: '2026-12-10', page: '/es/start/', change: 'New hero' }, 'l1').row, R.parseLanding({ date: '2026-12-03', page: '/es/start', change: 'Old' }, 'l2').row];
  const h = R.landingHistory({ changes, snapshots, days: 3 });
  assert.equal(h.steps_from, '2026-12-03');
  const a = h.rows[0];
  assert.equal(a.id, 'l1');
  assert.deepEqual([a.before.from, a.before.to, a.before.sessions, a.before.tries, a.before.confirmed], ['2026-12-07', '2026-12-09', 300, 15, 6]);
  assert.deepEqual([a.after.from, a.after.to, a.after.sessions, a.after.tries], ['2026-12-11', '2026-12-13', 300, 30]);
  assert.ok(Math.abs(a.diff - 0.05) < 1e-9);
  // Before 3 Dec the steps were not read: no rate, not a 0.
  assert.equal(h.rows[1].before.steps_known, false);
  assert.equal(h.rows[1].before.rate, null);
  // A change of today has no days after yet.
  const t = R.landingHistory({ changes: [R.parseLanding({ date: '2026-12-16', page: '/es/start', change: 'x' }, 'l3').row], snapshots, days: 7 });
  assert.equal(t.rows[0].after.days, 0);
  assert.equal(t.rows[0].diff, null);
});
