'use strict';
/* YouTube (asked 2026-12-19: "todas las métricas de los videos del canal de YouTube"). The public numbers of every
   video of the brand channel, read once an hour by lib/youtube.js (api/youtube): views, likes, comments, duration,
   publish date, and what each video gained in the dates of the top bar. YouTube only gives running totals, so the
   gains are the difference between two days' counts (UTC days) and start the day after the first read.
   Since 2026-12-20, when the channel owner's token is set (lib/youtubeAnalytics.js), the page adds the owner numbers of
   the dates: watch time, average view duration and % watched, subscribers gained and lost, shares, traffic sources,
   countries and devices, for the channel and per video. Those are YouTube Analytics' Pacific-time days, about two days
   behind. Impressions and thumbnail click-through rate are not in that API. */
(function (A) {
  const YT = { key: '', status: 'idle', data: null, error: '', type: 'all', sort: 'gained', q: '', show: 50 };
  const PAGE = 50;
  const SORTS = [['gained', 'Most views in the dates'], ['watch', 'Most watch time in the dates'], ['views', 'Most views ever'], ['newest', 'Newest first'], ['engagement', 'Highest engagement'], ['likes', 'Most likes'], ['comments', 'Most comments']];
  // YouTube Analytics (the owner numbers of the dates), when connected: per video, a video without views in the dates has no row.
  const AN = () => (YT.data && YT.data.analytics && YT.data.analytics.data) || null;
  // Impressions and thumbnail CTR (Reporting API reach files, lib/youtubeAnalytics.js), when YouTube has written them.
  const RE = () => { const a = AN(); return a && a.reach && a.reach.available ? a.reach : null; };
  const reachOf = (v) => { const r = RE(); return (r && r.videos[v.id]) || null; };
  const an = (v) => { const a = AN(); return a ? a.videos[v.id] || { views: 0, minutes: 0, avg_duration: null, avg_pct: null, subs_gained: 0, subs_lost: 0, likes: 0, comments: 0, shares: 0 } : null; };
  const hours = (m) => (m == null ? '–' : `${A.ui.fmt(Math.round((m / 60) * 10) / 10)} h`);
  const SOURCES = { YT_SEARCH: 'YouTube search', RELATED_VIDEO: 'Suggested videos', SHORTS: 'Shorts feed', SUBSCRIBER: 'Browse features (home, subscriptions)', EXT_URL: 'External sites and apps', NO_LINK_OTHER: 'Direct or unknown', NO_LINK_EMBEDDED: 'Embedded, no link', YT_CHANNEL: 'Channel pages', YT_OTHER_PAGE: 'Other YouTube features', PLAYLIST: 'Playlists', YT_PLAYLIST_PAGE: 'Playlist pages', NOTIFICATION: 'Notifications', ADVERTISING: 'YouTube ads', END_SCREEN: 'End screens', ANNOTATION: 'Cards and annotations', CAMPAIGN_CARD: 'Campaign cards', HASHTAGS: 'Hashtag pages', SOUND_PAGE: 'Sound pages', PRODUCT_PAGE: 'Product pages', LIVE_REDIRECT: 'Live redirects', VIDEO_REMIXES: 'Remixes', SHORTS_CONTENT_LINKS: 'Links in Shorts', IMMERSIVE_LIVE: 'Live (immersive)', PROMOTED: 'Promoted' };
  const DEVICES = { MOBILE: 'Phone', DESKTOP: 'Computer', TABLET: 'Tablet', TV: 'TV', GAME_CONSOLE: 'Game console', UNKNOWN_PLATFORM: 'Unknown' };
  const PALETTE = ['#1d63e0', '#fb7a1d', '#12a37f', '#8b5cf6', '#e0447c', '#0ea5c6', '#b7791f', '#64748b'];
  let regions = null;
  const country = (c) => { try { regions = regions || new Intl.DisplayNames(['en'], { type: 'region' }); return regions.of(c) || c; } catch { return c; } };
  const TYPES = [['all', 'Videos and Shorts'], ['video', 'Videos only'], ['short', 'Shorts only']];
  const I = () => A.insights;
  const watchUrl = (v) => (v.short ? `https://www.youtube.com/shorts/${encodeURIComponent(v.id)}` : `https://www.youtube.com/watch?v=${encodeURIComponent(v.id)}`);
  const dur = (s) => {
    if (s == null) return '–';
    const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), x = s % 60;
    return h ? `${h}:${String(m).padStart(2, '0')}:${String(x).padStart(2, '0')}` : `${m}:${String(x).padStart(2, '0')}`;
  };

  function load() {
    const S = A.S, key = `${S.from}|${S.to}`;
    if (YT.key !== key || YT.status === 'idle') I().loader(YT, `api/youtube?from=${encodeURIComponent(S.from)}&to=${encodeURIComponent(S.to)}`, key);
  }

  function list() {
    const d = YT.data || {}, q = YT.q.trim().toLowerCase();
    const g = (v) => (AN() ? an(v).views || 0 : v.gained && v.gained.views != null ? v.gained.views : -1);
    const w = (v) => (AN() ? an(v).minutes || 0 : -1);
    const by = {
      gained: (a, b) => g(b) - g(a) || (b.views || 0) - (a.views || 0),
      watch: (a, b) => w(b) - w(a) || g(b) - g(a),
      views: (a, b) => (b.views || 0) - (a.views || 0),
      newest: (a, b) => String(b.published).localeCompare(String(a.published)),
      engagement: (a, b) => (b.engagement || 0) - (a.engagement || 0),
      likes: (a, b) => (b.likes || 0) - (a.likes || 0),
      comments: (a, b) => (b.comments || 0) - (a.comments || 0),
    };
    return (d.videos || [])
      .filter((v) => (YT.type === 'all' || (YT.type === 'short' ? v.short : !v.short)) && (!q || `${v.title} ${v.id} ${(v.tags || []).join(' ')}`.toLowerCase().includes(q)))
      .sort(by[YT.sort] || by.gained);
  }

  // Shorts say Short (asked 2026-12-20: management did not like "No link" on them): YouTube does not make links in
  // Shorts descriptions clickable, so the link check is for regular videos only.
  // One wording for the table and the CSV (asked 2026-12-20: the CSV read as if every video had a link). "Not
  // clickable": think4ever.com is in the description as plain text or as "https: //..." with a space, which YouTube
  // does not turn into a link (links_text, read from the next hourly read on).
  function linkStatus(v) {
    if (v.short) return ['info', 'Short'];
    if (!v.links_site) return v.links_text ? ['warning', 'Not clickable'] : ['error', 'No link'];
    if (v.links_utm >= v.links_site) return ['success', 'Link with UTM'];
    return ['warning', v.links_utm ? 'Some links without UTM' : 'Link without UTM'];
  }
  function linkCell(v) {
    const [k, t] = linkStatus(v);
    return A.ui.pill(k, t);
  }
  function plus(n) {
    if (!n) return '';
    return `<span class="change-sub">${n > 0 ? '+' : '−'}${A.ui.fmt(Math.abs(n))} in the dates</span>`;
  }

  function table() {
    const U = A.ui, esc = U.esc, d = YT.data || {};
    const rows = list(), shown = rows.slice(0, YT.show);
    if (!rows.length) return U.empty('No video matches', 'Change the type or the search.', 'magnifying-glass');
    const usable = d.window && d.window.usable;
    const video = { t: 'Video', f: (v) => `<div class="yt-vid">${v.thumb ? `<a href="${esc(watchUrl(v))}" target="_blank" rel="noopener"><img class="yt-thumb${v.short ? ' is-short' : ''}" src="${esc(v.thumb)}" alt="" loading="lazy"></a>` : ''}<div><a class="yt-title" href="${esc(watchUrl(v))}" target="_blank" rel="noopener">${esc(v.title)}</a><div class="yt-meta">${v.short ? U.pill('info', 'Short') : U.pill('neutral', 'Video')} ${esc(U.when(v.published))} · ${esc(dur(v.duration))}${v.caption ? ' · captions' : ''}${v.definition === 'hd' ? ' · HD' : ''}${v.lang ? ` · ${esc(v.lang)}` : ''}${v.live && v.live !== 'none' ? ` · ${esc(v.live)}` : ''}</div></div></div>` };
    const owner = !!AN();
    const body = owner ? U.table([
      video,
      { t: 'Views in the dates', num: 1, f: (v) => `<b>${U.fmt(an(v).views)}</b>` },
      { t: 'Watch time', num: 1, f: (v) => hours(an(v).minutes) },
      { t: 'Average view', num: 1, f: (v) => (an(v).avg_duration == null ? '–' : `${U.duration(an(v).avg_duration)}<span class="change-sub">${an(v).avg_pct == null ? '' : `${U.fmt(Math.round(an(v).avg_pct))}% of the video`}</span>`) },
      { t: 'Subscribers', num: 1, f: (v) => { const x = an(v), n = (x.subs_gained || 0) - (x.subs_lost || 0); return x.subs_gained || x.subs_lost ? `${n >= 0 ? '+' : '−'}${U.fmt(Math.abs(n))}<span class="change-sub">+${U.fmt(x.subs_gained || 0)} −${U.fmt(x.subs_lost || 0)}</span>` : '0'; } },
      { t: 'Shares', num: 1, f: (v) => U.fmt(an(v).shares) },
      ...(RE() ? [{ t: 'Impressions', num: 1, f: (v) => { const x = reachOf(v); return x ? `${U.fmt(x.impressions)}<span class="change-sub">${x.ctr == null ? '' : `${U.pct(x.ctr)} CTR`}</span>` : '–'; } }] : []),
      { t: 'Views ever', num: 1, f: (v) => U.fmt(v.views) },
      { t: 'Likes', num: 1, f: (v) => U.fmt(v.likes) },
      { t: 'Comments', num: 1, f: (v) => U.fmt(v.comments) },
      { t: 'Link to think4ever', f: linkCell },
    ], shown) : U.table([
      video,
      { t: 'Views in the dates', num: 1, f: (v) => (usable ? (v.gained && v.gained.views != null ? `<b>${U.fmt(v.gained.views)}</b>` : '<span class="text-muted">–</span>') : `<span class="text-muted">from ${esc(d.history_from ? U.dshort(U.addDays(d.history_from, 1)) : 'tomorrow')}</span>`) },
      { t: 'Views', num: 1, f: (v) => U.fmt(v.views) },
      { t: 'Likes', num: 1, f: (v) => `${U.fmt(v.likes)}${usable && v.gained ? plus(v.gained.likes) : ''}` },
      { t: 'Comments', num: 1, f: (v) => `${U.fmt(v.comments)}${usable && v.gained ? plus(v.gained.comments) : ''}` },
      { t: 'Engagement', num: 1, f: (v) => (v.engagement == null ? '–' : U.pct(v.engagement)) },
      { t: 'Views a day', num: 1, f: (v) => (v.views_per_day == null ? '–' : U.fmt(Math.round(v.views_per_day * 10) / 10)) },
      { t: 'Link to think4ever', f: linkCell },
    ], shown);
    const more = rows.length > shown.length ? `<div class="pp-more"><button type="button" class="btn btn-secondary btn-sm" id="yt-more">Show ${U.fmt(Math.min(PAGE, rows.length - shown.length))} more</button> <span class="text-muted">${U.fmt(shown.length)} of ${U.fmt(rows.length)} shown · the CSV has all of them</span></div>` : '';
    const note = owner
      ? '<p class="card-note">"In the dates" columns are YouTube Analytics (Pacific-time days, about two days behind). Average view = average watch time per view and the share of the video it covers. Views ever, likes and comments are the public totals.</p>'
      : '<p class="card-note">Engagement = (likes + comments) ÷ views. Views a day = views ÷ days since published.</p>';
    return body + more + note;
  }

  function render() {
    const U = A.ui, esc = U.esc, S = A.S;
    load();
    const wait = I().status(YT, 'the YouTube channel');
    if (wait) return U.section('YouTube', 'Public numbers of every video of the channel', U.card({ title: 'Channel', body: wait }));
    const d = YT.data || {};
    if (!d.configured && !d.channel) {
      return U.section('YouTube', 'Public numbers of every video of the channel', U.card({ title: 'Not connected yet', body: U.empty('Add the YouTube key to the dashboard service', 'Set YOUTUBE_API_KEY (secret) and YOUTUBE_CHANNEL_ID on the service. The first read runs about 2 minutes after the next restart, then once an hour.', 'key') }));
    }
    if (!d.channel) {
      const err = d.status && !d.status.ok ? `The last read failed at ${esc(U.when(d.status.at))}: ${esc(d.status.error)}` : 'The first read runs about 2 minutes after the service starts.';
      return U.section('YouTube', 'Public numbers of every video of the channel', U.card({ title: 'No read yet', body: U.empty('Waiting for the first read from YouTube', err, 'hourglass-half') }));
    }
    const c = d.channel, w = d.window || {}, vids = d.videos || [];
    const shorts = vids.filter((v) => v.short).length;
    const sumGain = (k, pick = () => true) => (w.usable ? vids.filter(pick).reduce((t, v) => t + ((v.gained && v.gained[k]) || 0), 0) : null);
    const startsOn = d.history_from ? U.dshort(U.addDays(d.history_from, 1)) : 'tomorrow';
    const notYet = `Starts ${esc(startsOn)}: YouTube only gives totals, so gains need two days of reads.`;
    const g = (n) => (n == null ? '' : `${n >= 0 ? '+' : '−'}${U.fmt(Math.abs(n))} in the dates`);
    const failed = d.status && !d.status.ok ? `<p class="card-note"><b>The last read failed</b> at ${esc(U.when(d.status.at))}: ${esc(d.status.error)}. The numbers are from ${esc(U.when(d.read_at))}.</p>` : '';
    const partial = w.usable && w.partial ? ` The history starts ${esc(U.dshort(d.history_from))}, so the gains run from then.` : '';

    const kpis = U.kpiRow([
      U.kpi({ label: 'Subscribers', source: 'YouTube', value: c.subs == null ? 'hidden' : U.fmt(c.subs), compare: c.gained && c.gained.subs != null ? g(c.gained.subs) : notYet }),
      U.kpi({ label: 'Views in the dates', source: 'YouTube', value: w.usable ? U.fmt(sumGain('views')) : '–', compare: w.usable ? `Videos ${U.fmt(sumGain('views', (v) => !v.short))} · Shorts ${U.fmt(sumGain('views', (v) => v.short))}` : notYet }),
      U.kpi({ label: 'Views ever', source: 'YouTube', value: U.fmt(c.views), compare: `${U.fmt(vids.reduce((t, v) => t + (v.views || 0), 0))} on the public videos listed` }),
      U.kpi({ label: 'Public videos', source: 'YouTube', value: U.fmt(vids.length), compare: `${U.fmt(vids.length - shorts)} videos · ${U.fmt(shorts)} Shorts · ${U.fmt(vids.filter((v) => v.in_window).length)} published in the dates` }),
      U.kpi({ label: 'Likes in the dates', source: 'YouTube', value: w.usable ? U.fmt(sumGain('likes')) : '–', compare: w.usable ? `${U.fmt(vids.reduce((t, v) => t + (v.likes || 0), 0))} ever` : notYet }),
      U.kpi({ label: 'Comments in the dates', source: 'YouTube', value: w.usable ? U.fmt(sumGain('comments')) : '–', compare: w.usable ? `${U.fmt(vids.reduce((t, v) => t + (v.comments || 0), 0))} ever` : notYet }),
    ], 3);

    const byDay = Object.fromEntries((d.daily || []).map((r) => [r.date, r]));
    const dates = U.days(S.from, S.to);
    const ad = AN();
    const anDays = ad ? Object.fromEntries(ad.days.map((r) => [r.date, r])) : {};
    const chart = ad && ad.days.length
      ? A.charts.stacked({ dates, keys: [{ key: 'views', name: 'Views', color: '#1d63e0' }], value: (day) => (anDays[day] ? anDays[day].views || 0 : 0), label: 'Views per day' })
      : (d.daily || []).length
      ? A.charts.stacked({ dates, keys: [{ key: 'video', name: 'Videos', color: '#1d63e0' }, { key: 'short', name: 'Shorts', color: '#fb7a1d' }], value: (day, i) => { const r = byDay[day]; return r ? (i ? r.views_short : r.views) : 0; }, label: 'Views gained per day' })
      : U.empty('Views per day start after the second day of reads', `The first read was on ${esc(d.history_from ? U.dshort(d.history_from) : U.when(d.read_at))} (UTC). From ${esc(startsOn)} each day shows the views the videos gained since the day before.`, 'chart-column');
    const chartCard = ad && ad.days.length
      ? U.card({ title: 'Views per day', sub: `YouTube Analytics · YouTube's Pacific-time days, about two days behind · ${esc(U.fmt(ad.totals ? ad.totals.views : 0))} views and ${esc(hours(ad.totals ? ad.totals.minutes : 0))} watched in the dates`, body: chart })
      : U.card({ title: 'Views gained per day', sub: `Days in ${U.tzText('UTC', 'Each day closes at 00:00 UTC (7 pm Bogota)')} · the counts of each day's last read minus the day before`, body: chart });

    // Owner numbers (YouTube Analytics) for the dates, and where the views came from.
    const AS = (d.analytics && d.analytics.status) || {};
    let ownerKpis = '', breakdown = '';
    if (ad) {
      const t = ad.totals || {}, net = (t.subs_gained || 0) - (t.subs_lost || 0);
      ownerKpis = `<p class="card-note yt-head"><b>Owner numbers from YouTube Analytics</b> for ${esc(U.win(S.from, S.to))} in YouTube's Pacific-time days · data up to ${esc(ad.last_day ? U.dshort(ad.last_day) : 'no day yet')} (YouTube runs about two days behind)</p>` + U.kpiRow([
        U.kpi({ label: 'Watch time', source: 'YouTube Analytics', value: hours(t.minutes), compare: `${U.fmt(t.views || 0)} views in the dates` }),
        U.kpi({ label: 'Average view', source: 'YouTube Analytics', value: U.duration(t.avg_duration), compare: t.avg_pct == null ? '' : `${U.fmt(Math.round(t.avg_pct))}% of the video on average` }),
        U.kpi({ label: 'Subscribers in the dates', source: 'YouTube Analytics', value: `${net >= 0 ? '+' : '−'}${U.fmt(Math.abs(net))}`, compare: `+${U.fmt(t.subs_gained || 0)} gained · −${U.fmt(t.subs_lost || 0)} lost` }),
        U.kpi({ label: 'Shares', source: 'YouTube Analytics', value: U.fmt(t.shares || 0), compare: `${U.fmt(t.likes || 0)} likes · ${U.fmt(t.comments || 0)} comments in the dates` }),
        U.kpi({ label: 'Thumbnail impressions', source: 'YouTube Reporting', value: RE() ? U.fmt(RE().impressions) : '–', compare: RE() ? `Data up to ${esc(U.dshort(RE().last_day))} · ${U.fmt(RE().files)} daily files` : 'Waiting for YouTube\'s first reach file' }),
        U.kpi({ label: 'Impressions CTR', source: 'YouTube Reporting', value: RE() && RE().ctr != null ? U.pct(RE().ctr) : '–', compare: 'Views from a thumbnail click / impressions' }),
      ], 3);
      const bars = (list, name) => {
        if (!list) return U.empty('YouTube did not return this', 'The rest of the page is unaffected.', 'circle-info');
        const tot = list.reduce((x, r) => x + (r.views || 0), 0);
        return A.charts.hbars(list.slice(0, 12).map((r, i) => ({ name: name(r.key), color: PALETTE[i % PALETTE.length], value: r.views || 0, extra: `<small>${hours(r.minutes)}</small>` })), tot);
      };
      breakdown = `<section class="section"><div class="grid-3">${U.card({ title: 'Where views came from', sub: 'Traffic sources in the dates · views, share and watch time', body: bars(ad.sources, (k) => SOURCES[k] || k.replace(/_/g, ' ').toLowerCase()) })}${U.card({ title: 'Devices', sub: 'Views in the dates · share and watch time', body: bars(ad.devices, (k) => DEVICES[k] || k) })}${U.card({ title: 'Countries', sub: 'Top 12 by views in the dates', body: bars(ad.countries, country) })}</div></section>`;
    }

    const tools = `<div class="pp-tools yt-tools">
      <select id="yt-type" aria-label="Type">${I().opts(TYPES, YT.type)}</select>
      <select id="yt-sort" aria-label="Order">${I().opts(ad ? SORTS : SORTS.filter(([k]) => k !== 'watch'), YT.sort)}</select>
      <input type="search" class="pp-q" id="yt-q" placeholder="Search title, tag or video id" value="${esc(YT.q)}" aria-label="Search videos">
      <button type="button" class="btn btn-secondary btn-sm pp-csv" id="yt-csv">${U.icon('download')} CSV</button></div>`;
    const longs = vids.filter((v) => !v.short);
    const noLink = longs.filter((v) => !v.links_site).length, noUtm = longs.filter((v) => v.links_site && v.links_utm < v.links_site).length;
    const asText = longs.filter((v) => !v.links_site && v.links_text).length;
    const linkNote = noLink || noUtm ? `<p class="card-note"><b>${U.fmt(noLink)} of ${U.fmt(longs.length)} videos (Shorts not counted) have no clickable link to think4ever.com in the description</b>${asText ? ` (${U.fmt(asText)} write it as text or as "https: //" with a space, which YouTube does not turn into a link)` : ''}${noUtm ? ` and ${U.fmt(noUtm)} link without UTM tags` : ''}. Without a tagged link, the visits and sign-ups a video brings show only as "youtube.com" in GA4 and PostHog, never by video. A link like <code>?utm_source=youtube&amp;utm_medium=organic_video&amp;utm_content=&lt;video id&gt;</code> fixes it.</p>` : '';
    const tableCard = U.card({
      title: `${U.fmt(vids.length)} public videos`,
      sub: ad
        ? `Click a title to open it on YouTube. "In the dates" = ${esc(U.win(S.from, S.to))} in YouTube's Pacific-time days, from YouTube Analytics.`
        : `Click a title to open it on YouTube. "In the dates" = ${esc(U.win(S.from, S.to))} in UTC days${w.usable ? ` (counts of ${esc(U.dshort(w.base))} to ${esc(U.dshort(w.end))})` : ''}.${partial}`,
      body: `${tools}<div class="yt-table">${table()}</div>${linkNote}`,
    });
    const reachInfo = ad && ad.reach;
    const missing = ad
      ? (RE()
        ? U.card({ title: 'Impressions and CTR', sub: 'From the YouTube Reporting API reach files', body: '<p class="card-note">Thumbnail impressions on YouTube (home, search, suggested, subscriptions) and the share that turned into a view. YouTube writes one file per day, about two days late, so the last days of the dates may not have impressions yet. Revenue is not read.</p>' })
        : U.card({ title: 'Impressions and CTR not loaded yet', sub: 'YouTube Reporting API', body: `<p class="card-note"><b>${esc((reachInfo && reachInfo.reason) || 'No answer from YouTube yet.')}</b></p><p class="card-note">The rest of the page does not depend on it. Revenue is not read.</p>` }))
      : AS.configured
      ? U.card({ title: 'YouTube Analytics is not reading', sub: AS.checked_at ? `Checked ${esc(U.when(AS.checked_at))}` : 'Not checked yet', body: `<p class="card-note"><b>${esc((d.analytics && d.analytics.error) || AS.error || 'No answer from YouTube yet.')}</b></p><p class="card-note">The public numbers above still update every hour.</p>` })
      : U.card({
        title: 'Not in this page yet',
        sub: 'YouTube keeps these private to the channel; they need the channel owner\'s token (YouTube Analytics API)',
        body: `<p class="card-note">Watch time, average view duration and % watched, traffic sources (search, suggested, Shorts feed, external), countries and devices, and subscribers gained per video.${(AS.missing || []).length ? ` To connect it, set ${esc(AS.missing.join(', '))} on the dashboard service.` : ''}</p>`,
      });
    const head = `<p class="card-note yt-head"><a href="https://www.youtube.com/${esc(c.handle || `channel/${c.id}`)}" target="_blank" rel="noopener"><b>${esc(c.title)}</b></a> ${c.handle ? esc(c.handle) : ''} · read from YouTube ${esc(U.when(d.read_at))}, again every hour · public numbers only</p>${failed}`;
    return U.section(`YouTube · ${c.title}`, ad ? 'Every video of the channel: public numbers read every hour, owner numbers from YouTube Analytics' : 'Public numbers of every video of the channel, read from YouTube every hour', head + kpis + ownerKpis)
      + `<section class="section">${chartCard}</section>${breakdown}<section class="section">${tableCard}</section><section class="section">${missing}</section>`;
  }

  function csv() {
    const d = YT.data || {}, c = I().cell, U = A.ui;
    const head = ['video_id', 'title', 'youtube_url', 'type', 'published_utc', 'duration_seconds', 'views', 'likes', 'comments', 'engagement', 'views_per_day_since_published', 'views_in_dates', 'likes_in_dates', 'comments_in_dates', 'dates_from_utc', 'dates_to_utc', 'captions', 'definition', 'language', 'tags', 'think4ever_link_in_description', 'analytics_views_in_dates', 'analytics_watch_minutes', 'analytics_avg_view_seconds', 'analytics_avg_view_pct', 'analytics_subscribers_gained', 'analytics_subscribers_lost', 'analytics_shares'];
    const lines = list().map((v) => [v.id, v.title, watchUrl(v), v.short ? 'short' : 'video', v.published, v.duration, v.views, v.likes, v.comments,
      v.engagement == null ? '' : v.engagement.toFixed(4), v.views_per_day == null ? '' : v.views_per_day.toFixed(1),
      v.gained ? v.gained.views : '', v.gained ? v.gained.likes : '', v.gained ? v.gained.comments : '', (d.window || {}).base || '', (d.window || {}).end || '',
      v.caption ? 'yes' : 'no', v.definition, v.lang, (v.tags || []).join(' | '), linkStatus(v)[1],
      ...(AN() ? ((x) => [x.views, x.minutes, x.avg_duration, x.avg_pct, x.subs_gained, x.subs_lost, x.shares])(an(v)) : ['', '', '', '', '', '', ''])].map(c).join(','));
    U.download(`youtube-videos-${A.S.from}-${A.S.to}.csv`, [head.join(','), ...lines].join('\n'));
  }

  let host = null;
  const redrawTable = () => { const box = host && host.querySelector('.yt-table'); if (box) { box.innerHTML = table(); bindMore(); } };
  function bindMore() {
    const more = host && host.querySelector('#yt-more');
    if (more) more.addEventListener('click', () => { YT.show += PAGE; redrawTable(); });
  }
  function mount(el) {
    host = el;
    const on = (id, ev, fn) => { const x = el.querySelector(id); if (x) x.addEventListener(ev, fn); };
    on('#yt-type', 'change', (e) => { YT.type = e.target.value; YT.show = PAGE; redrawTable(); });
    on('#yt-sort', 'change', (e) => { YT.sort = e.target.value; redrawTable(); });
    on('#yt-q', 'input', (e) => { YT.q = e.target.value; YT.show = PAGE; redrawTable(); });
    on('#yt-csv', 'click', () => { if (YT.status === 'loaded') csv(); });
    bindMore();
  }

  A.views.youtube = { title: 'YouTube', render, mount };
  A.youtube = { YT, list };
})(window.App);
