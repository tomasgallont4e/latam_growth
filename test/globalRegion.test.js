'use strict';
// Region of the global launch (2026-12-11, 5:00 p.m., rule of Special Services' HubSpot lists proposal): the country or
// group code in utm_campaign decides first ("ar" Argentina, "arabic" Arabic, "es" Spain, "pt" Portugal, "br" Brazil), and
// with no UTM or no code the /start page decides. Rows 7.1 and 7.2 of the global launch checklist.
const test = require('node:test');
const assert = require('node:assert/strict');
const channels = require('../public/js/channels');
const { separateCampaigns } = require('../lib/latamScope');

const LATAM = ['launch_meta_co_202612', 'launch_meta_mx_202612', 'launch_meta_br_202612', 'launch_meta_latam_202612', 'launch_meta_pacifico_202612',
  'launch_meta_rioplata_202612', 'launch_meta_otros_202612', 'launch_search_co_202612', 'launch_search_mx_202612', 'launch_search_ar_202612',
  'launch_gmail_co_202612', 'launch_linkedin_latam_202612', 'launch_organic_latam_202612', 'launch_organic_br_202612', 'launch_global_esar_202612',
  'launch_meta_pe_202612', 'launch_meta_cl_202612', 'launch_meta_uy_202612', 'launch_meta_argentina', 'launch_latam_202611', 'launch_co_202610',
  'launch_search_ptbr_202612', 'Launch_Meta_CO_202612', 'landing-latam-v1-es', 'landing-br-v1-pt'];
const GLOBAL = ['launch_search_arabic_202612', 'launch_meta_arabic_202612', 'launch_meta_es_202612', 'launch_search_es_202612', 'launch_meta_spain_202612',
  'launch_meta_pt_202612', 'launch_search_pt_202612', 'launch_organic_glb_202612', 'launch_reddit_glb_202612', 'launch_meta_glb_202612',
  'launch_search_glb_202612', 'launch_meta_french_202612', 'launch_meta_german_202612', 'launch_meta_jp_202612', 'launch_search_in_202612',
  'launch_meta_us_202612', 'launch_meta_gb_202612', 'launch_global_en_202612', 'launch_global_es_202612', 'launch_global_eses_202612',
  'launch_global_arabic_202612', 'LAUNCH-META-DE-202612', 'landing-global-v1-en', 'landing-es-v1-es', 'landing-it-v1-it'];

test('the country or group code in utm_campaign decides the region: ar is Argentina, arabic is Arabic, es Spain, pt Portugal, br Brazil', () => {
  for (const c of LATAM) assert.equal(channels.campaignKey(c), 'latam', c);
  for (const c of GLOBAL) assert.equal(channels.campaignKey(c), 'global', c);
  // No code: not claimed by the launch (the welcome email, the old /latam page default, a campaign of another program).
  for (const c of ['launch_welcome_202612', 'landing-v1-es', 'developer_network_co_202611', 'newsletter_dec', '', '(not set)']) assert.equal(channels.campaignRegion(c), '', c || '(empty)');
  assert.equal(channels.campaignKey('launch_welcome_202612'), 'global', 'a launch_ campaign with no code and no page is Global');
  // The redesigned /start pages name themselves by language with no UTM (2026-12-12): Swedish and Arabic are Global
  // there, while sv and ar as a launch_ code stay El Salvador and Argentina.
  for (const c of ['landing-sv-v1-sv', 'landing-ar-v1-ar', 'landing-pt-v1-pt', 'landing-nl-v1-nl', 'landing-ru-v1-ru', 'landing-el-v1-el',
    'landing-sh-v1-sh', 'landing-ja-v1-ja', 'landing-ko-v1-ko', 'landing-zh-v1-zh']) assert.equal(channels.campaignKey(c), 'global', c);
  assert.equal(channels.campaignKey('launch_meta_sv_202612'), 'latam');
  assert.equal(channels.campaignKey('launch_search_ar_202612'), 'latam');
  assert.equal(channels.classify({ source: 'facebook', medium: 'paid_social', campaign: 'launch_meta_rioplata_202612' }), 'meta');
  assert.equal(channels.classify({ source: 'google', medium: 'cpc', campaign: 'launch_search_arabic_202612' }), 'global');
  assert.equal(channels.classify({ source: 'linkedin', medium: 'social', campaign: 'launch_organic_glb_202612' }), 'global');
  assert.notEqual(channels.classify({ source: 'linkedin', medium: 'social', campaign: 'launch_organic_latam_202612' }), 'global');
  assert.equal(channels.campaignLanguage('launch_search_arabic_202612'), 'ar');
  assert.equal(channels.campaignLanguage('launch_meta_glb_202612'), 'en');
  assert.equal(channels.campaignLanguage('launch_search_ar_202612'), '', 'Argentina is LATAM, so no global language');
});

