'use strict';
// The global launch (2026-12-11): launch_ campaigns outside LATAM apart from LATAM, the campaign names (public/js/launch.js),
// the PostHog launch report (lib/launchReport.js) and the country × campaign table of the Global view (views/globalView.js).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const channels = require('../public/js/channels');
const L = require('../public/js/launch');
const report = require('../lib/launchReport');

const plain = (v) => JSON.parse(JSON.stringify(v));

test('launch_ campaigns with a code outside LATAM are Global launch; the LATAM ones stay in LATAM', () => {
  for (const c of ['launch_global_en_202612', 'launch_global_arabic_202612', 'launch_meta_de_202612', 'launch_search_arabic_202612', 'launch_search_jp_202612', 'launch_search_in_202612', 'launch_search_pt_202612', 'LAUNCH-META-ES-202612']) assert.equal(channels.campaignKey(c), 'global', c);
  for (const c of ['launch_latam_202611', 'launch_meta_co_202612', 'launch_search_co_202612', 'launch_gmail_mx_202612', 'launch_meta_rioplata_202612', 'launch_meta_pacifico_202612', 'launch_meta_otros_202612', 'launch_co_202610', 'launch_meta_argentina', 'launch_search_ar_202612', 'launch_global_ar_202612', 'latam_launch_test', 'bio_launch_es', 'early_builders_co_202611', '', '(not set)', 'launching_soon']) assert.equal(channels.campaignKey(c), 'latam', c || '(empty)');
  assert.equal(channels.campaignKey('from-rocket-search-en'), 'rocket');
  for (const p of ['/start', '/start/', '/start/fr', '/start/ja?utm_source=qa', '/start/es-es']) assert.equal(channels.landingKey(p), 'global', p);
  assert.equal(channels.landingKey('/startup'), 'latam');
  // /start/es is shared: the LATAM ads open it too, and their visits stay in LATAM. Since 2026-12-11, 5:00 p.m. a visit with
  // no code is LATAM's there (it is the Spanish page for Latin America; /es/start since that day).
  for (const [campaign, key] of [['launch_gmail_co_202612', 'latam'], ['launch_search_mx_202612', 'latam'], ['launch_search_es_202612', 'global'], ['launch_global_es_202612', 'global'], ['', 'latam'], ['(not set)', 'latam'], ['qa_test', 'latam']]) {
    assert.equal(channels.landingKey('/start/es', campaign), key, campaign || '(empty)');
    assert.equal(channels.isOtherLanding('/start/es', campaign), key !== 'latam', campaign || '(empty)');
  }
  // Any other landing belongs to its campaign, whatever brings the visit.
  assert.equal(channels.landingKey('/rocket', 'launch_gmail_co_202612'), 'rocket');
});

test('every campaign name fits the UTM key, is unique and is read as Global launch in its language', () => {
  assert.equal(L.NAMES.length, 39);
  assert.equal(new Set(L.NAMES.map((n) => n.campaign)).size, 39);
  // The Google Search campaigns the team had already set up on 2026-12-11, with _en and _ar renamed _glb and _arabic that day.
  assert.deepEqual(L.NAMES.filter((n) => n.network === 'search').map((n) => n.campaign).sort(), ['arabic', 'de', 'es', 'fr', 'glb', 'in', 'jp', 'pt'].map((x) => `launch_search_${x}_202612`));
  for (const n of L.NAMES) {
    assert.ok(n.campaign.length <= 29, n.campaign);
    assert.equal(channels.campaignKey(n.campaign), 'global', n.campaign);
    assert.equal(L.languageOf({ campaign: n.campaign }), n.language, n.campaign);
  }
  for (const lang of L.LANGUAGES) {
    const q = new URL(L.testLink(lang)).searchParams;
    assert.equal(channels.isTest({ source: q.get('utm_source'), medium: q.get('utm_medium'), campaign: q.get('utm_campaign') }), true, lang.key);
    assert.equal(channels.campaignKey(q.get('utm_campaign')), 'global');
  }
});

