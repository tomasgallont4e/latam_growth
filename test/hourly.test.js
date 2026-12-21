'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const H = require('../lib/hourly');

const fx = { convertSpendToUsd: async ({ metrics, currency }) => ({ metrics: metrics.map((m) => ({ ...m, value: currency === 'COP' ? m.value / 4000 : m.value })) }) };
const arr = (pairs) => { const a = Array(24).fill(0); for (const [h, v] of pairs) a[h] = v; return a; };

test('hourly: window, day shift and time zones', () => {
  assert.deepEqual(H.windowOf('2026-12-16'), { from: '2026-12-10', to: '2026-12-16' });
  assert.equal(H.shiftDay('2026-03-01', -1), '2026-02-28');
  assert.equal(H.offsetMinutes('America/Bogota', Date.UTC(2026, 11, 16)), -300);
  assert.equal(new Date(H.localToUtc('2026-12-16', 9, 'America/Bogota')).toISOString(), '2026-12-16T14:00:00.000Z');
  assert.equal(new Date(H.localToUtc('2026-12-16', 9, 'America/Toronto')).toISOString(), '2026-12-16T14:00:00.000Z');
  assert.equal(new Date(H.localToUtc('2026-07-16', 9, 'America/Toronto')).toISOString(), '2026-07-16T13:00:00.000Z', 'summer time');
  assert.equal(new Date(H.localToUtc('2026-12-16', 9, 'Not/AZone')).toISOString(), '2026-12-16T14:00:00.000Z', 'unknown zone read as Bogota');
  assert.equal(H.bogotaDay(Date.UTC(2026, 11, 17, 3)), '2026-12-16', '10 pm Bogota is still the 16th');
});

test('hourly: pack folds rows into 24-hour arrays and drops bad hours', () => {
  const s = H.pack({ fields: ['spend', 'clicks'], from: '2026-12-10', to: '2026-12-16', time_zone: 'America/Toronto', rows: [
    { date: '2026-12-15', hour: 9, campaign: 'a', spend: 1.004, clicks: 2 },
    { date: '2026-12-15', hour: 9, campaign: 'a', spend: 2, clicks: 1 },
    { date: '2026-12-15', hour: 10, campaign: 'a', time_zone: 'America/Bogota', spend: 5 },
    { date: '2026-12-15', hour: 24, campaign: 'a', spend: 9 },
    { date: 'x', hour: 1, campaign: 'a', spend: 9 },
  ] });
  assert.equal(s.key, H.KEY);
  assert.equal(s.rows[0].available, true);
  assert.equal(s.rows[0].rows, 2, 'one row per day, campaign and zone');
  const toronto = s.rows.slice(1).find((r) => !r.time_zone);
  assert.equal(toronto.spend[9], 3);
  assert.equal(toronto.clicks[9], 3);
  assert.equal(s.rows.slice(1).find((r) => r.time_zone === 'America/Bogota').spend[10], 5);
});

test('hourly: keepStored re-sends the last good table marked stale', () => {
  assert.equal(H.keepStored([], 'meta', 'x'), null);
  const good = { source: 'meta', key: H.KEY, from: 'a', to: 'b', pulled_at: '2026-12-16T10:00:00Z', rows: [{ available: true, fields: ['spend'] }, { date: '2026-12-15', campaign: 'c', spend: arr([]) }] };
  const k = H.keepStored([good], 'meta', 'HTTP 500');
  assert.equal(k.rows[0].stale, true);
  assert.equal(k.rows[0].last_good_pulled_at, '2026-12-16T10:00:00Z');
  assert.equal(k.rows[0].stale_reason, 'HTTP 500');
  assert.equal(k.rows.length, 2);
});

test('hourly: readers map Google, Meta and GA4 rows', async () => {
  const g = await H.google({ gaql: async () => [{ segments: { date: '2026-12-15', hour: 9 }, campaign: { name: 'from-lovable-search-en' }, metrics: { costMicros: 8000000000, clicks: '3', impressions: '40' } }, { segments: { date: '2026-12-15', hour: 10 }, campaign: { name: 'x' }, metrics: {} }],
    from: '2026-12-10', to: '2026-12-16', currency: 'COP', fx });
  assert.deepEqual(g, [{ date: '2026-12-15', hour: 9, campaign: 'from-lovable-search-en', spend: 2, clicks: 3, impressions: 40 }]);
  const calls = [];
  const http = async (url) => {
    calls.push(url);
    if (/\/act_1\?/.test(url)) return { currency: 'USD', timezone_name: 'America/Bogota' };
    if (/\/act_2/.test(url)) throw new Error('bad access_token=abc');
    return { data: [{ date_start: '2026-12-15', hourly_stats_aggregated_by_advertiser_time_zone: '09:00:00 - 09:59:59', campaign_name: 'launch_meta_mx_202612', spend: '4.5', inline_link_clicks: '7', impressions: '100' },
      { date_start: '2026-12-15', hourly_stats_aggregated_by_advertiser_time_zone: '09:00:00 - 09:59:59', campaign_name: 'someone else', spend: '9' }] };
  };
  const m = await H.meta({ base: 'https://graph', token: 't', ids: ['1', '2'], keep: (id, c) => c !== 'someone else', from: '2026-12-10', to: '2026-12-16', http, fx, clean: (t) => String(t).replace(/access_token=\S+/, 'access_token=***') });
  assert.equal(m.rows.length, 1);
  assert.deepEqual(m.rows[0], { date: '2026-12-15', hour: 9, campaign: 'launch_meta_mx_202612', time_zone: 'America/Bogota', spend: 4.5, clicks: 7, impressions: 100 });
  assert.equal(m.errors.length, 1);
  assert.ok(!m.errors[0].includes('abc'), 'the token is hidden');
  await assert.rejects(H.meta({ base: 'b', token: 't', ids: ['2'], keep: () => true, from: 'a', to: 'b', http, fx }), /act_2/);
  let page = 0;
  const run = async () => (++page === 1 ? { rowCount: 2, metadata: { timeZone: 'America/Bogota' }, rows: [{ dimensionValues: [{ value: '2026121509' }, { value: 'launch_meta_mx_202612' }], metricValues: [{ value: '12' }] }] }
    : { rowCount: 2, rows: [{ dimensionValues: [{ value: '2026121510' }, { value: '(not set)' }], metricValues: [{ value: '3' }] }] });
  const ga = await H.ga4({ run, from: '2026-12-10', to: '2026-12-16' });
  assert.equal(ga.rows.length, 2);
  assert.deepEqual(ga.rows[0], { date: '2026-12-15', hour: 9, campaign: 'launch_meta_mx_202612', sessions: 12 });
  assert.match(H.posthogSql({ launch: '2026-10-01', from: 'a', to: 'b', accountType: 'x', firstTouchUtm: (f) => f, notTestUtm: '1' }), /LIMIT \d+/);
  assert.deepEqual(H.posthogRows([['2026-12-15', 9, 'c', '2']]), [{ date: '2026-12-15', hour: 9, campaign: 'c', accounts: 2 }]);
});