const START_LATAM = ['/es/start', '/es/think4ever', '/pt-br/start', '/pt-br/think4ever', '/start/es', '/start/pt-br', '/start/es-ar', '/es-ar/start', '/es/start/?lp=latam'];
const START_GLOBAL = ['/start', '/es-es/start', '/fr/start', '/de/start', '/it/start', '/nl-nl/start', '/sv/start', '/ru/start', '/zh-cn/start', '/ja/start',
  '/ko/start', '/ar/start', '/el/start', '/hr/start', '/pt-pt/start', '/ar/think4ever', '/fr/think4ever', '/zh-cn/think4ever/', '/start/fr', '/start/es-es', '/start/'];

test('with no UTM or no code the page decides: /es/start, the Brazil page, /latam and /latam-br are LATAM; /start and the other languages Global', () => {
  for (const p of [...START_LATAM, '/latam', '/latam-br']) {
    for (const c of [undefined, '', '(not set)', 'launch_welcome_202612', 'newsletter_dec']) assert.equal(channels.landingKey(p, c), 'latam', `${p} ${c}`);
    assert.equal(channels.isOtherLanding(p, ''), false, p);
  }
  for (const p of START_GLOBAL) {
    for (const c of [undefined, '', '(not set)', 'launch_welcome_202612', 'newsletter_dec']) assert.equal(channels.landingKey(p, c), 'global', `${p} ${c}`);
    assert.equal(channels.isCampaignLanding('global', p, ''), true, p);
  }
});

test('HubSpot\'s 16 pages and /pt-pt/start: a code wins over the page in both directions', () => {
  const PAGES = ['/start', '/es/start', '/es-es/start', '/pt-br/start', '/fr/start', '/de/start', '/it/start', '/nl-nl/start', '/sv/start', '/ru/start',
    '/zh-cn/start', '/ja/start', '/ko/start', '/ar/start', '/el/start', '/hr/start', '/pt-pt/start'];
  const LATAM_PAGES = new Set(['/es/start', '/pt-br/start']);
  for (const p of PAGES) {
    assert.equal(channels.landingKey(p), LATAM_PAGES.has(p) ? 'latam' : 'global', `${p} without UTM`);
    assert.equal(channels.landingKey(p, 'launch_meta_co_202612'), 'latam', `${p} launch_meta_co`);
    assert.equal(channels.landingKey(p, 'launch_meta_rioplata_202612'), 'latam', `${p} launch_meta_rioplata`);
    assert.equal(channels.landingKey(p, 'launch_search_ar_202612'), 'latam', `${p} launch_search_ar is Argentina`);
    assert.equal(channels.landingKey(p, 'launch_global_esar_202612'), 'latam', `${p} launch_global_esar is Argentina`);
    assert.equal(channels.landingKey(p, 'launch_organic_br_202612'), 'latam', `${p} launch_organic_br`);
    assert.equal(channels.landingKey(p, 'launch_meta_spain_202612'), 'global', `${p} launch_meta_spain`);
    assert.equal(channels.landingKey(p, 'launch_search_arabic_202612'), 'global', `${p} launch_search_arabic`);
    assert.equal(channels.landingKey(p, 'launch_organic_glb_202612'), 'global', `${p} launch_organic_glb`);
  }
  // The two checks of the deploy.
  assert.equal(channels.landingKey('/es/start', 'launch_meta_co_202612'), 'latam');
  assert.equal(channels.landingKey('/ar/start'), 'global');
  assert.equal(channels.landingKey('/ar/start', 'launch_meta_rioplata_202612'), 'latam');
});