test('the language of a sign-up is the one the portal saved, except on the Japanese page', () => {
  assert.equal(L.languageOf({ campaign: 'launch_global_ja_202612', locale: 'en' }), 'ja');
  assert.equal(L.languageOf({ campaign: 'launch_meta_de_202612', locale: 'fr' }), 'fr');
  assert.equal(L.languageOf({ campaign: 'launch_meta_de_202612', locale: '' }), 'de');
  assert.equal(L.languageOf({ campaign: 'launch_meta_co_202612', locale: 'pt-BR' }), 'pt');
  assert.equal(L.languageOf({ campaign: '' }), '');
  assert.equal(L.languageName('pt'), 'Portuguese');
  assert.equal(L.languageName(''), 'Unknown');
});

test('a read counts from the opening up to its hour, and only the projects created before it', () => {
  const rows = [
    { at: '2026-12-13 08', project: '2026-12-13 10', country: 'France', language: 'fr', campaign: 'a', key: 'global', n: 5 },
    { at: '2026-12-13 09', project: '', country: 'France', language: 'fr', campaign: 'a', key: 'global', n: 2 },
    { at: '2026-12-13 17', project: '2026-12-13 18', country: 'Japan', language: 'ja', campaign: 'b', key: 'global', n: 1 },
    { at: '2026-12-13 17', project: '2026-12-13 17', country: 'France', language: 'fr', campaign: 'a', key: 'global', n: 3 },
    { at: '2026-12-13 18', project: '', country: 'Peru', language: 'es', campaign: 'c', key: 'latam', n: 4 },
  ];
  const first = L.tally(rows, { from: L.START, to: L.READS[0].at, dims: ['country'] });
  assert.deepEqual(first, { signups: 6, projects: 3, groups: [{ country: 'France', signups: 5, projects: 3 }, { country: 'Japan', signups: 1, projects: 0 }] });
  const day = L.tally(rows, { from: L.START, to: L.READS[1].at, dims: ['key'] });
  assert.equal(day.signups, 10);
  assert.equal(day.projects, 4);
  assert.equal(L.readState(L.READS[0], '2026-12-13 15:28', '2026-12-13 17:59'), 'upcoming');
  assert.equal(L.readState(L.READS[0], '2026-12-13 15:28', '2026-12-13 18:00'), 'waiting');
  assert.equal(L.readState(L.READS[0], '2026-12-13 18:03', '2026-12-13 18:05'), 'ready');
  assert.equal(L.bogota(Date.parse('2026-12-14T02:30:00Z')), '2026-12-13 21:30');
});

// One PostHog row per person, in the order of the query.
const person = (o = {}) => [o.id || 'p', o.created || '2026-12-13 10:15:00.000000', o.project || '', o.type || 'External', o.country === undefined ? 'Germany' : o.country, o.source || 'google', o.medium || 'cpc', o.campaign || 'launch_search_de_202612', o.email || '', o.isNew === undefined ? 1 : o.isNew, o.projects || []];
const chunk = (key, from, to, rows, note) => [{ key: `${key}_1`, from, to, rows, note }];
const base = { from: '2026-10-01', to: '2026-12-13', projectEvent: 'project_created', accountType: "'External'", emailExpr: "''", touchCols: "'' AS s, '' AS m, '' AS c", chunkSnapshots: chunk, wait: async () => {}, now: '2026-12-13 18:05' };
const snap = (out, key) => out.snapshots.find((s) => s.key === key);

