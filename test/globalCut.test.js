'use strict';
// Global launch tests left out (asked 2026-12-13, 5:50 pm): GA4 rows of the Global launch before public/js/launch.js
// COUNT_FROM (Dec 13, 6:00 pm Bogota) were the team testing its pages. Whole days before are dropped, and on that day
// the same report by dateHour adds back the hours from 6:00 pm on (lib/connectors.js ga4, launchCut).
const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');

function env(t, values) {
  for (const [key, value] of Object.entries(values)) {
    const before = process.env[key]; process.env[key] = value;
    t.after(() => { if (before === undefined) delete process.env[key]; else process.env[key] = before; });
  }
}
const response = (data) => ({ ok: true, text: async () => JSON.stringify(data) });
const row = (dims, metrics) => ({ dimensionValues: dims.map((value) => ({ value })), metricValues: metrics.map((v) => ({ value: String(v) })) });

test('the cut hour is read in the GA4 property time zone', () => {
  const { launchCut } = require('../lib/connectors');
  assert.deepEqual(launchCut('2026-12-13 18:00', 'America/Bogota'), { day: '2026-12-13', hour: '2026121318' });
  assert.deepEqual(launchCut('2026-12-13 18:00', 'UTC'), { day: '2026-12-13', hour: '2026121323' });
  assert.deepEqual(launchCut('2026-12-13 18:00', 'America/Los_Angeles'), { day: '2026-12-13', hour: '2026121315' });
  assert.deepEqual(launchCut('2026-12-13 21:00', 'Europe/Madrid'), { day: '2026-12-14', hour: '2026121403' });
  assert.deepEqual(launchCut('2026-12-13 18:00', 'Not/AZone'), { day: '2026-12-13', hour: '2026121318' }, 'an unknown zone reads as Bogota');
});

