'use strict';
// Rocket view: the campaign rule, the reading (public/js/rocket.js), the readout text for the LATAM Daily, the
// fixed 4:30 pm sync (lib/fixedSync.js) and the GA4 and PostHog reports that feed it.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const crypto = require('node:crypto');

// Fake store injected before lib/connectors can require it (PostHog failure paths read the last good rows).
const fakeStore = { async list() { return []; } };
const storePath = require.resolve('../lib/store');
require.cache[storePath] = { id: storePath, filename: storePath, loaded: true, exports: fakeStore };

const channels = require('../public/js/channels');
const rocket = require('../public/js/rocket');
const fixedSync = require('../lib/fixedSync');

const response = (data) => ({ ok: true, status: 200, text: async () => JSON.stringify(data) });
function env(t, values) {
  for (const [key, value] of Object.entries(values)) {
    const before = process.env[key]; process.env[key] = value;
    t.after(() => { if (before === undefined) delete process.env[key]; else process.env[key] = before; });
  }
}

// ---------- seeded data: Dec 1 to Dec 4, 2026
const WIN = { from: '2026-10-01', to: '2026-12-04' };
const snap = (source, key, rows, pulled_at) => ({ source, key, from: '2026-10-01', to: '2026-12-04', pulled_at, rows });
const cover = (source, key, pulled_at, extra = {}) => snap(source, key, [{ available: true, ...extra }], pulled_at);
function seeded() {
  const sessions = [
    { date: '2026-12-03', page: '/rocket', source: 'google', medium: 'cpc', campaign: 'from-rocket-search-en', sessions: 10, engaged: 6 },
    { date: '2026-12-04', page: '/rocket/es/', source: 'google', medium: 'cpc', campaign: 'from-rocket-search-es', sessions: 4, engaged: 2 },
    { date: '2026-12-04', page: '/rocket?utm_source=reddit', source: 'reddit', medium: 'community', campaign: 'from-rocket', sessions: 5, engaged: 3 },
    { date: '2026-12-04', page: '/blog/move-your-rocket-app', source: 'think4ever-blog', medium: 'organic', campaign: 'from-rocket', sessions: 2, engaged: 2 },
    { date: '2026-12-04', page: '/rocket', source: 'qa-sync', medium: 'qa', campaign: 'from-rocket', sessions: 99, engaged: 0 },
    { date: '2026-11-30', page: '/rocket', source: 'google', medium: 'cpc', campaign: 'from-rocket-search-en', sessions: 50, engaged: 0 },
    { date: '2026-12-04', page: '/latam', source: 'google', medium: 'cpc', campaign: 'from-rocketeer', sessions: 7, engaged: 0 },
    { date: '2026-12-04', page: '/rocket', source: '(direct)', medium: '(none)', campaign: '(direct)', sessions: 3, engaged: 1 },
  ];
  const starts = [
    { date: '2026-12-03', page: '/rocket', source: 'google', medium: 'cpc', campaign: 'from-rocket-search-en', users: 2 },
    { date: '2026-12-04', page: '/rocket/es', source: 'reddit', medium: 'community', campaign: 'from-rocket', users: 1 },
    { date: '2026-12-04', page: '/rocket', source: 'test-x', medium: 'qa', campaign: 'from-rocket', users: 5 },
  ];
  const metric = (source, name, date, dim, dim_value, value) => ({ source, metric: name, date, dim, dim_value, value });
  return {
    from: WIN.from, to: WIN.to,
    metrics: [
      metric('posthog', 'ph_accounts_utm', '2026-12-03', 'utm', 'google|cpc|from-rocket-search-en|rsa-en-1', 1),
      metric('posthog', 'ph_accounts_utm', '2026-12-04', 'utm', 'google|cpc|from-rocket-search-en|(not set)', 1),
      metric('posthog', 'ph_accounts_utm', '2026-12-04', 'utm', 'reddit|community|from-rocket|r-vibecoding-guide', 1),
      metric('posthog', 'ph_accounts_utm', '2026-12-04', 'utm', 'linkedin|paid_social|early_builders_co_202611|p01', 4),
      metric('posthog', 'ph_accounts_utm', '2026-12-04', 'utm', 'qa-dn|qa|from-rocket|(not set)', 2),
      metric('google_ads_rocket', 'ad_spend', '2026-12-03', 'campaign', 'from-rocket-search-en', 30.5),
      metric('google_ads_rocket', 'ad_impressions', '2026-12-03', 'campaign', 'from-rocket-search-en', 400),
      metric('google_ads_rocket', 'ad_clicks', '2026-12-03', 'campaign', 'from-rocket-search-en', 12),
      metric('google_ads_rocket', 'ad_spend', '2026-12-04', 'campaign', 'from-rocket-search-en', 9.5),
      metric('meta', 'ad_spend', '2026-12-04', 'campaign', 'from-rocket-meta', 20),
      metric('google_ads', 'ad_spend', '2026-12-04', 'campaign', 'early_builders_co_202611', 100),
    ],
    snapshots: [
      cover('ga4', 'rocket_sessions', '2026-12-04T21:34:00.000Z', { rows: sessions.length, chunks: 1, truncated: false }),
      snap('ga4', 'rocket_sessions_1', sessions, '2026-12-04T21:34:00.000Z'),
      cover('ga4', 'rocket_signup_start', '2026-12-04T21:34:00.000Z', { rows: starts.length, chunks: 1 }),
      snap('ga4', 'rocket_signup_start_1', starts, '2026-12-04T21:34:00.000Z'),
      cover('posthog', 'account_utm_coverage', '2026-12-04T21:36:00.000Z'),
      cover('posthog', 'rocket_projects', '2026-12-04T21:36:00.000Z', { status: 'under_review', event: 'project_created' }),
      snap('posthog', 'rocket_projects_1', [{ date: '2026-12-04', source: 'google', medium: 'cpc', campaign: 'from-rocket-search-en', accounts: 1, projects: 2 }], '2026-12-04T21:36:00.000Z'),
    ],
    sources: [{ key: 'google_ads', last_sync: '2026-12-04T21:31:00.000Z' }, { key: 'meta', last_sync: '2026-12-04T21:32:00.000Z' }, { key: 'clarity', last_sync: '2026-12-04T10:00:00.000Z' }],
  };
}

