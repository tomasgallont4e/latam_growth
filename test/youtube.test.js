'use strict';
// YouTube channel connector (lib/youtube.js, source youtube), added 2026-12-20: token refresh, daily analytics,
// per-video table with titles, and thumbnail impressions and CTR from the Reporting API reach job.
const test = require('node:test');
const assert = require('node:assert/strict');
const { youtube, parseReachCsv } = require('../lib/youtube');

const ENV = { YOUTUBE_CLIENT_ID: 'cid', YOUTUBE_CLIENT_SECRET: 'csecret', YOUTUBE_REFRESH_TOKEN: 'rtok', LAUNCH_DATE: '2026-12-01' };
const ok = (data) => ({ ok: true, status: 200, text: async () => (typeof data === 'string' ? data : JSON.stringify(data)) });
const fail = (status) => ({ ok: false, status, text: async () => '{"error":"x"}' });
const CSV = [
  'date,channel_id,video_id,live_or_on_demand,subscribed_status,country_code,video_thumbnail_impressions,video_thumbnail_impressions_ctr',
  '20261218,UC1,v1,on_demand,subscribed,CO,100,0.05',
  '20261218,UC1,v1,on_demand,unsubscribed,MX,300,0.02',
  '20261218,UC1,v2,on_demand,unsubscribed,CO,50,0.1',
].join('\n');

function fake(calls, opts = {}) {
  return async (url, init = {}) => {
    const u = new URL(String(url));
    calls.push(u.host + u.pathname);
    if (u.host === 'oauth2.googleapis.com') return ok({ access_token: 'at' });
    if (u.pathname === '/youtube/v3/channels') return ok({ items: opts.noChannel ? [] : [{ id: 'UC1', snippet: { title: 'Think4ever Latam' }, statistics: { subscriberCount: '7' } }] });
    if (u.pathname === '/youtube/v3/videos') return ok({ items: [{ id: 'v1', snippet: { title: 'Video uno', publishedAt: '2026-12-10T00:00:00Z' }, contentDetails: { duration: 'PT30S' } }, { id: 'v2', snippet: { title: 'Video dos', publishedAt: '2026-12-11T00:00:00Z' }, contentDetails: { duration: 'PT5M' } }] });
    if (u.host === 'youtubeanalytics.googleapis.com') {
      if (u.searchParams.get('dimensions') === 'day') return ok({ columnHeaders: ['day', 'views', 'estimatedMinutesWatched', 'averageViewPercentage', 'subscribersGained', 'subscribersLost', 'likes', 'comments', 'shares'].map((name) => ({ name })), rows: [['2026-12-18', 12, 3, 40.5, 1, 0, 2, 0, 0], ['2026-12-19', 0, 0, 0, 0, 0, 0, 0, 0]] });
      return ok({ columnHeaders: ['video', 'views', 'estimatedMinutesWatched', 'averageViewDuration', 'averageViewPercentage', 'likes', 'comments', 'shares'].map((name) => ({ name })), rows: [['v1', 10, 2, 12, 45, 2, 0, 0], ['v2', 2, 1, 30, 20, 0, 0, 0]] });
    }
    if (u.host === 'youtubereporting.googleapis.com') {
      if (opts.reportingDown) return fail(403);
      if (u.pathname === '/v1/jobs') return ok({ jobs: opts.noJob ? [] : [{ id: 'job1', reportTypeId: 'channel_reach_basic_a1' }] });
      if (u.pathname === '/v1/jobs/job1/reports') {
        if (opts.reports) return ok(opts.reports(u));
        return ok({ reports: opts.noReports ? [] : [{ startTime: '2026-12-18T08:00:00Z', downloadUrl: 'https://youtubereporting.googleapis.com/v1/media/r1' }] });
      }
      if (u.pathname === '/v1/media/r1') return ok(CSV);
      if (u.pathname === '/v1/media/bad') return fail(500);
      if (u.pathname === '/v1/media/redo') return ok(CSV.replace('300,0.02', '900,0.02'));
    }
    throw new Error(`unexpected ${url}`);
  };
}

const run = (opts) => { const calls = []; return youtube({ env: ENV, fetchFn: fake(calls, opts), now: () => '2026-12-20' }).then((r) => ({ r, calls })); };
const metric = (r, name, date) => r.metrics.find((m) => m.metric === name && (!date || m.date === date));

test('reach CSV: impressions add up and clicks are impressions times CTR, per video and day', () => {
  const rows = parseReachCsv(CSV);
  const v1 = rows.find((x) => x.video === 'v1');
  assert.equal(v1.date, '2026-12-18');
  assert.equal(v1.impressions, 400);
  assert.equal(Math.round(v1.clicks * 100) / 100, 11);
  assert.deepEqual(parseReachCsv(''), []);
});

