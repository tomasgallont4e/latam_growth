'use strict';
// YouTube channel connector (source youtube), added 2026-12-20. Reads the brand channel the OAuth user manages:
//   - YouTube Data API v3: subscribers and the channel's videos (title, publish date).
//   - YouTube Analytics API: daily views, minutes watched, average view percentage (retention), subscribers gained
//     and lost, likes, comments and shares; and the same per video for the window.
//   - YouTube Reporting API: the channel_reach_basic_a1 job gives thumbnail impressions and click-through rate per
//     video and day. Google writes one CSV per day, about two days late, so the latest reports are read.
// Needs an OAuth client (Google Cloud project think4ever-dashboard), a refresh token with youtube.readonly and
// yt-analytics.readonly from a user who manages the channel, and optionally the Reporting job id (found by type
// otherwise). The token is the channel manager's: it only reads.
const REQUIRED = ['YOUTUBE_CLIENT_ID', 'YOUTUBE_CLIENT_SECRET', 'YOUTUBE_REFRESH_TOKEN'];
const OWNS = { metrics: ['yt_'], snapshots: ['videos', 'reach_coverage'] };
const REACH_TYPE = 'channel_reach_basic_a1';
const MAX_PAGES = 20;

const iso = (d) => d.toISOString().slice(0, 10);

async function json(fetchFn, url, opts = {}) {
  const r = await fetchFn(url, opts);
  const text = await r.text();
  if (!r.ok) throw new Error(`YouTube ${r.status} ${text.slice(0, 200)}`);
  return text ? JSON.parse(text) : {};
}

// Analytics API answer to objects keyed by column name.
function analyticsRows(res) {
  const cols = (res.columnHeaders || []).map((c) => c.name);
  return (res.rows || []).map((row) => Object.fromEntries(cols.map((c, i) => [c, row[i]])));
}

// Reach CSV (Reporting API): date (YYYYMMDD), channel_id, video_id, ..., video_thumbnail_impressions,
// video_thumbnail_impressions_ctr. Returns impressions and clicks per video and day (clicks = impressions * ctr,
// so they add up across days).
function parseReachCsv(text) {
  const lines = String(text || '').trim().split(/\r?\n/).filter(Boolean);
  if (lines.length < 2) return [];
  const head = lines[0].split(',');
  const at = (name) => head.indexOf(name);
  const iDate = at('date'), iVideo = at('video_id'), iImp = at('video_thumbnail_impressions'), iCtr = at('video_thumbnail_impressions_ctr');
  if (iDate < 0 || iImp < 0) return [];
  const byKey = new Map();
  for (const line of lines.slice(1)) {
    const c = line.split(',');
    const raw = c[iDate];
    const date = /^\d{8}$/.test(raw) ? `${raw.slice(0, 4)}-${raw.slice(4, 6)}-${raw.slice(6, 8)}` : raw;
    const video = iVideo >= 0 ? c[iVideo] : '';
    const imp = Number(c[iImp]) || 0;
    const ctr = iCtr >= 0 ? Number(c[iCtr]) || 0 : 0;
    const k = `${date}|${video}`;
    const cur = byKey.get(k) || { date, video, impressions: 0, clicks: 0 };
    cur.impressions += imp; cur.clicks += imp * ctr;
    byKey.set(k, cur);
  }
  return [...byKey.values()];
}

