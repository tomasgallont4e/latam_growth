'use strict';
// YouTube channel metrics (asked 2026-12-19: "todas las métricas de los videos del canal"). The public numbers of every
// video of the brand channel, read with a YouTube Data API v3 key (YOUTUBE_API_KEY) and the channel id
// (YOUTUBE_CHANNEL_ID): views, likes, comments, duration, publish date, captions, tags and the links in the description.
// Watch time, retention, impressions, click-through rate, traffic sources and subscribers per video are not public: they
// need the channel owner's sign-in (YouTube Analytics API) and are not read here.
//
// Every read (once an hour, YOUTUBE_EVERY_MINUTES) keeps, in gd_items kind "youtube":
// - k "latest": the channel and every video as last read;
// - k "day|YYYY-MM-DD" (UTC day): the counts of the channel and of each video at the day's last read;
// - k "status": when the last read ran and its error, if any.
// YouTube only gives running totals, so what a window gained is the difference between two days' counts: the history
// starts with the first read, and gains start the day after it. The key never leaves the server: errors are scrubbed.
const KIND = 'youtube';
const API = 'https://www.googleapis.com/youtube/v3';
const MAX_VIDEOS = 2000;
const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;

function fail(status, message) {
  const e = new Error(message);
  e.status = status;
  return e;
}
const num = (v) => (v == null || v === '' || !Number.isFinite(Number(v)) ? null : Number(v));
const text = (v, max = 300) => (v == null ? '' : String(v)).slice(0, max);
const dayOf = (ms) => new Date(ms).toISOString().slice(0, 10);
const addDay = (d, n) => dayOf(Date.parse(`${d}T12:00:00Z`) + n * 864e5);

// ISO 8601 duration (PT1H2M3S, P1DT2H) in seconds.
function parseDuration(iso) {
  const m = /^P(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?(?:(\d+(?:\.\d+)?)S)?)?$/.exec(String(iso || ''));
  if (!m) return null;
  return Math.round((+m[1] || 0) * 86400 + (+m[2] || 0) * 3600 + (+m[3] || 0) * 60 + (+m[4] || 0));
}

