'use strict';
// Rocket campaign tabs (public/js/views/campaign.js since 2026-12-08; views/rocket.js before): its funnel is the Overview
// funnel (views/overview.js, A.funnelKit) read for Rocket only. Same harness as test/paid-metrics.test.js, with
// views/campaign.js loaded after Overview. Added 2026-12-03.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

// Arrays and objects built inside the vm context carry that context's prototypes, which assert.deepEqual (strict) tells
// apart: compare them as plain data.
const plain = (v) => JSON.parse(JSON.stringify(v));
const deepEqual = (a, b, msg) => assert.deepEqual(plain(a), plain(b), msg);
// The Rocket campaign's tabs (views/campaign.js, since 2026-12-08), read together as the old Rocket tab (views/rocket.js) was.
const rocketTabs = (A) => { A.S.campaign = 'rocket'; return ['executive', 'acquisition', 'conversion', 'social', 'landing'].map((s) => A.views[`campaign-${s}`].render()).join(''); };

const FROM = '2026-12-01', TO = '2026-12-04', DAY = '2026-12-03', LAUNCH = '2026-10-01';
const FILES = ['paid.js', 'clickSplit.js', 'channels.js', 'measurement.js', 'ui.js', 'charts.js', 'funnels.js', 'aggregate.js', 'assistant.js', 'regions.js',
  'views/social.js', 'views/landing.js', 'views/overview.js', 'views/executive.js', 'views/conversion.js', 'views/acquisition.js', 'views/campaign.js', 'app.js'];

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
  App.S.from = FROM; App.S.to = TO; App.S.exInt = true;
  App.S.data = { metrics: [], snapshots: [], events: [], sources: [] };
  return App;
}
const m = (source, metric, value, dim = '', dim_value = '', date = DAY) => ({ source, metric, value, date, dim, dim_value });
const covered = (source, key, extra = {}) => ({ source, key, from: LAUNCH, to: TO, rows: [{ available: true, ...extra }] });
const ga = (landing_page, source, medium, campaign, sessions) => ({ date: DAY, source, medium, campaign, content: '(not set)', landing_page, city: '(not set)', sessions, engaged_sessions: 0, key_events: 0 });

// Rocket and LATAM side by side, so every step proves it keeps LATAM out.
function fixture(A) {
  A.S.overviewCampaign = 'latam'; // these tests read the LATAM funnel of the Overview (its Campaign picker, 2026-12-08)
  A.S.data.metrics = [
    m('google_ads_rocket', 'ad_impressions', 1000, 'campaign', 'from-rocket-search-en'),
    m('google_ads_rocket', 'ad_clicks', 60, 'campaign', 'from-rocket-search-en'),
    m('google_ads_rocket', 'ad_spend', 50, 'campaign', 'from-rocket-search-en'),
    m('google_ads', 'ad_impressions', 5000, 'campaign', 'latam_search'),
    m('meta', 'ad_impressions', 9000, 'campaign', 'launch_latam_202611'),
    m('posthog', 'ph_signup_starts_utm', 8, 'utm', 'google|cpc|from-rocket-search-en|rkt_a'),
    m('posthog', 'ph_signup_starts_utm', 4, 'utm', '(not set)|(not set)|from-rocket|(not set)'),
    m('posthog', 'ph_signup_starts_utm', 50, 'utm', 'facebook|paid_social|launch_latam_202611|p01'),
    m('posthog', 'ph_signup_starts_utm', 2, 'utm', 'google|qa|from-rocket-search-en|(not set)'),
    m('posthog', 'ph_accounts_utm', 6, 'utm', 'google|cpc|from-rocket-search-en|rkt_a'),
    m('posthog', 'ph_accounts_utm', 4, 'utm', '(not set)|(not set)|from-rocket|(not set)'),
    m('posthog', 'ph_accounts_utm', 40, 'utm', 'facebook|paid_social|launch_latam_202611|p01'),
    m('posthog', 'ph_projects_utm', 3, 'utm', 'google|cpc|from-rocket-search-en|rkt_a'),
    m('posthog', 'ph_projects_utm', 20, 'utm', 'facebook|paid_social|launch_latam_202611|p01'),
    m('posthog', 'ph_accounts_utm', 9, 'utm', 'google|cpc|from-rocket-search-en|rkt_a', '2026-11-01'),
  ];
  A.S.data.snapshots = [
    { source: 'ga4', key: 'utm_attribution', from: LAUNCH, to: TO, rows: [
      ga('/rocket', 'google', 'cpc', 'from-rocket-search-en', 40),
      ga('/rocket/es?gclid=abc', 'google', 'cpc', 'from-rocket-search-en', 10),
      ga('/rocket', '(not set)', '(not set)', '(not set)', 15),
      ga('/rocket/', 'g2', 'directory', 'from-rocket', 5),
      ga('/rocket', 'linkedin', 'paid_social', 'from-rocket', 3),
      ga('/rocket', 'google', 'qa', 'qa-rocket', 7),
      ga('/', 'google', 'cpc', 'latam_search', 500),
      ga('/rocketship', 'google', 'cpc', 'from-rocket-search-en', 11),
    ] },
    covered('posthog', 'signup_start_utm_coverage'), covered('posthog', 'account_utm_coverage'), covered('posthog', 'projects_utm_coverage', { unit: 'project' }),
    covered('posthog', 'product_usage', { first_touch_campaign: true }),
    { source: 'posthog', key: 'product_usage_1', from: LAUNCH, to: TO, rows: [
      { signin_days: ['2026-12-03'], internal: false, campaign: 'from-rocket-search-en' },
      { signin_days: ['2026-12-02', '2026-12-04'], internal: false, campaign: 'from-rocket' },
      { signin_days: ['2026-12-04'], internal: true, campaign: 'from-rocket' },
      { signin_days: ['2026-12-03'], internal: false, campaign: 'launch_latam_202611' },
      { signin_days: ['2026-11-20'], internal: false, campaign: 'from-rocket' },
      { signin_days: ['2026-12-03'], internal: false },
    ] },
  ];
}
const byName = (steps) => Object.fromEntries(steps.map((s) => [s.name, s]));

