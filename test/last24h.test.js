'use strict';
// Last 24 hours (public/js/views/last24h.js, 2026-12-10): one day against the day before, by campaign and by channel,
// with the numbers the campaign tabs read. Same harness as test/rocket.test.js, with views/campaignGeo.js and the new
// view loaded after views/campaign.js. The last test runs the Meta connector with the three LATAM Meta campaigns that
// serve several countries (launch_meta_rioplata_202612, launch_meta_pacifico_202612, launch_meta_otros_202612) and
// reads its rows in the view.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const plain = (v) => JSON.parse(JSON.stringify(v));
const LAUNCH = '2026-10-01', D8 = '2026-12-08', D9 = '2026-12-09', D10 = '2026-12-10';
const FILES = ['paid.js', 'clickSplit.js', 'channels.js', 'measurement.js', 'ui.js', 'charts.js', 'funnels.js', 'aggregate.js', 'assistant.js', 'regions.js',
  'views/social.js', 'views/landing.js', 'views/overview.js', 'views/executive.js', 'views/conversion.js', 'views/acquisition.js', 'views/campaign.js',
  'views/campaignGeo.js', 'views/last24h.js', 'app.js'];

function dashboard({ now, synced = {} }) {
  const elements = new Map();
  const App = { views: {}, render() {}, store: () => undefined, resolve: (x) => x, api: () => new Promise(() => {}), targets: { ensure() {}, strip: () => '' } };
  const context = vm.createContext({ window: { App }, location: { hash: '' }, document: {
    getElementById(id) {
      if (!elements.has(id)) elements.set(id, { options: [{ value: 'day' }], addEventListener() {} });
      return elements.get(id);
    },
  } });
  for (const file of FILES) vm.runInContext(fs.readFileSync(path.join(__dirname, '../public/js', file), 'utf8'), context, { filename: file });
  App.S.from = '2026-12-01'; App.S.to = D10; App.S.exInt = true;
  const names = { posthog: 'PostHog', google_ads: 'Google Ads', meta: 'Meta', linkedin_ads: 'LinkedIn Ads', reddit_ads: 'Reddit Ads' };
  App.S.data = { metrics: [], snapshots: [], events: [],
    sources: Object.keys(names).map((key) => ({ key, name: names[key], state: 'connected', last_sync: synced[key] || synced.all || '' })) };
  App.last24h.setClock(() => new Date(now));
  return App;
}
const m = (source, metric, value, dim, dim_value, date) => ({ source, metric, value, date, dim, dim_value });
const covered = (source, key, to, extra = {}) => ({ source, key, from: LAUNCH, to, rows: [{ available: true, ...extra }] });
const coverage = (to) => [covered('posthog', 'account_coverage', to), covered('posthog', 'account_utm_coverage', to), covered('posthog', 'projects_utm_coverage', to, { unit: 'project' })];
// People by first-touch UTM: accounts (ph_accounts_utm) and the External total Overview reads (ph_accounts).
function people(date, list) {
  const out = [];
  let external = 0;
  for (const [utm, accounts, projects] of list) {
    out.push(m('posthog', 'ph_accounts_utm', accounts, 'utm', utm, date));
    if (projects) out.push(m('posthog', 'ph_projects_utm', projects, 'utm', utm, date));
    external += accounts;
  }
  out.push(m('posthog', 'ph_accounts', external, 'account_type', 'External', date));
  return out;
}

