'use strict';
// Overview funnel, step 3 (views/overview.js): with all countries and the go-host UTM report, Landing sessions counts the
// same rows as the "Where they came from" list under it, so the list adds up to the step (asked by Research on
// 2026-12-07: the card showed 102 sessions over a list of 55 + 60 = 115). A country view, or dates the UTM report does
// not cover, keep the country report. Same harness as test/rocket.test.js.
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

const FROM = '2026-12-01', TO = '2026-12-07', DAY = '2026-12-05', LAUNCH = '2026-10-01';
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
const geo = (country, value) => ({ source: 'ga4', metric: 'ga_exec_geo_sessions', date: DAY, dim: 'country', dim_value: country, value });
const row = (source, medium, campaign, content, sessions) => ({ date: DAY, source, medium, campaign, content, sessions });
const visit = (landing_page, source, medium, campaign, content, sessions) => ({ date: DAY, source, medium, campaign, content, landing_page, city: '(not set)', sessions, engaged_sessions: 0, key_events: 0 });

// Dec 1–7 in small: the Rocket report (it has the entry page) counts 6 more Rocket sessions than the go-host report for
// the same UTM, and the country report counts 7 more sessions than the go-host report.
function fixture(A) {
  A.S.overviewCampaign = 'latam'; // these tests read the LATAM funnel of the Overview (its Campaign picker, 2026-12-08)
  A.S.data.metrics = [geo('India', 1300), geo('Colombia', 92)];
  A.S.data.snapshots = [
    { source: 'ga4', key: 'utm_attribution', from: LAUNCH, to: TO, rows: [
      visit('/rocket', 'ig', 'paid_social', 'from-rocket-meta', 'feed-en', 1276),
      visit('/latam', 'linkedin', 'paid-social', 'launch_latam_202611', 'p01', 35),
    ] },
    { source: 'ga4', key: 'executive_landing_utm', from: LAUNCH, to: TO, rows: [{ available: true }] },
    { source: 'ga4', key: 'executive_landing_utm_1', from: LAUNCH, to: TO, rows: [
      row('ig', 'paid_social', 'from-rocket-meta', 'feed-en', 1270),
      row('linkedin', 'paid-social', 'launch_latam_202611', 'p01', 35),
      row('(direct)', '(none)', '(not set)', '(not set)', 26),
      row('hubspot', 'email', 'developer-network', '(not set)', 50),
      row('google', 'qa', 'qa-check', '(not set)', 4),
    ] },
  ];
}
const step3 = (A, country = 'all') => A.funnelKit.steps(FROM, TO, country, 'latam').find((s) => s.name === 'Landing sessions');

test('step 3 counts the go-host UTM rows, so the origin list under it adds up to the step', () => {
  const A = dashboard();
  fixture(A);
  // 1,385 go-host sessions minus the 1,270 Rocket ones in the same rows and the 4 test ones. The country report (1,392)
  // minus the Rocket report's 1,276 and the tests would show 112 over a list of 111.
  assert.equal(step3(A).n, 111);
  assert.equal(step3(A).rocketSessions, 1276, 'the note still names every /rocket session');
  const html = A.views.overview.render();
  const [, links, others] = html.match(/<span class="fo-sum">(\d+) campaign links · (\d+) other sources<\/span>/);
  assert.equal(Number(links) + Number(others), 111, 'Where they came from adds up to Landing sessions');
  assert.match(html, /<span class="funnel-count">111<\/span>/);
});

test('a country view, or dates without the go-host UTM report, keep the country report', () => {
  const A = dashboard();
  fixture(A);
  assert.equal(step3(A, 'Colombia').n, 92, 'GA4 gives /rocket no country, so a country view keeps every go-host session');
  A.S.data.snapshots = A.S.data.snapshots.filter((x) => !/^executive_landing_utm/.test(x.key));
  assert.equal(step3(A).n, 1392 - 1276, 'country report minus the /rocket sessions, as before');
});
