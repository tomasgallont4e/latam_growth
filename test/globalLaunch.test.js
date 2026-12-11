'use strict';
// Global launch (rows 7.1 and 7.2 of the global launch checklist, 2026-12-11): launch_ campaigns outside LATAM are their
// own campaign, LATAM keeps its launch_ campaigns also on the shared /start pages, and global spend never adds to LATAM.
const test = require('node:test');
const assert = require('node:assert/strict');
const channels = require('../public/js/channels');
const { separateCampaigns } = require('../lib/latamScope');

const LATAM = ['launch_meta_co_202612', 'launch_meta_mx_202612', 'launch_meta_rioplata_202612', 'launch_meta_pacifico_202612', 'launch_meta_otros_202612',
  'launch_meta_br_202612', 'launch_search_co_202612', 'launch_search_mx_202612', 'launch_gmail_co_202612', 'launch_linkedin_latam_202612',
  'launch_organic_latam_202612', 'launch_organic_br_202612', 'launch_latam_202610', 'launch_co_202610', 'launch_latam_202611', 'launch_welcome_202612'];
const GLOBAL = ['launch_global_en_202612', 'launch_global_es_202612', 'launch_global_esar_202612', 'launch_global_pt_202612', 'launch_global_ja_202612',
  'launch_organic_glb_202612', 'launch_reddit_glb_202612', 'launch_search_en_202612', 'launch_search_es_202612', 'launch_search_ptbr_202612',
  'launch_search_ar_202612', 'launch_meta_us_202612', 'launch_meta_de_202612', 'launch_meta_eg_202612', 'Launch_Meta_JP_202612'];

test('LATAM launch_ campaigns stay LATAM and the global launch_ campaigns are the global campaign', () => {
  for (const c of LATAM) assert.equal(channels.campaignKey(c), 'latam', c);
  for (const c of GLOBAL) assert.equal(channels.campaignKey(c), 'global', c);
  assert.equal(channels.classify({ source: 'facebook', medium: 'paid_social', campaign: 'launch_meta_us_202612' }), 'global');
  assert.equal(channels.classify({ source: 'facebook', medium: 'paid_social', campaign: 'launch_meta_co_202612' }), 'meta');
  assert.equal(channels.campaignKey('from-anything-meta'), 'anything');
});

test('the /start pages are the global landing except for visits with a LATAM campaign', () => {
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

test('global ad rows leave LATAM spend; LATAM launch_ rows stay', () => {
  const rows = [
    { source: 'meta', metric: 'ad_spend', date: '2026-12-14', dim: 'campaign', dim_value: 'launch_meta_us_202612', value: 30 },
    { source: 'meta', metric: 'ad_spend', date: '2026-12-14', dim: 'campaign', dim_value: 'launch_meta_co_202612', value: 12 },
    { source: 'google_ads', metric: 'ad_spend', date: '2026-12-14', dim: 'campaign', dim_value: 'launch_search_en_202612', value: 8 },
    { source: 'google_ads', metric: 'ad_spend', date: '2026-12-14', dim: 'campaign', dim_value: 'launch_search_mx_202612', value: 4 },
    { source: 'reddit_ads', metric: 'ad_spend', date: '2026-12-14', dim: 'campaign', dim_value: 'launch_reddit_glb_202612', value: 5 },
  ];
  assert.deepEqual(separateCampaigns(rows).map((r) => r.source), ['meta_global', 'meta', 'google_ads_global', 'google_ads', 'reddit_ads_global']);
});

// 2026-12-11: LATAM paid traffic moved from /latam and /latam-br to /start/es and /start/pt-br. A GA4 page view carries no
// campaign, so the shared /start pages show in LATAM Pages and in Global launch Pages; other campaign landings stay apart.
test('the shared /start pages show in LATAM Pages and in Global launch Pages', () => {
  assert.equal(channels.isSharedLanding('/start/es'), true);
  assert.equal(channels.isSharedLanding('/start/pt-br?utm_source=fb'), true);
  assert.equal(channels.isSharedLanding('/start'), true);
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
  App.S.from = '2026-12-11'; App.S.to = '2026-12-11'; App.S.exInt = true;
  App.S.data = { metrics: [view('/start/es', 40), view('/start/pt-br', 12), view('/latam', 7), view('/rocket', 5)], snapshots: [], events: [], sources: [] };
  const pagesOf = (campaign) => { App.S.campaign = campaign; const html = App.views.pages.render(); return ['/start/es', '/start/pt-br', '/latam', '/rocket'].filter((p) => html.includes(`>${p}</a>`)); };
  assert.deepEqual([...pagesOf('latam')], ['/start/es', '/start/pt-br', '/latam']);
  assert.deepEqual([...pagesOf('global')], ['/start/es', '/start/pt-br']);
  assert.deepEqual([...pagesOf('rocket')], ['/rocket']);
});
