'use strict';
// History of each number (asked 2026-12-16, analyst list item 16): what the dashboard showed at a given moment, for
// example when a report was written, and what it shows now after late data.
//
// Every daily fact (kind metric: source, metric, date, dim, dim_value) keeps the values it took. lib/ingest.js calls
// prepare() ahead of a load's writes and commit() once the load is stored:
//   - one record per source and day (kind numhist, key 'source|date'):
//       { source, date, first, last, f: { 'metric|dim|dim_value': [[t, value], ...] } }
//     t is the time of the load in ms. t 0 is the value that was already stored when the history of that day started.
//   - a day with no record was not loaded again since the history started, so its numbers then and now are the same.
//   - a fact that a load clears (the source no longer returns it) gets the value 0.
// The value of a fact at a moment T is its last entry at or before T. A fact with no entry by then is 0: that load had
// not brought it yet. Before the history of a source started (kind numhiststart) nothing is known.
// Only the daily facts are kept. Tables that a load replaces whole (snapshots such as landing sessions by UTM, the
// customer path or attribution) have no history.
const KIND = 'numhist';
const START_KIND = 'numhiststart';
const KEEP_DAYS = 120;
const MAX_ENTRIES = 60;
const DATE = /^\d{4}-\d{2}-\d{2}$/;

const round = (v) => Math.round((Number(v) || 0) * 1e4) / 1e4;
const addDays = (d, n) => new Date(Date.parse(`${d}T12:00:00Z`) + n * 864e5).toISOString().slice(0, 10);
const recKey = (source, date) => `${source}|${date}`;
const factKey = (r) => [r.metric, r.dim || '', r.dim_value || ''].join('|');
// A metric store key is 'source|metric|date|dim|dim_value', and dim_value can hold '|' itself (utm tags).
function parseMetricKey(k) {
  const p = String(k || '').split('|');
  if (p.length < 4 || !DATE.test(p[2] || '')) return null;
  return { source: p[0], date: p[2], fact: [p[1], p[3] || '', p.slice(4).join('|')].join('|') };
}
function parseFact(fact) {
  const p = String(fact || '').split('|');
  return { metric: p[0], dim: p[1] || '', dim_value: p.slice(2).join('|') };
}
const lastValue = (entries) => (entries && entries.length ? entries[entries.length - 1][1] : undefined);
// The value at T (ms) of one fact: its last entry at or before T, 0 if there is none.
function valueAt(entries, T) {
  let v = 0;
  for (const [t, x] of entries || []) { if (t <= T) v = x; else break; }
  return v;
}

// Records for the days of a load that have none yet, from the facts stored before the load (rows of kind metric with
// _k): each fact starts with [0, value]. days: the 'source|date' keys to create.
function seed(days, storedRows) {
  const out = new Map();
  for (const k of days) {
    const [source, date] = k.split('|');
    out.set(k, { source, date, first: null, last: null, f: {} });
  }
  for (const r of storedRows || []) {
    const p = parseMetricKey(r._k);
    if (!p) continue;
    const rec = out.get(recKey(p.source, p.date));
    if (rec && Number.isFinite(Number(r.value)) && round(r.value) !== 0) rec.f[p.fact] = [[0, round(r.value)]];
  }
  return out;
}

// The days a load touches: the dates of the facts it writes and of the stored facts it may clear.
function daysOf(source, written, mayClear) {
  const days = new Set();
  for (const r of written || []) if (r && DATE.test(r.date || '')) days.add(recKey(source, r.date));
  for (const k of mayClear || []) { const p = parseMetricKey(k); if (p) days.add(recKey(source, p.date)); }
  return days;
}

