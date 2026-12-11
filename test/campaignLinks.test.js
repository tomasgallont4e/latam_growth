'use strict';
// The links of the 2026-12-10 launches, as the team shares them (Research team base, 04-herramientas/
// campanas-10-dic-enlaces-utm.csv): the Production-Readiness Report (campaign 2, Lovable and Emergent builders, read in
// the Lovable section) and Anything.com. Every link must land in its campaign's section, never in LATAM, and the
// campaign tabs must read them. Added 2026-12-09.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const channels = require('../public/js/channels.js');
const { separateCampaigns } = require('../lib/latamScope');

// [campaign, link, expected channel]. 'test' = the team's test link (utm_source and utm_medium both test).
const LINKS = [
  ['lovable', 'https://go.think4ever.com/ready/checklist?utm_source=reddit&utm_medium=post&utm_campaign=ready-lovable&utm_content=checklist-post', 'lovable'],
  ['lovable', 'https://go.think4ever.com/ready/checklist?utm_source=reddit&utm_medium=post&utm_campaign=ready-checklist&utm_content=checklist-post', 'lovable'],
  ['lovable', 'https://go.think4ever.com/ready/checklist?utm_source=reddit&utm_medium=post&utm_campaign=ready-checklist&utm_content=rls-post', 'lovable'],
  ['lovable', 'https://go.think4ever.com/ready?from=lovable&utm_source=reddit&utm_medium=reply&utm_campaign=ready-lovable&utm_content=reply', 'lovable'],
  ['lovable', 'https://go.think4ever.com/ready/checklist?utm_source=indiehackers&utm_medium=post&utm_campaign=ready-checklist&utm_content=checklist-post', 'lovable'],
  ['lovable', 'https://go.think4ever.com/ready/checklist?utm_source=devto&utm_medium=post&utm_campaign=ready-checklist&utm_content=checklist-article', 'lovable'],
  ['lovable', 'https://go.think4ever.com/ready?utm_source=x&utm_medium=reply&utm_campaign=ready-checklist&utm_content=reply', 'lovable'],
  ['lovable', 'https://go.think4ever.com/ready?from=lovable&utm_source=email&utm_medium=organizer&utm_campaign=ready-lovable&utm_content=workshop-offer', 'lovable'],
  ['lovable', 'https://go.think4ever.com/ready?from=emergent&utm_source=email&utm_medium=organizer&utm_campaign=ready-emergent&utm_content=workshop-offer', 'lovable'],
  ['lovable', 'https://go.think4ever.com/ready?from=rocket&utm_source=email&utm_medium=email&utm_campaign=ready-rocket&utm_content=rocket-followup', 'lovable'],
  // A visit to /ready with no UTM: the landing sets utm_campaign=ready-report.
  ['lovable', 'https://go.think4ever.com/ready?utm_campaign=ready-report', 'lovable'],
  ['lovable', 'https://go.think4ever.com/ready?from=lovable&utm_source=test&utm_medium=test&utm_campaign=ready-lovable&utm_content=test', 'test'],
  ['anything', 'https://go.think4ever.com/anything?utm_source=x&utm_medium=social&utm_campaign=from-anything&utm_content=x-company-1210', 'anything'],
  ['anything', 'https://go.think4ever.com/anything?utm_source=linkedin&utm_medium=social&utm_campaign=from-anything&utm_content=li-company-1210', 'anything'],
  ['anything', 'https://go.think4ever.com/anything?utm_source=x&utm_medium=reply&utm_campaign=from-anything&utm_content=news-company', 'anything'],
  ['anything', 'https://go.think4ever.com/anything?utm_source=reddit&utm_medium=reply&utm_campaign=from-anything&utm_content=reply', 'anything'],
  ['anything', 'https://go.think4ever.com/anything?utm_source=reddit&utm_medium=community&utm_campaign=from-anything&utm_content=r-sideproject-post', 'anything'],
  ['anything', 'https://go.think4ever.com/anything?utm_source=devto&utm_medium=community&utm_campaign=from-anything&utm_content=devto-guide-1', 'anything'],
  ['anything', 'https://go.think4ever.com/anything?utm_source=indiehackers&utm_medium=community&utm_campaign=from-anything&utm_content=ih-post', 'anything'],
  ['anything', 'https://go.think4ever.com/anything?utm_source=discord&utm_medium=community&utm_campaign=from-anything&utm_content=discord-nextjs', 'anything'],
  ['anything', 'https://go.think4ever.com/anything?utm_source=alternativeto&utm_medium=directory&utm_campaign=from-anything&utm_content=listing', 'anything'],
  ['anything', 'https://go.think4ever.com/anything?utm_source=think4ever-blog&utm_medium=organic&utm_campaign=from-anything&utm_content=blog-guide-en', 'anything'],
  ['anything', 'https://go.think4ever.com/anything?utm_source=hubspot&utm_medium=email&utm_campaign=from-anything&utm_content=email-welcome-en', 'anything'],
  ['anything', 'https://go.think4ever.com/anything?utm_source=google&utm_medium=cpc&utm_campaign=from-anything-search-en&utm_content=rsa-en-<grupo>', 'anything'],
  ['anything', 'https://go.think4ever.com/anything?utm_source={{site_source_name}}&utm_medium=paid_social&utm_campaign=from-anything-meta&utm_term={{adset.name}}&utm_content={{ad.name}}', 'anything'],
  ['anything', 'https://go.think4ever.com/anything?utm_source=ig&utm_medium=paid_social&utm_campaign=from-anything-meta&utm_content=ad-1', 'anything'],
  ['anything', 'https://go.think4ever.com/anything?utm_source=reddit&utm_medium=paid_social&utm_campaign=from-anything-reddit&utm_content=image-en', 'anything'],
  ['anything', 'https://go.think4ever.com/anything?utm_source=test&utm_medium=test&utm_campaign=from-anything&utm_content=test', 'test'],
];
const utmOf = (link) => { const u = new URL(link); const q = (k) => u.searchParams.get(`utm_${k}`) || ''; return { source: q('source'), medium: q('medium'), campaign: q('campaign'), content: q('content'), path: u.pathname }; };