// Dec 8 and Dec 9 as the dashboard held them on Dec 10 (Rocket spend by platform from production), plus a LATAM account
// with a test UTM, which LATAM's funnel keeps and the channel split leaves out.
function fixture(A) {
  A.S.data.metrics = [
    m('google_ads_rocket', 'ad_spend', 49.74, 'campaign', 'from-rocket-search-en', D8),
    m('meta_rocket', 'ad_spend', 19.51, 'campaign', 'from-rocket-meta', D8),
    m('linkedin_ads_rocket', 'ad_spend', 11.34, 'campaign', 'from-rocket-boost · Boost Post', D8),
    m('reddit_ads_rocket', 'ad_spend', 12.78, 'campaign', 'from-rocket-reddit', D8),
    m('google_ads_rocket', 'ad_spend', 30.18, 'campaign', 'from-rocket-search-en', D9),
    m('google_ads_rocket', 'ad_spend', 10.10, 'campaign', 'from-rocket-search-es', D9),
    m('meta_rocket', 'ad_spend', 19.47, 'campaign', 'from-rocket-meta', D9),
    m('linkedin_ads_rocket', 'ad_spend', 9.94, 'campaign', 'from-rocket-boost · Boost Post', D9),
    m('reddit_ads_rocket', 'ad_spend', 6.79, 'campaign', 'from-rocket-reddit', D9),
    m('meta', 'ad_spend', 27.12, 'campaign', 'launch_meta_co_202612', D8),
    m('meta', 'ad_spend', 40.2, 'campaign', 'launch_meta_co_202612', D9),
    m('meta', 'ad_spend', 37.5, 'campaign', 'launch_meta_mx_202612', D9),
    m('google_ads', 'ad_spend', 3, 'campaign', 'latam_search', D9),
    ...people(D8, [['an|paid_social|from-rocket-meta|img_a', 20, 12], ['google|cpc|from-rocket-search-en|rkt_a', 11, 8], ['an|paid_social|launch_meta_co_202612|p01', 9, 6]]),
    ...people(D9, [['an|paid_social|from-rocket-meta|img_a', 41, 22], ['google|cpc|from-rocket-search-en|rkt_a', 7, 6], ['an|paid_social|launch_meta_co_202612|p01', 79, 42],
      ['(not set)|(not set)|(not set)|(not set)', 1, 1], ['google|cpc|latam_search|p02', 1, 1], ['meta|test|launch_meta_co_202612|(not set)', 1, 0]]),
    // Campaign × country rows (lib/geo.js), as the connectors send them.
    m('meta', 'ad_spend_campaign_geo', 40.2, 'campaign_country', 'latam|Colombia', D9),
    m('meta', 'ad_spend_campaign_geo', 37.5, 'campaign_country', 'latam|Mexico', D9),
    m('meta', 'ad_spend_campaign_geo', 19.47, 'campaign_country', 'rocket|India', D9),
    m('google_ads', 'ad_spend_campaign_geo', 40.28, 'campaign_country', 'rocket|United States', D9),
    m('meta', 'ad_impressions_campaign_geo', 5200, 'campaign_country', 'latam|Colombia', D9),
    m('meta', 'ad_impressions_campaign_geo', 4100, 'campaign_country', 'latam|Mexico', D9),
    m('meta', 'ad_impressions_campaign_geo', 9000, 'campaign_country', 'rocket|India', D9),
    m('google_ads', 'ad_impressions_campaign_geo', 800, 'campaign_country', 'rocket|United States', D9),
  ];
  A.S.data.snapshots = coverage(D10);
}