test('campaign rule: every utm_campaign starting with from-rocket, whatever the channel', () => {
  for (const c of ['from-rocket', 'from-rocket-search-en', 'From_Rocket_search_es', ' from-rocket-reddit ', 'from-rocket-meta', 'from_rocket']) assert.equal(channels.isRocketCampaign(c), true, c);
  for (const c of ['from-rocketeer', 'rocket', 'xfrom-rocket', 'early_builders_co_202611', '', '(not set)', null]) assert.equal(channels.isRocketCampaign(c), false, String(c));
  // The HogQL condition uses the same pattern, so PostHog and the browser count the same accounts.
  assert.equal(channels.rocketSql('c'), `match(lower(trim(toString(c))), '${channels.ROCKET_CAMPAIGN.source}')`);
  assert.equal(rocket.landingLang('/rocket'), 'en');
  assert.equal(rocket.landingLang('/Rocket/?utm_source=x'), 'en');
  assert.equal(rocket.landingLang('/rocket/es/'), 'es');
  assert.equal(rocket.landingLang('/rocketship'), null);
  assert.equal(rocket.landingLang('/latam'), null);
  assert.equal(rocket.platformOf('google_ads_rocket'), 'Google Ads');
  assert.equal(rocket.platformOf('reddit_ads'), 'Reddit Ads');
});

