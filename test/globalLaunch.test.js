'use strict';
// Global launch (rows 7.1 and 7.2 of the global launch checklist, 2026-12-11): launch_ campaigns outside LATAM are their
// own campaign, LATAM keeps its launch_ campaigns also on the shared /start pages, and global spend never adds to LATAM.
const test = require('node:test');
const assert = require('node:assert/strict');
const channels = require('../public/js/channels');
const { separateCampaigns } = require('../lib/latamScope');

const LATAM = ['launch_meta_co_202612', 'launch_meta_mx_202612', 'launch_meta_rioplata_202612', 'launch_meta_pacifico_202612', 'launch_meta_otros_202612',
  'launch_meta_br_202612', 'launch_meta_latam_202612', 'launch_search_co_202612', 'launch_search_mx_202612', 'launch_gmail_co_202612', 'launch_gmail_mx_202612',
  'launch_linkedin_latam_202612', 'launch_organic_latam_202612', 'launch_organic_br_202612', 'launch_latam_202610', 'launch_co_202610', 'launch_latam_202611',
  'launch_welcome_202612',
  // 2026-12-11: the region comes from the code, and ar is Argentina (Arabic is arabic).
  'launch_search_ar_202612'];
const GLOBAL = ['launch_global_en_202612', 'launch_global_es_202612', 'launch_global_esar_202612', 'launch_global_pt_202612', 'launch_global_ja_202612',
  'launch_organic_glb_202612', 'launch_reddit_glb_202612', 'launch_search_en_202612', 'launch_search_es_202612', 'launch_search_ptbr_202612',
  'launch_meta_us_202612', 'launch_meta_de_202612', 'launch_meta_eg_202612', 'Launch_Meta_JP_202612',
  // The names of the HubSpot lists proposal (2026-12-11): glb = the global group, es = Spain, pt = Portugal.
  'launch_meta_glb_202612', 'launch_meta_spain_202612', 'launch_meta_pt_202612', 'launch_meta_french_202612', 'launch_meta_german_202612',
  'launch_meta_arabic_202612', 'launch_meta_jp_202612', 'launch_search_glb_202612', 'launch_search_arabic_202612',
  'launch_search_in_202612', 'launch_search_fr_202612', 'launch_search_de_202612', 'launch_search_pt_202612', 'launch_search_jp_202612', 'launch_meta_es_202612'];

test('LATAM launch_ campaigns stay LATAM and the global launch_ campaigns are the global campaign', () => {
  for (const c of LATAM) assert.equal(channels.campaignKey(c), 'latam', c);
  for (const c of GLOBAL) assert.equal(channels.campaignKey(c), 'global', c);
  assert.equal(channels.classify({ source: 'facebook', medium: 'paid_social', campaign: 'launch_meta_us_202612' }), 'global');
  assert.equal(channels.classify({ source: 'facebook', medium: 'paid_social', campaign: 'launch_meta_arabic_202612' }), 'global');
  assert.equal(channels.classify({ source: 'facebook', medium: 'paid_social', campaign: 'launch_meta_co_202612' }), 'meta');
  assert.equal(channels.classify({ source: 'google', medium: 'cpc', campaign: 'launch_search_ar_202612' }), 'other', 'Argentina search is LATAM, not the global launch');
  assert.equal(channels.campaignKey('from-anything-meta'), 'anything');
});

test('the /start pages are the global landing except for visits with a LATAM campaign', () => {
  // Before 2026-12-11: /start/{language}.
  assert.equal(channels.landingKey('/start/es', 'launch_meta_co_202612'), 'latam');
  assert.equal(channels.landingKey('/start/pt-br', 'launch_meta_br_202612'), 'latam');
  assert.equal(channels.landingKey('/start/es-ar?utm_source=ig', 'launch_meta_rioplata_202612'), 'latam');
  assert.equal(channels.landingKey('/start/es', 'launch_global_es_202612'), 'global');
  assert.equal(channels.landingKey('/start/es', '(not set)'), 'global');
  assert.equal(channels.landingKey('/start/fr'), 'global');
  assert.equal(channels.landingKey('/start'), 'global');
  assert.equal(channels.landingKey('/latam', 'launch_global_en_202612'), 'latam', 'a page outside /start keeps its owner');
  assert.equal(channels.landingKey('/anything', 'launch_meta_co_202612'), 'anything', 'non-shared landings still belong to their campaign');
  assert.equal(channels.isOtherLanding('/start/es', 'launch_meta_mx_202612'), false);
  assert.equal(channels.isCampaignLanding('global', '/start/de', ''), true);
});

