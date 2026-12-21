'use strict';
// YouTube Analytics (asked 2026-12-20, after the public YouTube page went live): the numbers YouTube keeps private to the
// channel owner. Watch time, average view duration and % watched, subscribers gained and lost, shares, traffic sources,
// countries and devices, for the channel and per video, read from the YouTube Analytics API v2 with the owner's
// OAuth refresh token:
//   YOUTUBE_OAUTH_CLIENT_ID, YOUTUBE_OAUTH_CLIENT_SECRET (secret), YOUTUBE_OAUTH_REFRESH_TOKEN (secret), YOUTUBE_CHANNEL_ID.
// Every report names the channel (ids=channel==YOUTUBE_CHANNEL_ID), so a token of another channel fails instead of
// showing the wrong channel. YouTube days are Pacific-time days and the data runs about two days behind.
// Impressions and thumbnail click-through rate are not in this API: they come from the Reporting API's daily files
// (job of type channel_reach_basic_a1, optional YOUTUBE_REPORTING_JOB_ID; without it the job is found by type and
// created when missing, added 2026-12-20). Google writes one file per day, about two days late; the first one arrives
// about two days after the job is created. Nothing secret is logged or returned: errors are scrubbed of the secret, refresh and access tokens.
const TOKEN_URL = 'https://oauth2.googleapis.com/token';
const INFO_URL = 'https://oauth2.googleapis.com/tokeninfo';
const REPORTS = 'https://youtubeanalytics.googleapis.com/v2/reports';
const DATA = 'https://www.googleapis.com/youtube/v3';
const REPORTING = 'https://youtubereporting.googleapis.com/v1';
const REACH_TYPE = 'channel_reach_basic_a1';
const MAX_PAGES = 20;
const NEED = ['YOUTUBE_OAUTH_CLIENT_ID', 'YOUTUBE_OAUTH_CLIENT_SECRET', 'YOUTUBE_OAUTH_REFRESH_TOKEN', 'YOUTUBE_CHANNEL_ID'];
const TTL = 60 * 60e3;
const VIDEO_METRICS = 'views,estimatedMinutesWatched,averageViewDuration,averageViewPercentage,subscribersGained,subscribersLost,likes,comments,shares';

function fail(status, message) {
  const e = new Error(message);
  e.status = status;
  return e;
}
const num = (v) => (v == null || v === '' || !Number.isFinite(Number(v)) ? null : Number(v));
const dayOf = (ms) => new Date(ms).toISOString().slice(0, 10);
const addDay = (d, n) => dayOf(Date.parse(`${d}T12:00:00Z`) + n * 864e5);
const shortScope = (s) => String(s).replace('https://www.googleapis.com/auth/', '');

// Report rows as objects keyed by column name.
const rowsOf = (j) => {
  const cols = ((j && j.columnHeaders) || []).map((c) => c.name);
  return ((j && j.rows) || []).map((r) => Object.fromEntries(cols.map((c, i) => [c, r[i]])));
};
// Reach file of the Reporting API: date (YYYYMMDD), video_id, ..., video_thumbnail_impressions,
// video_thumbnail_impressions_ctr. Impressions and clicks (impressions x ctr, so they add up) per video and day.
function parseReachCsv(text) {
  const lines = String(text || '').trim().split(/\r?\n/).filter(Boolean);
  if (lines.length < 2) return [];
  const head = lines[0].split(',');
  const iDate = head.indexOf('date'), iVideo = head.indexOf('video_id');
  const iImp = head.indexOf('video_thumbnail_impressions'), iCtr = head.indexOf('video_thumbnail_impressions_ctr');
  if (iDate < 0 || iImp < 0) return [];
  const byKey = new Map();
  for (const line of lines.slice(1)) {
    const c = line.split(',');
    const raw = c[iDate];
    const date = /^\d{8}$/.test(raw) ? `${raw.slice(0, 4)}-${raw.slice(4, 6)}-${raw.slice(6, 8)}` : raw;
    const video = iVideo >= 0 ? c[iVideo] : '';
    const imp = Number(c[iImp]) || 0, ctr = iCtr >= 0 ? Number(c[iCtr]) || 0 : 0;
    const k = `${date}|${video}`;
    const cur = byKey.get(k) || { date, video, impressions: 0, clicks: 0 };
    cur.impressions += imp; cur.clicks += imp * ctr;
    byKey.set(k, cur);
  }
  return [...byKey.values()];
}
const stats = (r) => ({
  views: num(r.views), minutes: num(r.estimatedMinutesWatched), avg_duration: num(r.averageViewDuration),
  avg_pct: num(r.averageViewPercentage), subs_gained: num(r.subscribersGained), subs_lost: num(r.subscribersLost),
  likes: num(r.likes), comments: num(r.comments), shares: num(r.shares),
});

