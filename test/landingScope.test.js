'use strict';
// The Rocket tab and the LATAM Landing tab each show their own visits by app and by campaign (Clarity, last 72 hours)
// and their own sign-up attempts by origin (GA4): views/landing.js A.landingScope and A.signupAttempts, asked by
// Research on 2026-12-07. Same harness as test/rocket.test.js.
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

const FROM = '2026-12-01', TO = '2026-12-07', DAY = '2026-12-05';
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
const CLARITY_WIN = { from: '2026-12-05', to: TO };
const clarity = (metric, campaign, browser, row) => Object.assign({ metric, Channel: 'PaidSocial', Campaign: campaign, Browser: browser }, row);
const ga = (landing_page, source, medium, campaign, sessions) => ({ date: DAY, source, medium, campaign, content: '(not set)', landing_page, city: '(not set)', sessions, engaged_sessions: 0, key_events: 0 });
const ev = (event, source, landing, campaign, users) => ({ date: DAY, event, source, os: 'Android', in_app: null, landing, campaign, events: users, users });

// Rocket (from-rocket-meta on /rocket) and LATAM (launch_latam_202611 on /latam) side by side, plus a test visit.
function fixture(A, paged = true) {
  const acq = [];
  const put = (campaign, browser, sessions, active, scroll, errors) => acq.push(
    clarity('Traffic', campaign, browser, { totalSessionCount: sessions, distinctUserCount: sessions }),
    clarity('ScriptErrorCount', campaign, browser, { sessionsCount: sessions, sessionsWithMetricPercentage: errors, subTotal: 1 }),
    clarity('EngagementTime', campaign, browser, { activeTime: active, totalTime: active * 4 }),
    clarity('ScrollDepth', campaign, browser, { averageScrollDepth: scroll }));
  put('from-rocket-meta', 'InstagramApp', 700, 3, 10, 9);
  put('from-rocket-meta', 'FacebookApp', 200, 14, 15, 9.5);
  put('launch_latam_202611', 'InstagramApp', 40, 25, 45, 0);
  put('launch_latam_202611', 'ChromeMobile', 12, 60, 70, 0);
  const inapp = [
    ev('google_clicked', 'an', '/rocket', 'from-rocket-meta', 9), ev('signup_submitted', 'an', '/rocket', 'from-rocket-meta', 3), ev('auth_completed', 'an', '/rocket', 'from-rocket-meta', 1),
    ev('google_clicked', 'fb', '/rocket', 'from-rocket-meta', 1),
    ev('google_clicked', 'ig', '/latam', 'launch_latam_202611', 2),
    ev('signup_submitted', 'qa', '/latam', 'qa-webview-check', 4),
    ev('code_screen_viewed', 'ig', '/latam', 'launch_latam_202611', 5),
    // A team test: GA4 sends no medium with the steps, the visit's medium (test) gives it away.
    ev('auth_completed', 'qa', '/rocket', 'from-rocket-qa-a', 4),
    ev('signup_submitted', '(direct)', '/rocket', '(direct)', 1),
  ].map((r) => (paged ? r : Object.assign({}, r, { landing: null, campaign: null })));
  A.S.data.snapshots = [
    Object.assign({ source: 'clarity', key: 'live_insights', rows: [{ metric: 'Traffic', totalSessionCount: 952, distinctUserCount: 900 }] }, CLARITY_WIN),
    Object.assign({ source: 'clarity', key: 'by_browser', rows: [
      { metric: 'ScriptErrorCount', Browser: 'InstagramApp', sessionsCount: 740, sessionsWithMetricPercentage: 8.8, subTotal: 70 },
      { metric: 'ScrollDepth', Browser: 'InstagramApp', averageScrollDepth: 10.46 },
      { metric: 'EngagementTime', Browser: 'InstagramApp', activeTime: 3, totalTime: 28 },
    ] }, CLARITY_WIN),
    Object.assign({ source: 'clarity', key: 'by_acquisition', rows: acq }, CLARITY_WIN),
    { source: 'ga4', key: 'utm_attribution', from: FROM, to: TO, rows: [
      ga('/rocket', 'ig', 'paid_social', 'from-rocket-meta', 729), ga('/rocket', 'fb', 'paid_social', 'from-rocket-meta', 193), ga('/rocket', 'an', 'paid_social', 'from-rocket-meta', 131),
      ga('/latam', 'ig', 'paid_social', 'launch_latam_202611', 50), ga('/latam', '(direct)', '(none)', '(not set)', 300), ga('/latam', 'qa', 'qa', 'qa-webview-check', 4),
      ga('/rocket', 'qa', 'test', 'from-rocket-qa-a', 3),
    ] },
    { source: 'ga4', key: 'inapp_signup', from: '2026-10-01', to: TO, rows: inapp },
  ];
}
const cells = (...v) => new RegExp(v.map((x) => String(x).replace(/[.*+?^()|[\]\\]/g, '\\$&')).join('</td><td class="td-num">'));