test('every link of the 2026-12-10 launches lands in its campaign, its channel and its landing, never in LATAM', () => {
  for (const [campaign, link, channel] of LINKS) {
    const u = utmOf(link);
    assert.equal(channels.campaignKey(u.campaign), campaign, link);
    assert.equal(channels.isCampaign('latam', u.campaign), false, link);
    assert.equal(channels.landingKey(u.path), campaign, link);
    assert.equal(channels.classify(u), channel, link);
    assert.equal(channels.isTest(u), channel === 'test', link);
  }
});

test('the readiness report is read in the Lovable section: ready- campaigns, the /ready landing and its checklist', () => {
  for (const c of ['ready-lovable', 'ready-emergent', 'ready-rocket', 'ready-checklist', 'ready-report', 'READY_LOVABLE', ' Ready-Report ', 'from-lovable', 'from-lovable-search-en']) {
    assert.equal(channels.campaignKey(c), 'lovable', c);
  }
  // Exact names only, so another ready- campaign or a word that contains one stays where it was.
  for (const c of ['ready-set-go', 'ready-lovable-2', 'already-lovable', 'readylovable', 'ready', 'launch_ready_202612']) assert.equal(channels.campaignKey(c), 'latam', c);
  assert.equal(channels.classify({ source: 'reddit', medium: 'post', campaign: 'ready-set-go' }), 'other');
  assert.equal(channels.classify({ source: 'google', medium: 'cpc', campaign: 'from-rocket-search-en' }), 'rocket', 'Rocket keeps its rule');
  assert.equal(channels.classify({ source: 'email', medium: 'email', campaign: 'ready-rocket' }), 'lovable', 'the follow-up to Rocket users belongs to the readiness report');
  for (const p of ['/ready', '/ready/', '/ready/checklist', '/READY/Checklist/', '/ready?from=emergent', '/lovable', '/lovable/es']) assert.equal(channels.landingKey(p), 'lovable', p);
  for (const p of ['/readyness', '/ready/other', '/ready-checklist', '/', '/rocket']) assert.notEqual(channels.landingKey(p), 'lovable', p);
  assert.equal(channels.isOtherLanding('/ready/checklist'), true, 'LATAM leaves the /ready sessions out');
  assert.equal(channels.label('lovable'), 'Lovable · ready- and from-lovable');
  assert.equal(channels.campaign('lovable').utmLabel, 'ready- or from-lovable');
  assert.equal(channels.campaign('lovable').prefix, 'from-lovable', 'the LinkedIn boosts keep from-lovable-boost');
  assert.equal(channels.campaignKey('from-lovable-boost · Boost Post'), 'lovable');
});