function createAnalytics(opts = {}) {
  const env = opts.env || process.env;
  const fetchImpl = opts.fetch || ((...a) => fetch(...a));
  const nowMs = opts.now || (() => Date.now());
  // Values pasted with their JSON quotes or spaces still work (2026-12-20: the first save was refused as an invalid secret).
  const v = (k) => String(env[k] || '').trim().replace(/^["']+|["',]+$/g, '').trim();
  const missing = () => NEED.filter((k) => !v(k));
  const configured = () => !missing().length;
  const channelId = () => v('YOUTUBE_CHANNEL_ID');
  // The values the exchange sends (2026-12-20, after Google refused the saved secret twice): a whole pasted client JSON
  // in any of the three fields is read for its client_id / client_secret / refresh_token, and a secret and refresh token
  // saved in each other's field are swapped back.
  function creds() {
    let id = v('YOUTUBE_OAUTH_CLIENT_ID'), secret = v('YOUTUBE_OAUTH_CLIENT_SECRET'), refresh = v('YOUTUBE_OAUTH_REFRESH_TOKEN');
    for (const k of ['YOUTUBE_OAUTH_CLIENT_SECRET', 'YOUTUBE_OAUTH_CLIENT_ID', 'YOUTUBE_OAUTH_REFRESH_TOKEN']) {
      const raw = String(env[k] || '').trim();
      if (!raw.startsWith('{')) continue;
      let o; try { o = JSON.parse(raw); } catch { continue; }
      const c = (o && (o.installed || o.web)) || o || {};
      if (k === 'YOUTUBE_OAUTH_CLIENT_SECRET') secret = String(c.client_secret || o.client_secret || '').trim();
      if (k === 'YOUTUBE_OAUTH_CLIENT_ID') id = String(c.client_id || o.client_id || '').trim();
      if (k === 'YOUTUBE_OAUTH_REFRESH_TOKEN') refresh = String(o.refresh_token || c.refresh_token || '').trim();
    }
    if (secret.startsWith('1//') && refresh.startsWith('GOCSPX-')) [secret, refresh] = [refresh, secret];
    return { id, secret, refresh };
  }
  // What the saved values look like, never the values: said when Google refuses the client.
  function shape() {
    const { id, secret, refresh } = creds();
    const yn = (b) => (b ? 'yes' : 'no');
    const adsId = v('GOOGLE_ADS_CLIENT_ID');
    return `Saved values (not shown): client secret starts with GOCSPX- ${yn(secret.startsWith('GOCSPX-'))}, ${secret.length} characters`
      + `${secret === id ? ', same as the client id' : ''}; refresh token starts with 1// ${yn(refresh.startsWith('1//'))}`
      + `, ${refresh.length} characters${refresh.startsWith('ya29.') ? ' (this is an access token, not a refresh token)' : ''}`
      + `; client id ends with .apps.googleusercontent.com ${yn(id.endsWith('.apps.googleusercontent.com'))}`
      + `; same OAuth client as Google Ads ${adsId ? yn(adsId === id) : '(GOOGLE_ADS_CLIENT_ID not set)'}.`;
  }
  let access = null;
  const cache = new Map();
  let state = { checked_at: null, ok: null, error: '', scopes: [], channel: null };

  const scrub = (s) => {
    let t = String(s || '');
    const c = creds();
    for (const k of [v('YOUTUBE_OAUTH_CLIENT_SECRET'), v('YOUTUBE_OAUTH_REFRESH_TOKEN'), c.secret, c.refresh, v('GOOGLE_ADS_CLIENT_SECRET'), access && access.token]) if (k && k.length > 5) t = t.split(k).join('***');
    return t.replace(/(access_token|refresh_token|client_secret)=[^&\s"]+/g, '$1=***').replace(/ya29\.[\w.-]+/g, '***').slice(0, 800);
  };
  const json = async (r) => { const body = await r.text(); try { return body ? JSON.parse(body) : {}; } catch { return { error: { message: `invalid response (${r.status})` } }; } };

  // One exchange at a time: reports that start together share it.
  let pending = null, adsNote = false;
  function token() {
    if (access && access.until > nowMs() + 60e3) return Promise.resolve(access.token);
    if (!pending) pending = exchange().finally(() => { pending = null; });
    return pending;
  }
  async function exchange() {
    const c = creds();
    try { return await exchangeWith(c.secret); }
    catch (e) {
      // The Google Ads secret is tried once when both use the same OAuth client and the saved one is refused.
      const ads = v('GOOGLE_ADS_CLIENT_SECRET');
      if (!/invalid_client/.test(e.message) || !ads || ads === c.secret || v('GOOGLE_ADS_CLIENT_ID') !== c.id) throw e;
      const t = await exchangeWith(ads);
      if (!adsNote) { adsNote = true; (opts.logger || console).warn('youtube analytics: YOUTUBE_OAUTH_CLIENT_SECRET was refused; using GOOGLE_ADS_CLIENT_SECRET, same OAuth client'); }
      return t;
    }
  }
  async function exchangeWith(secret) {
    const c = creds();
    const body = new URLSearchParams({ client_id: c.id, client_secret: secret, refresh_token: c.refresh, grant_type: 'refresh_token' });
    let r;
    try { r = await fetchImpl(TOKEN_URL, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json' }, body: body.toString(), signal: AbortSignal.timeout(15000) }); }
    catch (e) { throw fail(502, `Google sign-in did not answer: ${scrub(e && e.message)}`); }
    const j = await json(r);
    if (!r.ok || !j.access_token) {
      const code = typeof j.error === 'string' ? j.error : `HTTP ${r.status}`;
      const hint = code === 'invalid_grant' ? ' The refresh token was revoked or has expired (an OAuth app left in "Testing" gives tokens that last 7 days). Create a new one. ' + shape()
        : code === 'invalid_client' || code === 'unauthorized_client' ? ` The client id and secret do not match the OAuth client that issued the refresh token. ${shape()}` : '';
      throw fail(502, `Google refused the refresh token: ${scrub(code)}${j.error_description ? ` (${scrub(j.error_description)})` : ''}.${hint}`);
    }
    access = { token: j.access_token, until: nowMs() + (Number(j.expires_in) || 3600) * 1000 };
    return access.token;
  }

  async function call(base, params, init = {}) {
    const t = await token();
    let r;
    const qs = params && Object.keys(params).length ? `?${new URLSearchParams(params)}` : '';
    try { r = await fetchImpl(`${base}${qs}`, { ...init, headers: { Authorization: `Bearer ${t}`, Accept: 'application/json', ...(init.headers || {}) }, signal: AbortSignal.timeout(20000) }); }
    catch (e) { throw fail(502, `YouTube did not answer: ${scrub(e && e.message)}`); }
    const j = await json(r);
    if (!r.ok) {
      const er = j.error || {};
      const reason = ((er.errors || [])[0] || {}).reason || er.status || '';
      const hint = r.status === 403 ? ` The token cannot read channel ${channelId()}: sign in again as the owner and pick the Think4Ever Global channel.` : '';
      throw fail(r.status === 403 ? 403 : 502, `YouTube ${r.status}${reason ? ` ${reason}` : ''}: ${scrub(er.message || '')}.${hint}`);
    }
    return j;
  }

  // Which permissions the token has, which channel it belongs to (when it may read the channel list) and whether it
  // can read this channel's analytics.
  async function check() {
    const at = new Date(nowMs()).toISOString();
    if (!configured()) {
      state = { checked_at: at, ok: false, error: `${missing().join(', ')} not set`, scopes: [], channel: null };
      return state;
    }
    let scopes = [], channel = null;
    try {
      const t = await token();
      try {
        const r = await fetchImpl(`${INFO_URL}?${new URLSearchParams({ access_token: t })}`, { signal: AbortSignal.timeout(10000) });
        const j = await json(r);
        scopes = String(j.scope || '').split(/\s+/).filter(Boolean).map(shortScope);
      } catch { /* the reports below still tell */ }
      if (scopes.length && !scopes.some((s) => s.startsWith('yt-analytics'))) {
        throw fail(403, `The refresh token has no YouTube Analytics permission (it has ${scopes.join(', ')}). Create it again with the scope yt-analytics.readonly.`);
      }
      if (scopes.some((s) => /^youtube(\.readonly|\.force-ssl)?$/.test(s))) {
        const j = await call(`${DATA}/channels`, { part: 'snippet', mine: 'true' });
        const c = (j.items || [])[0];
        if (c) channel = { id: c.id, title: (c.snippet || {}).title || '' };
        if (channel && channel.id !== channelId()) {
          throw fail(403, `The refresh token belongs to the channel "${channel.title}" (${channel.id}), not to ${channelId()}. Sign in again and pick the Think4Ever Global channel.`);
        }
      }
      const today = dayOf(nowMs());
      await call(REPORTS, { ids: `channel==${channelId()}`, startDate: addDay(today, -7), endDate: today, metrics: 'views' });
      state = { checked_at: at, ok: true, error: '', scopes, channel };
    } catch (e) {
      state = { checked_at: at, ok: false, error: scrub(e && e.message), scopes, channel };
    }
    return state;
  }

  // Impressions and thumbnail CTR of a window of days, from the Reporting API reach job. Each file is kept once read
  // (Google does not change a file; a rewritten day comes as a new file). Any file that fails drops the whole reach,
  // so a partial total never reads as the real one.
  const files = new Map(); // report id -> its rows (a file never changes)
  let jobId = '', jobPending = null;
  async function pages(url, params, field) {
    const out = [];
    let pageToken = '';
    for (let i = 0; i < MAX_PAGES; i += 1) {
      const j = await call(url, pageToken ? { ...params, pageToken } : params);
      out.push(...(j[field] || []));
      pageToken = j.nextPageToken;
      if (!pageToken) return out;
    }
    throw fail(502, `YouTube listed more than ${MAX_PAGES} pages of ${field}; not read, so no partial total is shown.`);
  }
  // One lookup at a time, so two page loads never create two jobs.
  function reachJob() {
    if (v('YOUTUBE_REPORTING_JOB_ID')) return Promise.resolve({ id: v('YOUTUBE_REPORTING_JOB_ID'), created: false, fromEnv: true });
    if (jobId) return Promise.resolve({ id: jobId, created: false });
    if (!jobPending) {
      jobPending = (async () => {
        const found = (await pages(`${REPORTING}/jobs`, {}, 'jobs')).find((j) => j.reportTypeId === REACH_TYPE);
        if (found) { jobId = found.id; return { id: jobId, created: false }; }
        const made = await call(`${REPORTING}/jobs`, null, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ reportTypeId: REACH_TYPE, name: 'growth-dashboard-reach' }) });
        jobId = made.id;
        return { id: jobId, created: true };
      })().finally(() => { jobPending = null; });
    }
    return jobPending;
  }
  async function fileRows(rep, t) {
    if (files.has(rep.id)) return files.get(rep.id);
    let host = '';
    try { host = new URL(rep.downloadUrl).host; } catch { /* checked below */ }
    if (host !== 'youtubereporting.googleapis.com') throw fail(502, 'A reach file points outside youtubereporting.googleapis.com; not downloaded.');
    let r;
    try { r = await fetchImpl(rep.downloadUrl, { headers: { Authorization: `Bearer ${t}` }, signal: AbortSignal.timeout(30000) }); }
    catch (e) { throw fail(502, `A reach file did not download: ${scrub(e && e.message)}`); }
    if (!r.ok) throw fail(502, `A reach file did not download (HTTP ${r.status}).`);
    const rows = parseReachCsv(await r.text());
    files.set(rep.id, rows);
    if (files.size > 800) files.delete(files.keys().next().value);
    return rows;
  }
  async function reach(from, to, retried = false) {
    let job = null;
    try {
      job = await reachJob();
      if (!job.id) return { available: false, reason: 'YouTube did not create the reach report job.' };
      const listed = await pages(`${REPORTING}/jobs/${job.id}/reports`, { startTimeAtOrAfter: `${from}T00:00:00Z`, startTimeBefore: `${addDay(to, 1)}T00:00:00Z` }, 'reports');
      // One file per day: when YouTube rewrote a day, only the file created last counts (and is downloaded).
      const byDay = new Map();
      for (const rep of listed) {
        const cur = byDay.get(rep.startTime);
        if (!cur || String(rep.createTime || '') > String(cur.createTime || '')) byDay.set(rep.startTime, rep);
      }
      const reports = [...byDay.values()];
      if (!reports.length) {
        return { available: false, job_id: job.id, reason: job.created ? 'The reach report job was just created: YouTube writes its first daily file in about two days.' : 'YouTube has not written a reach file for these dates yet (each day arrives about two days late).' };
      }
      const t = await token();
      const per = new Array(reports.length);
      let next = 0;
      const worker = async () => { while (next < reports.length) { const i = next; next += 1; per[i] = await fileRows(reports[i], t); } };
      await Promise.all(Array.from({ length: Math.min(4, reports.length) }, worker));
      let impressions = 0, clicks = 0, last = null;
      const videos = {};
      for (const r of per.flat()) {
        if (r.date < from || r.date > to) continue;
        impressions += r.impressions; clicks += r.clicks;
        if (!last || r.date > last) last = r.date;
        const x = videos[r.video] || (videos[r.video] = { impressions: 0, clicks: 0 });
        x.impressions += r.impressions; x.clicks += r.clicks;
      }
      for (const x of Object.values(videos)) { x.ctr = x.impressions ? x.clicks / x.impressions : null; x.clicks = Math.round(x.clicks * 100) / 100; }
      return { available: true, job_id: job.id, files: reports.length, last_day: last, impressions, clicks: Math.round(clicks * 100) / 100, ctr: impressions ? clicks / impressions : null, videos };
    } catch (e) {
      const gone = /YouTube 40[34]/.test(String(e && e.message));
      // A job that no longer exists or belongs to another channel: look it up again once.
      if (gone && job && !job.fromEnv && !retried) { jobId = ''; return reach(from, to, true); }
      const why = scrub(e && e.message);
      return { available: false, reason: gone && job && job.fromEnv ? `YOUTUBE_REPORTING_JOB_ID ${job.id} cannot be read with this token (deleted, or of another channel): ${why}` : why };
    }
  }

  // The owner numbers of a window of days (YouTube's Pacific-time days), kept an hour per window.
  async function report(from, to) {
    if (!configured()) throw fail(409, `YouTube Analytics is not connected: ${missing().join(', ')} not set.`);
    const key = `${from}|${to}`;
    const hit = cache.get(key);
    if (hit && hit.until > nowMs()) return hit.data;
    const base = { ids: `channel==${channelId()}`, startDate: from, endDate: to };
    try {
      const [totals, videos, days, reachData] = await Promise.all([
        call(REPORTS, { ...base, metrics: VIDEO_METRICS }),
        call(REPORTS, { ...base, dimensions: 'video', metrics: VIDEO_METRICS, sort: '-views', maxResults: '200' }),
        call(REPORTS, { ...base, dimensions: 'day', metrics: 'views,estimatedMinutesWatched,averageViewDuration,subscribersGained,subscribersLost,likes,comments,shares', sort: 'day' }),
        reach(from, to),
      ]);
      // Breakdowns are extras: one that YouTube refuses leaves the rest of the page.
      const extra = await Promise.allSettled([
        call(REPORTS, { ...base, dimensions: 'insightTrafficSourceType', metrics: 'views,estimatedMinutesWatched', sort: '-views' }),
        call(REPORTS, { ...base, dimensions: 'country', metrics: 'views,estimatedMinutesWatched', sort: '-views', maxResults: '25' }),
        call(REPORTS, { ...base, dimensions: 'deviceType', metrics: 'views,estimatedMinutesWatched', sort: '-views' }),
      ]);
      const part = (i, dim) => (extra[i].status === 'fulfilled' ? rowsOf(extra[i].value).map((r) => ({ key: String(r[dim]), views: num(r.views), minutes: num(r.estimatedMinutesWatched) })) : null);
      const dayRows = rowsOf(days).map((r) => ({ date: String(r.day), ...stats(r) }));
      const data = {
        from, to, read_at: new Date(nowMs()).toISOString(),
        totals: rowsOf(totals).map(stats)[0] || null,
        videos: Object.fromEntries(rowsOf(videos).map((r) => [String(r.video), stats(r)])),
        days: dayRows,
        last_day: dayRows.filter((d) => d.views).map((d) => d.date).pop() || null,
        sources: part(0, 'insightTrafficSourceType'),
        countries: part(1, 'country'),
        devices: part(2, 'deviceType'),
        reach: reachData,
        failed: ['sources', 'countries', 'devices'].map((n, i) => (extra[i].status === 'rejected' ? `${n}: ${scrub(extra[i].reason && extra[i].reason.message)}` : null)).filter(Boolean),
      };
      cache.set(key, { until: nowMs() + TTL, data });
      if (cache.size > 40) cache.delete(cache.keys().next().value);
      if (state.ok !== true) state = { ...state, checked_at: data.read_at, ok: true, error: '' };
      return data;
    } catch (e) {
      state = { ...state, checked_at: new Date(nowMs()).toISOString(), ok: false, error: scrub(e && e.message) };
      throw fail(e.status || 502, scrub(e && e.message));
    }
  }

  // What the page may show about the connection: names of missing settings, never their values.
  const status = () => ({ configured: configured(), missing: missing(), ...state });

  function startSchedule(logger = console) {
    if (!configured()) { logger.log(`youtube analytics: not connected, ${missing().join(', ')} not set`); return; }
    const first = setTimeout(async () => {
      const s = await check();
      if (!s.ok) { logger.warn('youtube analytics check failed:', s.error); return; }
      try {
        const to = dayOf(nowMs()), d = await report(addDay(to, -27), to);
        const t = d.totals || {};
        logger.log(`youtube analytics: connected to ${s.channel ? `${s.channel.title} (${s.channel.id})` : channelId()}, scopes ${s.scopes.join(' ') || 'not listed'}; last 28 days ${t.views || 0} views, ${Math.round((t.minutes || 0) / 60)} hours watched, average ${t.avg_duration || 0} s and ${t.avg_pct || 0}% watched, subscribers +${t.subs_gained || 0} -${t.subs_lost || 0}, ${Object.keys(d.videos).length} videos with views, last day with data ${d.last_day || 'none'}${d.failed.length ? `; not read: ${d.failed.join('; ')}` : ''}`);
      } catch (e) { logger.warn('youtube analytics read failed:', scrub(e && e.message)); }
    }, 60e3);
    if (first.unref) first.unref();
  }

  return { configured, missing, check, report, status, startSchedule, scrub };
}

const analytics = createAnalytics();
module.exports = {
  NEED, REACH_TYPE, createAnalytics, rowsOf, parseReachCsv,
  configured: () => analytics.configured(), status: () => analytics.status(),
  report: (from, to) => analytics.report(from, to), startSchedule: (logger) => analytics.startSchedule(logger),
};
