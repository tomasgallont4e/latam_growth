'use strict';
const test = require('node:test');
const assert = require('node:assert');
const TH = require('../lib/trackingHealth');

const AT = '2026-12-16T20:00:00Z';
const codes = (row) => row.issues.map((i) => i.code).sort();
const issueOf = (row, code) => row.issues.find((i) => i.code === code);

function googleSnapshots() {
  return [
    { source: 'google_ads', key: 'ads_config', pulled_at: AT, rows: [
      { campaign_id: '1', campaign: 'launch_search_in_202612', status: 'ENABLED', end: '2026-12-27', final_url_suffix: 'utm_term={keyword}' },
      { campaign_id: '2', campaign: 'from-rocket-search-en', status: 'ENABLED', end: '2026-12-31', final_url_suffix: null },
      { campaign_id: '3', campaign: 'early_builders_co_202611', status: 'ENABLED', end: '2026-11-14', final_url_suffix: 'utm_source=google&utm_medium=cpc&utm_campaign=early_builders_co_202611&utm_content=gmail_promo_01' },
      { campaign_id: '4', campaign: 'from-anything-search-en', status: 'PAUSED', end: null, final_url_suffix: null, tracking_template: '{lpurl}?x=1' },
    ] },
    { source: 'google_ads', key: 'ads_config_ads', pulled_at: AT, rows: [
      { campaign_id: '1', campaign: 'launch_search_in_202612', ad_id: '11', ad_name: null, headlines: ['Think4ever Is Now Live'], status: 'ENABLED', ad_group_status: 'ENABLED',
        final_urls: ['https://go.think4ever.com/start?utm_source=google&utm_medium=cpc&utm_campaign=launch_search_in_202612'] },
      { campaign_id: '1', campaign: 'launch_search_in_202612', ad_id: '12', status: 'ENABLED', ad_group_status: 'REMOVED',
        final_urls: ['https://go.think4ever.com/start?utm_source=google&utm_medium=cpc&utm_campaign=launch_search_in_202612&utm_content=search_01'] },
      { campaign_id: '2', campaign: 'from-rocket-search-en', ad_id: '21', status: 'ENABLED', ad_group_status: 'ENABLED',
        final_urls: ['https://go.think4ever.com/rocket?utm_campaign=from-rocket-search-en&utm_content=rsa-en-brand'] },
      { campaign_id: '2', campaign: 'from-rocket-search-en', ad_id: '22', status: 'PAUSED', ad_group_status: 'ENABLED',
        final_urls: ['https://example.com/x?utm_source=google&utm_medium=cpc&utm_campaign=from-rocket-search-en&utm_content={{ad.name}}'] },
      { campaign_id: '2', campaign: 'from-rocket-search-en', ad_id: '23', status: 'REMOVED', final_urls: ['https://go.think4ever.com/rocket'] },
      { campaign_id: '3', campaign: 'early_builders_co_202611', ad_id: '31', ad_name: 'developer_network_gmail', status: 'ENABLED', ad_group_status: 'ENABLED',
        final_urls: ['https://go.think4ever.com/developer-network-co'] },
      { campaign_id: '4', campaign: 'from-anything-search-en', ad_id: '41', status: 'ENABLED', ad_group_status: 'ENABLED',
        final_urls: ['https://go.think4ever.com/rocket?utm_source=google&utm_medium=cpc&utm_campaign=from-anything-search-en&utm_content=a'] },
    ] },
    { source: 'google_ads', key: 'ads_config_account', pulled_at: AT, rows: [{ auto_tagging: true, final_url_suffix: 'utm_source=google&utm_medium=cpc', tracking_template: null }] },
  ];
}
function registerSnapshots() {
  return [
    { source: 'meta', key: 'campaign_register', pulled_at: AT, rows: [
      { id: 'm1', campaign: 'Publicación de Instagram: Hola', status: 'Active', delivery: 'Active', objective: 'Link clicks', optimization: 'Link clicks' },
      { id: 'm2', campaign: 'from-rocket-meta-lead', status: 'Active', delivery: 'Active', objective: 'Leads', optimization: 'Lead generation' },
      { id: 'm3', campaign: 'launch_meta_co_202612', status: 'Active', delivery: 'Active', objective: 'Leads', optimization: 'Offsite conversions' },
    ] },
    { source: 'meta', key: 'ads_register', pulled_at: AT, rows: [
      { id: 'a1', ad: 'Publicación de Instagram: Hola', campaign: 'Publicación de Instagram: Hola', campaign_id: 'm1', status: 'Active', delivery: 'Active', url: null,
        utm_source: null, utm_medium: null, utm_campaign: null, utm_content: null, content_from: null },
      { id: 'a2', ad: 'lead-en-switch', campaign: 'from-rocket-meta-lead', campaign_id: 'm2', status: 'Active', delivery: 'Active', url: 'https://go.think4ever.com/rocket',
        utm_source: null, utm_medium: 'paid_social', utm_campaign: 'from-rocket-meta', utm_content: 'lead-en-switch', content_from: 'ad name' },
      { id: 'a3', ad: 'feed_01', campaign: 'launch_meta_co_202612', campaign_id: 'm3', status: 'Active', delivery: 'Campaign paused', url: 'https://go.think4ever.com/es/start',
        utm_source: null, utm_medium: 'paid_social', utm_campaign: 'launch_meta_co_202612', utm_content: null, content_from: 'dynamic' },
      { id: 'bad', ok: false },
    ] },
    { source: 'reddit_ads', key: 'campaign_register', pulled_at: AT, rows: [{ id: 'r1', campaign: 'from-rocket-reddit-us-es', status: 'Active', delivery: 'Active' }] },
    { source: 'reddit_ads', key: 'ads_register', pulled_at: AT, rows: [
      { id: 'ra', ad: 'image-en-switch', campaign: 'from-rocket-reddit-us-es', campaign_id: 'r1', status: 'Active', delivery: 'Active',
        url: 'https://go.think4ever.com/rocket?utm_source=reddit&utm_medium=paid_social&utm_campaign=from-rocket-reddit&utm_content=image-en-switch&utm_term=us-es',
        utm_source: 'reddit', utm_medium: 'paid_social', utm_campaign: 'from-rocket-reddit', utm_content: 'image-en-switch', content_from: 'link' },
    ] },
    { source: 'linkedin_ads', key: 'campaign_register', pulled_at: AT, rows: [{ id: 'l1', campaign: 'launch_linkedin_latam_202612', status: 'Draft', delivery: 'Stopped' }] },
    { source: 'linkedin_ads', key: 'ads_register', pulled_at: AT, rows: [
      { id: 'la', ad: 'li_01_developer', campaign: 'launch_linkedin_latam_202612', campaign_id: 'l1', status: 'Active', delivery: 'Not serving', url: 'https://go.think4ever.com/es/start',
        utm_source: null, utm_medium: null, utm_campaign: null, utm_content: null, content_from: null },
    ] },
  ];
}