test('channel, daily analytics, per-video table and reach', async () => {
  const { r } = await run();
  assert.equal(r.source, 'youtube');
  assert.deepEqual(r.owns, { metrics: ['yt_'], snapshots: ['videos', 'reach_coverage'] });
  assert.equal(metric(r, 'subscribers').value, 7);
  assert.equal(metric(r, 'yt_views', '2026-12-18').value, 12);
  assert.equal(metric(r, 'yt_avg_view_pct', '2026-12-18').value, 40.5);
  assert.equal(metric(r, 'yt_views', '2026-12-19').value, 0, 'a day with zero views is still a day');
  assert.equal(metric(r, 'yt_likes', '2026-12-19'), undefined, 'zero engagement is not stored');
  assert.equal(metric(r, 'yt_impressions', '2026-12-18').value, 450);
  assert.equal(metric(r, 'yt_impression_clicks', '2026-12-18').value, 16);
  const videos = r.snapshots.find((s) => s.key === 'videos').rows;
  const v1 = videos.find((v) => v.video_id === 'v1');
  assert.equal(v1.title, 'Video uno');
  assert.equal(v1.avg_view_pct, 45);
  assert.equal(v1.impressions, 400);
  assert.equal(Math.round(v1.ctr * 1000) / 1000, 0.028);
  assert.equal(r.snapshots.find((s) => s.key === 'reach_coverage').rows[0].available, true);
});

test('reach not ready yet or not reachable: the rest still loads and coverage says why', async () => {
  for (const opts of [{ noJob: true }, { noReports: true }, { reportingDown: true }]) {
    const { r } = await run(opts);
    assert.ok(metric(r, 'yt_views', '2026-12-18'));
    assert.equal(metric(r, 'yt_impressions'), undefined);
    const cov = r.snapshots.find((s) => s.key === 'reach_coverage').rows[0];
    assert.equal(cov.available, false);
    assert.ok(cov.reason);
    assert.equal(r.snapshots.find((s) => s.key === 'videos').rows.find((v) => v.video_id === 'v1').ctr, null);
  }
});

test('a token without a channel or for another channel fails the sync instead of loading nothing', async () => {
  await assert.rejects(run({ noChannel: true }), /no YouTube channel/);
  await assert.rejects(youtube({ env: { ...ENV, YOUTUBE_BRAND_CHANNEL_ID: 'UC2' }, fetchFn: fake([]), now: () => '2026-12-20' }), /not YOUTUBE_BRAND_CHANNEL_ID/);
});

test('the connector is registered and needs the three OAuth variables', () => {
  const { connectors, REQUIRED } = require('../lib/connectors');
  assert.equal(typeof connectors.youtube, 'function');
  assert.deepEqual(REQUIRED.youtube, ['YOUTUBE_CLIENT_ID', 'YOUTUBE_CLIENT_SECRET', 'YOUTUBE_REFRESH_TOKEN']);
});

const R1 = { startTime: '2026-12-18T08:00:00Z', createTime: '2026-12-20T01:00:00Z', downloadUrl: 'https://youtubereporting.googleapis.com/v1/media/r1' };

test('a report that fails to download drops all reach, not just its days', async () => {
  const { r } = await run({ reports: () => ({ reports: [R1, { startTime: '2026-12-17T08:00:00Z', downloadUrl: 'https://youtubereporting.googleapis.com/v1/media/bad' }] }) });
  assert.equal(metric(r, 'yt_impressions'), undefined);
  assert.equal(r.snapshots.find((s) => s.key === 'videos').rows.find((v) => v.video_id === 'v1').impressions, null);
  assert.equal(r.snapshots.find((s) => s.key === 'reach_coverage').rows[0].available, false);
});

test('a day Google rewrote keeps the report created last, whatever the list order', async () => {
  const redo = { ...R1, createTime: '2026-12-21T01:00:00Z', downloadUrl: 'https://youtubereporting.googleapis.com/v1/media/redo' };
  for (const list of [[R1, redo], [redo, R1]]) {
    const { r } = await run({ reports: () => ({ reports: list }) });
    assert.equal(metric(r, 'yt_impressions', '2026-12-18').value, 1050);
  }
});

test('every page of the report list is read', async () => {
  const pages = [];
  const { r } = await run({ reports: (u) => { pages.push(u.searchParams.get('pageToken')); return u.searchParams.get('pageToken') ? { reports: [R1] } : { reports: [], nextPageToken: 'p2' }; } });
  assert.deepEqual(pages, [null, 'p2']);
  assert.equal(metric(r, 'yt_impressions', '2026-12-18').value, 450);
});