test('the Rocket tab shows time, scroll and errors by app and the campaigns that opened, for Rocket campaigns only', () => {
  const A = dashboard();
  fixture(A);
  const html = rocketTabs(A);
  const block = html.slice(html.indexOf('Rocket visitors by app and origin'));
  assert.ok(html.includes('Rocket visitors by app and origin'));
  assert.match(block, /Rocket visits by app/);
  assert.match(block, cells('Instagram app', 700, '3s', '10%', '9.0%'));
  assert.match(block, cells('Facebook app', 200, '14s', '15%', '9.5%'));
  assert.match(block, /watch-row/);
  assert.match(block, /Rocket campaigns that opened/);
  // 900 sessions: active (3×700 + 14×200) ÷ 900 = 5.4s, scroll 11.1%, errors 9.1%, each weighted by sessions.
  assert.match(block, cells('from-rocket-meta', 900, '5s', '11%', '9.1%'));
  assert.doesNotMatch(block, /launch_latam_202611|Chrome on mobile/);
});

test('the Landing tab shows the same for LATAM only and sends Rocket campaigns to the Rocket tab', () => {
  const A = dashboard();
  fixture(A);
  const html = A.views.landing.render();
  assert.match(html, cells('Instagram app', 740, '3s', '8.8%'), 'Script errors by app (every visit) gains the active time');
  const which = html.slice(html.indexOf('Which ad, and which page'));
  // 52 sessions: active (25×40 + 60×12) ÷ 52 = 33s, scroll 51%.
  assert.match(which, cells('launch_latam_202611', 52, '33s', '51%', '0%'));
  assert.doesNotMatch(which, /from-rocket-meta/);
  assert.match(which, /Rocket \(from-rocket…\), Lovable \(from-lovable… and ready-…\) and Anything\.com \(from-anything…\) campaigns are in their own campaign tabs: 900 sessions in these 72 hours/);
  assert.match(which, /LATAM visitors by app and origin/);
  assert.match(which, cells('Instagram app', 40, '25s', '45%', '0%'));
  assert.match(which, cells('Chrome on mobile', 12, '60s', '70%', '0%'));
});