test('hourly: view puts every source on the Bogota clock and finds the moments', () => {
  const now = Date.UTC(2026, 11, 17, 1, 30); // Dec 16, 8:30 pm Bogota
  const ads = { source: 'google_ads', key: H.KEY, pulled_at: new Date(now).toISOString(), rows: [{ available: true, time_zone: 'America/Toronto', fields: ['spend', 'clicks', 'impressions'] },
    { date: '2026-12-16', campaign: 'Search Lovable', spend: arr([[9, 2], [10, 2], [11, 2], [12, 2]]), clicks: arr([[9, 4], [10, 4], [11, 4], [12, 4]]), impressions: arr([]) }] };
  const ga = { source: 'ga4', key: H.KEY, pulled_at: new Date(now).toISOString(), rows: [{ available: true, time_zone: 'America/Bogota', fields: ['sessions'] },
    { date: '2026-12-16', campaign: 'from-lovable-search-en', sessions: arr([[8, 3]]) },
    { date: '2026-12-16', campaign: '(not set)', sessions: arr([[19, 1]]) }] };
  const ph = { source: 'posthog', key: H.KEY, pulled_at: new Date(now).toISOString(), rows: [{ available: true, time_zone: 'America/Bogota', fields: ['accounts'] },
    { date: '2026-12-16', campaign: 'from-lovable-search-en', accounts: arr([[9, 1]]) }] };
  const links = [{ platform: 'google_ads', campaign: 'Search Lovable', utm_campaign: 'from-lovable-search-en' }];
  const v = H.view({ snapshots: [ads, ga, ph], links, nowMs: now });
  assert.equal(v.from, '2026-12-10');
  assert.equal(v.to, '2026-12-16');
  assert.equal(v.labels.length, 168);
  assert.equal(v.labels[0], '2026-12-10 00:00');
  assert.equal(v.sources.ga4.available, true);
  assert.equal(v.sources.meta.available, false);
  const c = v.campaigns.find((x) => x.key === 'from-lovable-search-en');
  assert.ok(c, 'the ad campaign sits under the utm_campaign of its link');
  const slot = 6 * 24 + 9; // Dec 16 09:00 Toronto = 09:00 Bogota (both UTC-5 in December)
  assert.equal(c.spend[slot], 2);
  assert.equal(c.sessions[slot - 1], 3);
  assert.equal(c.accounts[slot], 1);
  assert.equal(c.totals.spend, 8);
  const kinds = c.moments.map((m) => m.kind);
  assert.ok(kinds.includes('started'));
  assert.ok(kinds.includes('stopped'));
  const lost = c.moments.find((m) => m.kind === 'lost');
  assert.equal(lost.hours, 4, 'four hours of clicks with no visits');
  assert.equal(lost.slot, slot);
  assert.equal(v.horizon.ads, 6 * 24 + 19, 'the hour in progress is not read yet');
  assert.equal(v.horizon.ga4, 6 * 24 + 19);
  // GA4 runs hours late: its hours read stop at the last hour with any visit.
  const late = H.view({ snapshots: [ads, { ...ga, rows: ga.rows.slice(0, 2) }, ph], links, nowMs: now });
  assert.equal(late.horizon.ga4, 6 * 24 + 8);
  assert.equal(late.horizon.ga4_read, 6 * 24 + 19);
  assert.equal(late.campaigns.find((x) => x.key === 'from-lovable-search-en').moments.filter((m) => m.kind === 'lost').length, 0, 'hours GA4 has not processed are not hours without visits');
  const rocketOnly = H.view({ snapshots: [ads, ga, ph], links, nowMs: now, program: 'rocket' });
  assert.equal(rocketOnly.campaigns.length, 0);
});

test('hourly: a lead-form campaign with no visits all week is never "lost"', () => {
  const c = { spend: Array(168).fill(1), clicks: Array(168).fill(5), sessions: Array(168).fill(0) };
  assert.deepEqual(H.moments(c, { ads: 100, ga4: 100 }, String).filter((m) => m.kind === 'lost'), []);
});