test('reading: visits, sign-up starts, accounts, projects, spend and cost per account in the campaign window', () => {
  const r = rocket.build(seeded());
  assert.equal(r.status, 'loaded');
  assert.equal(r.from, '2026-12-01', 'the window starts on the first campaign day');
  assert.equal(r.to, '2026-12-04');
  // GA4: tests, days before the window and look-alike campaigns are left out; other pages are counted apart.
  assert.deepEqual([r.visits.total, r.visits.en, r.visits.es, r.visits.other_pages], [22, 18, 4, 2]);
  assert.equal(r.starts.total, 3);
  // PostHog: rocket first-touch only, tests out.
  assert.equal(r.accounts.total, 3);
  assert.deepEqual(r.accounts.by_campaign, { 'from-rocket-search-en': 2, 'from-rocket': 1 });
  assert.deepEqual([r.projects.projects, r.projects.accounts, r.projects.under_review], [2, 1, true]);
  // Spend: every from-rocket campaign in any ad source; the LATAM campaign is not counted.
  assert.equal(r.spend.status, 'loaded');
  assert.equal(r.spend.total, 60);
  assert.equal(r.cost_per_account, 20);
  assert.deepEqual(r.spend.by_campaign.map((c) => [c.campaign, c.platform, c.spend, c.accounts, c.cost_per_account]), [
    ['from-rocket-search-en', 'Google Ads', 40, 2, 20],
    ['from-rocket-meta', 'Meta Ads', 20, 0, null],
  ]);
  assert.deepEqual(r.spend.platforms, ['Google Ads', 'Meta Ads']);
  // By day, newest first.
  assert.deepEqual(r.days.map((d) => d.date), ['2026-12-04', '2026-12-03', '2026-12-02', '2026-12-01']);
  assert.deepEqual(r.days[0], { date: '2026-12-04', visits: 12, other_pages: 2, starts: 1, accounts: 2, projects: 2, project_accounts: 1, spend: 29.5 });
  assert.equal(r.days[1].spend, 30.5);
  // By source / medium.
  assert.deepEqual(r.by_source.map((g) => [`${g.source} / ${g.medium}`, g.visits, g.other_pages, g.starts, g.accounts, g.projects]), [
    ['google / cpc', 14, 0, 2, 2, 2],
    ['reddit / community', 5, 0, 1, 1, 0],
    ['(direct) / (none)', 3, 0, 0, 0, 0],
    ['think4ever-blog / organic', 0, 2, 0, 0, 0],
  ]);
  // Data as of: the oldest sync read (Google Ads, 4:31 pm Bogotá), floored to the hour.
  assert.equal(r.as_of, '2026-12-04T21:31:00.000Z');
  assert.equal(r.as_of_label, 'Dec 4, 4:00 pm');
});

test('reading: a source that has not synced is "not synced", never 0, and spend is 0 only after an ad sync', () => {
  const empty = rocket.build({ from: WIN.from, to: WIN.to });
  for (const k of ['visits', 'starts', 'accounts', 'projects', 'spend']) assert.equal(empty[k].status, 'not_synced', k);
  assert.equal(empty.visits.total, null);
  assert.equal(empty.spend.total, null);
  assert.equal(empty.cost_per_account, null);
  assert.equal(empty.as_of_label, null);
  const zero = rocket.build({ from: WIN.from, to: WIN.to, sources: [{ key: 'google_ads', last_sync: '2026-12-04T21:31:00.000Z' }] });
  assert.equal(zero.spend.status, 'zero');
  assert.equal(zero.spend.total, 0);
  // An ad source that stopped syncing (expired token) neither vouches for "no activity" nor sets the hour.
  const stale = rocket.build({ from: WIN.from, to: WIN.to, sources: [
    { key: 'google_ads', last_sync: '2026-12-04T21:31:00.000Z' }, { key: 'linkedin_ads', last_sync: '2026-12-02T15:00:00.000Z' },
  ] });
  assert.deepEqual(stale.spend.platforms, ['Google Ads']);
  assert.equal(stale.as_of_label, 'Dec 4, 4:00 pm');
  const onlyStale = rocket.build({ from: WIN.from, to: WIN.to, sources: [{ key: 'linkedin_ads', last_sync: '2026-11-20T15:00:00.000Z' }] });
  assert.equal(onlyStale.spend.status, 'not_synced');
  const failed = rocket.build({ from: WIN.from, to: WIN.to, snapshots: [snap('ga4', 'rocket_sessions', [{ available: false, reason: 'GA4 rocket_sessions report failed.' }], '2026-12-04T21:34:00.000Z')] });
  assert.equal(failed.visits.status, 'unavailable');
  assert.equal(rocket.build({ from: '2026-10-01', to: '2026-11-30' }).status, 'pending', 'a range that ends before the campaign has no reading');
});