test('Anything.com and readiness report spend is read apart from LATAM on every paid platform', () => {
  const rows = [
    { source: 'google_ads', metric: 'ad_spend', date: '2026-12-10', dim: 'campaign', dim_value: 'from-anything-search-en', value: 40 },
    { source: 'meta', metric: 'ad_spend', date: '2026-12-10', dim: 'campaign', dim_value: 'from-anything-meta', value: 7 },
    { source: 'linkedin_ads', metric: 'ad_spend', date: '2026-12-10', dim: 'campaign', dim_value: 'from-anything-boost · Boost Post', value: 2 },
    { source: 'meta', metric: 'ad_spend', date: '2026-12-10', dim: 'campaign', dim_value: 'ready-lovable', value: 3 },
    { source: 'meta', metric: 'ad_spend', date: '2026-12-10', dim: 'campaign', dim_value: 'launch_meta_co_202612', value: 9 },
    { source: 'google_ads', metric: 'ad_spend', date: '2026-12-10', dim: 'country', dim_value: 'Colombia', value: 5 },
  ];
  assert.deepEqual(separateCampaigns(rows).map((r) => r.source), ['google_ads_anything', 'meta_anything', 'linkedin_ads_anything', 'meta_lovable', 'meta', 'google_ads']);
  assert.deepEqual(rows.map((r) => r.source), ['google_ads', 'meta', 'linkedin_ads', 'meta', 'meta', 'google_ads'], 'the stored rows do not change');
});

// The campaign tabs, with the same harness as test/rocket.test.js.
const plain = (v) => JSON.parse(JSON.stringify(v));
const FROM = '2026-12-10', TO = '2026-12-11', DAY = '2026-12-10', LAUNCH = '2026-10-01';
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
function fixture(A) {
  A.S.overviewCampaign = 'latam';
  A.S.data.metrics = [
    // Anything.com Google Search, already read apart by lib/latamScope.js; a LATAM Google Ads row next to it.
    m('google_ads_anything', 'ad_impressions', 2000, 'campaign', 'from-anything-search-en'),
    m('google_ads_anything', 'ad_clicks', 40, 'campaign', 'from-anything-search-en'),
    m('google_ads_anything', 'ad_spend', 30, 'campaign', 'from-anything-search-en'),
    m('google_ads', 'ad_spend', 100, 'campaign', 'latam_search'),
    m('posthog', 'ph_signup_starts_utm', 4, 'utm', 'reddit|post|ready-lovable|checklist-post'),
    m('posthog', 'ph_signup_starts_utm', 2, 'utm', '(not set)|(not set)|ready-report|(not set)'),
    m('posthog', 'ph_accounts_utm', 3, 'utm', 'reddit|post|ready-lovable|checklist-post'),
    m('posthog', 'ph_accounts_utm', 1, 'utm', 'email|organizer|ready-emergent|workshop-offer'),
    m('posthog', 'ph_accounts_utm', 2, 'utm', '(not set)|(not set)|ready-report|(not set)'),
    m('posthog', 'ph_accounts_utm', 5, 'utm', 'test|test|ready-lovable|test'),
    m('posthog', 'ph_accounts_utm', 2, 'utm', 'devto|community|from-anything|devto-guide-1'),
    m('posthog', 'ph_accounts_utm', 1, 'utm', 'google|cpc|from-anything-search-en|rsa-en-a'),
    m('posthog', 'ph_accounts_utm', 40, 'utm', 'facebook|paid_social|launch_latam_202611|p01'),
  ];
  A.S.data.snapshots = [
    { source: 'ga4', key: 'utm_attribution', from: LAUNCH, to: TO, rows: [
      ga('/ready', 'reddit', 'post', 'ready-lovable', 30),
      ga('/ready/checklist', 'devto', 'post', 'ready-checklist', 12),
      ga('/ready/checklist?utm_source=x', 'x', 'reply', 'ready-checklist', 4),
      ga('/ready', 'email', 'organizer', 'ready-emergent', 6),
      ga('/ready', '(not set)', '(not set)', '(not set)', 9),
      ga('/ready', 'test', 'test', 'ready-lovable', 7),
      ga('/anything', 'devto', 'community', 'from-anything', 8),
      ga('/anything', 'indiehackers', 'community', 'from-anything', 3),
      ga('/anything', 'hubspot', 'email', 'from-anything', 2),
      ga('/anything', 'google', 'cpc', 'from-anything-search-en', 20),
      ga('/', 'google', 'cpc', 'latam_search', 500),
      ga('/readyness', 'google', 'cpc', 'latam_search', 1),
    ] },
    { source: 'google_ads', key: 'ads_config', from: LAUNCH, to: TO, pulled_at: '2026-12-10T12:00:00Z', rows: [
      { campaign: 'from-anything-search-en', campaign_id: 'a1', status: 'ENABLED', budget: 20, currency: 'CAD', budget_usd: 14.5, countries: [], languages: ['English'] },
    ] },
    { source: 'google_ads', key: 'ads_config_ads', from: LAUNCH, to: TO, pulled_at: '2026-12-10T12:00:00Z', rows: [
      { campaign: 'from-anything-search-en', campaign_id: 'a1', ad_group: 'Export', status: 'ENABLED', ad_group_status: 'ENABLED', approval: 'APPROVED',
        headlines: ['Moving off Anything?', 'Own your code'], descriptions: ['Bring your Next.js app'], final_urls: ['https://go.think4ever.com/anything?utm_content=rsa-en-a'] },
    ] },
    covered('posthog', 'signup_start_utm_coverage'), covered('posthog', 'account_utm_coverage'), covered('posthog', 'projects_utm_coverage', { unit: 'project' }),
  ];
}
const tab = (A, campaign, section) => { A.S.campaign = campaign; return A.views[`campaign-${section}`].render(); };
// The text of each cell of the table row that starts with name.
function row(html, name) {
  const tr = html.split('<tr').find((t) => { const first = t.match(/<td[^>]*>([\s\S]*?)<\/td>/); return first && first[1].replace(/<[^>]+>/g, '').startsWith(name); });
  assert.ok(tr, `row ${name}`);
  return [...tr.matchAll(/<td[^>]*>([\s\S]*?)<\/td>/g)].map((x) => x[1].replace(/<div[\s\S]*?<\/div>/g, '').replace(/<[^>]+>/g, '').trim());
}
// Channel table columns: Channel, Type, Spend, Impressions, Clicks, Sessions (GA4), Avg. time, Accounts, Cost per session,
// Cost per account, Verified.
const SESSIONS = 5, ACCOUNTS = 7;

