'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { campaignMap, logLines } = require('../lib/campaignMap');

const m = (source, metric, date, dim, dim_value, value) => ({ source, metric, date, dim, dim_value, value });

test('the campaign map puts every ad campaign of the last 3 days under the section that reads it', () => {
  const metrics = [
    m('google_ads', 'ad_spend', '2026-12-10', 'campaign', 'launch_search_co_202612', 5),
    m('google_ads', 'ad_impressions', '2026-12-10', 'campaign', 'launch_search_co_202612', 100),
    m('google_ads', 'ad_spend', '2026-12-09', 'campaign', 'from-anything-search-en', 20),
    m('google_ads', 'ad_clicks', '2026-12-09', 'campaign', 'from-anything-search-en', 4),
    m('meta', 'ad_spend', '2026-12-10', 'campaign', 'from-anything-meta', 7),
    m('meta', 'ad_spend', '2026-12-10', 'campaign', 'launch_meta_mx_202612', 9),
    // Outside the 3 days: left out.
    m('google_ads', 'ad_spend', '2026-12-07', 'campaign', 'launch_search_mx_202612', 50),
    m('ga4', 'ga_campaign_geo_sessions', '2026-12-10', 'campaign_country', 'anything|United States', 6),
    m('ga4', 'ga_campaign_geo_sessions', '2026-12-10', 'campaign_country', 'latam|Colombia', 10),
    m('posthog', 'ph_accounts_utm', '2026-12-10', 'utm', 'devto|community|from-anything|devto-guide-1', 2),
    m('posthog', 'ph_accounts_utm', '2026-12-10', 'utm', 'an|paid_social|launch_meta_co_202612|feed_02', 3),
    m('posthog', 'ph_accounts_utm', '2026-12-10', 'utm', 'reddit|post|ready-checklist|rls-post', 1),
  ];
  const snapshots = [
    { source: 'google_ads', key: 'ads_config', pulled_at: '2026-12-10T05:45:00Z', rows: [
      { campaign: 'from-anything-search-en', status: 'ENABLED', primary_status: 'ELIGIBLE', start: '2026-12-10', end: '', countries: [] },
      { campaign: 'launch_gmail_co_202612', status: 'ENABLED', primary_status: 'NOT_ELIGIBLE', start: '2026-12-10', end: '2026-12-16', countries: ['Colombia'] },
      { campaign: 'old_paused', status: 'PAUSED', countries: [] },
    ] },
    { source: 'google_ads', key: 'ads_config_ads', pulled_at: '2026-12-10T05:45:00Z', rows: [
      { campaign: 'from-anything-search-en', status: 'ENABLED', approval: 'APPROVED' },
      { campaign: 'launch_gmail_co_202612', status: 'ENABLED', approval: 'DISAPPROVED' },
    ] },
  ];
  const map = campaignMap({ metrics, snapshots, today: '2026-12-10' });
  assert.equal(map.from, '2026-12-08');
  const row = (platform, campaign) => map.ads.find((r) => r.platform === platform && r.campaign === campaign);
  assert.equal(row('google_ads', 'launch_search_co_202612').section, 'latam');
  assert.deepEqual(row('google_ads', 'from-anything-search-en'), { platform: 'google_ads', section: 'anything', campaign: 'from-anything-search-en', spend: 20, impressions: 0, clicks: 4 });
  assert.equal(row('meta', 'from-anything-meta').section, 'anything');
  assert.equal(row('meta', 'launch_meta_mx_202612').section, 'latam');
  assert.equal(row('google_ads', 'launch_search_mx_202612'), undefined, 'outside the 3 days');
  assert.deepEqual(map.sessions, { anything: 6, latam: 10 });
  assert.deepEqual(map.accounts, { anything: 2, latam: 3, lovable: 1 });
  assert.equal(map.accountCampaigns['lovable:ready-checklist'], 1);
  assert.deepEqual(map.google.map((c) => [c.section, c.campaign, c.status, c.countries[0], c.ads]), [
    ['anything', 'from-anything-search-en', 'ELIGIBLE', 'every country', { APPROVED: 1 }],
    ['latam', 'launch_gmail_co_202612', 'NOT_ELIGIBLE', 'Colombia', { DISAPPROVED: 1 }],
  ]);
  const lines = logLines(map);
  assert.match(lines[0], /^campaign map 2026-12-08\.\.2026-12-10 google_ads: anything = from-anything-search-en \(spend 20, 0 impr, 4 clicks\) \| latam = launch_search_co_202612/);
  assert.match(lines.find((l) => l.includes(' linkedin_ads:')), /no campaign rows/);
  assert.ok(lines.every((l) => !/@/.test(l)), 'no emails in the log');
});

