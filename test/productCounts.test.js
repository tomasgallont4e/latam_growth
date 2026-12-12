'use strict';
// Product usage counts (2026-12-11): test sign-ups stay out, a project is one portal account + project_id with the campaign
// of its account, and a failed sync keeps the last good reading instead of an empty tab.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const reply = (body) => ({ ok: true, status: 200, text: async () => JSON.stringify(body), json: async () => body });
function env(t, values) {
  for (const [key, value] of Object.entries(values)) {
    const before = process.env[key]; process.env[key] = value;
    t.after(() => { if (before === undefined) delete process.env[key]; else process.env[key] = before; });
  }
}
const PH = { POSTHOG_HOST: 'https://example.test', POSTHOG_PROJECT_ID: '1', POSTHOG_API_KEY: 'test' };

test('the sync flags test sign-ups with the internal accounts and gives each project the campaign of its account', async (t) => {
  env(t, PH);
  const { connectors } = require('../lib/connectors');
  let usage = '', projects = '';
  t.mock.method(console, 'warn', () => {});
  t.mock.method(global, 'fetch', async (url, options) => {
    const sql = JSON.parse(options.body).query.query || '';
    if (sql.includes('signin_days')) { usage = sql; return reply({ results: [['2026-12-10', '2026-12-10', ['2026-12-10'], 1, '', '', '', 'launch_global_es_202612']] }); }
    if (sql.includes('project_key') && sql.includes('left_out')) {
      projects = sql;
      return reply({ results: [
        ['2026-12-10', 0, 'launch_meta_co_202612', 3], ['2026-12-10', 0, '(not set)', 2], ['2026-12-10', 0, 'from-rocket-search-en', 4],
        ['2026-12-10', 0, 'launch_global_es_202612', 1], ['2026-12-10', 1, 'launch_global_es_202612', 5],
      ] });
    }
    return reply({ results: [] });
  });
  const load = await connectors.posthog();
  for (const sql of [usage, projects]) {
    assert.match(sql, /if\(internal = 1 OR \(lower\(toString\(t_medium\)\) IN \('qa', 'test', 'prueba'\)/);
    assert.match(sql, /lower\(lower\(coalesce\(toString\(person\.properties\.email\), ''\)\)\) IN \('/, 'team accounts by their whole email');
  }
  assert.match(projects, /GROUP BY project_key/);
  const snap = (key) => load.snapshots.find((s) => s.key === key);
  assert.equal(snap('product_usage').rows[0].projects_by_campaign, true);
  assert.equal(snap('product_usage_1').rows[0].internal, true);
  assert.deepEqual(snap('product_projects').rows, [
    { date: '2026-12-10', internal: false, campaign_key: 'latam', projects: 5 },
    { date: '2026-12-10', internal: false, campaign_key: 'rocket', projects: 4 },
    { date: '2026-12-10', internal: false, campaign_key: 'global', projects: 1 },
    { date: '2026-12-10', internal: true, campaign_key: 'global', projects: 5 },
  ]);
});

test('a failed product query keeps the last good reading, marked stale with its own date', async (t) => {
  env(t, PH);
  const store = require('../lib/store');
  const { connectors } = require('../lib/connectors');
  const win = { source: 'posthog', from: '2026-10-01', to: '2026-12-11', pulled_at: '2026-12-11T16:52:00Z' };
  const stored = [
    { ...win, key: 'product_usage', rows: [{ available: true, accounts: 1 }] },
    { ...win, key: 'product_usage_1', rows: [{ created: '2026-12-10', first_project: null, signin_days: [], internal: false }] },
    { ...win, key: 'product_projects', rows: [{ date: '2026-12-10', internal: false, campaign_key: 'latam', projects: 2 }] },
  ];
  t.mock.method(console, 'warn', () => {});
  t.mock.method(store, 'list', async (kind) => (kind === 'snapshot' ? stored : []));
  t.mock.method(global, 'fetch', async (url, options) => {
    const sql = JSON.parse(options.body).query.query || '';
    return sql.includes('left_out') && sql.includes('project_key') ? { ok: false, status: 504, text: async () => 'timeout' } : reply({ results: [] });
  });
  const load = await connectors.posthog();
  const kept = load.snapshots.filter((s) => /^product_/.test(s.key));
  assert.deepEqual(kept.map((s) => [s.key, s.from, s.to]), stored.map((s) => [s.key, s.from, s.to]));
  assert.deepEqual(kept[0].rows[0], { available: true, accounts: 1, stale: true, last_good_pulled_at: '2026-12-11T16:52:00Z' });
  assert.deepEqual(kept[2].rows, stored[2].rows);
  // A second failure in a row still says when the reading was good, not when it was last copied.
  stored[0] = { ...stored[0], pulled_at: '2026-12-11T22:52:00Z', rows: kept[0].rows };
  const again = await connectors.posthog();
  assert.equal(again.snapshots.find((s) => s.key === 'product_usage').rows[0].last_good_pulled_at, '2026-12-11T16:52:00Z');
});

test('HubSpot plans and credits leave out test sign-ups and the team accounts on other domains', async (t) => {
  env(t, { HUBSPOT_TOKEN: 'test-token' });
  const { ACCOUNTS } = require('../lib/internal');
  const { connectors } = require('../lib/connectors');
  t.mock.method(global, 'fetch', async (url, opts = {}) => {
    if (!String(url).includes('/crm/v3/objects/contacts/search') || !JSON.parse(opts.body).properties.includes('t4e_plan_name')) return reply({ results: [] });
    assert.ok(JSON.parse(opts.body).properties.includes('utm_medium'));
    const c = (email, utm = {}) => ({ id: email, properties: { email, t4e_plan_name: 'Think Free', t4e_credits_used: '10', ...utm } });
    return reply({ results: [c('ana@cliente.co', { utm_medium: 'paid_social', utm_campaign: 'launch_meta_co_202612' }), c('prueba@correo.co', { utm_medium: 'qa', utm_campaign: 'launch_global_es_202612' }), c(ACCOUNTS[0])] });
  });
  const row = (await connectors.hubspot()).snapshots.find((s) => s.key === 'plan_credits').rows[0];
  assert.equal(row.contacts, 1);
  assert.equal(row.internal_excluded, 2);
  assert.equal(row.credits_used, 10);
});

function page(usage, rows, projects, campaign, extra = { metrics: [], snapshots: [] }) {
  const elements = new Map();
  const App = { views: {}, render() {}, store: () => undefined, resolve: (x) => x, api: () => new Promise(() => {}), targets: { ensure() {}, strip: () => '' } };
  const context = vm.createContext({ window: { App }, location: { hash: '' }, document: { getElementById(id) { if (!elements.has(id)) elements.set(id, { options: [{ value: 'day' }], addEventListener() {} }); return elements.get(id); } } });
  for (const file of ['paid.js', 'clickSplit.js', 'channels.js', 'measurement.js', 'ui.js', 'charts.js', 'funnels.js', 'aggregate.js', 'assistant.js', 'regions.js', 'productUsage.js', 'views/social.js', 'views/landing.js', 'views/overview.js', 'views/executive.js', 'views/conversion.js', 'views/acquisition.js', 'views/campaign.js', 'app.js', 'views/product.js']) {
    vm.runInContext(fs.readFileSync(path.join(__dirname, '../public/js', file), 'utf8'), context, { filename: file });
  }
  const win = { source: 'posthog', from: '2026-10-01', to: '2026-12-11', pulled_at: '2026-12-11T22:52:00Z' };
  App.ui.today = () => '2026-12-11';
  App.productUsage.bogotaYesterday = ((real) => (now) => (now ? real(now) : '2026-12-10'))(App.productUsage.bogotaYesterday);
  App.S.campaign = campaign;
  App.S.data = { metrics: [{ source: 'posthog', metric: 'ph_projects_utm', value: 40, date: '2026-12-10', dim: 'utm', dim_value: 'google|cpc|from-rocket-search-en|a' }, ...extra.metrics], events: [], sources: [],
    snapshots: [{ ...win, key: 'product_usage', rows: [{ available: true, first_touch_campaign: true, projects_by_campaign: true, ...usage }] }, { ...win, key: 'product_usage_1', rows }, { ...win, key: 'product_projects', rows: projects }, ...extra.snapshots] };
  return App.views.product.render();
}
const value = (html, label) => (html.split(`>${label}<`)[1] || '').match(/overview-metric-value">([^<]*)</)[1];

test('each campaign shows its own projects from the same reading; LATAM no longer subtracts two different counts', () => {
  const rows = [{ created: '2026-12-10', first_project: '2026-12-10', signin_days: ['2026-12-10'], internal: false }];
  const projects = [
    { date: '2026-12-10', internal: false, campaign_key: 'latam', projects: 5 }, { date: '2026-12-10', internal: false, campaign_key: 'rocket', projects: 4 },
    { date: '2026-12-10', internal: true, campaign_key: 'latam', projects: 9 },
  ];
  assert.equal(value(page({}, rows, projects, 'latam'), 'Projects created'), '5', '40 Rocket projects in another count do not empty LATAM');
  assert.equal(value(page({}, rows, projects, 'rocket'), 'Projects created'), '4');
  assert.equal(value(page({}, rows, projects, 'global'), 'Projects created'), '0');
});

test('a kept reading shows its numbers, says the latest sync failed and cuts at its last complete day', () => {
  const rows = [
    { created: '2026-12-08', first_project: '2026-12-08', signin_days: ['2026-12-08'], internal: false },
    { created: '2026-12-09', first_project: null, signin_days: ['2026-12-09'], internal: false },
  ];
  const html = page({ stale: true, last_good_pulled_at: '2026-12-09T16:52:00Z' }, rows, [{ date: '2026-12-08', internal: false, campaign_key: 'latam', projects: 1 }], 'latam');
  assert.match(html, /Data through Dec 8 /, 'Dec 9 was still running when that reading was taken');
  assert.match(html, /the latest sync failed; showing the last good one/);
  assert.equal(value(html, 'Accounts created'), '1');
  assert.doesNotMatch(page({}, rows, [], 'latam'), /latest sync failed/);
});

test('Accounts created is the number of Overview, today included, and says how many accounts the rest of the page uses', () => {
  const rows = [{ created: '2026-12-09', first_project: null, signin_days: [], internal: false }, { created: '2026-12-10', first_project: null, signin_days: [], internal: false },
    { created: '2026-12-10', first_project: null, signin_days: [], internal: false, campaign: 'from-rocket-meta' }, { created: '2026-12-11', first_project: null, signin_days: [], internal: false }];
  const win = { source: 'posthog', from: '2026-10-01', to: '2026-12-11', pulled_at: '2026-12-11T22:52:00Z', rows: [{ available: true }] };
  const ph = (metric, date, dim, dim_value, value) => ({ source: 'posthog', metric, date, dim, dim_value, value });
  const extra = {
    metrics: [ph('ph_accounts', '2026-12-10', 'account_type', 'External', 3), ph('ph_accounts', '2026-12-11', 'account_type', 'External', 8), ph('ph_accounts', '2026-12-11', 'account_type', 'Internal', 50),
      ph('ph_accounts_utm', '2026-12-10', 'utm', 'an|paid_social|from-rocket-meta|a', 1), ph('ph_accounts_utm', '2026-12-11', 'utm', 'an|paid_social|from-rocket-meta|a', 3)],
    snapshots: [{ ...win, key: 'account_coverage' }, { ...win, key: 'account_utm_coverage' }],
  };
  const latam = page({}, rows, [], 'latam', extra), rocket = page({}, rows, [], 'rocket', extra);
  assert.equal(value(latam, 'Accounts created'), '7', '11 external people minus 4 of Rocket');
  assert.match(latam, /the same number as Overview \(Cumulative since launch, LATAM\)\. The rest of this page closes on Dec 10 and uses the 2 accounts created by then/);
  assert.equal(value(rocket, 'Accounts created'), '4');
  assert.equal(value(page({}, rows, [], 'latam'), 'Accounts created'), '2', 'without the Overview rows the card keeps the portal accounts');
  // The campaign split not synced: LATAM would hold every campaign, so the card does not show it.
  assert.equal(value(page({}, rows, [], 'latam', { ...extra, snapshots: [extra.snapshots[0]] }), 'Accounts created'), '2');
});