test('the /es/ routes of the products keep their campaign, and the other pages under /es/ stay LATAM', () => {
  assert.equal(channels.landingKey('/es/rocket'), 'rocket');
  assert.equal(channels.landingKey('/es/rocket', 'launch_meta_co_202612'), 'rocket');
  assert.equal(channels.landingKey('/es/lovable/'), 'lovable');
  assert.equal(channels.landingKey('/es/ready'), 'lovable');
  assert.equal(channels.landingKey('/es/ready/checklist'), 'lovable');
  assert.equal(channels.landingKey('/es/anything?utm_source=x'), 'anything');
  assert.equal(channels.isRocketLanding('/es/rocket'), true);
  for (const p of ['/es/developer-network-co', '/es/developer-network-co?utm_source=equipo', '/es', '/es/', '/es/start/more', '/es/startup', '/es/rocketship', '/think4ever', '/zh-cn/started']) {
    assert.equal(channels.landingKey(p), 'latam', p);
    assert.equal(channels.landingKey(p, 'launch_global_en_202612'), 'latam', `${p}: a page outside /start keeps its owner`);
  }
  for (const p of ['/rocket/es', '/es/rocket', '/es/start', '/es/developer-network-co']) assert.equal(channels.isEsPage(p), true, p);
  for (const p of ['/rocket', '/start', '/es-es/start', '/pt-br/think4ever', '/estart']) assert.equal(channels.isEsPage(p), false, p);
});

test('ad spend follows the code: Argentina and Brazil stay LATAM, Arabic, Spain and Portugal leave it', () => {
  const row = (source, dim_value) => ({ source, metric: 'ad_spend', date: '2026-12-14', dim: 'campaign', dim_value, value: 1 });
  const rows = [row('google_ads', 'launch_search_ar_202612'), row('google_ads', 'launch_search_arabic_202612'), row('meta', 'launch_meta_br_202612'),
    row('meta', 'launch_meta_pt_202612'), row('meta', 'launch_meta_es_202612'), row('meta', 'launch_global_esar_202612'), row('linkedin_ads', 'launch_organic_glb_202612')];
  assert.deepEqual(separateCampaigns(rows).map((r) => r.source), ['google_ads', 'google_ads_global', 'meta', 'meta_global', 'meta_global', 'meta', 'linkedin_ads_global']);
});

test('the campaign map lists untagged sessions on every /start page and on the Developer Network page under /es/', () => {
  const { campaignMap } = require('../lib/campaignMap');
  const row = (landing_page, sessions) => ({ date: '2026-12-11', source: 'l.instagram.com', medium: 'referral', campaign: '(referral)', content: '(not set)', landing_page, city: 'Bogota', sessions });
  const pages = [['/developer-network-co', 2], ['/es/developer-network-co', 4], ['/es/start', 3], ['/fr/start', 1], ['/latam', 5], ['/es/other', 1]];
  const map = campaignMap({ metrics: [], snapshots: [{ source: 'ga4', key: 'utm_attribution', rows: pages.map(([p, n]) => row(p, n)) }], today: '2026-12-11' });
  assert.deepEqual(map.untagged, { '/developer-network-co l.instagram.com/referral': 2, '/es/developer-network-co l.instagram.com/referral': 4,
    '/es/start l.instagram.com/referral': 3, '/fr/start l.instagram.com/referral': 1, '/latam l.instagram.com/referral': 5 });
});