// The think4ever links in a description and whether they carry UTM tags (without them a visit from the video
// cannot be told apart from any other YouTube visit).
// text: think4ever.com written in the description but not as a link YouTube makes clickable, such as "Think4ever.com"
// or "https: //go.think4ever.com/..." with a space (found 2026-12-20 on the channel's Shorts and two videos).
function siteLinks(description) {
  const d = String(description || '');
  const urls = d.match(/https?:\/\/[^\s<>"')]+/gi) || [];
  const site = urls.filter((u) => { try { return /(^|\.)think4ever\.com$/i.test(new URL(u).hostname); } catch { return false; } });
  const rest = urls.reduce((t, u) => t.split(u).join(' '), d);
  return { site: site.length, utm: site.filter((u) => /[?&]utm_(source|medium|campaign)=/i.test(u)).length, text: (rest.match(/think4ever\.com/gi) || []).length };
}

const shortMark = (v) => /#shorts?\b/i.test(`${v.title} ${v.description} ${(v.tags || []).join(' ')}`);

function createReader(opts = {}) {
  const env = opts.env || process.env;
  const fetchImpl = opts.fetch || ((...a) => fetch(...a));
  const nowMs = opts.now || (() => Date.now());
  const key = () => String(env.YOUTUBE_API_KEY || '').trim();
  const channelId = () => String(env.YOUTUBE_CHANNEL_ID || '').trim();
  const configured = () => !!(key() && channelId());
  const scrub = (s) => { const k = key(); let t = String(s || ''); if (k) t = t.split(k).join('***'); return t.replace(/key=[^&\s"]+/g, 'key=***').slice(0, 300); };

  async function get(path, params) {
    const qs = new URLSearchParams({ ...params, key: key() });
    let r;
    try { r = await fetchImpl(`${API}/${path}?${qs}`, { headers: { Accept: 'application/json' }, signal: AbortSignal.timeout(20000) }); }
    catch (e) { throw fail(502, `YouTube did not answer: ${scrub(e && e.message)}`); }
    const body = await r.text();
    let j = {};
    try { j = body ? JSON.parse(body) : {}; } catch { throw fail(502, `YouTube returned an invalid response (${r.status})`); }
    if (!r.ok) {
      const reason = (((j.error || {}).errors || [])[0] || {}).reason || '';
      const msg = (j.error && j.error.message) || body;
      throw fail(502, `YouTube ${r.status}${reason ? ` ${reason}` : ''}: ${scrub(msg)}`);
    }
    return j;
  }

  // A video of 3 minutes or less is a Short when youtube.com/shorts/<id> opens as a Short (200) instead of sending
  // the visitor to the normal player (303). Read once per video; "#shorts" in the title decides when YouTube does not say.
  async function shortCheck(v) {
    if (v.duration != null && v.duration > 180) return { short: false, how: 'longer than 3 minutes' };
    try {
      const r = await fetchImpl(`https://www.youtube.com/shorts/${encodeURIComponent(v.id)}`, { method: 'HEAD', redirect: 'manual', signal: AbortSignal.timeout(10000) });
      if (r.status === 200) return { short: true, how: 'opens as a Short' };
      if (r.status >= 300 && r.status < 400) return { short: false, how: 'opens in the normal player' };
    } catch { /* fall back to the title */ }
    return { short: shortMark(v), how: '#shorts in the title or description' };
  }

  async function read(prev) {
    if (!configured()) throw fail(409, `YouTube is not configured: ${[!key() && 'YOUTUBE_API_KEY', !channelId() && 'YOUTUBE_CHANNEL_ID'].filter(Boolean).join(', ')} not set.`);
    const ch = ((await get('channels', { part: 'snippet,statistics,contentDetails', id: channelId() })).items || [])[0];
    if (!ch) throw fail(404, `YouTube has no public channel with id ${channelId()}.`);
    const uploads = ((ch.contentDetails || {}).relatedPlaylists || {}).uploads;
    const ids = [];
    let page = '';
    while (uploads && ids.length < MAX_VIDEOS) {
      const r = await get('playlistItems', { part: 'contentDetails', playlistId: uploads, maxResults: '50', ...(page ? { pageToken: page } : {}) });
      for (const it of r.items || []) if (it.contentDetails && it.contentDetails.videoId) ids.push(it.contentDetails.videoId);
      page = r.nextPageToken || '';
      if (!page) break;
    }
    const known = new Map(((prev && prev.videos) || []).map((v) => [v.id, v]));
    const videos = [];
    for (let i = 0; i < ids.length; i += 50) {
      const r = await get('videos', { part: 'snippet,contentDetails,statistics,status', id: ids.slice(i, i + 50).join(','), maxResults: '50' });
      for (const it of r.items || []) {
        const s = it.snippet || {}, st = it.statistics || {}, cd = it.contentDetails || {}, stat = it.status || {};
        const links = siteLinks(s.description);
        const thumbs = s.thumbnails || {};
        const v = {
          id: it.id, title: text(s.title, 200), description: text(s.description, 5000), published: s.publishedAt || null,
          duration: parseDuration(cd.duration), definition: cd.definition || '', caption: cd.caption === 'true', live: s.liveBroadcastContent || 'none',
          views: num(st.viewCount), likes: num(st.likeCount), comments: num(st.commentCount),
          tags: (s.tags || []).slice(0, 40).map((t) => text(t, 60)), category: s.categoryId || '', lang: s.defaultAudioLanguage || s.defaultLanguage || '',
          privacy: stat.privacyStatus || '', kids: stat.madeForKids === true, embeddable: stat.embeddable !== false,
          thumb: ((thumbs.medium || thumbs.default || {}).url) || '', links_site: links.site, links_utm: links.utm, links_text: links.text,
        };
        const old = known.get(v.id);
        const sc = old && old.short_how ? { short: old.short, how: old.short_how } : await shortCheck(v);
        v.short = sc.short; v.short_how = sc.how;
        videos.push(v);
      }
    }
    // The description is only needed for the checks above; the stored row keeps its first lines.
    for (const v of videos) v.description = v.description.slice(0, 400);
    videos.sort((a, b) => String(b.published).localeCompare(String(a.published)));
    const cs = ch.statistics || {}, sn = ch.snippet || {};
    return {
      read_at: new Date(nowMs()).toISOString(),
      channel: {
        id: ch.id, title: text(sn.title, 120), handle: sn.customUrl || '', published: sn.publishedAt || null, country: sn.country || '',
        thumb: ((sn.thumbnails || {}).default || {}).url || '',
        subs: cs.hiddenSubscriberCount ? null : num(cs.subscriberCount), subs_hidden: cs.hiddenSubscriberCount === true,
        views: num(cs.viewCount), videos: num(cs.videoCount),
      },
      videos, listed: ids.length, truncated: ids.length >= MAX_VIDEOS,
    };
  }

  // The counts a day row keeps: the channel and [views, likes, comments] per video.
  const dayRow = (state) => ({
    at: state.read_at,
    channel: { subs: state.channel.subs, views: state.channel.views, videos: state.channel.videos },
    v: Object.fromEntries(state.videos.map((x) => [x.id, [x.views, x.likes, x.comments]])),
  });

  // One read: fetch, then keep "latest", the day's counts and the status. A failed read keeps the last good data.
  async function run(store) {
    const [prev] = await store.getMany(KIND, ['latest']);
    const at = new Date(nowMs()).toISOString();
    try {
      const state = await read(prev);
      await store.upsert(KIND, 'latest', state);
      await store.upsert(KIND, `day|${dayOf(Date.parse(state.read_at))}`, dayRow(state));
      await store.upsert(KIND, 'status', { at, ok: true, error: '' });
      return state;
    } catch (e) {
      await store.upsert(KIND, 'status', { at, ok: false, error: scrub(e && e.message) }).catch(() => {});
      throw e;
    }
  }

  let timer = null, running = false;
  function startSchedule(store, logger = console) {
    if (!configured()) {
      logger.log(`youtube: not read, ${[!key() && 'YOUTUBE_API_KEY', !channelId() && 'YOUTUBE_CHANNEL_ID'].filter(Boolean).join(' and ')} not set`);
      return;
    }
    const every = Math.max(15, Number(env.YOUTUBE_EVERY_MINUTES || 60)) * 60e3;
    const tick = async () => {
      if (running) return;
      running = true;
      try {
        const s = await run(store);
        const sum = (k) => s.videos.reduce((t, v) => t + (v[k] || 0), 0);
        logger.log(`youtube read: ${s.channel.title}, ${s.videos.length} videos (${s.videos.filter((v) => v.short).length} Shorts), ${sum('views')} video views, ${s.channel.subs == null ? 'hidden' : s.channel.subs} subscribers`);
      } catch (e) { logger.warn('youtube read failed:', scrub(e && e.message)); }
      finally { running = false; }
    };
    const first = setTimeout(tick, 90e3);
    timer = setInterval(tick, every);
    if (first.unref) first.unref();
    if (timer.unref) timer.unref();
  }

  return { read, run, startSchedule, configured, scrub, dayRow };
}

// What the page shows for a window of UTC days: the channel, every video with what it gained in the window, and the
// daily gains. A gain needs the counts of the day before the window (or of the first day read in it).
function view({ latest, status, days = [], from, to, configured, now = Date.now() }) {
  const sorted = days.filter((d) => d && DAY_RE.test(d.date)).sort((a, b) => a.date.localeCompare(b.date));
  const historyFrom = sorted.length ? sorted[0].date : null;
  const before = addDay(from, -1);
  const base = [...sorted].reverse().find((d) => d.date <= before) || sorted.find((d) => d.date >= before && d.date <= to) || null;
  const end = [...sorted].reverse().find((d) => d.date <= to) || null;
  const usable = !!(base && end && end.date > base.date);
  const gainOf = (id, i, published) => {
    if (!usable) return null;
    const e = (end.v || {})[id];
    if (!e || e[i] == null) return null;
    const b = (base.v || {})[id];
    // A video published after the base day started from zero.
    if (!b) return published && published.slice(0, 10) > base.date ? e[i] : null;
    return b[i] == null ? null : e[i] - b[i];
  };
  const L = latest || { videos: [], channel: null };
  const videos = (L.videos || []).map((v) => {
    const ageDays = v.published ? Math.max(1, (now - Date.parse(v.published)) / 864e5) : null;
    const { description, ...rest } = v;
    return {
      ...rest,
      engagement: v.views ? ((v.likes || 0) + (v.comments || 0)) / v.views : null,
      views_per_day: v.views != null && ageDays ? v.views / ageDays : null,
      gained: usable ? { views: gainOf(v.id, 0, v.published), likes: gainOf(v.id, 1, v.published), comments: gainOf(v.id, 2, v.published) } : null,
      in_window: !!(v.published && v.published.slice(0, 10) >= from && v.published.slice(0, 10) <= to),
    };
  });
  // Daily gains: each read day against the read day before it, summed over the videos both days have.
  const shortIds = new Set(videos.filter((v) => v.short).map((v) => v.id));
  const daily = [];
  for (let i = 1; i < sorted.length; i++) {
    const a = sorted[i - 1], b = sorted[i];
    if (b.date < from || b.date > to) continue;
    const row = { date: b.date, after: a.date, views: 0, views_short: 0, likes: 0, comments: 0, subs: null, channel_views: null };
    for (const [id, c] of Object.entries(b.v || {})) {
      const p = (a.v || {})[id] || [0, 0, 0];
      const dv = (c[0] || 0) - (p[0] || 0);
      if (shortIds.has(id)) row.views_short += dv; else row.views += dv;
      row.likes += (c[1] || 0) - (p[1] || 0);
      row.comments += (c[2] || 0) - (p[2] || 0);
    }
    if (a.channel && b.channel) {
      if (a.channel.subs != null && b.channel.subs != null) row.subs = b.channel.subs - a.channel.subs;
      if (a.channel.views != null && b.channel.views != null) row.channel_views = b.channel.views - a.channel.views;
    }
    daily.push(row);
  }
  const chGain = (k) => (usable && base.channel && end.channel && base.channel[k] != null && end.channel[k] != null ? end.channel[k] - base.channel[k] : null);
  return {
    configured: !!configured,
    status: status || null,
    read_at: L.read_at || null,
    channel: L.channel ? { ...L.channel, gained: { subs: chGain('subs'), views: chGain('views'), videos: chGain('videos') } } : null,
    videos,
    listed: L.listed || 0,
    truncated: !!L.truncated,
    window: { from, to, base: base ? base.date : null, end: end ? end.date : null, usable, partial: !!(usable && base.date > before) },
    daily,
    history_from: historyFrom,
  };
}

const reader = createReader();
module.exports = {
  KIND, DAY_RE, createReader, view, parseDuration, siteLinks, addDay,
  configured: () => reader.configured(), run: (store) => reader.run(store), startSchedule: (store, logger) => reader.startSchedule(store, logger),
};