test('the Rocket funnel has the same 7 steps, groups, flags and targets as the Overview funnel', () => {
  const A = dashboard(); fixture(A);
  const rocket = A.rocketFunnel(FROM, TO), latam = A.funnelKit.steps(FROM, TO, 'all', 'latam');
  const shape = (s) => ({ name: s.name, group: s.group || null, rescale: !!s.rescale, separate: !!s.separate, aside: !!s.aside, em: s.em || null,
    target: s.target == null ? null : s.target, targetAtLeast: !!s.targetAtLeast, targetMax: s.targetMax == null ? null : s.targetMax, bridgeAside: s.aside ? s.bridge : null });
  assert.equal(rocket.length, 7);
  deepEqual(rocket.map((s) => s.name), ['Impressions', 'Clicks to the landing', 'Landing sessions', 'Started sign-up', 'Accounts created', 'Logins', 'Projects created']);
  deepEqual(rocket.map(shape), latam.map((s) => ({ ...shape(s), group: s.name === 'Impressions' ? 'Ads' : shape(s).group })));
});

test('each step counts only Rocket: its ads, the /rocket landing and people whose first-touch campaign is from-rocket', () => {
  const A = dashboard(); fixture(A);
  const s = byName(A.rocketFunnel(FROM, TO));
  assert.equal(s.Impressions.n, 1000, 'Rocket ads only (here Google Search), not LATAM Google Ads or Meta');
  assert.equal(s['Clicks to the landing'].n, 53, '/rocket and /rocket/es with a campaign network UTM: Google 50 + LinkedIn 3; tests, / and /rocketship left out');
  deepEqual(s['Clicks to the landing'].byChannel.map((c) => [c.label, c.n]), [['Meta', 0], ['Google Ads', 50], ['LinkedIn', 3], ['Reddit', 0]]);
  assert.equal(s['Clicks to the landing'].past.visits, 3, 'LinkedIn has no Rocket impressions in step 1');
  assert.equal(s['Clicks to the landing'].pctN, 50);
  assert.equal(s['Clicks to the landing'].past.label, 'with no impression count', 'LinkedIn has no Rocket LinkedIn ad and no Rocket page post in these dates');
  assert.equal(s['Landing sessions'].n, 73, 'every origin on the landing, test UTMs left out');
  assert.equal(s['Started sign-up'].n, 12, 'from-rocket first touch, tests and LATAM left out');
  assert.equal(s['Accounts created'].n, 10);
  assert.equal(s.Logins.n, 2, 'external Rocket accounts with a signed_in day in the dates');
  assert.equal(s['Projects created'].n, 3);
});

test('a step with no data is pending, never 0', () => {
  const A = dashboard();
  const s = byName(A.rocketFunnel(FROM, TO));
  for (const name of ['Impressions', 'Clicks to the landing', 'Landing sessions', 'Started sign-up', 'Accounts created', 'Logins', 'Projects created']) {
    assert.equal(s[name].n, null, `${name} should be pending`);
    assert.ok(s[name].note, `${name} should say why`);
  }
  // Product usage synced before it carried the campaign: Logins stays pending instead of 0.
  fixture(A);
  A.S.data.snapshots = A.S.data.snapshots.map((x) => (x.key === 'product_usage' ? covered('posthog', 'product_usage') : x));
  assert.equal(byName(A.rocketFunnel(FROM, TO)).Logins.n, null);
  // Before the campaign started, impressions say so.
  assert.match(byName(A.rocketFunnel('2026-11-10', '2026-11-20')).Impressions.note, /campaign started/);
});

test('the Rocket tab renders the 7-step funnel with verdicts and the landing origin', () => {
  const A = dashboard(); fixture(A);
  const html = rocketTabs(A);
  assert.match(html, /Funnel · 7 steps/);
  assert.match(html, /class="funnel has-verdicts"/);
  for (const name of ['Impressions', 'Clicks to the landing', 'Landing sessions', 'Started sign-up', 'Accounts created', 'Logins', 'Projects created']) assert.match(html, new RegExp(`funnel-name">${name}<`));
  assert.match(html, /Where they came from/);
  assert.match(html, /On the site · bars restart at landing sessions/);
  assert.match(html, /3 with no impression count/);
  assert.match(html, /No impression count · LinkedIn/);
  assert.match(html, /Rocket by channel · paid and organic/);
  assert.doesNotMatch(html, /Google Search funnel|from earlier ads|Earlier ads/);
});

