'use strict';
// Impressions and thumbnail CTR from the YouTube Reporting API reach files (lib/youtubeAnalytics.js, added 2026-12-20):
// job found or created, every page read, newest file of a day wins, a failed file drops the whole reach, and the
// rest of the owner numbers load without it.
const test = require('node:test');
const assert = require('node:assert/strict');
const { createAnalytics, parseReachCsv } = require('../lib/youtubeAnalytics');

const ENV = { YOUTUBE_OAUTH_CLIENT_ID: 'id.apps.googleusercontent.com', YOUTUBE_OAUTH_CLIENT_SECRET: 'GOCSPX-secret', YOUTUBE_OAUTH_REFRESH_TOKEN: '1//refresh', YOUTUBE_CHANNEL_ID: 'UC1' };
const HEAD = 'date,channel_id,video_id,live_or_on_demand,subscribed_status,country_code,video_thumbnail_impressions,video_thumbnail_impressions_ctr';
const CSV = [HEAD, '20261218,UC1,v1,on_demand,subscribed,CO,100,0.05', '20261218,UC1,v1,on_demand,unsubscribed,MX,300,0.02', '20261218,UC1,v2,on_demand,unsubscribed,CO,50,0.1'].join('\n');
const ok = (data) => ({ ok: true, status: 200, text: async () => (typeof data === 'string' ? data : JSON.stringify(data)) });
const bad = (status) => ({ ok: false, status, text: async () => '{"error":{"message":"x"}}' });
const file = (id, day, created, url) => ({ id, startTime: `${day}T08:00:00Z`, createTime: created, downloadUrl: `https://youtubereporting.googleapis.com/v1/media/${url || id}` });

function fake(opts = {}) {
  const calls = [];
  const fn = async (url, init = {}) => {
    const u = new URL(String(url));
    calls.push(`${init.method || 'GET'} ${u.pathname}`);
    if (u.host === 'oauth2.googleapis.com') return ok({ access_token: 'ya29.token', expires_in: 3600 });
    if (u.host === 'youtubeanalytics.googleapis.com') {
      const dim = u.searchParams.get('dimensions');
      if (dim === 'video') return ok({ columnHeaders: [{ name: 'video' }, { name: 'views' }], rows: [['v1', 10]] });
      if (dim === 'day') return ok({ columnHeaders: [{ name: 'day' }, { name: 'views' }], rows: [['2026-12-18', 10]] });
      if (dim) return ok({ columnHeaders: [], rows: [] });
      return ok({ columnHeaders: [{ name: 'views' }], rows: [[10]] });
    }
    if (u.host === 'youtubereporting.googleapis.com') {
      if (opts.down) return bad(403);
      if (u.pathname === '/v1/jobs' && init.method === 'POST') return ok({ id: 'new-job' });
      if (u.pathname === '/v1/jobs') return ok({ jobs: opts.noJob ? [] : [{ id: 'job1', reportTypeId: 'channel_reach_basic_a1' }] });
      if (/\/reports$/.test(u.pathname) && opts.jobsSeen) opts.jobsSeen.push(u.pathname);
      if (/\/reports$/.test(u.pathname) && u.pathname !== '/v1/jobs/gone/reports') return ok(opts.reports ? opts.reports(u) : { reports: opts.noJob ? [] : [file('r1', '2026-12-18', '2026-12-20T01:00:00Z')] });
      if (u.pathname === '/v1/media/r1') return ok(CSV);
      if (u.pathname === '/v1/media/redo') return ok(CSV.replace('300,0.02', '900,0.02'));
      if (u.pathname === '/v1/media/bad') return bad(500);
      if (u.pathname === '/v1/media/nov2') return ok(CSV.split('\n').filter((l) => !l.includes(',v2,')).join('\n'));
      if (u.pathname === '/v1/jobs/gone/reports') return bad(404);
    }
    throw new Error(`unexpected ${url}`);
  };
  return { fn, calls };
}
const read = (opts, env = ENV) => { const f = fake(opts); const a = createAnalytics({ env, fetch: f.fn, logger: { warn() {}, log() {} } }); return a.report('2026-12-01', '2026-12-20').then((d) => ({ d, calls: f.calls })); };

test('reach file: impressions add up and clicks are impressions times CTR', () => {
  const v1 = parseReachCsv(CSV).find((r) => r.video === 'v1');
  assert.equal(v1.date, '2026-12-18');
  assert.equal(v1.impressions, 400);
  assert.equal(Math.round(v1.clicks * 100) / 100, 11);
  assert.deepEqual(parseReachCsv(''), []);
});

