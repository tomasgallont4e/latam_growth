'use strict';
/* Number history (asked 2026-12-16, analyst list item 16: "what the dashboard showed at the time of a report, and what it
   shows now after late data"; lib/numberHistory.js):
   - pick a moment (the time a report was written, a data load, 24 hours ago) and the page lists every daily number of
     the chosen days as it was then and as it is now, with the change, by source and by campaign;
   - late data by day: the spend, clicks, sessions, accounts and contacts of each day, as first loaded and now;
   - every value one day of one source took, load after load.
   The history starts with the first data load after 2026-12-16; earlier moments are unknown. */
(function (A) {
  const NV = { key: '', status: 'idle', data: null, error: '', at: '', chosen: false, source: '', showAll: false, day: null };
  const NAME = { google_ads: 'Google Ads', reddit_ads: 'Reddit Ads', tiktok_ads: 'TikTok Ads', linkedin_ads: 'LinkedIn Ads', linkedin: 'LinkedIn page', meta: 'Meta', posthog: 'PostHog', ga4: 'GA4', hubspot: 'HubSpot', clarity: 'Clarity' };
  const redraw = () => (A.renderSoon || A.render)();
  const I = () => A.insights;
  const BOG = 5 * 36e5;
  // A datetime-local value read as Bogota time, and back.
  const toLocal = (iso) => { const t = Date.parse(iso || ''); return Number.isFinite(t) ? new Date(t - BOG).toISOString().slice(0, 16) : ''; };
  const fromLocal = (v) => { const t = Date.parse(`${v}:00-05:00`); return Number.isFinite(t) ? new Date(t).toISOString() : ''; };
  const srcName = (k) => {
    const U = A.ui, base = U.baseSource(k), rest = String(k).slice(base.length + 1);
    return `${NAME[base] || base}${rest ? ` (${I().programName(rest)})` : ''}`;
  };
  // Moments people report at: 24 hours ago, 9:00 today or yesterday, Monday 9:00 (Bogota).
  function presets(now = Date.now()) {
    const b = new Date(now - BOG), day = b.toISOString().slice(0, 10);
    const at9 = (d) => new Date(Date.parse(`${d}T09:00:00-05:00`)).toISOString();
    const addDay = (d, n) => new Date(Date.parse(`${d}T12:00:00Z`) + n * 864e5).toISOString().slice(0, 10);
    const today9 = Date.parse(at9(day)) <= now ? [['Today 9:00', at9(day)]] : [];
    const dow = (b.getUTCDay() + 6) % 7; // Monday = 0
    const monday = addDay(day, dow === 0 && Date.parse(at9(day)) > now ? -7 : -dow);
    return [['24 hours ago', new Date(now - 864e5).toISOString()], ...today9, ['Yesterday 9:00', at9(addDay(day, -1))], ['Monday 9:00', at9(monday)]];
  }
  // The data loads grouped into sync rounds (loads less than 20 minutes apart), each round at its last load.
  function rounds(loads) {
    const out = [];
    let cur = null;
    for (const x of (loads || []).map((l) => Date.parse(l)).filter(Number.isFinite).sort((a, b) => a - b)) {
      if (cur && x - cur.end <= 20 * 60e3) cur.end = x; else { cur = { start: x, end: x }; out.push(cur); }
    }
    return out.reverse().slice(0, 30).map((r) => new Date(r.end + 60e3).toISOString());
  }

  function load() {
    const S = A.S;
    if (!NV.at) NV.at = new Date(Date.now() - 864e5).toISOString();
    const key = `${S.from}|${S.to}|${NV.at}|${NV.source}`;
    if (NV.key !== key || NV.status === 'idle') {
      I().loader(NV, `api/number-history?from=${encodeURIComponent(S.from)}&to=${encodeURIComponent(S.to)}&at=${encodeURIComponent(NV.at)}&source=${encodeURIComponent(NV.source)}`, key);
    }
  }
  function openDay(source, date) {
    NV.day = { source, date, status: 'loading', data: null, error: '' };
    redraw();
    A.api(`api/number-history/day?source=${encodeURIComponent(source)}&date=${encodeURIComponent(date)}`)
      .then((d) => { if (NV.day && NV.day.source === source && NV.day.date === date) { NV.day.status = 'loaded'; NV.day.data = d; redraw(); } })
      .catch((e) => { if (NV.day) { NV.day.status = 'error'; NV.day.error = (e && e.message) || 'request failed'; redraw(); } });
  }

  function render() {
    const U = A.ui, esc = U.esc, S = A.S;
    load();
    const val = (n, v) => (v == null ? '<span class="text-muted">unknown</span>' : n.money ? U.money(v) : U.fmt(v));
    const change = (n) => {
      if (n.change == null) return '<span class="text-muted">–</span>';
      if (!n.change) return '<span class="text-muted">0</span>';
      const up = n.change > 0, txt = `${up ? '+' : '−'}${n.money ? U.money(Math.abs(n.change)) : U.fmt(Math.abs(n.change))}`;
      return `<span class="delta ${up ? 'delta-up' : 'delta-down'}">${txt}</span>${n.pct != null ? `<span class="change-sub">${up ? '+' : '−'}${(Math.abs(n.pct) * 100).toFixed(1)}%</span>` : ''}`;
    };
    const d = NV.data || {};
    // While nobody picked a moment, one before the history started moves to the first data load after it.
    if (!NV.chosen && NV.status === 'loaded' && d.history_start && Date.parse(NV.at) < Date.parse(d.history_start)) {
      const after = rounds(d.loads).filter((iso) => iso >= d.history_start);
      NV.at = after.length ? after[after.length - 1] : new Date(Date.parse(d.history_start) + 60e3).toISOString();
      NV.chosen = true;
      load();
    }
    const sources = [...new Set([...(d.numbers || []).map((n) => n.source), NV.source].filter(Boolean))].sort();
    const moment = `${esc(U.when(NV.at))}`;
    const controls = `<div class="nh-controls">
      ${I().field('nh-at', 'Moment (Bogota)', `<input type="datetime-local" id="nh-at" value="${esc(toLocal(NV.at))}">`)}
      <div class="nh-presets">${presets().map(([t, iso]) => `<button type="button" class="btn btn-ghost btn-sm" data-nh-at="${esc(iso)}">${esc(t)}</button>`).join('')}</div>
      ${(d.loads || []).length ? I().field('nh-load', 'After a data load', `<select id="nh-load"><option value="">Pick a load…</option>${rounds(d.loads).map((iso) => `<option value="${esc(iso)}">${esc(U.when(iso))}</option>`).join('')}</select>`) : ''}
      ${I().field('nh-source', 'Source', `<select id="nh-source"><option value="">All sources</option>${sources.map((s) => `<option value="${esc(s)}"${s === NV.source ? ' selected' : ''}>${esc(srcName(s))}</option>`).join('')}</select>`)}
    </div>`;
    const head = U.card({
      title: 'Compare with a moment',
      sub: `The numbers of ${esc(U.win(S.from, S.to))} (each source's own days) as the dashboard had them at ${moment}, next to what it has now.${d.history_start ? ` History kept since ${esc(U.when(d.history_start))}.` : ''}`,
      body: controls,
    });
    const wait = I().status(NV, 'the number history');
    if (wait) return `<section class="section">${head}</section><section class="section">${U.card({ title: 'Numbers', body: wait })}</section>`;
    if (!d.history_start) {
      return `<section class="section">${head}</section><section class="section">${U.card({ title: 'Numbers', body: U.empty('The history starts with the next data load', 'From then on every daily number keeps each value it takes, so this page can show what any moment after it looked like. Earlier moments are not known.', 'clock-rotate-left') })}</section>`;
    }
    const unknown = (d.unknown || []).length ? `<p class="card-note">Not known at ${moment}: ${(d.unknown || []).map((s) => esc(srcName(s))).join(', ')}. Their history had not started yet${d.starts ? ` (${(d.unknown || []).map((s) => (d.starts[s] ? `${esc(srcName(s))} from ${esc(U.when(d.starts[s]))}` : `${esc(srcName(s))}: no load since`)).join(' · ')})` : ''}.</p>` : '';

    // Numbers by source.
    const nums = (d.numbers || []).filter((n) => NV.showAll || n.change);
    const dayChips = (n) => (n.days || []).slice(0, 10).map((day) => `<button type="button" class="nh-day" data-nh-day="${esc(`${n.source}|${day}`)}">${esc(U.dshort(day))}</button>`).join(' ') + ((n.days || []).length > 10 ? ` <small>+${(n.days || []).length - 10}</small>` : '');
    const numTable = nums.length ? U.table([
      { t: 'Source', f: (n) => `${esc(srcName(n.source))} ${U.tzTag(n.source)}` },
      { t: 'Number', f: (n) => `${esc(n.label)}${n.label !== n.metric ? `<span class="change-sub"><code>${esc(n.metric)}</code></span>` : ''}` },
      { t: 'At the moment', num: 1, f: (n) => val(n, n.then) },
      { t: 'Now', num: 1, f: (n) => val(n, n.now) },
      { t: 'Change', num: 1, f: change },
      { t: 'Days that changed', f: dayChips },
    ], nums) : U.empty(`Nothing changed since ${U.when(NV.at)}`, 'Every daily number of these dates is the same now as at that moment.', 'circle-check');
    const numCard = U.card({
      title: `Numbers that changed since ${U.when(NV.at)}`,
      sub: `${U.fmt(d.changed || 0)} of ${U.fmt((d.numbers || []).length)} numbers changed. Sums of each source's daily facts for the dates; a page can show part of them (one campaign, one country).`,
      right: `<span class="nh-right"><button type="button" class="btn btn-ghost" id="nh-all">${NV.showAll ? 'Changed only' : 'Show all numbers'}</button><button type="button" class="btn btn-secondary" id="nh-csv">${U.icon('download')} CSV</button></span>`,
      body: `${unknown}${numTable}<p class="card-note">Click a day to see every value it took. Tables loaded whole (landing sessions by UTM tags, the customer path, attribution) have no history; their numbers are always the last load's.</p>`,
    });

    // By campaign.
    const camps = (d.campaigns || []).slice(0, 60);
    const campCard = camps.length ? U.card({
      title: 'Changes by campaign',
      sub: `${U.fmt((d.campaigns || []).length)} campaign numbers changed since ${esc(U.when(NV.at))}${(d.campaigns || []).length > 60 ? ', the 60 largest shown' : ''}`,
      body: U.table([
        { t: 'Campaign', f: (c) => `<span class="mono">${esc(c.campaign)}</span><span class="change-sub">${esc(I().programName(A.channels ? A.channels.campaignKey(c.campaign === '(not set)' ? '' : c.campaign) : ''))}</span>` },
        { t: 'Source', f: (c) => `${esc(srcName(c.source))} ${U.tzTag(c.source)}` },
        { t: 'Number', f: (c) => esc(c.label) },
        { t: 'At the moment', num: 1, f: (c) => val(c, c.then) },
        { t: 'Now', num: 1, f: (c) => val(c, c.now) },
        { t: 'Change', num: 1, f: change },
      ], camps),
    }) : '';

    // Late data by day.
    const late = (d.late || []).filter((l) => l.first_at || l.before != null);
    const lateCard = U.card({
      title: 'Late data by day',
      sub: 'Spend and clicks of the ad platforms, GA4 sessions, PostHog accounts and HubSpot contacts: each day as it was first loaded (or when the history started) and now.',
      body: late.length ? U.table([
        { t: 'Day', f: (l) => `${esc(U.dshort(l.date))} ${U.tzTag(l.source)}` },
        { t: 'Source', f: (l) => esc(srcName(l.source)) },
        { t: 'Number', f: (l) => esc(l.label) },
        { t: 'First loaded', num: 1, f: (l) => (l.before != null ? `${val(l, l.before)}<span class="change-sub">when the history started</span>` : `${val(l, l.first)}<span class="change-sub">${esc(U.when(l.first_at))}</span>`) },
        { t: 'At the moment', num: 1, f: (l) => val(l, l.then) },
        { t: 'Now', num: 1, f: (l) => val(l, l.now) },
        { t: 'Moved since', num: 1, f: (l) => change({ money: l.money, change: l.moved, pct: (l.before != null ? l.before : l.first) ? l.moved / Math.abs(l.before != null ? l.before : l.first) : null }) },
        { t: 'Loads that changed it', num: 1, f: (l) => `${U.fmt(l.loads_changed)}${l.last_change ? `<span class="change-sub">last ${esc(U.when(l.last_change))}</span>` : ''}` },
        { t: '', f: (l) => `<button type="button" class="btn btn-ghost btn-sm" data-nh-day="${esc(`${l.source}|${l.date}`)}">Every value</button>` },
      ], late) : U.empty('No day loaded since the history started', 'Each day appears here after its first load.', 'hourglass-half'),
    });

    // One day of one source.
    let dayCard = '';
    if (NV.day) {
      const v = NV.day, dd = v.data || {};
      const body = v.status === 'error' ? U.empty('Could not load the day', esc(v.error), 'triangle-exclamation') : v.status !== 'loaded' ? '<p class="card-note">Loading…</p>'
        : (dd.facts || []).length ? U.table([
          { t: 'Number', f: (f) => `${esc(f.label)}${f.label !== f.metric ? `<span class="change-sub"><code>${esc(f.metric)}</code></span>` : ''}` },
          { t: 'Breakdown', f: (f) => (f.dim ? `<span class="mono">${esc(f.dim)}: ${esc(f.dim_value)}</span>` : '<span class="text-muted">total</span>') },
          { t: 'Values, oldest first', f: (f) => f.entries.map((e) => `<span class="nh-val"><b>${esc(f.metric === 'ad_spend' ? U.money(e.value) : U.fmt(e.value))}</b> ${e.at ? esc(U.when(e.at)) : 'before the history'}</span>`).join('<span class="nh-arrow">→</span>') },
        ], dd.facts) + (dd.total > (dd.facts || []).length ? `<p class="card-note">${U.fmt(dd.total - dd.facts.length)} more not shown.</p>` : '')
          : U.empty('No value changed on this day', 'Every number of this day kept the value it was first loaded with.', 'circle-check');
      dayCard = U.card({ title: `Every value of ${srcName(v.source)} on ${U.dshort(v.date)}`, sub: `Days in ${esc(U.zone(v.source))}${dd.first ? ` · first loaded ${esc(U.when(dd.first))}, last ${esc(U.when(dd.last))}` : ''}`,
        right: '<button type="button" class="btn btn-ghost" id="nh-day-close">Close</button>', body });
    }
    return `<section class="section">${head}</section>${dayCard ? `<section class="section" id="nh-day-card">${dayCard}</section>` : ''}<section class="section">${numCard}</section>${campCard ? `<section class="section">${campCard}</section>` : ''}<section class="section">${lateCard}</section>`;
  }

  function csv() {
    const d = NV.data || {}, c = I().cell;
    const lines = [['source', 'metric', 'number', 'days_from', 'days_to', 'at_moment_bogota', 'value_at_moment', 'value_now', 'change', 'days_that_changed'].join(',')];
    for (const n of d.numbers || []) lines.push([n.source, n.metric, n.label, d.from, d.to, A.ui.when(d.at), n.then, n.now, n.change, (n.days || []).join(' ')].map(c).join(','));
    A.ui.download(`number-history-${String(d.from)}-${String(d.to)}.csv`, lines.join('\n'));
  }
  function mount(el) {
    const set = (iso) => { if (iso) { NV.at = iso; NV.chosen = true; NV.status = 'idle'; redraw(); } };
    const at = el.querySelector('#nh-at');
    if (at) at.addEventListener('change', () => set(fromLocal(at.value)));
    el.querySelectorAll('[data-nh-at]').forEach((b) => b.addEventListener('click', () => set(b.dataset.nhAt)));
    const ld = el.querySelector('#nh-load');
    if (ld) ld.addEventListener('change', () => set(ld.value));
    const src = el.querySelector('#nh-source');
    if (src) src.addEventListener('change', () => { NV.source = src.value; NV.status = 'idle'; redraw(); });
    const all = el.querySelector('#nh-all');
    if (all) all.addEventListener('click', () => { NV.showAll = !NV.showAll; redraw(); });
    const dl = el.querySelector('#nh-csv');
    if (dl) dl.addEventListener('click', csv);
    el.querySelectorAll('[data-nh-day]').forEach((b) => b.addEventListener('click', () => {
      const [s, day] = b.dataset.nhDay.split('|');
      openDay(s, day);
      setTimeout(() => { const card = document.getElementById('nh-day-card'); if (card && card.scrollIntoView) card.scrollIntoView({ behavior: 'smooth', block: 'start' }); }, 50);
    }));
    const close = el.querySelector('#nh-day-close');
    if (close) close.addEventListener('click', () => { NV.day = null; redraw(); });
  }
  A.views.numhistory = { title: 'Number history', render, mount };
  A.numberHistory = { presets, rounds, toLocal, fromLocal };
})(window.App);