test('yesterday against the day before: accounts, projects and spend by campaign, with Rocket\'s Meta spend next to Google', () => {
  const A = dashboard({ now: '2026-12-10T15:00:00Z', synced: { all: '2026-12-10T05:45:15Z' } });
  fixture(A);
  const k = A.last24h.compute();
  assert.equal(k.day, D9, 'the default day is yesterday in Bogota');
  assert.equal(k.prev, D8);
  assert.equal(k.asOf, 'Dec 10, 12:00 am', 'the oldest sync, Bogota time, rounded down to the hour');
  const camp = (key) => k.camps.find((x) => x.c.key === key);
  const rocket = camp('rocket');
  assert.deepEqual(plain(rocket.cur.accounts), { v: 48, st: 'ok' });
  assert.deepEqual(plain(rocket.prev.accounts), { v: 31, st: 'ok' });
  assert.equal(rocket.cur.projects.v, 28);
  assert.equal(rocket.prev.projects.v, 20);
  assert.equal(rocket.cur.platforms.google_ads.v.toFixed(2), '40.28', 'both Rocket Google campaigns (en and es)');
  assert.equal(rocket.cur.platforms.meta.v, 19.47, 'Rocket Meta spend is read');
  assert.equal(rocket.cur.spend.v.toFixed(2), '76.48', 'Google 40.28 + Meta 19.47 + LinkedIn Ads 9.94 + Reddit Ads 6.79');
  assert.equal(rocket.prev.spend.v.toFixed(2), '93.37');
  // LATAM: Overview's LATAM funnel (every External person minus the other campaigns), its own platform rows.
  const latam = camp('latam');
  assert.equal(latam.cur.accounts.v, 82, '130 External people minus the 48 of Rocket; the test UTM stays, as in Overview');
  assert.equal(latam.cur.platforms.meta.v.toFixed(2), '77.70');
  assert.equal(latam.cur.platforms.google_ads.v, 3);
  assert.equal(latam.cur.byChannel.accounts.get('meta'), 79);
  assert.equal(latam.cur.byChannel.accounts.get('campaign_only'), 1);
  assert.equal(latam.cur.byChannel.accounts.get('google'), 1);
  // Lovable and Anything.com start on Dec 10.
  assert.equal(camp('lovable').cur.before, true);
  assert.equal(camp('anything').prev.before, true);
  // Every campaign together is Overview's funnel with every campaign.
  assert.equal(k.total.cur.accounts.v, 130);
  assert.equal(k.total.prev.accounts.v, 40);
  assert.equal(k.total.cur.spend.v.toFixed(2), '157.18', 'Rocket 76.48 + LATAM 80.70');
  assert.equal(k.total.cur.platforms.meta.v.toFixed(2), '97.17', 'Meta of Rocket and LATAM together');

  const html = A.views['last-24h'].render();
  assert.match(html, /Yesterday \(Dec 9\) against Dec 8/);
  assert.match(html, /Google \$40\.28 · Meta \$19\.47 · LinkedIn Ads \$9\.94 · Reddit Ads \$6\.79/, 'Rocket spend by platform, Meta next to Google');
  assert.match(html, /Rocket by channel/);
  assert.match(html, /LATAM by channel/);
  assert.doesNotMatch(html, /Lovable by channel/, 'a campaign that had not started on either day has no channel table');
  assert.match(html, /Not split by channel/, 'LATAM shows the person with a test UTM apart');
  assert.match(html, /\+17 \(\+55%\)/, 'Rocket accounts: 48 against 31');
  assert.match(html, /Data as of Dec 10, 12:00 am \(Bogota time\)/);
  assert.match(html, /Colombia/);
  assert.match(html, /United States/);
  assert.doesNotMatch(html, /\u2014/, 'no em-dashes in the interface');
});