test('impressions and CTR for the dates, in total and per video, next to the owner numbers', async () => {
  const { d } = await read();
  assert.equal(d.totals.views, 10);
  assert.equal(d.reach.available, true);
  assert.equal(d.reach.impressions, 450);
  assert.equal(Math.round(d.reach.ctr * 10000) / 10000, Math.round((16 / 450) * 10000) / 10000);
  assert.equal(d.reach.videos.v1.impressions, 400);
  assert.equal(Math.round(d.reach.videos.v1.ctr * 1000) / 1000, 0.028);
  assert.equal(d.reach.last_day, '2026-12-18');
});

test('no job yet: it is created once and the page says the first file takes about two days', async () => {
  const { d, calls } = await read({ noJob: true });
  assert.equal(d.reach.available, false);
  assert.match(d.reach.reason, /just created/);
  assert.equal(calls.filter((c) => c === 'POST /v1/jobs').length, 1);
  assert.equal(d.totals.views, 10, 'the owner numbers still load');
});

test('a set job id is used as is: no job listing, no job created', async () => {
  const { calls } = await read({}, { ...ENV, YOUTUBE_REPORTING_JOB_ID: 'job1' });
  assert.equal(calls.filter((c) => c.endsWith('/v1/jobs')).length, 0);
});

test('a file that fails drops the whole reach instead of a partial total', async () => {
  const { d } = await read({ reports: () => ({ reports: [file('r1', '2026-12-18', 'x'), file('b', '2026-12-17', 'x', 'bad')] }) });
  assert.equal(d.reach.available, false);
  assert.equal(d.reach.impressions, undefined);
  assert.match(d.reach.reason, /did not download/);
});

test('a day YouTube rewrote keeps the newest file, whatever the list order', async () => {
  const old = file('r1', '2026-12-18', '2026-12-20T01:00:00Z'), redo = file('redo', '2026-12-18', '2026-12-21T01:00:00Z');
  for (const list of [[old, redo], [redo, old]]) {
    const { d } = await read({ reports: () => ({ reports: list }) });
    assert.equal(d.reach.impressions, 1050);
  }
});

test('every page of the file list is read', async () => {
  const tokens = [];
  const { d } = await read({ reports: (u) => { tokens.push(u.searchParams.get('pageToken')); return u.searchParams.get('pageToken') ? { reports: [file('r1', '2026-12-18', 'x')] } : { reports: [], nextPageToken: 'p2' }; } });
  assert.deepEqual(tokens, [null, 'p2']);
  assert.equal(d.reach.impressions, 450);
});

test('Reporting API refused: the reach says why, without the token, and the rest loads', async () => {
  const { d } = await read({ down: true });
  assert.equal(d.reach.available, false);
  assert.ok(d.reach.reason);
  assert.doesNotMatch(d.reach.reason, /ya29|1\/\/refresh|GOCSPX/);
  assert.equal(d.totals.views, 10);
});

test('a rewritten day counts only the newest file: a video it dropped is gone, and the old file is not downloaded', async () => {
  const old = file('r1', '2026-12-18', '2026-12-20T01:00:00Z'), redo = file('nov2', '2026-12-18', '2026-12-21T01:00:00Z');
  const { d, calls } = await read({ reports: () => ({ reports: [old, redo] }) });
  assert.equal(d.reach.videos.v2, undefined);
  assert.equal(d.reach.impressions, 400);
  assert.equal(d.reach.files, 1);
  assert.equal(calls.filter((c) => c.endsWith('/media/r1')).length, 0);
});

test('two page loads at once create one job, not two', async () => {
  const f = fake({ noJob: true });
  const a = createAnalytics({ env: ENV, fetch: f.fn, logger: { warn() {}, log() {} } });
  await Promise.all([a.report('2026-12-01', '2026-12-20'), a.report('2026-12-02', '2026-12-20')]);
  assert.equal(f.calls.filter((c) => c === 'POST /v1/jobs').length, 1);
});

test('a job id from the variable that cannot be read is named in the reason', async () => {
  const { d } = await read({}, { ...ENV, YOUTUBE_REPORTING_JOB_ID: 'gone' });
  assert.equal(d.reach.available, false);
  assert.match(d.reach.reason, /YOUTUBE_REPORTING_JOB_ID gone/);
});

test('more pages than the limit fail the reach instead of a partial total', async () => {
  const { d } = await read({ reports: () => ({ reports: [file('r1', '2026-12-18', 'x')], nextPageToken: 'again' }) });
  assert.equal(d.reach.available, false);
  assert.match(d.reach.reason, /more than/);
});

test('a file outside the Reporting API host is not downloaded with the token', async () => {
  const { d, calls } = await read({ reports: () => ({ reports: [{ id: 'x', startTime: '2026-12-18T08:00:00Z', downloadUrl: 'https://evil.example.com/f' }] }) });
  assert.equal(d.reach.available, false);
  assert.ok(!calls.some((c) => c.includes('/f')));
});