// Adds the load's values to the records (a Map 'source|date' -> record, changed in place) and returns the keys of the
// records that changed. written: the metric rows the load stored; removed: the metric keys it cleared; at: ISO time.
function apply(records, { source, written = [], removed = [], at }) {
  const t = Date.parse(at);
  if (!Number.isFinite(t)) return new Set();
  const changed = new Set();
  const put = (date, fact, value) => {
    const k = recKey(source, date);
    let rec = records.get(k);
    if (!rec) { rec = { source, date, first: null, last: null, f: {} }; records.set(k, rec); }
    const v = round(value), was = lastValue(rec.f[fact]);
    if (was === v || (was === undefined && v === 0)) return;
    const list = rec.f[fact] || (rec.f[fact] = []);
    list.push([t, v]);
    // Keep the start of a fact and its latest values.
    if (list.length > MAX_ENTRIES) list.splice(1, list.length - MAX_ENTRIES);
    changed.add(k);
  };
  for (const r of written) if (r && DATE.test(r.date || '') && Number.isFinite(Number(r.value))) put(r.date, factKey(r), r.value);
  for (const key of removed) { const p = parseMetricKey(key); if (p && p.source === source) put(p.date, p.fact, 0); }
  // Every day the load carried counts as read at t, changed or not.
  for (const k of daysOf(source, written, removed)) {
    const rec = records.get(k);
    if (!rec) continue;
    const firstRead = !rec.first;
    if (firstRead) rec.first = t;
    rec.last = t;
    if (firstRead) changed.add(k);
  }
  return changed;
}

// The record keys older than KEEP_DAYS before `today`.
const prunable = (keys, today, keep = KEEP_DAYS) => keys.filter((k) => { const d = String(k).split('|')[1] || ''; return DATE.test(d) && d < addDays(today, -keep); });

// ---------- reading

// Names for the numbers people know; any other fact keeps its metric name.
const LABEL = {
  ad_spend: 'Spend', ad_clicks: 'Clicks', ad_impressions: 'Impressions', ad_results: 'Results (as the platform counts them)',
  ad_landing_page_views: 'Landing page views', ad_link_clicks: 'Link clicks', ad_outbound_clicks: 'Outbound clicks', ad_platform_clicks: 'Clicks (all)',
  ga_sessions: 'Sessions', ga_users: 'Users', ga_new_users: 'New users', ga_engaged_sessions: 'Engaged sessions', ga_paid_sessions: 'Paid sessions',
  ga_signup_start_users: 'Sign-up start users (GA4)', ga_page_views: 'Page views',
  ph_exec_accounts: 'Accounts', ph_accounts: 'Accounts (all types)', ph_accounts_utm: 'Accounts by first-touch tags', ph_builders_utm: 'Builders by first-touch tags',
  ph_activated_utm: 'Activated by first-touch tags', ph_projects_utm: 'Projects by first-touch tags', ph_signup_starts_utm: 'Sign-up starts by tags',
  ph_signup_starts: 'Sign-up starts', ph_signups: 'Sign-ups', ph_active_users: 'Active users', ph_builders_origin: 'Builders by origin', ph_accounts_origin: 'Accounts by origin',
  contacts: 'Contacts', sessions: 'Sessions (HubSpot)', pageviews: 'Page views (HubSpot)', new_visitors: 'New visitors (HubSpot)',
};
// The numbers each source is followed by, day by day, on the "Late data" table.
const HEADLINE = [
  [/^(google_ads|meta|reddit_ads|tiktok_ads|linkedin_ads)(_|$)/, ['ad_spend', 'ad_clicks']],
  [/^ga4$/, ['ga_sessions']],
  [/^posthog$/, ['ph_exec_accounts']],
  [/^hubspot$/, ['contacts']],
];
const headlineOf = (source) => (HEADLINE.find(([re]) => re.test(source)) || [null, []])[1];
const MONEY = new Set(['ad_spend']);
// The campaign a fact belongs to, for the facts kept by campaign or by first-touch tags (source|medium|campaign|content).
function campaignOf(dim, value) {
  if (dim === 'campaign') return String(value || '');
  if (dim === 'utm') return String(value || '').split('|')[2] || '';
  return null;
}