test('sign-up attempts by origin count GA4 Google clicks and emails against the sessions of the same scope', () => {
  const A = dashboard();
  fixture(A);
  const by = (rows) => Object.fromEntries(rows.map((r) => [r.source, [r.sessions, r.google, r.email, r.done]]));
  const rocket = A.signupAttempts('rocket', FROM, TO).rows, latam = A.signupAttempts('latam', FROM, TO).rows;
  // The qa visit (medium test) and its sign-up step stay out; a step with no UTM gets its own row.
  deepEqual(by(rocket), { ig: [729, 0, 0, 0], fb: [193, 1, 0, 0], an: [131, 9, 3, 1], '(no UTM)': [0, 0, 1, 0] });
  deepEqual(rocket.map((r) => r.source), ['ig', 'fb', 'an', '(no UTM)']);
  // LATAM: no untagged visits in the sessions, tests out, and only the landing's sign-up steps.
  deepEqual(by(latam), { ig: [50, 2, 0, 0] });
  const html = rocketTabs(A);
  assert.match(html, /Rocket sign-up attempts by origin/);
  assert.match(html, /<tr class="watch-row"><td class="">Instagram <span class="text-muted">ig<\/span>/);
  assert.match(html, cells('131', 9, 3, 1, A.ui.pct(12 / 131)));
  const landing = A.views.landing.render();
  assert.match(landing, /LATAM sign-up attempts by origin/);
  assert.match(landing, cells('50', 2, 0, 0, A.ui.pct(2 / 50)));
});

test('sign-up attempts read every stored part of the GA4 steps and say from which day they are complete', () => {
  const A = dashboard();
  fixture(A);
  // Move the Rocket Audience Network steps to a second part of the same window, as the connector now stores them.
  const snaps = A.S.data.snapshots, first = snaps.find((x) => x.key === 'inapp_signup');
  const moved = first.rows.filter((r) => r.source === 'an');
  first.rows = first.rows.filter((r) => r.source !== 'an');
  snaps.push({ source: 'ga4', key: 'inapp_signup_2', from: first.from, to: first.to, rows: moved });
  const an = () => A.signupAttempts('rocket', FROM, TO).rows.find((r) => r.source === 'an');
  deepEqual([an().google, an().email, an().done], [9, 3, 1]);
  assert.equal(A.signupAttempts('rocket', FROM, TO).completeFrom, null, 'no coverage row: nothing to warn about');
  snaps.push({ source: 'ga4', key: 'inapp_signup_coverage', from: first.from, to: first.to, rows: [{ rows: 5000, parts: 5, truncated: true, complete_from: '2026-12-03' }] });
  assert.equal(A.signupAttempts('rocket', FROM, TO).completeFrom, '2026-12-03');
  assert.match(rocketTabs(A), /the steps are complete from Dec 3, so pick dates from then/);
  assert.equal(A.signupAttempts('rocket', '2026-12-04', TO).completeFrom, null, 'dates inside the complete days: no warning');
});

test('until GA4 sends the entry page and campaign, the attempts card waits instead of mixing Rocket and LATAM', () => {
  const A = dashboard();
  fixture(A, false);
  assert.equal(A.signupAttempts('rocket', FROM, TO).pending, true);
  assert.match(rocketTabs(A), /The entry page and campaign of each sign-up step arrive with the next GA4 sync/);
  assert.match(A.views.landing.render(), /The entry page and campaign of each sign-up step arrive with the next GA4 sync/);
});

test('a Clarity breakdown synced with the URL still lists LATAM campaigns and pages, and the apps wait for the next sync', () => {
  const A = dashboard();
  A.S.data.snapshots = [
    Object.assign({ source: 'clarity', key: 'live_insights', rows: [{ metric: 'Traffic', totalSessionCount: 30 }] }, CLARITY_WIN),
    Object.assign({ source: 'clarity', key: 'by_acquisition', rows: [
      { metric: 'Traffic', Channel: 'Social', Campaign: 'launch_latam_202611', Url: 'https://go.think4ever.com/latam', totalSessionCount: 30 },
      { metric: 'Traffic', Channel: 'Other', Campaign: 'from-rocket-meta', Url: 'https://go.think4ever.com/rocket?fbclid=1', totalSessionCount: 1 },
    ] }, CLARITY_WIN),
  ];
  const html = A.views.landing.render();
  assert.match(html, cells('launch_latam_202611', 30));
  assert.match(html, /pill pill-success[\s\S]*Landing/);
  assert.match(html, /Time, scroll and errors by app arrive with the next Clarity sync/);
  assert.match(rocketTabs(A), /Time, scroll and errors by app arrive with the next Clarity sync/);
});