test('the launch report groups people without identifiers and keeps tests and team apart', async () => {
  const out = await report.collect({ ...base,
    q: async () => ({ results: [
      person({ id: 'a', email: 'a@x.com', project: '2026-12-13 11:40:00', projects: ['u1|p1|2026-12-13', 'u1|p2|2026-12-13'] }),
      person({ id: 'b', email: 'b@x.com' }),
      person({ id: 'c', email: 'c@x.com', source: 'qa', medium: 'qa', campaign: 'launch_global_ja_202612', country: 'Colombia', projects: ['u3|p9|2026-12-13'] }),
      person({ id: 'd', email: 'd@think4ever.com', type: 'Internal', campaign: '(not set)', projects: ['u4|p8|2026-12-13'] }),
      person({ id: 'e', email: 'e@x.com', isNew: 0, projects: ['u5|p1|2026-12-12'] }),
      person({ id: 'f', created: '2026-11-20 10:00:00', email: 'f@x.com' }),
    ] }),
    locales: async () => new Map([['a@x.com', 'de'], ['b@x.com', 'de'], ['c@x.com', 'en']]) });
  const cov = snap(out, 'launch_accounts').rows[0];
  assert.equal(cov.available, true);
  assert.equal(cov.as_of, '2026-12-13 18:05');
  assert.equal(cov.accounts, 2);
  assert.equal(cov.tests, 2);
  assert.equal(cov.language_source, 'hubspot');
  assert.deepEqual(plain(snap(out, 'launch_accounts_1').rows), [
    { at: '2026-12-13 10', project: '2026-12-13 11', country: 'Germany', language: 'de', campaign: 'launch_search_de_202612', key: 'global', n: 1 },
    { at: '2026-12-13 10', project: '', country: 'Germany', language: 'de', campaign: 'launch_search_de_202612', key: 'global', n: 1 },
  ]);
  const tests = snap(out, 'launch_tests').rows;
  assert.deepEqual(tests.map((t) => [t.why, t.country, t.language, t.key]).sort(), [['team', 'Germany', '', 'latam'], ['utm', 'Colombia', 'ja', 'global']]);
  // Projects: every External person, the older accounts too; never a test nor the team.
  assert.deepEqual(out.metrics.map((r) => [r.date, r.dim, r.dim_value, r.value]).sort(), [['2026-12-12', 'campaign_country', 'global|Germany', 1], ['2026-12-13', 'campaign_country', 'global|Germany', 2]]);
  assert.doesNotMatch(JSON.stringify(out), /@x\.com|@think4ever/);
});

test('a failed query is tried again once, and without HubSpot the campaign gives the language', async () => {
  let calls = 0;
  const out = await report.collect({ ...base, q: async () => { calls++; if (calls === 1) throw new Error('504 timeout'); return { results: [person({ email: 'a@x.com' })] }; }, locales: async () => { throw new Error('429 limit'); } });
  assert.equal(calls, 2);
  const cov = snap(out, 'launch_accounts').rows[0];
  assert.equal(cov.language_source, 'campaign');
  assert.equal(cov.language_error, '429 limit');
  assert.equal(snap(out, 'launch_accounts_1').rows[0].language, 'de');
  await assert.rejects(report.collect({ ...base, q: async () => { throw new Error('503 again'); }, locales: async () => new Map() }), /503 again/);
});

test('the last good report comes back marked stale when a sync cannot read it', async () => {
  const store = { list: async (kind) => (kind === 'snapshot' ? [
    { source: 'posthog', key: 'launch_accounts', from: 'x', to: 'y', pulled_at: '2026-12-13T20:00:00Z', rows: [{ available: true, as_of: '2026-12-13 15:00' }] },
    { source: 'posthog', key: 'launch_accounts_1', from: 'x', to: 'y', rows: [{ n: 3 }] },
    { source: 'posthog', key: 'launch_accounts_1', from: 'x', to: 'older', rows: [{ n: 9 }] },
    { source: 'posthog', key: 'launch_tests', from: 'x', to: 'y', rows: [] },
  ] : [{ source: 'posthog', metric: 'ph_projects_campaign_geo', date: '2026-12-13', dim: 'campaign_country', dim_value: 'global|Germany', value: '2' }, { source: 'posthog', metric: 'ph_accounts', date: '2026-12-13', value: 1 }]) };
  const kept = await report.lastGood(store, 'timeout');
  assert.deepEqual(kept.snapshots.map((s) => s.key), ['launch_accounts', 'launch_accounts_1', 'launch_tests']);
  assert.equal(kept.snapshots[0].rows[0].stale, true);
  assert.equal(kept.snapshots[1].rows[0].n, 3);
  assert.equal(kept.metrics.length, 1);
  assert.equal(await report.lastGood({ list: async () => [] }, 'x'), null);
});