test('Overview keeps its own funnel after sharing its pieces', () => {
  const A = dashboard(); fixture(A);
  const s = A.funnelKit.steps(FROM, TO, 'all', 'latam');
  deepEqual(s.map((x) => x.name), ['Impressions', 'Clicks to the landing', 'Landing sessions', 'Started sign-up', 'Accounts created', 'Logins', 'Projects created']);
  assert.equal(s[2].group, 'On the site · bars restart at landing sessions');
  assert.equal(s[2].target, undefined, 'landing sessions are separate: no target');
  assert.equal(s[5].aside, true);
  assert.equal(s[3].target, A.charts.STEP_TARGETS['Started sign-up'].pct);
  assert.match(A.views.overview.render(), /Funnel · 7 steps/);
  // Without labels, the split under step 2 still reads earlier ads, as before.
  const html = A.charts.funnel([{ name: 'Impressions', src: 'Ads', n: 10 }, { name: 'Clicks to the landing', src: 'GA4', n: 5, pctN: 3,
    past: { visits: 2, current: 3, share: 0.4, unit: 'visits', base: 'impressions' } }], 'Funnel', { verdicts: true });
  assert.match(html, /2 from earlier ads/);
  assert.match(html, /3 from these dates/);
});

test('Overview leaves the Rocket landing out of LATAM steps 2 and 3, and the two funnels add up to the go-host sessions', () => {
  const A = dashboard(); fixture(A);
  // The go-host report has no entry page: its rows hold the LATAM landing and the /rocket sessions of the UTM report.
  const row = (source, medium, campaign, sessions) => ({ date: DAY, source, medium, campaign, content: '(not set)', sessions });
  A.S.data.snapshots.push({ source: 'ga4', key: 'executive_landing_utm', from: LAUNCH, to: TO, rows: [{ available: true }] },
    { source: 'ga4', key: 'executive_landing_utm_1', from: LAUNCH, to: TO, rows: [
      row('google', 'cpc', 'latam_search', 500), row('google', 'cpc', 'from-rocket-search-en', 61), row('(not set)', '(not set)', '(not set)', 115),
      row('g2', 'directory', 'from-rocket', 5), row('linkedin', 'paid_social', 'from-rocket', 3), row('google', 'qa', 'qa-rocket', 7)] });
  A.S.data.metrics.push(m('ga4', 'ga_exec_geo_sessions', 691, 'country', 'Colombia'));
  const latam = byName(A.funnelKit.steps(FROM, TO, 'all', 'latam')), rocket = byName(A.rocketFunnel(FROM, TO));
  assert.equal(latam.Impressions.n, 14000, 'LATAM Google Ads and Meta, not the Rocket ads');
  assert.equal(latam['Clicks to the landing'].n, 511, 'Google 500 + 11 that entered on /rocketship; the 50 on /rocket go to Rocket');
  assert.equal(latam['Landing sessions'].n, 611, '691 go-host sessions minus the 80 on /rocket (7 of them tests)');
  assert.equal(latam['Landing sessions'].rocketSessions, 80);
  assert.equal(latam['Landing sessions'].n + rocket['Landing sessions'].n + 7, 691);
  assert.ok(A.views.overview.render().includes('are left out of LATAM: the /rocket and /rocket/es landing in steps 2 and 3 (80 sessions in these dates)'));
  // A country view cannot split /rocket off (GA4 gives it no country): it keeps every go-host session.
  assert.equal(byName(A.funnelKit.steps(FROM, TO, 'Colombia'))['Landing sessions'].n, 691);
});