test('the /{language}/start pages of HubSpot\'s language group (2026-12-11) follow the same rule', () => {
  // Shared with LATAM: Spanish for Latin America and Portuguese for Brazil.
  assert.equal(channels.landingKey('/es/start', 'launch_meta_co_202612'), 'latam');
  assert.equal(channels.landingKey('/es/start/?utm_source=ig', 'developer_network_co_202611'), 'latam', 'any LATAM campaign on a shared page');
  assert.equal(channels.landingKey('/pt-br/think4ever', 'launch_meta_br_202612'), 'latam');
  assert.equal(channels.landingKey('/pt-br/start', 'launch_organic_br_202612'), 'latam', 'if HubSpot renames the Portuguese slug');
  assert.equal(channels.landingKey('/es/start'), 'global');
  assert.equal(channels.landingKey('/es/start', '(not set)'), 'global');
  assert.equal(channels.landingKey('/es/start', 'launch_global_es_202612'), 'global');
  assert.equal(channels.landingKey('/PT-BR/think4ever'), 'global');
  // Global launch only: English, the other languages and the ones still to come.
  for (const p of ['/start', '/es-es/start', '/fr/start', '/de/start', '/it/start', '/ar/start', '/ja/start', '/es-ar/start', '/fr/start/']) {
    assert.equal(channels.landingKey(p), 'global', p);
    assert.equal(channels.landingKey(p, 'newsletter_dec'), 'global', `${p}: a campaign no one claims does not make it LATAM`);
    assert.equal(channels.isSharedLanding(p), false, p);
  }
  assert.equal(channels.landingKey('/fr/start', 'launch_meta_co_202612'), 'latam', 'LATAM paid traffic stays LATAM wherever it lands');
  assert.equal(channels.landingKey('/es-es/start', 'launch_meta_spain_202612'), 'global');
  // Not /start: the Developer Network page and any other page under /es/ keep LATAM.
  for (const p of ['/es/developer-network-co', '/es/developer-network-co?utm_source=equipo', '/es', '/es/', '/es/start/more', '/es/startup']) {
    assert.equal(channels.landingKey(p), 'latam', p);
    assert.equal(channels.landingKey(p, 'launch_global_es_202612'), 'latam', p);
    assert.equal(channels.isCampaignLanding('global', p, ''), false, p);
  }
});

// 2026-12-11, 2:30 p.m.: HubSpot's language group has 16 pages, and some languages lived for a while under the
// think4ever slug (/pt-br/think4ever, /ar/think4ever).
test('the 16 pages of HubSpot\'s language group and the /{language}/think4ever slug are the global landing', () => {
  const GROUP = ['/start', '/es/start', '/es-es/start', '/pt-br/start', '/fr/start', '/de/start', '/it/start', '/nl-nl/start', '/sv/start',
    '/ru/start', '/zh-cn/start', '/ja/start', '/ko/start', '/ar/start', '/el/start', '/hr/start'];
  const SLUG = ['/ar/think4ever', '/pt-br/think4ever', '/fr/think4ever', '/zh-cn/think4ever', '/nl-nl/think4ever/', '/ar/think4ever?utm_source=x'];
  const SHARED = new Set(['/es/start', '/pt-br/start', '/pt-br/think4ever']);
  for (const p of [...GROUP, ...SLUG]) {
    assert.equal(channels.landingKey(p), 'global', p);
    assert.equal(channels.isCampaignLanding('global', p, ''), true, p);
    assert.equal(channels.isOtherLanding(p, ''), true, p);
    assert.equal(channels.landingKey(p, 'launch_global_en_202612'), 'global', p);
    assert.equal(channels.landingKey(p, 'launch_meta_co_202612'), 'latam', `${p}: LATAM paid traffic stays LATAM`);
    assert.equal(channels.isSharedLanding(p), SHARED.has(p), p);
  }
  // On the shared pages any LATAM campaign stays LATAM; elsewhere only a LATAM launch_ campaign does.
  assert.equal(channels.landingKey('/pt-br/think4ever', 'developer_network_co_202611'), 'latam');
  assert.equal(channels.landingKey('/ar/think4ever', 'developer_network_co_202611'), 'global');
  // Not the landing: the bare slug, longer paths and other pages that start alike.
  for (const p of ['/think4ever', '/ar/think4ever/blog', '/pt-br/think4ever-blog', '/es/think4ever-guide', '/abc/start', '/zh-cn/started']) {
    assert.equal(channels.landingKey(p), 'latam', p);
    assert.equal(channels.isCampaignLanding('global', p, ''), false, p);
  }
});