test('adLinks: Google ads get the final URL plus the nearest suffix, and the missing ad name is flagged', () => {
  const { rows } = TH.adLinks({ snapshots: googleSnapshots() });
  assert.equal(rows.filter((r) => r.platform === 'google_ads').length, 6, 'removed ads are left out');
  const india = rows.find((r) => r.ad_id === '11');
  assert.equal(india.live, true);
  assert.equal(india.ad, 'Think4ever Is Now Live', 'an ad with no name shows its first headline');
  assert.equal(india.url, 'https://go.think4ever.com/start?utm_source=google&utm_medium=cpc&utm_campaign=launch_search_in_202612&utm_term={keyword}');
  assert.equal(india.landing, 'go.think4ever.com/start');
  assert.deepEqual(india.utm, { source: 'google', medium: 'cpc', campaign: 'launch_search_in_202612', content: '', term: '{keyword}' });
  assert.deepEqual(codes(india), ['no_utm_content']);
  assert.equal(issueOf(india, 'no_utm_content').level, 'warning');
  assert.match(issueOf(india, 'no_utm_content').text, /utm_content/);
  assert.equal(rows.find((r) => r.ad_id === '12').live, false, 'an ad in a removed ad group is not live');
  const rocket = rows.find((r) => r.ad_id === '21');
  assert.deepEqual(rocket.utm, { source: 'google', medium: 'cpc', campaign: 'from-rocket-search-en', content: 'rsa-en-brand', term: '' }, 'the account suffix when the campaign has none');
  assert.deepEqual(rocket.issues, []);
  const outside = rows.find((r) => r.ad_id === '22');
  assert.equal(outside.live, false);
  assert.deepEqual(codes(outside), ['not_our_site', 'raw_value']);
  assert.equal(rows.find((r) => r.ad_id === '31').live, false, 'a campaign past its end date is not live');
  assert.deepEqual(rows.find((r) => r.ad_id === '31').utm.content, 'gmail_promo_01', 'the campaign suffix wins over the account suffix');
  const anything = rows.find((r) => r.ad_id === '41');
  assert.deepEqual(codes(anything), ['section_mismatch', 'tracking_template']);
  assert.match(issueOf(anything, 'section_mismatch').text, /Rocket tab/);
});