test('Bogotá clock: floored to the hour, 12-hour time, Bogotá date', () => {
  assert.equal(rocket.bogotaHour('2026-12-04T21:59:00Z').label, 'Dec 4, 4:00 pm');
  assert.equal(rocket.bogotaHour('2026-12-04T17:05:00Z').label, 'Dec 4, 12:00 pm');
  assert.equal(rocket.bogotaHour('2026-12-04T05:10:00Z').label, 'Dec 4, 12:00 am');
  assert.deepEqual(rocket.bogotaHour('2026-12-05T03:00:00Z'), { date: '2026-12-04', label: 'Dec 4, 10:00 pm' });
  assert.equal(rocket.bogotaHour('not a date'), null);
});

const NAMES = ['David', 'Guti', 'Tomás', 'Tomas', 'Colina', 'Manzano', 'Luna', 'Kurian', 'Amar', 'Artashes', 'Sunil', 'Nury', 'Laura', 'Leidy', 'Stephan'];
function checkReadout(out, bullets) {
  const lines = out.split('\n').filter((l) => l.startsWith('- '));
  assert.equal(lines.length, bullets);
  assert.ok(lines.length >= 4 && lines.length <= 6, 'between 4 and 6 bullets');
  for (const l of lines) assert.match(l, /Source: [A-Z][^.]*\.$/, `figure without its source: ${l}`);
  assert.doesNotMatch(out, /[\u2014\u2013]/, 'no em-dashes or en-dashes');
  assert.doesNotMatch(out, /\b(recommend|suggest|should|propose|we need)\b/i, 'data only, no recommendations');
  for (const n of NAMES) assert.doesNotMatch(out, new RegExp(`\\b${n}\\b`), `no person names (${n})`);
}

test('readout text: English, header with the hour in Bogotá, 4 to 6 bullets with value and source', () => {
  const out = rocket.text(rocket.build(seeded()));
  checkReadout(out, 6);
  const lines = out.split('\n');
  assert.equal(lines[0], '**Rocket migration campaign readout, Dec 1 to Dec 4 (data as of Dec 4, 4:00 pm Bogotá)**');
  assert.match(out, /^- Landing visits: 22 sessions on \/rocket \(18\) and \/rocket\/es \(4\); 2 more sessions from from-rocket links landed on other pages\. Top sources: google \/ cpc 14, reddit \/ community 5, \(direct\) \/ \(none\) 3\. Source: GA4\.$/m);
  assert.match(out, /^- Sign-up starts on \/rocket \(Continue with Google or the email form\): 3, 14% of landing visits\. Source: GA4\.$/m);
  assert.match(out, /^- Accounts from the campaign \(first-touch utm_campaign starting with from-rocket, internal and test accounts excluded\): 3 \(google \/ cpc 2, reddit \/ community 1\); undercounted while registration reads the UTM only from the URL and not from the first-touch cookie\. Source: PostHog\.$/m);
  assert.match(out, /^- Projects created by those accounts: 2, by 1 account \(project_created, definition under review\)\. Source: PostHog\.$/m);
  assert.match(out, /^- Ad spend: US\$60\.00 \(from-rocket-search-en US\$40\.00 on Google Ads, from-rocket-meta US\$20\.00 on Meta Ads\); cost per account US\$20\.00\. Source: Google Ads, Meta Ads, in US\$ at the ECB daily rate\.$/m);
  assert.match(out, /^- Dec 4 alone: 12 landing visits, 1 sign-up start, 2 accounts, US\$29\.50 ad spend\. Source: GA4, PostHog, Google Ads, Meta Ads\.$/m);
});