// The organic links of the company accounts (2026-12-11): LATAM and Brazil carry their own launch_organic_ code and stay
// LATAM on every page; launch_organic_glb_ is the global launch.
test('launch_organic_latam and launch_organic_br are LATAM, launch_organic_glb is the global launch', () => {
  for (const c of ['launch_organic_latam_202612', 'launch_organic_br_202612', 'Launch_Organic_LATAM_202612']) {
    assert.equal(channels.campaignKey(c), 'latam', c);
    assert.equal(channels.isOtherCampaign(c), false, c);
    assert.notEqual(channels.classify({ source: 'linkedin', medium: 'social', campaign: c }), 'global', c);
    for (const p of ['/es/start', '/pt-br/start', '/pt-br/think4ever', '/start', '/fr/start', '/ar/think4ever']) assert.equal(channels.landingKey(p, c), 'latam', `${p} ${c}`);
  }
  const glb = 'launch_organic_glb_202612';
  assert.equal(channels.campaignKey(glb), 'global');
  assert.equal(channels.isOtherCampaign(glb), true);
  assert.equal(channels.classify({ source: 'linkedin', medium: 'social', campaign: glb }), 'global');
  assert.equal(channels.classify({ source: 'instagram', medium: 'social', campaign: glb }), 'global');
  for (const p of ['/es/start', '/pt-br/start', '/start', '/fr/start', '/ar/think4ever']) assert.equal(channels.landingKey(p, glb), 'global', p);
  const rows = ['launch_organic_latam_202612', 'launch_organic_br_202612', glb]
    .map((dim_value) => ({ source: 'linkedin_ads', metric: 'ad_spend', date: '2026-12-14', dim: 'campaign', dim_value, value: 1 }));
  assert.deepEqual(separateCampaigns(rows).map((r) => r.source), ['linkedin_ads', 'linkedin_ads', 'linkedin_ads_global']);
});

test('/es/developer-network-co counts where /developer-network-co counted', () => {
  for (const p of ['/developer-network-co', '/es/developer-network-co']) {
    assert.equal(channels.landingKey(p, 'developer-network'), 'latam', p);
    assert.equal(channels.isOtherLanding(p, ''), false, `${p}: LATAM landing`);
    assert.equal(channels.isSharedLanding(p), false, p);
  }
  // Early Builders: GA4 sessions on the Developer Network landing, by UTM.
  const Core = require('../lib/ebCore');
  const ga = (landing_page, sessions) => ({ landing_page, source: 'equipo', medium: 'referral', campaign: 'developer-network', sessions });
  const res = Core.utmResults([ga('/developer-network-co', 3), ga('/es/developer-network-co?utm_source=equipo', 5), ga('/es/start', 9)]);
  assert.equal(res.available, true);
  assert.deepEqual(res.rows.map((r) => r.sessions), [8], 'the old and the new address add up; /es/start is not the Developer Network');
  // Campaign map (sync logs): untagged sessions on the LATAM program pages.
  const { campaignMap } = require('../lib/campaignMap');
  const row = (landing_page, sessions) => ({ date: '2026-12-11', source: 'l.instagram.com', medium: 'referral', campaign: '(referral)', content: '(not set)', landing_page, city: 'Bogota', sessions });
  const map = campaignMap({ metrics: [], snapshots: [{ source: 'ga4', key: 'utm_attribution', rows: [row('/developer-network-co', 2), row('/es/developer-network-co', 4), row('/es/other', 1)] }], today: '2026-12-11' });
  assert.deepEqual(map.untagged, { '/developer-network-co l.instagram.com/referral': 2, '/es/developer-network-co l.instagram.com/referral': 4 });
});

test('the campaign landings also take HubSpot\'s /es/ prefix', () => {
  assert.equal(channels.landingKey('/es/rocket'), 'rocket');
  assert.equal(channels.landingKey('/es/lovable/'), 'lovable');
  assert.equal(channels.landingKey('/es/anything?utm_source=x'), 'anything');
  assert.equal(channels.landingKey('/es/rocketship'), 'latam');
  for (const p of ['/rocket/es', '/es/rocket', '/es/start', '/start/es', '/es/developer-network-co']) assert.equal(channels.isEsPage(p), true, p);
  for (const p of ['/rocket', '/start', '/fr/start', '/es-es/start', '/pt-br/think4ever', '/estart']) assert.equal(channels.isEsPage(p), false, p);
});