async function youtube({ env = process.env, fetchFn = fetch, now = () => iso(new Date()), from = env.LAUNCH_DATE || '2026-10-01' } = {}) {
  const tok = await json(fetchFn, 'https://oauth2.googleapis.com/token', {
    method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ client_id: env.YOUTUBE_CLIENT_ID, client_secret: env.YOUTUBE_CLIENT_SECRET, refresh_token: env.YOUTUBE_REFRESH_TOKEN, grant_type: 'refresh_token' }).toString(),
  });
  if (!tok.access_token) throw new Error('YouTube token refresh returned no access token');
  const H = { Authorization: `Bearer ${tok.access_token}` };
  const to = now();

  const ch = await json(fetchFn, 'https://www.googleapis.com/youtube/v3/channels?part=snippet,statistics,contentDetails&mine=true', { headers: H });
  const channel = (ch.items || [])[0];
  if (!channel) throw new Error('The OAuth user manages no YouTube channel');
  // YOUTUBE_CHANNEL_ID is the Google Ads video channel (lib/adloader.js), so the brand channel has its own variable.
  if (env.YOUTUBE_BRAND_CHANNEL_ID && env.YOUTUBE_BRAND_CHANNEL_ID !== channel.id) throw new Error(`The token reads channel ${channel.id}, not YOUTUBE_BRAND_CHANNEL_ID`);
  const stats = channel.statistics || {};
  const metrics = [];
  if (stats.subscriberCount != null) metrics.push({ metric: 'subscribers', date: to, value: Number(stats.subscriberCount) }); // outside owns: one point per sync day builds the history

  const A = 'https://youtubeanalytics.googleapis.com/v2/reports';
  const DAILY = ['views', 'estimatedMinutesWatched', 'averageViewPercentage', 'subscribersGained', 'subscribersLost', 'likes', 'comments', 'shares'];
  const NAME = { views: 'yt_views', estimatedMinutesWatched: 'yt_minutes_watched', averageViewPercentage: 'yt_avg_view_pct', subscribersGained: 'yt_subscribers_gained', subscribersLost: 'yt_subscribers_lost', likes: 'yt_likes', comments: 'yt_comments', shares: 'yt_shares' };
  const daily = analyticsRows(await json(fetchFn, `${A}?ids=channel==MINE&startDate=${from}&endDate=${to}&dimensions=day&metrics=${DAILY.join(',')}`, { headers: H }));
  for (const r of daily) for (const m of DAILY) if (r[m] != null && (r[m] !== 0 || m === 'views')) metrics.push({ metric: NAME[m], date: r.day, value: Number(r[m]) });

  // Per video for the window: retention, views and engagement. Titles come from the Data API.
  const perVideo = analyticsRows(await json(fetchFn, `${A}?ids=channel==MINE&startDate=${from}&endDate=${to}&dimensions=video&metrics=views,estimatedMinutesWatched,averageViewDuration,averageViewPercentage,likes,comments,shares&sort=-views&maxResults=200`, { headers: H }));
  const ids = perVideo.map((r) => r.video).filter(Boolean);
  const info = new Map();
  for (let i = 0; i < ids.length; i += 50) {
    const v = await json(fetchFn, `https://www.googleapis.com/youtube/v3/videos?part=snippet,contentDetails&id=${ids.slice(i, i + 50).join(',')}`, { headers: H });
    for (const it of v.items || []) info.set(it.id, { title: String(it.snippet?.title || '').slice(0, 120), published: String(it.snippet?.publishedAt || '').slice(0, 10), duration: it.contentDetails?.duration || '' });
  }

  // Reach (impressions and CTR) from the Reporting job. Missing job or no report yet is reported, not an error.
  const R = 'https://youtubereporting.googleapis.com/v1';
  const coverage = { available: false, report_type: REACH_TYPE };
  const reach = new Map();
  // Every page of a list (jobs, reports), so no day of the window is left out.
  const allPages = async (url, field) => {
    const out = [];
    let token = '';
    for (let i = 0; i < MAX_PAGES; i += 1) {
      const page = await json(fetchFn, token ? `${url}${url.includes('?') ? '&' : '?'}pageToken=${encodeURIComponent(token)}` : url, { headers: H });
      out.push(...(page[field] || []));
      token = page.nextPageToken;
      if (!token) break;
    }
    return out;
  };
  try {
    let jobId = env.YOUTUBE_REPORTING_JOB_ID;
    if (!jobId) jobId = ((await allPages(`${R}/jobs`, 'jobs')).find((j) => j.reportTypeId === REACH_TYPE) || {}).id;
    if (!jobId) coverage.reason = `No Reporting job of type ${REACH_TYPE} for this channel.`;
    else {
      coverage.job_id = jobId;
      // Newest first; when Google rewrites a day there are two reports with the same startTime and the later createTime wins.
      const reports = (await allPages(`${R}/jobs/${jobId}/reports?startTimeAtOrAfter=${from}T00:00:00Z`, 'reports'))
        .sort((a, b) => String(b.startTime).localeCompare(String(a.startTime)) || String(b.createTime || '').localeCompare(String(a.createTime || '')));
      coverage.reports = reports.length;
      if (!reports.length) coverage.reason = 'The Reporting job exists but Google has not written a report yet (first one about two days after the job).';
      const seen = new Set();
      const rows = [];
      for (const rep of reports) {
        const r = await fetchFn(rep.downloadUrl, { headers: H });
        if (!r.ok) throw new Error(`YouTube report download ${r.status}`);
        for (const row of parseReachCsv(await r.text())) {
          const k = `${row.date}|${row.video}`;
          if (seen.has(k)) continue; // a newer report for the same day replaces an older one
          seen.add(k);
          rows.push(row);
        }
      }
      // Only applied once every report downloaded: a partial total would read as the real one.
      for (const row of rows) {
        const day = reach.get(row.date) || { impressions: 0, clicks: 0 };
        day.impressions += row.impressions; day.clicks += row.clicks; reach.set(row.date, day);
        const vid = info.get(row.video);
        if (vid) { vid.impressions = (vid.impressions || 0) + row.impressions; vid.clicks = (vid.clicks || 0) + row.clicks; }
      }
      if (reports.length) coverage.available = true;
    }
  } catch (e) {
    coverage.available = false;
    coverage.reason = String(e.message).slice(0, 200);
  }
  for (const [date, d] of reach) {
    metrics.push({ metric: 'yt_impressions', date, value: d.impressions });
    metrics.push({ metric: 'yt_impression_clicks', date, value: Math.round(d.clicks * 100) / 100 });
  }

  const videos = perVideo.map((r) => {
    const v = info.get(r.video) || {};
    return {
      video_id: r.video, title: v.title || r.video, published: v.published || null, duration: v.duration || null,
      views: r.views, minutes_watched: r.estimatedMinutesWatched, avg_view_duration_s: r.averageViewDuration, avg_view_pct: r.averageViewPercentage,
      likes: r.likes, comments: r.comments, shares: r.shares,
      impressions: v.impressions != null ? v.impressions : null,
      ctr: v.impressions ? v.clicks / v.impressions : null,
    };
  });
  const snapshots = [
    { key: 'videos', from, to, note: `Videos of ${String(channel.snippet?.title || 'the channel').slice(0, 60)} with views in the window (YouTube Analytics; impressions and CTR from the Reporting API when available)`, rows: videos },
    { key: 'reach_coverage', from, to, note: 'YouTube Reporting API reach job', rows: [{ ...coverage, channel_id: channel.id, channel: String(channel.snippet?.title || '').slice(0, 60) }] },
  ];
  return { source: 'youtube', from, to, owns: OWNS, metrics, snapshots };
}

module.exports = { youtube, parseReachCsv, analyticsRows, REQUIRED, REACH_TYPE };