test('adLinks: Meta, Reddit and LinkedIn read the stored register; live needs the ad and its campaign on', () => {
  const { rows, summary } = TH.adLinks({ snapshots: registerSnapshots() });
  assert.equal(rows.length, 5, 'a register row that failed is left out');
  const post = rows.find((r) => r.ad_id === 'a1');
  assert.equal(post.live, true);
  assert.deepEqual(codes(post), ['no_url']);
  const lead = rows.find((r) => r.ad_id === 'a2');
  assert.deepEqual(codes(lead), ['campaign_mismatch', 'no_utm_source']);
  assert.equal(issueOf(lead, 'no_utm_source').level, 'info', 'Meta fills utm_source itself ({{site_source_name}})');
  assert.match(issueOf(lead, 'campaign_mismatch').text, /from-rocket-meta/);
  const co = rows.find((r) => r.ad_id === 'a3');
  assert.equal(co.live, false, 'delivery "Campaign paused" is not live');
  assert.equal(issueOf(co, 'no_utm_content').level, 'info', 'a dynamic utm_content is not a missing one');
  const reddit = rows.find((r) => r.ad_id === 'ra');
  assert.equal(reddit.live, true);
  assert.deepEqual(codes(reddit), ['campaign_mismatch']);
  assert.equal(reddit.utm.term, 'us-es', 'utm_term comes from the URL');
  const li = rows.find((r) => r.ad_id === 'la');
  assert.equal(li.live, false, 'a draft campaign is not live');
  assert.deepEqual(codes(li), ['no_utm_campaign', 'no_utm_content', 'no_utm_medium', 'no_utm_source']);
  assert.ok(li.issues.filter((i) => i.code !== 'no_utm_content').every((i) => i.level === 'error'));
  assert.deepEqual(summary, { ads: 5, live: 3, with_issues: 3, by_code: { no_url: 1, campaign_mismatch: 2, no_utm_source: 1 } });
  assert.deepEqual(rows.slice(0, 3).map((r) => r.live), [true, true, true], 'live ads first');
});

test('adLinks: Reddit falls back to the ads_urls snapshot when no register is stored', () => {
  const { rows } = TH.adLinks({ snapshots: [{ source: 'reddit_ads', key: 'ads_urls', pulled_at: AT, rows: [
    { ad: 'image-en-continue', campaign: 'from-rocket-reddit', status: 'ACTIVE', url: 'https://go.think4ever.com/rocket?utm_source=reddit&utm_medium=paid_social&utm_campaign=from-rocket-reddit' },
  ] }] });
  assert.equal(rows.length, 1);
  assert.equal(rows[0].live, true);
  assert.deepEqual(codes(rows[0]), ['no_utm_content']);
});