// What changed between a moment (at, ISO) and now, for the days from..to.
// records: kind numhist rows; starts: { source: ISO } (kind numhiststart); metrics: the stored daily facts, for the days
// no load touched since the history started (their value then is their value now); source: one source or all.
function view({ records = [], starts = {}, metrics = [], at, from, to, source = '', now = Date.now() } = {}) {
  const T = Date.parse(at || '');
  const startMs = Object.fromEntries(Object.entries(starts || {}).map(([k, v]) => [k, Date.parse(v)]).filter(([, v]) => Number.isFinite(v)));
  const historyStart = Object.values(startMs).length ? Math.min(...Object.values(startMs)) : null;
  const inDays = (d) => (!from || d >= from) && (!to || d <= to);
  const totals = new Map(), camps = new Map(), late = new Map(), unknown = new Set();
  for (const rec of records) {
    if (!rec || !rec.f || !inDays(String(rec.date || '')) || (source && rec.source !== source)) continue;
    const known = Number.isFinite(startMs[rec.source]) && Number.isFinite(T) && T >= startMs[rec.source];
    if (!known) unknown.add(rec.source);
    const heads = headlineOf(rec.source);
    for (const [fact, entries] of Object.entries(rec.f)) {
      const { metric, dim, dim_value } = parseFact(fact);
      const nowV = lastValue(entries) || 0;
      const thenV = known ? valueAt(entries, T) : null;
      const tk = `${rec.source}|${metric}`;
      const t = totals.get(tk) || { source: rec.source, metric, label: LABEL[metric] || metric, money: MONEY.has(metric), then: known ? 0 : null, now: 0, days: new Set(), facts: 0 };
      t.now += nowV;
      if (known) t.then += thenV;
      if (known && round(thenV) !== round(nowV)) t.days.add(rec.date);
      t.facts += 1;
      totals.set(tk, t);
      const camp = campaignOf(dim, dim_value);
      if (camp != null && known && round(thenV) !== round(nowV)) {
        const ck = `${tk}|${camp}`;
        const c = camps.get(ck) || { source: rec.source, metric, label: LABEL[metric] || metric, money: MONEY.has(metric), campaign: camp || '(not set)', then: 0, now: 0 };
        c.then += thenV; c.now += nowV;
        camps.set(ck, c);
      }
      if (heads.includes(metric) && rec.first) {
        const lk = `${rec.source}|${metric}|${rec.date}`;
        const l = late.get(lk) || { source: rec.source, metric, label: LABEL[metric] || metric, money: MONEY.has(metric), date: rec.date, before: 0, has_before: false,
          first_at: rec.first ? new Date(rec.first).toISOString() : null, first: 0, then: known ? 0 : null, now: 0, loads: new Set(), last_change: 0 };
        l.now += nowV;
        if (known) l.then += thenV;
        if (entries[0] && entries[0][0] === 0) { l.before += entries[0][1]; l.has_before = true; }
        if (rec.first) l.first += valueAt(entries, rec.first);
        for (const [et] of entries) if (et > 0) { l.loads.add(et); if (et > l.last_change) l.last_change = et; }
        late.set(lk, l);
      }
    }
  }
  // Days without a record: the same then and now.
  const withRecord = new Set(records.filter((r) => r && r.f).map((r) => recKey(r.source, r.date)));
  for (const m of metrics) {
    if (!m || !inDays(String(m.date || '')) || (source && m.source !== source) || withRecord.has(recKey(m.source, m.date))) continue;
    const known = Number.isFinite(startMs[m.source]) && Number.isFinite(T) && T >= startMs[m.source];
    if (!known) unknown.add(m.source);
    const tk = `${m.source}|${m.metric}`;
    const t = totals.get(tk) || { source: m.source, metric: m.metric, label: LABEL[m.metric] || m.metric, money: MONEY.has(m.metric), then: known ? 0 : null, now: 0, days: new Set(), facts: 0 };
    const v = Number(m.value) || 0;
    t.now += v;
    if (known && t.then != null) t.then += v;
    if (!known) t.then = null;
    t.facts += 1;
    totals.set(tk, t);
  }
  const diff = (o) => ({ ...o, then: o.then == null ? null : round(o.then), now: round(o.now), change: o.then == null ? null : round(o.now - o.then),
    pct: o.then == null || !o.then ? null : round((o.now - o.then) / Math.abs(o.then)) });
  const numbers = [...totals.values()].map((t) => diff({ ...t, days: [...t.days].sort() }))
    .sort((a, b) => (b.money - a.money) || Math.abs(b.change || 0) - Math.abs(a.change || 0) || a.source.localeCompare(b.source) || a.metric.localeCompare(b.metric));
  const campaigns = [...camps.values()].map(diff).filter((c) => c.change)
    .sort((a, b) => (b.money - a.money) || Math.abs(b.change) - Math.abs(a.change)).slice(0, 300);
  const lateDays = [...late.values()].map((l) => {
    const first = l.first_at ? round(l.first) : null;
    return {
      source: l.source, metric: l.metric, label: l.label, money: l.money, date: l.date,
      before: l.has_before ? round(l.before) : null, first_at: l.first_at, first, then: l.then == null ? null : round(l.then), now: round(l.now),
      // The change since the day was first loaded with the history on (or since the value it had when the history started).
      moved: round(l.now - (l.has_before ? l.before : first || 0)),
      loads_changed: l.loads.size, last_change: l.last_change ? new Date(l.last_change).toISOString() : null,
    };
  }).sort((a, b) => a.source.localeCompare(b.source) || a.metric.localeCompare(b.metric) || b.date.localeCompare(a.date));
  return {
    at: Number.isFinite(T) ? new Date(T).toISOString() : null, from: from || null, to: to || null, source: source || null,
    history_start: historyStart ? new Date(historyStart).toISOString() : null,
    starts: Object.fromEntries(Object.entries(startMs).map(([k, v]) => [k, new Date(v).toISOString()])),
    unknown: [...unknown].sort(), changed: numbers.filter((n) => n.change).length,
    numbers, campaigns, late: lateDays, generated_at: new Date(now).toISOString(),
  };
}