test('readout text before any sync, and with Google Ads synced but no Rocket activity', () => {
  const none = rocket.text(rocket.build({ from: WIN.from, to: WIN.to }));
  checkReadout(none, 5);
  assert.match(none, /\(no source synced yet\)\*\*$/m);
  assert.match(none, /^- Landing visits: not synced yet\. Source: GA4\.$/m);
  assert.match(none, /^- Projects created by those accounts: not synced yet \(definition under review\)\. Source: PostHog\.$/m);
  assert.match(none, /^- Ad spend: not synced yet\. Source: Google Ads\.$/m);
  const zero = rocket.text(rocket.build({ from: WIN.from, to: WIN.to, sources: [{ key: 'google_ads', last_sync: '2026-12-04T21:31:00.000Z' }] }));
  checkReadout(zero, 5);
  assert.match(zero, /data as of Dec 4, 4:00 pm Bogotá/);
  assert.match(zero, /^- Ad spend: US\$0\.00, no activity in the from-rocket campaigns yet\. Source: Google Ads\.$/m);
  assert.equal(rocket.text(rocket.build({ from: '2026-10-01', to: '2026-11-30' })), 'Rocket migration campaign readout: no data for this window yet.');
});

test('fixed sync: weekdays at 4:30 pm Bogotá (21:30 UTC), never on weekends', () => {
  const next = (iso, at) => fixedSync.nextRun(new Date(iso), at).toISOString();
  assert.equal(next('2026-12-03T20:00:00Z'), '2026-12-03T21:30:00.000Z', 'Thursday 3:00 pm: same day');
  assert.equal(next('2026-12-03T21:30:00Z'), '2026-12-04T21:30:00.000Z', 'Thursday at 4:30 pm sharp: the next weekday');
  assert.equal(next('2026-12-04T22:00:00Z'), '2026-12-07T21:30:00.000Z', 'Friday 5:00 pm: Monday');
  assert.equal(next('2026-12-05T15:00:00Z'), '2026-12-07T21:30:00.000Z', 'Saturday: Monday');
  assert.equal(next('2026-12-07T04:00:00Z'), '2026-12-07T21:30:00.000Z', 'Sunday 11:00 pm Bogotá (Monday in UTC): Monday');
  assert.equal(next('2026-12-08T02:00:00Z'), '2026-12-08T21:30:00.000Z', 'Monday 9:00 pm Bogotá (Tuesday in UTC): Tuesday');
  // The weekday is Bogotá's, not UTC's: Friday 11:30 pm Bogotá is Saturday in UTC and still runs.
  assert.equal(next('2026-12-04T12:00:00Z', fixedSync.parseAt('23:30')), '2026-12-05T04:30:00.000Z');
  assert.deepEqual(fixedSync.parseAt('16:30'), { hour: 16, minute: 30 });
  assert.deepEqual(fixedSync.parseAt('7:05'), { hour: 7, minute: 5 });
  assert.deepEqual(fixedSync.parseAt('25:00'), { hour: 16, minute: 30 });
  assert.deepEqual(fixedSync.parseAt(undefined), { hour: 16, minute: 30 });
});

test('fixed sync: every configured source except Clarity; FIXED_SYNC=0 or AUTO_SYNC=0 turns it off', () => {
  assert.deepEqual(fixedSync.sourcesFor(['hubspot', 'ga4', 'posthog', 'clarity', 'google_ads'], (k) => k !== 'hubspot'), ['ga4', 'posthog', 'google_ads']);
  assert.deepEqual(fixedSync.sourcesFor(['clarity']), []);
  assert.equal(fixedSync.enabled({}), true);
  assert.equal(fixedSync.enabled({ FIXED_SYNC: '0' }), false);
  assert.equal(fixedSync.enabled({ AUTO_SYNC: '0' }), false);
  // server.js schedules it apart from the 6-hour interval and runs the shared queue.
  const server = fs.readFileSync(path.join(__dirname, '../server.js'), 'utf8');
  assert.match(server, /fixedSync\.sourcesFor\(Object\.keys\(connectors\), configured\)/);
  assert.match(server, /if \(fixedSync\.enabled\(\)\) scheduleFixedSync\(\);/);
});