// 2026-12-11, 5:10 p.m.: a launch_ campaign with no region code (the welcome email reaches sign-ups of every country)
// follows its page, and is Global when no page decides. Product campaigns count as before.
test('a launch_ campaign with no code follows its page, and with no page that decides it is Global', () => {
  const W = 'launch_welcome_202612';
  assert.equal(channels.isCodelessLaunch(W), true);
  assert.equal(channels.campaignRegion(W), '');
  assert.equal(channels.campaignKey(W), 'global');
  for (const p of ['/fr/start', '/start', '/es-es/start', '/ar/start', '/pt-pt/start', '/de/think4ever']) {
    assert.equal(channels.visitKey(W, p), 'global', p);
    assert.equal(channels.landingKey(p, W), 'global', p);
  }
  for (const p of ['/es/start', '/es/start?lp=latam', '/pt-br/start', '/pt-br/think4ever', '/es/think4ever', '/start/es-ar', '/latam', '/latam-br', '/es/developer-network-co']) {
    assert.equal(channels.visitKey(W, p), 'latam', p);
    assert.equal(channels.landingKey(p, W), 'latam', p);
  }
  for (const p of [undefined, '', '(not set)', '/', '/blog', '/es/other']) assert.equal(channels.visitKey(W, p), 'global', String(p));
  // A product landing keeps its campaign.
  assert.equal(channels.visitKey(W, '/rocket'), 'rocket');
  assert.equal(channels.visitKey(W, '/es/anything'), 'anything');
  assert.equal(channels.visitKey(W, '/lovable'), 'lovable');
  // A launch_ campaign with a code keeps it on any page.
  assert.equal(channels.visitKey('launch_meta_co_202612', '/fr/start'), 'latam');
  assert.equal(channels.visitKey('launch_meta_spain_202612', '/es/start'), 'global');
  assert.equal(channels.visitKey('launch_global_esar_202612', '/start'), 'latam');
  assert.equal(channels.isCodelessLaunch('launch_meta_co_202612'), false);
  assert.equal(channels.isCodelessLaunch('newsletter_dec'), false);
});

test('product campaigns count as before: rocket, anything, lovable and developer network', () => {
  for (const [c, key] of [['from-rocket', 'rocket'], ['from-rocket-search-en', 'rocket'], ['from-anything-meta', 'anything'], ['from-createanything', 'anything'],
    ['from-lovable', 'lovable'], ['ready-lovable', 'lovable'], ['developer-network', 'latam'], ['developer_network_co_202611', 'latam']]) {
    assert.equal(channels.campaignKey(c), key, c);
    assert.equal(channels.isCodelessLaunch(c), false, c);
    for (const p of ['/es/start', '/rocket', '/es/developer-network-co', '/latam']) {
      const before = channels.campaignKey(c) !== 'latam' ? channels.campaignKey(c) : channels.landingKey(p, c);
      assert.equal(channels.visitKey(c, p), before, `${c} ${p}`);
    }
  }
});

test('sign-up steps, Landing and LinkedIn posts read a launch_ campaign with no code by its page', () => {
  const { campaignMap } = require('../lib/campaignMap');
  const step = (campaign, landing, users) => ({ date: '2026-12-11', event: 'signup_submitted', campaign, landing, users });
  const map = campaignMap({ metrics: [], snapshots: [{ source: 'ga4', key: 'inapp_signup', rows: [
    step('launch_welcome_202612', '/fr/start', 2), step('launch_welcome_202612', '/es/start', 3), step('launch_welcome_202612', '(not set)', 1),
    step('from-rocket', '/es/start', 4), step('launch_meta_co_202612', '/fr/start', 5)] }], today: '2026-12-11' });
  assert.equal(map.signupSteps.global.email, 3, 'welcome on /fr/start and with no page');
  assert.equal(map.signupSteps.latam.email, 8, 'welcome on /es/start and launch_meta_co on /fr/start');
  assert.equal(map.signupSteps.rocket.email, 4);
});