test('Overview leaves Rocket people out of LATAM steps 4 to 7, and the two funnels add up to everyone', () => {
  const A = dashboard(); fixture(A);
  A.S.data.metrics.push(
    m('posthog', 'ph_signup_starts', 60, 'account_type', 'External'), m('posthog', 'ph_signup_starts', 4, 'account_type', 'Unknown'), m('posthog', 'ph_signup_starts', 9, 'account_type', 'Internal'),
    m('posthog', 'ph_accounts', 48, 'account_type', 'External'), m('posthog', 'ph_accounts', 2, 'account_type', 'Unknown'), m('posthog', 'ph_accounts', 5, 'account_type', 'Internal'),
    // Every project_created event (the team's and repeats included) and the team's projects: never in step 7.
    m('posthog', 'ph_event', 99, 'event', 'project_created'), m('posthog', 'ph_projects_internal', 16, 'account_type', 'Internal'));
  A.S.data.snapshots.push(covered('posthog', 'signup_start_coverage'), covered('posthog', 'account_coverage'));
  const STEPS = ['Started sign-up', 'Accounts created', 'Logins', 'Projects created'];
  const latam = byName(A.funnelKit.steps(FROM, TO, 'all', 'latam')), rocket = byName(A.rocketFunnel(FROM, TO));
  assert.equal(latam['Started sign-up'].n, 52, '64 External and Unknown minus 12 from-rocket (the qa test row is in neither)');
  assert.equal(latam['Accounts created'].n, 40, '50 minus the 10 from-rocket of these dates (the November 9 stay out)');
  assert.equal(latam.Logins.n, 2, 'the LATAM account and the one with no campaign');
  assert.equal(latam['Projects created'].n, 20);
  deepEqual(STEPS.map((k) => latam[k].rocketOut), [12, 10, 2, 3]);
  for (const k of STEPS) assert.ok(latam[k].src.includes('without Rocket, Lovable and Anything.com'), k);
  deepEqual(STEPS.map((k) => latam[k].n + rocket[k].n), [64, 50, 4, 23], 'LATAM + Rocket = every external person or project');
  assert.ok(latam['Started sign-up'].withReg <= latam['Started sign-up'].n);
  const html = A.views.overview.render();
  // No go-host sessions in this fixture, so the note has only the people part.
  assert.ok(html.includes('are left out of LATAM: the people whose first-touch campaign starts with from-rocket, from-lovable, ready- or from-anything in steps 4 to 7 (12 started sign-up, 10 accounts created, 2 logins, 3 projects).'));
  assert.ok(html.includes('The overall goal above still counts every account.'));
  // Before a split is synced, the step keeps Rocket people and says so, instead of guessing.
  A.S.data.snapshots = A.S.data.snapshots.filter((x) => x.key !== 'signup_start_utm_coverage')
    .map((x) => (x.key === 'product_usage' ? covered('posthog', 'product_usage') : x));
  const before = byName(A.funnelKit.steps(FROM, TO, 'all', 'latam'));
  assert.equal(before['Started sign-up'].n, 64);
  assert.equal(before['Started sign-up'].rocketOut, null);
  assert.ok(before['Started sign-up'].src.includes('campaigns not split yet'));
  assert.equal(before.Logins.n, 4);
  assert.ok(before.Logins.src.includes('campaigns not split yet'));
  assert.equal(before['Accounts created'].n, 40, 'the other splits still apply');
});

test('Projects created counts unique external projects, never every project_created event or the team', () => {
  // PostHog, Dec 1 to 3: 26 project_created events, 16 of them by 6 internal people; and the same project is sometimes
  // sent twice. The connector sends unique projects of non-Internal people as ph_projects_utm (unit 'project').
  const A = dashboard(); fixture(A);
  A.S.data.metrics.push(m('posthog', 'ph_event', 26, 'event', 'project_created'), m('posthog', 'ph_projects_internal', 16, 'account_type', 'Internal'),
    m('posthog', 'ph_projects_utm', 5, 'utm', 'google|qa|from-rocket-search-en|(not set)'), m('posthog', 'ph_projects_utm', 4, 'utm', '(not set)|(not set)|(not set)|(not set)'));
  const latam = byName(A.funnelKit.steps(FROM, TO, 'all', 'latam')), rocket = byName(A.rocketFunnel(FROM, TO));
  assert.equal(latam['Projects created'].n, 24, '20 LATAM + 4 with no UTM; the 3 Rocket, the 5 test and the 16 internal stay out');
  assert.equal(latam['Projects created'].rocketOut, 3);
  assert.ok(latam['Projects created'].src.includes('unique projects, internal excluded'));
  assert.equal(rocket['Projects created'].n, 3, 'Rocket reads the same rows; the qa test row is not Rocket');
  assert.ok(rocket['Projects created'].src.includes('unique projects, internal excluded'));
  // A coverage from before 2026-12-04 counted events: the step waits for the next sync instead of showing it.
  A.S.data.snapshots = A.S.data.snapshots.map((x) => (x.key === 'projects_utm_coverage' ? covered('posthog', 'projects_utm_coverage', { unit: 'event' }) : x));
  const old = byName(A.funnelKit.steps(FROM, TO, 'all', 'latam')), oldRocket = byName(A.rocketFunnel(FROM, TO));
  assert.equal(old['Projects created'].n, null);
  assert.equal(old['Projects created'].note, 'PostHog projects not synced yet');
  assert.equal(oldRocket['Projects created'].n, null);
});

test('Rocket campaigns and the Rocket landing are recognized whatever the separator, suffix or query string', () => {
  const A = dashboard();
  for (const c of ['from-rocket', 'from-rocket-search-en', 'From_Rocket_search_es', ' from-rocket ']) assert.equal(A.channels.isRocketCampaign(c), true, c);
  for (const c of ['rocket', 'from-rocketship', 'latam_search', '', null, '(not set)']) assert.equal(A.channels.isRocketCampaign(c), false, String(c));
  // /es/rocket: HubSpot's /es/ language prefix (2026-12-11, /developer-network-co became /es/developer-network-co).
  for (const p of ['/rocket', '/rocket/', '/rocket/es', '/ROCKET/es/?gclid=1', '/es/rocket', '/es/rocket/']) assert.equal(A.channels.isRocketLanding(p), true, p);
  for (const p of ['/', '/rocketship', '/es/rocketship', '/fr/rocket', '/rocket/en', null]) assert.equal(A.channels.isRocketLanding(p), false, String(p));
});