test('the Lovable section reads the readiness report: /ready landing, ready- accounts and its community and email channels', () => {
  const A = dashboard(); fixture(A);
  const s = Object.fromEntries(plain(A.campaignFunnel('lovable', FROM, TO)).map((x) => [x.name, x]));
  assert.equal(s['Landing sessions'].n, 61, '/ready and /ready/checklist, every origin, the test link left out: 30 + 12 + 4 + 6 + 9');
  assert.equal(s['Started sign-up'].n, 6);
  assert.equal(s['Accounts created'].n, 6, 'ready- first touch, the test link left out');
  assert.equal(A.D.otherLandingRows(FROM, TO).filter((r) => /^\/ready/.test(r.landing_page)).reduce((n, r) => n + r.sessions, 0), 68, 'LATAM leaves every /ready session out (the test one too)');
  const html = tab(A, 'lovable', 'acquisition');
  assert.match(html, /Lovable by channel · paid and organic/);
  assert.equal(row(html, 'Reddit posts')[SESSIONS], '30');
  assert.equal(row(html, 'Reddit posts')[ACCOUNTS], '3');
  assert.equal(row(html, 'Developer communities')[SESSIONS], '12', 'dev.to');
  assert.equal(row(html, 'X posts')[SESSIONS], '4');
  assert.equal(row(html, 'Emails (HubSpot, organizers)')[SESSIONS], '6');
  assert.equal(row(html, 'Emails (HubSpot, organizers)')[ACCOUNTS], '1');
  assert.equal(row(html, 'Campaign only')[ACCOUNTS], '2', 'ready-report, the campaign the landing sets');
  assert.doesNotMatch(html, /Other links/, 'no readiness report link is left in Other links');
  const exec = tab(A, 'lovable', 'executive');
  assert.match(exec, /First-touch campaign starting ready- or from-lovable/);
  assert.match(exec, /Lovable = campaigns starting with ready- or from-lovable, read apart from LATAM/);
  assert.match(tab(A, 'lovable', 'landing'), /Landing · \/ready, \/ready\/checklist and \/lovable/);
});

test('the Anything.com section reads its links, its Google Search spend and the ads that name Anything', () => {
  const A = dashboard(); fixture(A);
  const t = A.campaignTotals('anything', FROM, TO);
  assert.equal(t.spend, 30);
  assert.equal(t.sessions, 33, '/anything sessions: 8 + 3 + 2 + 20');
  assert.equal(t.accounts, 3);
  assert.equal(t.adAccounts, 1, 'the Google Search account');
  const latam = A.campaignTotals('latam', FROM, TO);
  assert.equal(latam.spend, 100, 'Anything.com spend never adds to LATAM');
  const html = tab(A, 'anything', 'acquisition');
  assert.match(html, /Anything\.com by channel · paid and organic/);
  assert.equal(row(html, 'Google Search ads')[SESSIONS], '20');
  assert.equal(row(html, 'Developer communities')[SESSIONS], '11', 'dev.to 8 and Indie Hackers 3');
  assert.equal(row(html, 'Developer communities')[ACCOUNTS], '2');
  assert.equal(row(html, 'Emails (HubSpot, organizers)')[SESSIONS], '2');
  // Names Anything.com: a headline names the product (Anything (anything.com) → Anything).
  const ads = html.slice(html.indexOf('Ads · Google Search'));
  assert.equal(row(ads, 'Export')[3], 'Yes');
});