test('the PostHog sync stores the launch report, and a failed one does not touch the rest of the sync', async (t) => {
  const values = { POSTHOG_HOST: 'https://example.test', POSTHOG_PROJECT_ID: '1', POSTHOG_API_KEY: 'test', POSTHOG_PROJECT_CREATED_ENABLED: '0', HUBSPOT_TOKEN: 'test' };
  for (const [key, value] of Object.entries(values)) { const before = process.env[key]; process.env[key] = value; t.after(() => { if (before === undefined) delete process.env[key]; else process.env[key] = before; }); }
  t.mock.method(console, 'warn', () => {});
  const { connectors } = require('../lib/connectors');
  const now = `${L.bogota()}:00`, today = now.slice(0, 10), sent = [];
  let broken = false;
  t.mock.method(global, 'fetch', async (url, opts) => {
    const ok = (data) => ({ ok: true, status: 200, text: async () => JSON.stringify(data) });
    if (/api\.hubapi\.com/.test(url)) return ok({ results: [{ id: '1', properties: { email: 'a@x.com', t4e_locale: 'fr' } }] });
    const sql = JSON.parse(opts.body).query.query || '';
    if (!/AS first_account,/.test(sql)) return ok({ results: [] });
    sent.push(sql);
    if (broken) return { ok: false, status: 504, text: async () => '{"detail":"timeout"}' };
    return ok({ results: [person({ created: now, email: 'a@x.com', country: 'France', campaign: 'launch_meta_fr_202612', projects: [`u|p|${today}`] })] });
  });
  const good = await connectors.posthog();
  assert.equal(sent.length, 1);
  assert.match(sent[0], /GROUP BY person_id ORDER BY last_at DESC LIMIT 20001/);
  assert.deepEqual(plain(snap(good, 'launch_accounts_1').rows), [{ at: now.slice(0, 13), project: '', country: 'France', language: 'fr', campaign: 'launch_meta_fr_202612', key: 'global', n: 1 }]);
  assert.equal(snap(good, 'launch_accounts').rows[0].language_source, 'hubspot');
  assert.ok(good.metrics.some((r) => r.metric === 'ph_projects_campaign_geo' && r.dim_value === 'global|France' && r.value === 1));
  assert.doesNotMatch(JSON.stringify(good), /a@x\.com/);
  broken = true;
  const bad = await connectors.posthog();
  assert.equal(snap(bad, 'launch_accounts').rows[0].available, false);
  assert.equal(bad.snapshots.length, good.snapshots.length - 2, 'every other report stays');
});

// The Global view in the browser: the same harness as test/campaignGeo.test.js.
function dashboard(saved = {}) {
  const App = { views: {}, S: { from: '2026-12-01', to: '2026-12-13', data: { metrics: [], snapshots: [], events: [], sources: [] } }, store: (k) => saved[k] || null,
    campaignTotals: (key) => ({ spend: key === 'rocket' ? 12 : 0 }) };
  App.D = { M: () => App.S.data.metrics, source: () => null };
  const context = vm.createContext({ window: { App } });
  for (const f of ['channels.js', 'launch.js', 'ui.js', 'views/globalView.js']) vm.runInContext(fs.readFileSync(path.join(__dirname, '../public/js', f), 'utf8'), context, { filename: f });
  return App;
}
const m = (source, metric, dim_value, value, date = '2026-12-13') => ({ source, metric, date, dim: 'campaign_country', dim_value, value });