test('the campaign map lines up ad clicks, GA4 sessions and PostHog accounts by utm_campaign', () => {
  const metrics = [
    m('meta', 'ad_clicks', '2026-12-10', 'campaign', 'launch_meta_co_202612', 100),
    m('posthog', 'ph_accounts_utm', '2026-12-10', 'utm', 'ig|paid_social|launch_meta_co_202612|feed_02', 4),
    m('posthog', 'ph_accounts_utm', '2026-12-10', 'utm', 'fb|paid_social|launch_meta_co_202612|feed_01', 1),
  ];
  const ga = (campaign, source, medium, content, landing_page, sessions, date = '2026-12-10') => ({ date, source, medium, campaign, content, landing_page, city: 'Bogota', sessions });
  const snapshots = [
    { source: 'ga4', key: 'utm_attribution', rows: [
      ga('launch_meta_co_202612', 'ig', 'paid_social', 'feed_02', '/latam?utm_source=ig', 60),
      ga('launch_meta_co_202612', 'fb', 'paid_social', 'feed_01', '/latam', 20),
      ga('(referral)', 'l.instagram.com', 'referral', '(not set)', '/latam', 5),
      ga('(direct)', '(direct)', '(none)', '(not set)', '/', 50),
      ga('launch_meta_co_202612', 'ig', 'paid_social', 'feed_02', '/latam', 99, '2026-12-01'),
    ] },
    { source: 'ga4', key: 'utm_attribution_2', rows: [ga('from-anything', 'x', 'social', 'x-company-1210', '/anything', 3)] },
  ];
  const map = campaignMap({ metrics, snapshots, today: '2026-12-10' });
  assert.equal(map.gaCampaigns.launch_meta_co_202612.sessions, 80, 'two parts read, older days left out');
  assert.equal(map.gaCampaigns['from-anything'].sessions, 3);
  assert.deepEqual(map.untagged, { '/latam l.instagram.com/referral': 5 }, 'only campaign landings without utm_campaign');
  const lines = logLines(map);
  assert.ok(lines.some((l) => l.includes('launch_meta_co_202612: 100 clicks -> 80 GA4 sessions -> 5 accounts')));
  assert.ok(lines.some((l) => /GA4 sessions by utm_campaign: launch_meta_co_202612 = 80 \(ig\/paid_social 60, fb\/paid_social 20 \| pages \/latam 80 \| content feed_02 60, feed_01 20\)/.test(l)));
  assert.ok(lines.some((l) => l.includes('launch_meta_co_202612|ig/paid_social|feed_02 4')));
});

test('the campaign map shows the URL each Google ad opens and what does not match the sheet', () => {
  const snapshots = [
    { source: 'google_ads', key: 'ads_config_account', rows: [{ auto_tagging: true, final_url_suffix: null }] },
    { source: 'google_ads', key: 'ads_config', rows: [
      { campaign_id: '1', campaign: 'launch_gmail_co_202612', status: 'ENABLED', final_url_suffix: 'utm_source=google&utm_medium=cpc&utm_campaign=launch_gmail_co_202612&utm_content=gmail_01' },
      { campaign_id: '2', campaign: 'from-anything-search-en', status: 'PAUSED', final_url_suffix: 'utm_term={keyword}' },
      { campaign_id: '3', campaign: 'launch_search_mx_202612', status: 'PAUSED', final_url_suffix: null },
    ] },
    { source: 'google_ads', key: 'ads_config_ads', rows: [
      { campaign_id: '1', campaign: 'launch_gmail_co_202612', status: 'ENABLED', final_urls: ['https://go.think4ever.com/latam'] },
      { campaign_id: '2', campaign: 'from-anything-search-en', status: 'ENABLED', final_urls: ['https://go.think4ever.com/anything?utm_source=google&utm_medium=cpc&utm_campaign=from-anything-search-en&utm_content=rsa-en-export'] },
      { campaign_id: '2', campaign: 'from-anything-search-en', status: 'ENABLED', final_urls: ['https://go.think4ever.com/anything?utm_source=google&utm_medium=cpc&utm_campaign=from-anything-search-en&utm_content=rsa-en-export'] },
      { campaign_id: '3', campaign: 'launch_search_mx_202612', status: 'ENABLED', final_urls: ['https://go.think4ever.com/latam?utm_source=google&utm_medium=cpc&utm_campaign=launch_search_co_202612'] },
      { campaign_id: '3', campaign: 'launch_search_mx_202612', status: 'REMOVED', final_urls: ['https://example.com/'] },
    ] },
  ];
  const map = campaignMap({ metrics: [], snapshots, today: '2026-12-10' });
  const row = (c) => map.googleTracking.rows.filter((r) => r.campaign === c);
  assert.equal(map.googleTracking.autoTagging, true);
  assert.deepEqual(row('launch_gmail_co_202612').map((r) => [r.where, r.utm.content, r.issues]), [['go.think4ever.com/latam', 'gmail_01', []]], 'campaign suffix applied');
  assert.deepEqual(row('from-anything-search-en').map((r) => [r.ads, r.utm.term, r.issues]), [[2, '{keyword}', []]], 'identical ads grouped');
  assert.deepEqual(row('launch_search_mx_202612').map((r) => r.issues), [['utm_campaign launch_search_co_202612 differs from the campaign name']], 'removed ad left out');
  const line = logLines(map).find((l) => l.includes('google_ads tracking'));
  assert.match(line, /auto-tagging on/);
  assert.match(line, /latam: launch_gmail_co_202612 \[ENABLED\] 1 ad -> go\.think4ever\.com\/latam utm google\/cpc\/launch_gmail_co_202612\/gmail_01 OK/);
  assert.match(line, /CHECK: utm_campaign launch_search_co_202612 differs from the campaign name/);
});