test('today so far is partial, and a source that has not synced the day says "not synced yet", never 0', () => {
  const A = dashboard({ now: '2026-12-10T21:00:00Z', synced: { all: '2026-12-10T20:10:00Z', reddit_ads: '2026-12-09T23:00:00Z' } });
  fixture(A);
  A.S.data.metrics.push(
    m('google_ads_rocket', 'ad_spend', 12, 'campaign', 'from-rocket-search-en', D10),
    m('meta_rocket', 'ad_spend', 5, 'campaign', 'from-rocket-meta', D10),
    m('google_ads_lovable', 'ad_spend', 4, 'campaign', 'from-lovable-search-en', D10),
    ...people(D10, [['an|paid_social|from-rocket-meta|img_a', 6, 2], ['google|cpc|from-lovable-search-en|lv_a', 2, 1]]),
  );
  A.S.d24Day = D10;
  const k = A.last24h.compute(D10);
  const camp = (key) => k.camps.find((x) => x.c.key === key);
  const rocket = camp('rocket');
  assert.deepEqual(plain(rocket.cur.platforms.reddit_ads), { v: null, st: 'waiting' }, 'Reddit Ads last synced on Dec 9');
  assert.deepEqual(plain(rocket.cur.platforms.meta), { v: 5, st: 'partial' });
  assert.equal(rocket.cur.spend.st, 'partial');
  assert.equal(rocket.cur.spend.v, 17, 'the platforms that synced, marked partial');
  assert.equal(rocket.prev.platforms.reddit_ads.v, 6.79, 'yesterday is closed for Reddit Ads');
  assert.equal(camp('lovable').cur.before, false, 'Lovable starts today');
  assert.equal(camp('lovable').prev.before, true);
  assert.equal(camp('lovable').cur.accounts.v, 2);
  assert.equal(camp('lovable').cur.platforms.google_ads.v, 4);

  const html = A.views['last-24h'].render();
  assert.match(html, /Today so far \(Dec 10\) against Dec 9/);
  assert.match(html, /Reddit Ads <span class="text-muted">not synced yet<\/span>/, 'a source with no sync of the day never reads as $0');
  assert.match(html, /d24-partial">partial/);
  assert.match(html, /Lovable by channel/);

  // A day the account sources have not synced: not synced yet, never 0.
  const B = dashboard({ now: '2026-12-10T21:00:00Z', synced: { all: '2026-12-10T20:10:00Z', posthog: '2026-12-09T22:00:00Z' } });
  fixture(B);
  B.S.d24Day = D10;
  const kb = B.last24h.compute(D10);
  assert.deepEqual(plain(kb.camps.find((x) => x.c.key === 'rocket').cur.accounts), { v: null, st: 'waiting' });
  assert.match(B.views['last-24h'].render(), /Accounts created[\s\S]*not synced yet/);
});

test('the channel rule is the campaign tabs\' rule', () => {
  const A = dashboard({ now: '2026-12-10T15:00:00Z' });
  const ch = A.last24h.channelOf;
  assert.equal(ch({ source: 'an', medium: 'paid_social' }), 'meta', 'Audience Network is Meta');
  assert.equal(ch({ source: 'google', medium: 'cpc' }), 'google');
  assert.equal(ch({ source: 'reddit', medium: 'paid_social' }), 'reddit_ads');
  assert.equal(ch({ source: 'reddit', medium: 'community' }), 'reddit');
  assert.equal(ch({ source: 'linkedin', medium: 'social' }), 'linkedin');
  assert.equal(ch({ source: '(not set)', medium: '(not set)' }), 'campaign_only');
  assert.equal(ch({ source: 'g2', medium: 'directory' }), 'directory');
  assert.equal(A.last24h.bogota('2026-12-10T05:45:15Z').day, D10);
  assert.equal(A.last24h.bogota('2026-12-10T04:59:00Z').day, D9, 'the Bogota day starts at 05:00 UTC');
  assert.equal(A.last24h.bogota('2026-12-10T21:30:00Z').hour, '4:00 pm');
});

// ---------- the three LATAM Meta campaigns of Dec 10, from the connector to the view
const response = (data) => ({ ok: true, text: async () => JSON.stringify(data) });
const accountOf = (url) => (String(url).match(/\/act_(\d+)/) || [])[1] || null;
function env(t, values) {
  for (const [key, val] of Object.entries(values)) {
    const before = process.env[key];
    if (val === undefined) delete process.env[key]; else process.env[key] = val;
    t.after(() => { if (before === undefined) delete process.env[key]; else process.env[key] = before; });
  }
}
// The Rocket ad account (act_999) runs Rocket, the LATAM wave 1 campaigns and, from Dec 10, three LATAM campaigns that
// each serve several countries. The main account (act_123) runs a LATAM boost.
const LATAM_NEW = [
  ['launch_meta_rioplata_202612', [['AR', 14], ['UY', 4]]],
  ['launch_meta_pacifico_202612', [['PE', 9], ['EC', 6], ['CL', 5]]],
  ['launch_meta_otros_202612', [['GT', 3], ['CR', 2], ['PA', 1.5]]],
];
function graph() {
  return async (url) => {
    const u = new URL(url), act = accountOf(url);
    if (!act) return response({ data: [] });
    if (u.searchParams.get('fields') === 'currency') return response({ currency: 'USD' });
    if (u.searchParams.get('breakdowns') === 'country') {
      if (act === '123') return response({ data: [{ country: 'CO', date_start: D10, spend: '2', impressions: '100', inline_link_clicks: '1' }] });
      return response({ data: [
        { campaign_name: 'from-rocket-meta', country: 'IN', date_start: D10, spend: '5', impressions: '9000', inline_link_clicks: '300' },
        { campaign_name: 'launch_meta_co_202612', country: 'CO', date_start: D10, spend: '10', impressions: '2000', inline_link_clicks: '20' },
        ...LATAM_NEW.flatMap(([name, countries]) => countries.map(([country, spend]) => ({ campaign_name: name, country, date_start: D10, spend: String(spend), impressions: String(spend * 100), inline_link_clicks: String(spend) }))),
      ] });
    }
    if (/outbound_clicks/.test(u.searchParams.get('fields') || '')) return response({ data: [] });
    if (act === '123') return response({ data: [{ campaign_name: 'Boost LATAM', date_start: D10, spend: '2', impressions: '100', clicks: '3', inline_link_clicks: '1' }] });
    return response({ data: [
      { campaign_name: 'from-rocket-meta', date_start: D10, spend: '5', impressions: '9000', clicks: '400', inline_link_clicks: '300' },
      { campaign_name: 'launch_meta_co_202612', date_start: D10, spend: '10', impressions: '2000', clicks: '30', inline_link_clicks: '20' },
      ...LATAM_NEW.map(([name, countries]) => { const spend = countries.reduce((s, [, v]) => s + v, 0); return { campaign_name: name, date_start: D10, spend: String(spend), impressions: String(spend * 100), clicks: String(spend * 2), inline_link_clicks: String(spend) }; }),
    ] });
  };
}

test('the three LATAM Meta campaigns that serve several countries add to LATAM, by Meta\'s own country report', async (t) => {
  env(t, { META_TOKEN: 'test-token-123456', META_AD_ACCOUNT_ID: 'act_123', META_ROCKET_AD_ACCOUNT_IDS: 'act_999', META_PAGE_ID: undefined, META_IG_USER_ID: undefined });
  t.mock.method(global, 'fetch', graph());
  delete require.cache[require.resolve('../lib/connectors')];
  const load = await require('../lib/connectors').connectors.meta();
  const total = (rows) => rows.reduce((n, r) => n + Number(r.value || 0), 0);
  const rowsOf = (metric, dimValue) => load.metrics.filter((r) => r.metric === metric && (!dimValue || r.dim_value === dimValue));
  // The connector keeps them as LATAM campaigns (launch_…), with their spend.
  assert.equal(total(rowsOf('ad_spend', 'launch_meta_rioplata_202612')), 18);
  assert.equal(total(rowsOf('ad_spend', 'launch_meta_pacifico_202612')), 20);
  assert.equal(total(rowsOf('ad_spend', 'launch_meta_otros_202612')), 6.5);
  const snap = load.snapshots.find((s) => s.key === 'rocket_ad_accounts');
  assert.deepEqual(plain(snap.rows[0].latam_campaigns).sort(), ['launch_meta_co_202612', 'launch_meta_otros_202612', 'launch_meta_pacifico_202612', 'launch_meta_rioplata_202612']);
  // Country by Meta's own report, one row per country, never one country per campaign name.
  const where = (key) => total(rowsOf('ad_spend_campaign_geo', key));
  assert.equal(where('latam|Argentina'), 14);
  assert.equal(where('latam|Uruguay'), 4);
  assert.equal(where('latam|Peru'), 9);
  assert.equal(where('latam|Ecuador'), 6);
  assert.equal(where('latam|Chile'), 5);
  assert.equal(where('latam|Guatemala'), 3);
  assert.equal(where('latam|Colombia'), 12, 'the wave 1 campaign 10 and the boost 2 still meet in Colombia');
  assert.equal(where('rocket|India'), 5);
  assert.equal(load.metrics.filter((r) => r.dim === 'campaign_country' && /^rocket\|(Argentina|Peru|Guatemala)$/.test(r.dim_value)).length, 0, 'none of them reads as Rocket');
  const geo = (country) => total(load.metrics.filter((r) => r.metric === 'ad_spend_geo' && r.dim === 'country' && r.dim_value === country));
  assert.equal(geo('Argentina'), 14, 'the per-country goals get the same split');
  assert.equal(geo('Costa Rica'), 2);

  // The view: LATAM Meta adds the boost, wave 1 and the three new campaigns; Rocket Meta keeps only from-rocket.
  const { separateRocket } = require('../lib/latamScope');
  const A = dashboard({ now: '2026-12-10T22:00:00Z', synced: { all: '2026-12-10T21:30:00Z' } });
  A.S.data.metrics = separateRocket(load.metrics.map((r) => ({ ...r, source: 'meta' })));
  A.S.data.snapshots = coverage(D10);
  const k = A.last24h.compute(D10);
  const camp = (key) => k.camps.find((x) => x.c.key === key);
  assert.equal(camp('latam').cur.platforms.meta.v, 56.5, 'boost 2 + Colombia 10 + Rio de la Plata 18 + Pacific 20 + other countries 6.5');
  assert.equal(camp('rocket').cur.platforms.meta.v, 5);
  A.S.d24Day = D10;
  const html = A.views['last-24h'].render();
  for (const country of ['Argentina', 'Uruguay', 'Peru', 'Ecuador', 'Chile', 'Guatemala', 'Costa Rica', 'Panama']) assert.match(html, new RegExp(country), country);
});