function ga4Snapshots() {
  const range = { from: '2026-12-01', to: '2026-12-16' };
  return [
    { source: 'ga4', key: 'utm_attribution', ...range, pulled_at: AT, rows: [
      { date: '2026-12-08', source: '{{site_source_name}}', medium: 'paid_social', campaign: 'launch_meta_co_202612', content: 'feed_01', landing_page: '/latam', sessions: 12 },
      { date: '2026-12-06', source: '{{site_source_name}}', medium: 'paid_social', campaign: 'from-rocket-meta', content: '{{ad.name}}', landing_page: '/rocket', sessions: 4 },
      { date: '2026-11-30', source: '{{site_source_name}}', medium: 'paid_social', campaign: 'x', content: 'y', landing_page: '/latam', sessions: 9 },
      { date: '2026-12-15', source: '(not set)', medium: '(not set)', campaign: '(not set)', content: '(not set)', landing_page: '/start', sessions: 5 },
      { date: '2026-12-16', source: '(not set)', medium: '(not set)', campaign: '(not set)', content: '(not set)', landing_page: '/start', sessions: 3 },
      { date: '2026-12-16', source: '(not set)', medium: '(not set)', campaign: '(not set)', content: '(not set)', landing_page: '/blog/post', sessions: 7 },
      { date: '2026-12-16', source: 'google', medium: 'cpc', campaign: 'LAUNCH_SEARCH_IN_202612', content: '(not set)', landing_page: '/start', sessions: 40 },
      { date: '2026-12-15', source: 'qa-sync', medium: 'qa', campaign: '(not set)', content: '(not set)', landing_page: '/start', sessions: 50 },
      { date: '2026-12-16', source: 'reddit', medium: 'paid_social', campaign: 'from-rocket-reddit', content: 'image-en-switch', landing_page: '/rocket', sessions: 20 },
      { date: '2026-12-16', source: 'an', medium: 'paid_social', campaign: 'from-rocket-meta', content: 'feed-en', landing_page: '/es/start', sessions: 100 },
      { date: '2026-12-16', source: 'an', medium: 'paid_social', campaign: 'from-rocket-meta', content: 'feed-en', landing_page: '/qa-redirect', sessions: 900 },
      { date: '2026-12-01', source: 'an', medium: 'paid_social', campaign: 'from-rocket-meta', content: 'feed-en', landing_page: '/old-page', sessions: 500 },
    ] },
    { source: 'ga4', key: 'utm_attribution_2', ...range, pulled_at: AT, rows: [
      { date: '2026-12-14', source: 'l.facebook.com', medium: 'referral', campaign: '(not set)', content: '(not set)', landing_page: '/rocket?fbclid=1', sessions: 6 },
    ] },
    // An older sync of the same dates, and a part of other dates: neither is read.
    { source: 'ga4', key: 'utm_attribution', ...range, pulled_at: '2026-12-15T20:00:00Z', rows: [
      { date: '2026-12-08', source: '{{x}}', medium: 'm', campaign: 'c', content: 'c', landing_page: '/latam', sessions: 99 },
    ] },
    { source: 'ga4', key: 'utm_attribution_2', from: '2026-11-01', to: '2026-11-30', pulled_at: AT, rows: [
      { date: '2026-12-09', source: '{{y}}', medium: 'm', campaign: 'c', content: 'c', landing_page: '/latam', sessions: 77 },
    ] },
  ];
}

test('arrivedTags: visits whose tags hold raw placeholders, campaign landings with no tag, campaigns with no ad name', () => {
  const r = TH.arrivedTags({ snapshots: ga4Snapshots(), from: '2026-12-01', to: '2026-12-16' });
  assert.equal(r.raw_sessions, 16);
  assert.deepEqual(r.raw.map((x) => [x.date, x.sessions, x.fields]), [['2026-12-08', 12, ['source']], ['2026-12-06', 4, ['source', 'content']]]);
  assert.equal(r.raw[0].landing_page, '/latam');
  assert.deepEqual(r.untagged.map((x) => [x.landing_page, x.sessions, x.days]), [['/start', 8, 2], ['/rocket', 6, 1]], 'tests and non-campaign pages left out; query strings dropped');
  assert.equal(r.untagged_sessions, 14);
  assert.deepEqual(r.untagged[1].by, [{ source_medium: 'l.facebook.com / referral', sessions: 6 }]);
  assert.deepEqual(r.no_content.map((x) => [x.campaign, x.sessions]), [['LAUNCH_SEARCH_IN_202612', 40]]);
  assert.equal(TH.arrivedTags({ snapshots: ga4Snapshots(), from: '2026-12-07', to: '2026-12-16' }).raw_sessions, 12, 'dates filter the rows');
  assert.deepEqual(TH.arrivedTags({ snapshots: [] }), { raw: [], raw_sessions: 0, untagged: [], untagged_sessions: 0, no_content: [], no_content_sessions: 0 });
});