test('the Rocket tab lists results by piece for Rocket UTMs only, with a filter for one Rocket campaign', () => {
  const A = dashboard(); fixture(A);
  const piece = (source, medium, campaign, content, sessions, engaged = 0) => ({ date: DAY, source, medium, campaign, content, landing_page: '/rocket', city: '(not set)', sessions, engaged_sessions: engaged, key_events: 0 });
  A.S.data.snapshots.find((s) => s.key === 'utm_attribution').rows.push(
    piece('google', 'cpc', 'from-rocket-search-en', 'RKT_A', 20, 10), // GA4's casing of PostHog's rkt_a
    piece('linkedin', 'social', 'from-rocket', 'li-cmcomment', 3, 2),
    piece('facebook', 'paid_social', 'launch_latam_202611', 'p01', 90, 30), // LATAM: never in the Rocket table
    piece('google', 'qa', 'from-rocket-search-en', 'rkt_test', 4), // a test
    piece('x', 'social', 'from-rocket', 'prueba-claude-1203', 3, 2)); // a test piece: its UTM is real, its utm_content says prueba-
  A.S.data.metrics.push(m('posthog', 'ph_builders_utm', 2, 'utm', 'google|cpc|from-rocket-search-en|rkt_a'));
  A.S.data.snapshots.push(covered('posthog', 'builders_utm_coverage'));
  const card = (html) => html.slice(html.indexOf('card pieces'), html.indexOf('</section>', html.indexOf('card pieces')));
  const rowOf = (h, content) => h.slice(h.indexOf(`${content}</code>`), h.indexOf('</tr>', h.indexOf(`${content}</code>`)));
  let html = rocketTabs(A);
  let pieces = card(html);
  assert.match(html, /card-title">Results by piece \(utm_content\) · Dec 1 – Dec 4</);
  // Since 2026-12-08 Results by piece opens the campaign's Social and Paid tab; the channel table and the Google Ads campaigns are in Acquisition.
  assert.ok(A.views['campaign-social'].render().includes('card pieces'), 'in Social and Paid');
  assert.ok(!A.views['campaign-acquisition'].render().includes('card pieces'));
  // 2 pieces with visits, plus the 2 Reddit pieces set up in CAMPAIGNS (from-rocket-reddit) that have none yet.
  assert.match(pieces, /4 pieces · Rocket UTMs only \(campaign from-rocket…\) · GA4 sessions/);
  // Set-up pieces show even past the first 30 rows.
  {
    const B = dashboard(); fixture(B);
    B.S.data.snapshots.find((x) => x.key === 'utm_attribution').rows.push(...Array.from({ length: 35 }, (_, i) => piece('google', 'cpc', 'from-rocket-search-en', `bulk-${i}`, 1)));
    const many = card(rocketTabs(B));
    assert.match(many, /image-en-continue<\/code>/);
    assert.match(many, /image-en-switch<\/code>/);
  }
  for (const p of ['image-en-continue', 'image-en-switch']) assert.match(rowOf(pieces, p), /set up · no visits yet.*from-rocket-reddit.*reddit \/ paid_social<\/td><td class="td-num">0<\/td>/);
  // The Google ad: 20 sessions at 50%, 6 accounts of Dec 3 (the Nov 1 ones are outside the dates) are 30% of them, 2 verified.
  assert.match(rowOf(pieces, 'RKT_A'), /google \/ cpc<\/td><td class="td-num">20<\/td><td class="td-num">50\.0%<\/td><td class="td-num">6<\/td><td class="td-num">30\.0%<\/td><td class="td-num">2<\/td>/);
  assert.match(rowOf(pieces, 'li-cmcomment'), /<td class="td-num">3<\/td><td class="td-num">66\.7%<\/td><td class="td-num">0<\/td><td class="td-num">0\.0%<\/td><td class="td-num">0<\/td>/);
  assert.doesNotMatch(pieces, /p01|launch_latam|rkt_test|prueba-claude/);
  for (const v of ['prueba-claude-1203', 'qa_utm_check_20261202', 'Test-A']) assert.equal(A.channels.isTestPiece(v), true, v);
  for (const v of ['rkt_a', 'correo-qa3', 'ab-test', '(not set)', null]) assert.equal(A.channels.isTestPiece(v), false, String(v));
  assert.match(pieces, /Only Rocket UTMs: campaigns starting with from-rocket/);
  // Rocket rows with no utm_content: GA4 40 + 10 + 5 + 3 + 11 sessions and the 4 accounts with campaign only.
  assert.match(pieces, /Rows with a campaign but no utm_content are not listed: 69 GA4 sessions and 4 accounts\./);
  // The filter lists the Rocket campaigns only, all of them by default.
  assert.match(pieces, /<select data-pieces-filter="t4e-growth-rocket-pieces-campaign" aria-label="Campaign"><option value="">All Rocket campaigns<\/option><option value="from-rocket">from-rocket<\/option><option value="from-rocket-reddit">from-rocket-reddit<\/option><option value="from-rocket-search-en">from-rocket-search-en<\/option><\/select>/);
  assert.doesNotMatch(pieces, / selected|NaN|undefined/);
  assert.equal(typeof A.views['campaign-social'].mount, 'function');

  // One campaign picked (kept in the browser, case ignored): only its pieces and its rows without utm_content.
  A.store = (k) => (k === 't4e-growth-rocket-pieces-campaign' ? 'From-Rocket' : undefined);
  pieces = card(rocketTabs(A));
  assert.match(pieces, /1 piece · Rocket UTMs only/);
  assert.match(pieces, /li-cmcomment<\/code>/);
  assert.doesNotMatch(pieces, /RKT_A/);
  assert.match(pieces, /<option value="from-rocket" selected>/);
  assert.match(pieces, /not listed: 8 GA4 sessions and 4 accounts\./);
  // A stored campaign that is no longer there shows every Rocket piece.
  A.store = () => 'gone-campaign';
  assert.match(card(rocketTabs(A)), /4 pieces/);
});

test('the Rocket tab lists the Rocket LinkedIn posts with their own Rank by, Show and preview', () => {
  const A = dashboard(); fixture(A);
  const post = (d, title, impressions, extra = {}) => ({ date: d, title, impressions, clicks: 5, ctr: 0.1, reactions: 7, reposts: 4, engagement_rate: 0.34, media: 'image', ...extra });
  A.S.data.snapshots.push({ source: 'linkedin', key: 'posts', from: LAUNCH, to: TO, rows: [
    post('2026-12-03', 'Move your Rocket.new apps', 47, { urn: 'urn:li:share:7534339443738996737', link: 'https://go.think4ever.com/rocket', utm_campaign: 'from-rocket', utm_content: 'li-company-1203' }),
    post('2026-12-02', 'LATAM carousel', 28, { urn: 'urn:li:ugcPost:303', link: 'https://go.think4ever.com/latam', utm_campaign: 'launch_latam_202611' }),
  ] });
  const html = rocketTabs(A);
  const at = html.indexOf('card rocket-posts');
  const social = A.views['campaign-social'].render();
  assert.ok(social.indexOf('card rocket-posts') > social.indexOf('card pieces'), 'right under Results by piece, in Social and Paid');
  const card = html.slice(at, html.indexOf('</section>', at));
  assert.match(card, /card-title">Rocket posts</);
  assert.match(card, /Rocket LinkedIn posts published Dec 1 – Dec 4 · ranked by engagement rate · 0 of 1 ranked/);
  assert.match(card, />Move your Rocket\.new apps<\/a><button type="button" class="post-preview" data-preview="urn:li:share:7534339443738996737" aria-expanded="false">Preview<\/button>/);
  assert.match(card, /image · piece <code>li-company-1203<\/code>/);
  assert.match(card, /Rocket posts: LinkedIn page posts whose link carries a campaign starting with from-rocket or opens the \/rocket and \/rocket\/es landing/);
  assert.doesNotMatch(card, /LATAM carousel|Instagram and Facebook|NaN|undefined/);
  // Its own Rank by: a choice made in Social does not change it.
  A.store = (k) => ({ 't4e-growth-top-by': 'reactions', 't4e-growth-rocket-top-by': 'impressions' }[k]);
  const own = rocketTabs(A);
  assert.match(own.slice(own.indexOf('card rocket-posts')), /<option value="impressions" selected>Impressions<\/option>/);
  // A LinkedIn sync from before links were read: waiting, not "no Rocket posts".
  A.store = () => undefined;
  A.S.data.snapshots.find((s) => s.key === 'posts').rows.forEach((r) => { delete r.media; });
  const old = rocketTabs(A);
  assert.match(old.slice(old.indexOf('card rocket-posts')), /Waiting for the next LinkedIn sync/);
  // No LinkedIn posts synced: no card.
  A.S.data.snapshots = A.S.data.snapshots.filter((s) => s.key !== 'posts');
  assert.doesNotMatch(rocketTabs(A), /rocket-posts/);
});

test('Reddit Ads (from-rocket-reddit) counts in the Rocket funnel, spend and channels, and never in LATAM', () => {
  const A = dashboard(); fixture(A);
  const latamBefore = byName(A.campaignFunnel('latam', FROM, TO));
  A.S.data.metrics.push(
    m('reddit_ads_rocket', 'ad_impressions', 5000, 'campaign', 'from-rocket-reddit'),
    m('reddit_ads_rocket', 'ad_clicks', 40, 'campaign', 'from-rocket-reddit'),
    m('reddit_ads_rocket', 'ad_spend', 23.45, 'campaign', 'from-rocket-reddit'),
    m('ga4', 'ga_paid_sessions', 30, 'platform', 'reddit_ads_rocket'));
  A.S.data.snapshots.find((x) => x.key === 'utm_attribution').rows.push(
    ga('/rocket', 'reddit', 'paid_social', 'from-rocket-reddit', 30), ga('/latam', 'reddit', 'community', 'developer_network_co_202611', 7));
  const s = byName(A.rocketFunnel(FROM, TO));
  assert.equal(s.Impressions.n, 6000, 'Google Search 1000 + Reddit 5000');
  assert.match(s.Impressions.src, /Reddit Ads 5,000/);
  assert.equal(s['Clicks to the landing'].n, 83, 'Google 50 + LinkedIn 3 + Reddit 30');
  deepEqual(s['Clicks to the landing'].byChannel.map((c) => [c.label, c.n]), [['Meta', 0], ['Google Ads', 50], ['LinkedIn', 3], ['Reddit', 30]]);
  assert.deepEqual(plain(s['Clicks to the landing'].past.channels), ['LinkedIn'], 'Reddit visits count against its impressions');
  const html = rocketTabs(A);
  assert.match(html, /\$73\.45/, 'Rocket ad spend = Google 50 + Reddit 23.45');
  assert.match(html, /Reddit Ads 40/, 'Reddit clicks in the clicks by platform');
  assert.match(html, /Cost per account · Reddit Ads/);
  const table = html.slice(html.indexOf('Rocket by channel'), html.indexOf('card pieces'));
  assert.match(table, /Reddit ads/);
  assert.doesNotMatch(table, /spend not connected|NaN|undefined/);
  // LATAM: the Reddit ads and the organic Reddit visit to /latam change nothing paid.
  const latam = byName(A.campaignFunnel('latam', FROM, TO));
  assert.equal(latam.Impressions.n, latamBefore.Impressions.n);
  assert.equal(latam['Clicks to the landing'].n, latamBefore['Clicks to the landing'].n);
});

test('Overview keeps Reddit visits apart from the step % until Reddit Ads impressions are loaded, then counts them', () => {
  const A = dashboard(); fixture(A);
  // The go-host report (no entry page): Google Search and the Reddit ad visits.
  const row = (source, medium, campaign, sessions) => ({ date: DAY, source, medium, campaign, content: '(not set)', sessions });
  A.S.data.snapshots.push({ source: 'ga4', key: 'executive_landing_utm', from: LAUNCH, to: TO, rows: [{ available: true }] },
    { source: 'ga4', key: 'executive_landing_utm_1', from: LAUNCH, to: TO, rows: [row('google', 'cpc', 'from-rocket-search-en', 61), row('reddit', 'paid_social', 'from-rocket-reddit', 30)] });
  const past = (s) => (s['Clicks to the landing'].past ? plain(s['Clicks to the landing'].past.channels) : []);
  const before = byName(A.funnelKit.steps(FROM, TO, 'all', 'all'));
  assert.ok(past(before).includes('Reddit'), 'no Reddit impressions yet: its visits stay out of the step %');
  assert.doesNotMatch(before.Impressions.src, /Reddit/);
  A.S.data.metrics.push(m('reddit_ads_rocket', 'ad_impressions', 5000, 'campaign', 'from-rocket-reddit'));
  const after = byName(A.funnelKit.steps(FROM, TO, 'all', 'all'));
  assert.ok(!past(after).includes('Reddit'), 'with Reddit Ads impressions its visits count, once');
  assert.ok(!past(after).includes('Reddit Ads'));
  assert.match(after.Impressions.src, /Reddit Ads/);
  assert.equal(after.Impressions.n - before.Impressions.n, 5000);
});

test('every paid and organic Rocket campaign counts in step 1, so the top of the funnel is not below the clicks', () => {
  const A = dashboard(); fixture(A);
  A.S.data.metrics.push(
    m('meta_rocket', 'ad_impressions', 20000, 'campaign', 'from-rocket-meta'),
    m('meta_rocket', 'ad_spend', 12, 'campaign', 'from-rocket-meta'),
    m('meta_rocket', 'ad_clicks', 700, 'campaign', 'from-rocket-meta'),
    m('meta_rocket', 'ad_link_clicks', 700, 'campaign', 'from-rocket-meta'),
    m('meta_rocket', 'ad_landing_page_views', 650, 'campaign', 'from-rocket-meta'),
    m('meta', 'ad_spend', 30, 'campaign', 'launch_latam_202611'));
  A.S.data.snapshots.find((x) => x.key === 'utm_attribution').rows.push(
    ga('/rocket', 'ig', 'paid_social', 'from-rocket-meta', 600), ga('/rocket', 'fb', 'paid_social', 'from-rocket-meta', 90));
  let s = byName(A.rocketFunnel(FROM, TO));
  assert.equal(s.Impressions.n, 21000, 'Google Search 1000 + Meta 20000; LATAM Google Ads and Meta left out');
  assert.equal(s['Clicks to the landing'].n, 743, 'Meta 690 + Google 50 + LinkedIn 3');
  assert.ok(s.Impressions.n >= s['Clicks to the landing'].n);
  assert.equal(s['Clicks to the landing'].past.channels.join(), 'LinkedIn', 'only LinkedIn has no impression count');
  assert.equal(s['Clicks to the landing'].pctN, 740);
  let html = rocketTabs(A);
  assert.match(html, /Google 60 · Meta 700/, 'clicks by platform, Meta link clicks');
  assert.match(html, /Meta ads · Instagram and Facebook/);
  assert.match(html, /sessions: Instagram 600 · Facebook 90/);
  assert.match(html, /Meta counts 650 landing page views/);
  assert.doesNotMatch(html.slice(html.indexOf('Rocket by channel'), html.indexOf('card pieces')), /NaN|undefined/);

  // The organic Rocket LinkedIn page posts add their impressions, so the LinkedIn visits count against step 1 too.
  A.S.data.snapshots.push({ source: 'linkedin', key: 'posts', from: LAUNCH, to: TO, rows: [
    { date: DAY, title: 'Move your Rocket.new apps', impressions: 400, clicks: 12, media: 'image', link: 'https://go.think4ever.com/rocket', utm_campaign: 'from-rocket', utm_content: 'li-company-1203' },
    { date: DAY, title: 'LATAM carousel', impressions: 900, clicks: 30, media: 'image', link: 'https://go.think4ever.com/latam', utm_campaign: 'launch_latam_202611' },
  ] });
  s = byName(A.rocketFunnel(FROM, TO));
  assert.equal(s.Impressions.n, 21400, 'plus the Rocket page post, not the LATAM one');
  assert.equal(s['Clicks to the landing'].past, null, 'every network with visits has an impression count');
  html = rocketTabs(A);
  assert.match(html, /1 page post · impressions of the company page only/);
  assert.match(html, /LinkedIn page posts 400 organic impressions/);
});

test('the assistant brief of a campaign carries its funnel, platforms, channels and pieces; one not started stays empty (2026-12-09)', () => {
  const A = dashboard();
  fixture(A);
  const b = plain(A.campaignBrief('rocket', FROM, TO));
  assert.equal(b.status, 'live');
  assert.equal(b.from, '2026-12-03', 'read from the day Rocket started');
  assert.equal(b.previous_window, null, 'no window before the start');
  const step = Object.fromEntries(b.funnel.map((s) => [s.step, s]));
  deepEqual(Object.keys(step), ['Impressions', 'Clicks to the landing', 'Landing sessions', 'Started sign-up', 'Accounts created', 'Logins', 'Projects created']);
  assert.equal(step['Accounts created'].value, 10);
  assert.equal(step['Projects created'].value, 3);
  assert.equal(step.Impressions.value, 1000);
  const google = b.platforms.find((p) => p.platform === 'Google Ads');
  assert.equal(google.spend_usd, 50);
  assert.equal(google.clicks, 60);
  const ch = Object.fromEntries(b.channels.map((c) => [c.channel, c]));
  assert.equal(ch['Google Search ads'].accounts, 6);
  assert.equal(ch['Campaign only (landing Google button, older links)'].accounts, 4);
  assert.equal(ch.Directories.sessions, 5);
  assert.equal(b.pieces[0].piece, 'rkt_a');
  assert.equal(b.pieces[0].accounts, 6);
  assert.ok(!JSON.stringify(b).includes('latam_search'), 'nothing of LATAM');
  assert.ok(!JSON.stringify(b).includes('qa-rocket'), 'no tests');
  const lovable = plain(A.campaignBrief('lovable', FROM, TO));
  assert.equal(lovable.status, 'not_started');
  assert.equal(lovable.starts, '2026-12-10');
  assert.equal(lovable.funnel, undefined);
  const all = plain(A.campaignBrief('all', FROM, TO));
  assert.equal(all.key, 'all');
  const rocket = all.by_campaign.find((r) => r.campaign === 'Rocket');
  assert.equal(rocket.accounts, 10);
  assert.equal(rocket.spend_usd, 50);
  assert.equal(all.by_campaign.find((r) => r.campaign === 'Lovable').starts, '2026-12-10');
  assert.ok(all.platforms.find((p) => p.platform === 'Google Ads').spend_usd >= 50, 'Google Ads spend adds every campaign');
  // The server keeps all of it and computes the campaign's cost per account.
  const { cleanRequest } = require('../lib/assistant');
  const { context } = cleanRequest({ mode: 'insights', question: 'q', context: { campaigns: [all, b, lovable] } });
  deepEqual(context.campaigns.map((c) => c.key), ['all', 'rocket', 'lovable']);
  const sig = context.campaign_signals.find((x) => x.key === 'rocket');
  assert.equal(sig.totals.per_account_usd, 5);
  assert.equal(sig.platforms.find((p) => p.platform === 'Google Ads').per_account_usd, 8.33);
});

test('the spend the assistant reads with the Overview funnel is the spend of the campaigns the funnel reads (2026-12-09)', () => {
  const A = dashboard();
  fixture(A);
  A.S.data.metrics.push(m('google_ads', 'ad_spend', 7, 'campaign', 'latam_search'));
  const google = (scope) => { A.S.overviewCampaign = scope; return (plain(A.overviewFunnel()).spend || []).find((x) => x.platform === 'Google Ads'); };
  assert.equal(google('all').spend, 57, 'All campaigns adds Rocket to LATAM');
  assert.equal(google('latam').spend, 7, 'LATAM keeps its own rows');
  assert.equal(google('rocket').spend, 50, 'one campaign reads its own rows');
});