test('Global view: sign-ups, projects and spend by country and campaign add up, spend with no country included', () => {
  const A = dashboard();
  A.S.data.metrics = [
    m('posthog', 'ph_accounts_campaign_geo', 'global|Germany', 4), m('posthog', 'ph_accounts_campaign_geo', 'rocket|India', 6), m('posthog', 'ph_accounts_campaign_geo', 'latam|Colombia', 9, '2026-11-30'),
    m('posthog', 'ph_projects_campaign_geo', 'global|Germany', 1), m('meta', 'ad_spend_campaign_geo', 'global|Germany', 20), m('google_ads', 'ad_spend_campaign_geo', 'rocket|India', 7.5),
  ];
  const { rows, all } = A.globalMatrix('2026-12-01', '2026-12-13');
  assert.deepEqual(plain(all.total), { signups: 10, projects: 1, spend: 32 });
  assert.deepEqual(plain(rows.find((r) => r.country === 'Unknown').by.rocket), { signups: 0, projects: 0, spend: 4.5 });
  assert.ok(!rows.some((r) => r.country === 'Colombia'), 'dates outside the window stay out');
  const html = A.views.global.render();
  assert.match(html, /Countries and campaigns[\s\S]*Global launch[\s\S]*LATAM[\s\S]*Rocket[\s\S]*Lovable[\s\S]*Anything\.com/);
  assert.match(html, /<th scope="row">Germany<\/th>/);
  assert.match(html, /<th scope="row">No country<\/th>/);
  assert.match(html, /Waiting for the next PostHog sync/);
});

test('Global view: a read gives the totals, the summary to paste and its tests apart', () => {
  const A = dashboard();
  const keys = { source: 'posthog', from: '2026-10-01', to: '2026-12-13', pulled_at: '2026-12-13T23:05:00Z' };
  A.launch.bogota = () => '2026-12-13 18:10';
  A.S.data.snapshots = [
    { ...keys, key: 'launch_accounts', rows: [{ available: true, as_of: '2026-12-13 18:05', language_source: 'hubspot' }] },
    { ...keys, key: 'launch_accounts_1', rows: [
      { at: '2026-12-13 10', project: '2026-12-13 11', country: 'Germany', language: 'de', campaign: 'launch_search_de_202612', key: 'global', n: 3 },
      { at: '2026-12-13 12', project: '', country: 'Unknown', language: 'en', campaign: '', key: 'latam', n: 1 },
    ] },
    { ...keys, key: 'launch_tests', rows: [
      { at: '2026-12-13 18:02', country: 'Colombia', language: 'ja', source: 'qa', medium: 'qa', campaign: 'launch_global_ja_202612', key: 'global', why: 'utm', project: false },
      // Before TESTS_FROM (Dec 13, 5:50 pm): cleared from the list.
      { at: '2026-12-12 17:02', country: 'Colombia', language: 'fr', source: 'qa', medium: 'qa', campaign: 'launch_global_fr_202612', key: 'global', why: 'utm', project: false },
    ] },
  ];
  const html = A.views.global.render();
  assert.match(html, /First read, Sun Dec 13, 6:00 pm Bogotá: 4 sign-ups, 3 accounts with a project \(75%\)\. Top countries: Germany 3, no country 1\. Languages: German 3, English 1\. Campaigns: Global launch 3, LATAM 1\./);
  assert.match(html, /1 test since Sun Dec 13, 5:50 pm · 6 of 7 languages still to test · never counted in any total/);
  assert.match(html, /Sun Dec 13, 6:02 pm/);
  assert.doesNotMatch(html, /Sat Dec 12, 5:02 pm/, 'tests before TESTS_FROM are cleared');
  assert.match(html, /launch_linkedin_jp_202612/);
});