test('clicksVsVisits: clicks against GA4 visits with the campaign name; few visits per click is a warning', () => {
  const metrics = [
    { source: 'google_ads_global', metric: 'ad_clicks', dim: 'campaign', dim_value: 'launch_search_in_202612', date: '2026-12-15', value: 30 },
    { source: 'google_ads', metric: 'ad_clicks', dim: 'campaign', dim_value: 'launch_search_in_202612', date: '2026-12-16', value: 20 },
    { source: 'meta_rocket', metric: 'ad_clicks', dim: 'campaign', dim_value: 'from-rocket-meta-lead', date: '2026-12-16', value: 100 },
    { source: 'reddit_ads', metric: 'ad_clicks', dim: 'campaign', dim_value: 'from-rocket-reddit-us-es', date: '2026-12-16', value: 40 },
    { source: 'reddit_ads', metric: 'ad_clicks', dim: 'campaign', dim_value: 'tiny', date: '2026-12-16', value: 10 },
    { source: 'meta', metric: 'ad_clicks', dim: 'campaign', dim_value: 'from-rocket-meta-lead', date: '2026-11-20', value: 999 },
    { source: 'meta', metric: 'ad_spend', dim: 'campaign', dim_value: 'from-rocket-meta-lead', date: '2026-12-16', value: 999 },
    { source: 'hubspot', metric: 'ad_clicks', dim: 'campaign', dim_value: 'x', date: '2026-12-16', value: 999 },
  ];
  const snapshots = [...ga4Snapshots(), ...registerSnapshots()];
  const r = TH.clicksVsVisits({ metrics, snapshots, from: '2026-12-01', to: '2026-12-16' });
  assert.equal(r.from, '2026-12-01');
  const by = Object.fromEntries(r.rows.map((x) => [x.campaign, x]));
  assert.deepEqual(Object.keys(by).sort(), ['from-rocket-meta-lead', 'from-rocket-reddit-us-es', 'launch_search_in_202612', 'tiny']);
  assert.deepEqual([by.launch_search_in_202612.platform, by.launch_search_in_202612.clicks, by.launch_search_in_202612.sessions, by.launch_search_in_202612.ratio, by.launch_search_in_202612.level],
    ['google_ads', 50, 40, 0.8, 'info'], 'relabeled and raw sources add up; the campaign name matches in any case');
  const lead = by['from-rocket-meta-lead'];
  assert.deepEqual([lead.platform, lead.clicks, lead.sessions, lead.level], ['meta', 100, 0, 'warning']);
  assert.match(lead.text, /lead-form/i);
  assert.match(lead.text, /from-rocket-meta/, 'names the utm_campaign its ads carry');
  const reddit = by['from-rocket-reddit-us-es'];
  assert.equal(reddit.level, 'warning');
  assert.match(reddit.text, /Lead-form ads send no visits/);
  assert.match(reddit.text, /from-rocket-reddit\b/);
  assert.equal(by.tiny.level, 'info', 'under 30 clicks is not judged');
  assert.deepEqual(r.rows.slice(0, 2).map((x) => x.level), ['warning', 'warning'], 'warnings first');
});

test('pagesToScan: live ads\' landings, then the top GA4 entry pages of the last 7 days, our hosts only', () => {
  const snapshots = [...googleSnapshots(), ...ga4Snapshots()];
  assert.deepEqual(TH.pagesToScan({ snapshots }), [
    'https://go.think4ever.com/start', 'https://go.think4ever.com/rocket',
    'https://go.think4ever.com/es/start', 'https://go.think4ever.com/blog/post',
  ], '/latam (2026-12-08), /old-page (2026-12-01) and /qa-redirect are left out');
  assert.deepEqual(TH.pagesToScan({ snapshots, limit: 1 }), ['https://go.think4ever.com/start']);
  assert.deepEqual(TH.pagesToScan({ snapshots: [] }), []);
});