test('global ad rows leave LATAM spend; LATAM launch_ rows stay', () => {
  const rows = [
    { source: 'meta', metric: 'ad_spend', date: '2026-12-14', dim: 'campaign', dim_value: 'launch_meta_us_202612', value: 30 },
    { source: 'meta', metric: 'ad_spend', date: '2026-12-14', dim: 'campaign', dim_value: 'launch_meta_co_202612', value: 12 },
    { source: 'google_ads', metric: 'ad_spend', date: '2026-12-14', dim: 'campaign', dim_value: 'launch_search_en_202612', value: 8 },
    { source: 'google_ads', metric: 'ad_spend', date: '2026-12-14', dim: 'campaign', dim_value: 'launch_search_mx_202612', value: 4 },
    { source: 'reddit_ads', metric: 'ad_spend', date: '2026-12-14', dim: 'campaign', dim_value: 'launch_reddit_glb_202612', value: 5 },
    { source: 'meta', metric: 'ad_spend', date: '2026-12-14', dim: 'campaign', dim_value: 'launch_meta_glb_202612', value: 6 },
    { source: 'google_ads', metric: 'ad_spend', date: '2026-12-14', dim: 'campaign', dim_value: 'launch_search_arabic_202612', value: 2 },
    { source: 'google_ads', metric: 'ad_spend', date: '2026-12-14', dim: 'campaign', dim_value: 'launch_search_ar_202612', value: 3 },
  ];
  assert.deepEqual(separateCampaigns(rows).map((r) => r.source),
    ['meta_global', 'meta', 'google_ads_global', 'google_ads', 'reddit_ads_global', 'meta_global', 'google_ads_global', 'google_ads']);
});

// 2026-12-11: LATAM paid traffic moved from /latam and /latam-br to /start/es and /start/pt-br, and the same day HubSpot
// moved them to /es/start and /pt-br/think4ever. A GA4 page view carries no campaign, so the Spanish and Portuguese
// /start pages show in LATAM Pages and in Global launch Pages; /start in English and the other languages only in Global
// launch, and other campaign landings stay apart.
test('the shared /start pages show in LATAM Pages and in Global launch Pages', () => {
  assert.equal(channels.isSharedLanding('/start/es'), true);
  assert.equal(channels.isSharedLanding('/start/pt-br?utm_source=fb'), true);
  assert.equal(channels.isSharedLanding('/es/start'), true);
  assert.equal(channels.isSharedLanding('/pt-br/think4ever'), true);
  assert.equal(channels.isSharedLanding('/pt-br/start/'), true);
  assert.equal(channels.isSharedLanding('/start'), false);
  assert.equal(channels.isSharedLanding('/start/fr'), false);
  assert.equal(channels.isSharedLanding('/latam'), false);
  assert.equal(channels.isSharedLanding('/rocket'), false);

  const fs = require('fs'), path = require('path'), vm = require('vm');
  const FILES = ['paid.js', 'clickSplit.js', 'channels.js', 'measurement.js', 'ui.js', 'charts.js', 'funnels.js', 'aggregate.js', 'assistant.js', 'regions.js',
    'views/social.js', 'views/landing.js', 'views/overview.js', 'views/executive.js', 'views/conversion.js', 'views/acquisition.js', 'views/campaign.js', 'views/pages.js', 'app.js'];
  const App = { views: {}, render() {}, store: () => undefined, resolve: (x) => x, api: () => new Promise(() => {}), targets: { ensure() {}, strip: () => '' } };
  const elements = new Map();
  const context = vm.createContext({ window: { App }, location: { hash: '' }, document: {
    getElementById(id) { if (!elements.has(id)) elements.set(id, { options: [{ value: 'day' }], addEventListener() {} }); return elements.get(id); },
  } });
  for (const file of FILES) vm.runInContext(fs.readFileSync(path.join(__dirname, '../public/js', file), 'utf8'), context, { filename: file });
  const view = (page, value) => ({ source: 'ga4', metric: 'ga_page_views', date: '2026-12-11', dim: 'page', dim_value: `go.think4ever.com${page}`, value });
  const PAGES = ['/start/es', '/start/pt-br', '/es/start', '/pt-br/think4ever', '/start', '/fr/start', '/es/developer-network-co', '/latam', '/rocket'];
  App.S.from = '2026-12-11'; App.S.to = '2026-12-11'; App.S.exInt = true;
  App.S.data = { metrics: PAGES.map((p, i) => view(p, 40 - i)), snapshots: [], events: [], sources: [] };
  const pagesOf = (campaign) => { App.S.campaign = campaign; const html = App.views.pages.render(); return PAGES.filter((p) => html.includes(`>${p}</a>`)); };
  assert.deepEqual([...pagesOf('latam')], ['/start/es', '/start/pt-br', '/es/start', '/pt-br/think4ever', '/es/developer-network-co', '/latam']);
  assert.deepEqual([...pagesOf('global')], ['/start/es', '/start/pt-br', '/es/start', '/pt-br/think4ever', '/start', '/fr/start']);
  assert.deepEqual([...pagesOf('rocket')], ['/rocket']);
});