test("Meta's unreplaced {{site_source_name}} macro still reads as Meta", () => {
  const paid = require('../public/js/paid');
  const channels = require('../public/js/channels');
  assert.equal(paid.platform('{{site_source_name}}', 'paid_social'), 'meta');
  assert.equal(channels.isMetaPaid({ source: '{{site_source_name}}', medium: 'paid_social' }), true);
});

test('the campaign map adds up the GA4 sign-up steps and starts per section', () => {
  const st = (event, source, landing, campaign, users, date = '2026-12-10') => ({ date, event, source, landing, campaign, events: users, users });
  const snapshots = [
    { source: 'ga4', key: 'inapp_signup', rows: [st('google_clicked', 'an', '/latam', 'launch_meta_co_202612', 5), st('auth_completed', 'an', '/latam', 'launch_meta_co_202612', 2)] },
    { source: 'ga4', key: 'inapp_signup_2', rows: [st('signup_submitted', '(direct)', '/rocket', '(direct)', 3), st('google_clicked', 'an', '/latam', 'launch_meta_co_202612', 9, '2026-12-01')] },
    { source: 'ga4', key: 'inapp_signup_coverage', rows: [{ rows: 4, parts: 2, truncated: true, complete_from: '2026-11-20' }] },
  ];
  const metrics = [m('ga4', 'ga_signup_start_users', '2026-12-10', 'utm', 'an|paid_social|launch_meta_co_202612', 6)];
  const map = campaignMap({ metrics, snapshots, today: '2026-12-10' });
  assert.deepEqual(map.signupSteps, { latam: { google: 5, email: 0, code: 2 }, rocket: { google: 0, email: 3, code: 0 } }, 'by campaign, else by entry page; older days left out');
  assert.deepEqual(map.signupStarts, { latam: 6 });
  const line = logLines(map).find((l) => l.includes('GA4 sign-up steps by section'));
  assert.match(line, /latam google 5, email 0, code 2 \| rocket google 0, email 3, code 0 \| GA4 landing sign-up starts: \{"latam":6\} \| stored steps 4 rows in 2 parts, complete from 2026-11-20/);
});

test('the GA4 sign-up steps go in parts, newest days first, with a coverage row', () => {
  const { inappSignupSnapshots } = require('../lib/connectors');
  const day = (i) => new Date(Date.parse('2026-12-10T12:00:00Z') - i * 864e5).toISOString().slice(0, 10);
  const rows = Array.from({ length: 5200 }, (_, i) => ({ date: day(Math.floor(i / 100)), event: 'google_clicked', source: 'an', users: 1 }));
  const out = inappSignupSnapshots('2026-10-01', '2026-12-10', rows.slice().reverse(), false);
  const keys = out.map((x) => x.key);
  assert.deepEqual(keys, ['inapp_signup', 'inapp_signup_2', 'inapp_signup_3', 'inapp_signup_4', 'inapp_signup_5', 'inapp_signup_coverage']);
  assert.equal(out[0].rows[0].date, '2026-12-10', 'newest first');
  assert.equal(out.slice(0, 5).reduce((n, x) => n + x.rows.length, 0), 5000);
  assert.deepEqual(out[5].rows[0], { rows: 5000, parts: 5, truncated: true, complete_from: day(48) }, 'the oldest kept day may be partial');
  const small = inappSignupSnapshots('2026-10-01', '2026-12-10', rows.slice(0, 10), false);
  assert.deepEqual(small.map((x) => x.key), ['inapp_signup', 'inapp_signup_coverage']);
  assert.deepEqual(small[1].rows[0], { rows: 10, parts: 1, truncated: false, complete_from: '2026-10-01' });
});