const GTM_JS = `/* Google Tag Manager */ var data = {"resource": {"version":"1","macros":[{"function":"__e"},{"function":"__c","vtp_value":"998877665544332"}],
"tags":[{"function":"__html","consent":["list","ad_storage"],"vtp_html":"\\u003Cscript\\u003E!function(w,d){w.rdt=w.rdt||function(){};var t=d.createElement(\\"script\\");t.src=\\"https:\\/\\/www.redditstatic.com\\/ads\\/pixel.js\\";}(window,document);rdt(\\"init\\",\\"a2_abc123xyz\\");rdt(\\"track\\",\\"PageVisit\\");\\u003C\\/script\\u003E","tag_id":1},
{"function":"__html","vtp_html":["template","\\u003Cscript\\u003Erdt(\\"track\\",\\"SignUp\\");\\u003C\\/script\\u003E"],"tag_id":2},
{"function":"__googtag","vtp_tagId":"G-ABCDEF1234","tag_id":3}],
"predicates":[{"function":"_eq","arg0":["macro",0],"arg1":"gtm.load"},{"function":"_re","arg0":["macro",0],"arg1":"^sign_up$"},{"function":"_eq","arg0":["macro",0],"arg1":"gtm.js"}],
"rules":[[["if",0],["add",0]],[["if",1],["add",1]],[["if",2],["add",2]]]},
"permissions":{}};
var other = "connect.facebook.net/en_US/fbevents.js";`;
const PAGE = (extra = '') => `<html><head><script>gtag('consent', 'default', {'ad_storage': 'denied', 'analytics_storage': 'denied'});
_hsp.push(['addPrivacyConsentListener', function(consent){ if (consent.allowed) { hsLoadGtm(); } }]);
(function(w,d,s,l,i){j.src='https://www.googletagmanager.com/gtm.js?id='+i;})(window,document,'script','dataLayer','GTM-TEST123');</script>
<script id="hs-script-loader" src="/hs/scriptloader/343174040.js"></script>${extra}</head><body></body></html>`;