test('GA4: Global launch rows before 6:00 pm on Dec 13 are left out of sessions, countries, sign-up steps and starts', async (t) => {
  const { privateKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
  env(t, { GA4_PROPERTY_ID: '123', GA4_SERVICE_ACCOUNT: JSON.stringify({ client_email: 'test@example.test', private_key: privateKey.export({ type: 'pkcs8', format: 'pem' }) }) });
  delete require.cache[require.resolve('../lib/connectors')];
  const { connectors } = require('../lib/connectors');
  const hourly = [];
  t.mock.method(global, 'fetch', async (url, opts) => {
    if (url.includes('oauth2.googleapis.com')) return response({ access_token: 'test' });
    const body = JSON.parse(opts.body), dims = (body.dimensions || []).map((d) => d.name).join(',');
    if (dims.startsWith('dateHour')) hourly.push({ dims, range: body.dateRanges, orderBys: body.orderBys });
    if (dims === 'date,sessionDefaultChannelGroup') return response({ rows: [], metadata: { timeZone: 'America/Bogota' } });
    const utm = (d, s, m, c, page, n) => row([d, s, m, c, '(not set)', page, 'Bogota'], [n, 0, 0, 60, 30]);
    if (dims === 'date,sessionManualSource,sessionManualMedium,sessionManualCampaignName,sessionManualAdContent,landingPagePlusQueryString,city,countryId') {
      return response({ rowCount: 6, rows: [
        utm('20261214', '(direct)', '(none)', '(not set)', '/start', 2),
        utm('20261213', '(direct)', '(none)', '(not set)', '/fr/start', 4), // the team, launch day before 6:00 pm
        utm('20261213', 'google', 'cpc', 'from-rocket-search-en', '/rocket', 7),
        utm('20261213', '(direct)', '(none)', '(not set)', '/es/start', 3), // LATAM's page: kept
        utm('20261213', 'instagram', 'social', 'launch_organic_glb_202612', '/latam', 1), // a Global campaign on another page
        utm('20261212', '(direct)', '(none)', '(not set)', '/start', 5),
      ] });
    }
    if (dims === 'dateHour,sessionManualSource,sessionManualMedium,sessionManualCampaignName,sessionManualAdContent,landingPagePlusQueryString,city,countryId') {
      return response({ rowCount: 3, rows: [
        utm('2026121317', '(direct)', '(none)', '(not set)', '/start', 9), // 5 pm: the team
        utm('2026121319', '(direct)', '(none)', '(not set)', '/de/start', 6),
        utm('2026121320', 'google', 'cpc', 'from-rocket-search-en', '/rocket', 50), // not Global: the daily row has it
      ] });
    }
    if (dims === 'date,sessionManualSource,sessionManualMedium,sessionManualCampaignName,countryId,landingPage,city') {
      return response({ rowCount: 2, rows: [row(['20261213', '(direct)', '(none)', '(not set)', 'US', '/start'], [4]), row(['20261213', '(direct)', '(none)', '(not set)', 'CO', '/es/start'], [3])] });
    }
    if (dims === 'dateHour,sessionManualSource,sessionManualMedium,sessionManualCampaignName,countryId,landingPage,city') {
      return response({ rowCount: 2, rows: [row(['2026121319', '(direct)', '(none)', '(not set)', 'DE', '/de/start'], [6]), row(['2026121310', '(direct)', '(none)', '(not set)', 'US', '/start'], [9])] });
    }
    if (dims === 'date,eventName,sessionSource,landingPage,sessionCampaignName') {
      return response({ rowCount: 2, rows: [row(['20261213', 'auth_email_sent', '(direct)', '/start', '(not set)'], [1, 1]), row(['20261213', 'auth_email_sent', 'an', '/es/start', 'launch_meta_co_202612'], [4, 4])] });
    }
    if (dims === 'dateHour,eventName,sessionSource,landingPage,sessionCampaignName') {
      return response({ rowCount: 1, rows: [row(['2026121321', 'auth_email_sent', '(direct)', '/fr/start', '(not set)'], [2, 2])] });
    }
    if (dims === 'date,sessionSource,sessionMedium,sessionCampaignName') {
      return response({ rows: [row(['20261213', 'google', 'cpc', 'launch_search_de_202612'], [1]), row(['20261213', 'an', 'paid_social', 'launch_meta_co_202612'], [5])] });
    }
    if (dims === 'dateHour,sessionSource,sessionMedium,sessionCampaignName') {
      return response({ rows: [row(['2026121319', 'google', 'cpc', 'launch_search_de_202612'], [2]), row(['2026121308', 'google', 'cpc', 'launch_search_de_202612'], [3])] });
    }
    return response({ rows: [] });
  });
  const load = await connectors.ga4();

  const utmRows = load.snapshots.filter((s) => /^utm_attribution(_\d+)?$/.test(s.key)).flatMap((s) => s.rows);
  // Newest day first, then by sessions (2026-12-14: rows are added up by day, UTM and entry page).
  assert.deepEqual(utmRows.map((r) => `${r.date} ${r.landing_page} ${r.sessions}`), [
    '2026-12-14 /start 2', '2026-12-13 /rocket 7', '2026-12-13 /de/start 6', '2026-12-13 /es/start 3',
  ]);
  assert.ok(utmRows.every((r) => !('global' in r)), 'no helper field is stored');
  assert.equal(utmRows.find((r) => r.landing_page === '/de/start').duration_seconds, 360);

  const geo = Object.fromEntries(load.metrics.filter((r) => r.metric === 'ga_campaign_geo_sessions').map((r) => [r.dim_value, r.value]));
  assert.deepEqual(geo, { 'latam|Colombia': 3, 'global|Germany': 6 });

  const steps = load.snapshots.filter((s) => /^inapp_signup(_\d+)?$/.test(s.key)).flatMap((s) => s.rows);
  assert.deepEqual(steps.map((r) => `${r.landing} ${r.users}`).sort(), ['/es/start 4', '/fr/start 2']);

  const starts = Object.fromEntries(load.metrics.filter((r) => r.metric === 'ga_signup_start_users').map((r) => [`${r.date} ${r.dim_value}`, r.value]));
  assert.deepEqual(starts, { '2026-12-13 google|cpc|launch_search_de_202612': 2, '2026-12-13 an|paid_social|launch_meta_co_202612': 5 });

  // The hourly reports ask for the cut day only, with no order on the dropped date dimension.
  assert.ok(hourly.length >= 4);
  assert.ok(hourly.every((h) => h.range[0].startDate === '2026-12-13' && h.range[0].endDate === '2026-12-13' && h.orderBys === undefined));
});