// Every value one day of one source took: the facts that changed at least once since their start, newest change first.
function dayDetail(rec) {
  if (!rec || !rec.f) return null;
  const facts = Object.entries(rec.f).map(([fact, entries]) => {
    const p = parseFact(fact);
    return { ...p, label: LABEL[p.metric] || p.metric, entries: entries.map(([t, v]) => ({ at: t ? new Date(t).toISOString() : null, value: v })) };
  }).filter((x) => x.entries.length > 1 || (x.entries[0] && x.entries[0].at))
    .sort((a, b) => String((b.entries[b.entries.length - 1] || {}).at || '').localeCompare(String((a.entries[a.entries.length - 1] || {}).at || '')));
  return { source: rec.source, date: rec.date, first: rec.first ? new Date(rec.first).toISOString() : null, last: rec.last ? new Date(rec.last).toISOString() : null, facts: facts.slice(0, 500), total: facts.length };
}

// ---------- store (lib/ingest.js)

// Before a load's writes: the records of the days it touches, the missing ones started from the stored facts.
// mayClear: the stored metric keys the load can clear (its owned keys).
async function prepare(store, source, metrics, mayClear) {
  const days = [...daysOf(source, (metrics || []).filter((r) => r && DATE.test(r.date || '')), mayClear)];
  const records = new Map();
  if (!days.length) return { source, records, rows: [] };
  for (const r of await store.getMany(KIND, days)) { const { _k, _at, ...rec } = r; records.set(_k, rec); }
  const missing = days.filter((k) => !records.has(k));
  if (missing.length) {
    const want = new Set(missing.map((k) => k.split('|')[1]));
    const keys = (await store.keys('metric', `${source}|`)).filter((k) => { const p = parseMetricKey(k); return p && p.source === source && want.has(p.date); });
    const stored = keys.length ? await store.getMany('metric', keys) : [];
    for (const [k, rec] of seed(missing, stored)) records.set(k, rec);
  }
  return { source, records, rows: [] };
}
// After the load: the new values, the start of the source's history, and the records older than KEEP_DAYS removed.
async function commit(store, hist, { removed = [], at }) {
  const changed = apply(hist.records, { source: hist.source, written: hist.rows, removed, at });
  for (const k of changed) await store.upsert(KIND, k, hist.records.get(k));
  if (!(await store.getMany(START_KIND, [hist.source])).length) await store.upsert(START_KIND, hist.source, { source: hist.source, at });
  const old = prunable(await store.keys(KIND, `${hist.source}|`), String(at).slice(0, 10));
  if (old.length) await store.removeKeys(KIND, old);
  return changed.size;
}

module.exports = { prepare, commit, KIND, START_KIND, KEEP_DAYS, recKey, factKey, parseMetricKey, valueAt, seed, daysOf, apply, prunable, view, dayDetail, headlineOf, LABEL };