test('pageScan: tags in the page HTML or in its GTM container, with triggers and consent; at most 4 fetches at a time', async () => {
  const served = {
    'https://go.think4ever.com/start': { status: 200, text: PAGE() },
    'https://go.think4ever.com/rocket': { status: 200, text: PAGE('<script>fbq("init", "123456789012345"); fbq("track", "PageView");</script>') },
    'https://go.think4ever.com/es/start': { status: 200, text: PAGE(), url: 'https://go.think4ever.com/es/start/' },
    'https://go.think4ever.com/latam': { status: 200, text: PAGE(), url: 'https://go.think4ever.com/es/start?lp=latam' },
    'https://go.think4ever.com/gone': { status: 404, text: 'Not found' },
    'https://go.think4ever.com/ready': { status: 200, text: PAGE() },
    'https://www.googletagmanager.com/gtm.js?id=GTM-TEST123': { status: 200, text: GTM_JS },
  };
  const asked = [];
  let inflight = 0, most = 0;
  const fetchText = async (url) => {
    asked.push(url);
    inflight += 1; most = Math.max(most, inflight);
    await new Promise((resolve) => setTimeout(resolve, 5));
    inflight -= 1;
    if (url.endsWith('/broken')) throw new Error('socket hang up');
    if (!served[url]) throw new Error(`unexpected ${url}`);
    return served[url];
  };
  const pages = ['https://go.think4ever.com/start', 'https://go.think4ever.com/rocket', 'https://go.think4ever.com/es/start', 'https://go.think4ever.com/latam',
    'https://go.think4ever.com/gone', 'https://go.think4ever.com/broken', 'https://go.think4ever.com/ready', 'https://evil.example.com/start', 'https://go.think4ever.com/start'];
  const r = await TH.pageScan({ pages, fetchText, now: () => new Date('2026-12-16T21:00:00Z') });
  assert.equal(r.checked_at, '2026-12-16T21:00:00.000Z');
  assert.match(r.note, /not that it fires/);
  assert.ok(most <= 4, `at most 4 at a time (saw ${most})`);
  assert.ok(!asked.some((u) => u.includes('evil.example.com')), 'pages outside Think4Ever are not fetched');
  assert.equal(asked.filter((u) => u.includes('gtm.js')).length, 1, 'each container once');
  assert.equal(r.pages.length, 8, 'duplicates dropped');

  const start = r.pages[0];
  assert.deepEqual([start.ok, start.status, start.error], [true, 200, null]);
  assert.deepEqual(start.tags.gtm, { found: true, where: 'html', ids: ['GTM-TEST123'] });
  assert.deepEqual(start.tags.hubspot, { found: true, where: 'html', ids: ['343174040'] });
  assert.deepEqual(start.tags.reddit_pixel, { found: true, where: 'gtm', ids: ['a2_abc123xyz'],
    fires_on: ['page fully loaded (gtm.load)', 'event matches ^sign_up$'], consent: ['ad_storage'] });
  assert.deepEqual(start.tags.ga4.ids, ['G-ABCDEF1234']);
  assert.deepEqual(start.tags.ga4.fires_on, ['page view (gtm.js)']);
  assert.deepEqual(start.tags.meta_pixel, { found: false, where: null, ids: [] }, 'text outside the container\'s tags is not a tag');
  assert.deepEqual(start.tags.posthog, { found: false, where: null, ids: [] });
  assert.deepEqual(start.consent, { default_denied: ['ad_storage', 'analytics_storage'], gtm_waits_for_cookie_consent: true });
  assert.equal(start.final_url, undefined);

  const rocket = r.pages[1];
  assert.deepEqual(rocket.tags.meta_pixel, { found: true, where: 'html', ids: ['123456789012345'] });
  assert.equal(r.pages[2].final_url, undefined, 'a trailing slash is not a redirect');
  assert.equal(r.pages[3].final_url, 'https://go.think4ever.com/es/start?lp=latam');
  const gone = r.pages[4];
  assert.deepEqual([gone.ok, gone.status, gone.error, gone.tags.gtm.found], [false, 404, 'HTTP 404', false]);
  assert.deepEqual([r.pages[5].ok, r.pages[5].error], [false, 'socket hang up']);
  assert.deepEqual([r.pages[7].ok, r.pages[7].error], [false, 'Not a Think4Ever page: not scanned']);

  assert.equal(r.containers.length, 1);
  assert.deepEqual([r.containers[0].id, r.containers[0].ok, r.containers[0].read], ['GTM-TEST123', true, 'tags and triggers']);
  assert.deepEqual(r.containers[0].tags_found.sort(), ['ga4', 'reddit_pixel']);
});

test('pageScan: a container that cannot be read leaves its tags unfound; an unknown layout falls back to a text search', async () => {
  const page = { status: 200, text: PAGE() };
  const failed = await TH.pageScan({ pages: ['https://go.think4ever.com/start'], fetchText: async (url) => (url.includes('gtm.js') ? { status: 500, text: '' } : page) });
  assert.deepEqual([failed.containers[0].ok, failed.containers[0].error], [false, 'HTTP 500']);
  assert.equal(failed.pages[0].tags.reddit_pixel.found, false);
  const plain = await TH.pageScan({ pages: ['https://go.think4ever.com/start'],
    fetchText: async (url) => (url.includes('gtm.js') ? { status: 200, text: 'x="https://www.redditstatic.com/ads/pixel.js";rdt("init","t2_zz9");' } : page) });
  assert.equal(plain.containers[0].read, 'text only');
  assert.deepEqual(plain.pages[0].tags.reddit_pixel, { found: true, where: 'gtm', ids: ['t2_zz9'], fires_on: [], consent: [] });
  await assert.rejects(TH.pageScan({ pages: [] }), /fetchText/);
});