test('GA4: Rocket sessions and sign-up starts reports, stored as chunked snapshots', async (t) => {
  const { privateKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
  env(t, { GA4_PROPERTY_ID: '123', GA4_SERVICE_ACCOUNT: JSON.stringify({ client_email: 'test@example.test', private_key: privateKey.export({ type: 'pkcs8', format: 'pem' }) }) });
  t.mock.method(console, 'warn', () => {});
  const { connectors } = require('../lib/connectors');
  const reports = {};
  const dv = (...v) => v.map((value) => ({ value }));
  t.mock.method(global, 'fetch', async (url, opts) => {
    if (url.includes('oauth2.googleapis.com')) return response({ access_token: 'test' });
    const body = JSON.parse(opts.body);
    const dims = (body.dimensions || []).map((d) => d.name).join(',');
    reports[dims] = body;
    if (dims === 'date,landingPage,sessionSource,sessionMedium,sessionCampaignName') {
      return response({ rowCount: 1, rows: [{ dimensionValues: dv('20261203', '/rocket', 'google', 'cpc', 'from-rocket-search-en'), metricValues: [{ value: '10' }, { value: '6' }] }] });
    }
    if (dims === 'date,pagePath,sessionSource,sessionMedium,sessionCampaignName') return { ok: false, status: 500, text: async () => '{"error":"boom"}' };
    return response({ rows: [] });
  });
  const load = await connectors.ga4();
  const sessions = reports['date,landingPage,sessionSource,sessionMedium,sessionCampaignName'];
  const filters = JSON.stringify(sessions.dimensionFilter);
  assert.match(filters, /"fieldName":"landingPage","stringFilter":\{"matchType":"BEGINS_WITH","value":"\/rocket"/);
  assert.match(filters, /"fieldName":"sessionCampaignName","stringFilter":\{"matchType":"BEGINS_WITH","value":"from-rocket"/);
  assert.match(filters, /"value":"from_rocket"/);
  assert.match(filters, /"fieldName":"hostName","inListFilter"/, 'limited to the site hosts');
  const starts = JSON.stringify(reports['date,pagePath,sessionSource,sessionMedium,sessionCampaignName'].dimensionFilter);
  assert.match(starts, /"fieldName":"pagePath","stringFilter":\{"matchType":"BEGINS_WITH","value":"\/rocket"/);
  assert.match(starts, /"value":"go\.think4ever\.com"/);
  assert.match(starts, /"values":\["sign_up_start","google_clicked","signup_submitted"\]/);
  const head = load.snapshots.find((s) => s.key === 'rocket_sessions');
  assert.equal(head.rows[0].available, true);
  assert.equal(head.rows[0].rows, 1);
  assert.deepEqual(load.snapshots.find((s) => s.key === 'rocket_sessions_1').rows, [{ date: '2026-12-03', page: '/rocket', source: 'google', medium: 'cpc', campaign: 'from-rocket-search-en', sessions: 10, engaged: 6 }]);
  // A failed report only marks its own table unavailable.
  assert.equal(load.snapshots.find((s) => s.key === 'rocket_signup_start').rows[0].available, false);
  assert.ok(load.snapshots.find((s) => s.key === 'countries'), 'the rest of the GA4 load is kept');
});

test('PostHog: projects of the Rocket accounts, first-touch campaign, internal and tests excluded, under review', async (t) => {
  env(t, { POSTHOG_HOST: 'https://example.test', POSTHOG_PROJECT_ID: '1', POSTHOG_API_KEY: 'test', POSTHOG_PROJECT_CREATED_ENABLED: '0' });
  t.mock.method(console, 'warn', () => {});
  const { connectors } = require('../lib/connectors');
  let rocketSql = null;
  t.mock.method(global, 'fetch', async (url, opts) => {
    const sql = JSON.parse(opts.body).query.query;
    if (sql.includes("'^from[-_]rocket([-_]|$)'")) {
      rocketSql = sql;
      return response({ results: [['2026-12-04', 'google', 'cpc', 'from-rocket-search-en', 1, 2], ['2026-12-04', 'qa-x', 'qa', 'from-rocket', 1, 1]] });
    }
    return response({ results: [] });
  });
  const load = await connectors.posthog();
  assert.ok(rocketSql, 'the Rocket projects query runs without POSTHOG_PROJECT_CREATED_ENABLED');
  assert.match(rocketSql, /event = 'project_created' AND timestamp >= toDate\('2026-12-01'\)/);
  assert.match(rocketSql, /match\(lower\(trim\(toString\(coalesce\(nullIf\(toString\(person\.properties\.utm_campaign_first\), ''\)/);
  assert.match(rocketSql, /AND NOT /, 'internal accounts excluded');
  assert.match(rocketSql, /qa_probe/);
  assert.match(rocketSql, /GROUP BY person_id\) WHERE NOT \(lower\(toString\(medium\)\) IN \('qa', 'test', 'prueba'\)/);
  const head = load.snapshots.find((s) => s.key === 'rocket_projects');
  assert.equal(head.rows[0].available, true);
  assert.equal(head.rows[0].status, 'under_review');
  assert.deepEqual(load.snapshots.find((s) => s.key === 'rocket_projects_1').rows, [{ date: '2026-12-04', source: 'google', medium: 'cpc', campaign: 'from-rocket-search-en', accounts: 1, projects: 2 }]);
});

test('Rocket view renders the reading, the undercount note and the Copy readout button', () => {
  const App = { views: {}, render() {}, store: () => undefined, resolve: (x) => x, api: () => new Promise(() => {}), targets: { ensure() {}, strip: () => '' } };
  const context = vm.createContext({ window: { App }, location: { hash: '' }, document: { getElementById() { return { options: [{ value: 'day' }], addEventListener() {} }; } } });
  for (const file of ['paid.js', 'clickSplit.js', 'channels.js', 'rocket.js', 'measurement.js', 'ui.js', 'charts.js', 'funnels.js', 'aggregate.js', 'assistant.js', 'regions.js', 'views/rocket.js', 'views/social.js', 'views/landing.js', 'views/overview.js', 'views/executive.js', 'views/conversion.js', 'views/form.js', 'views/acquisition.js', 'app.js']) {
    vm.runInContext(fs.readFileSync(path.join(__dirname, '../public/js', file), 'utf8'), context, { filename: file });
  }
  const data = seeded();
  App.S.from = data.from; App.S.to = data.to;
  App.S.data = { metrics: data.metrics, snapshots: data.snapshots, events: [], sources: data.sources };
  const html = App.views.rocket.render();
  assert.match(html, /data-rocket-copy/);
  assert.match(html, /Copy readout/);
  assert.match(html, /data as of Dec 4, 4:00 pm Bogotá/);
  assert.match(html, /t4e_utm_first/);
  assert.match(html, /Under review/);
  assert.match(html, /Spend by campaign/);
  assert.match(html, /US\$20\.00/);
  assert.match(html, /Rocket migration campaign readout, Dec 1 to Dec 4/);
  assert.equal(App.views.rocket.title, 'Rocket');
  App.S.to = '2026-11-20';
  assert.match(App.views.rocket.render(), /No Rocket days in this range/);
  const index = fs.readFileSync(path.join(__dirname, '../public/index.html'), 'utf8');
  assert.match(index, /data-page="rocket"/);
  assert.ok(index.indexOf('js/channels.js') < index.indexOf('js/rocket.js') && index.indexOf('js/rocket.js') < index.indexOf('js/router.js'), 'rocket.js loads after channels.js and before the router');
});
