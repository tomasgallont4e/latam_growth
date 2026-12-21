'use strict';
// Applies a data load to the store. Same format for the seed files, the CSV import, the connectors
// and POST api/ingest:
// { source, pulled_at, from, to,
//   metrics:   [{ metric, date, dim?, dim_value?, value }]       daily facts, upserted
//   snapshots: [{ key, from, to, rows: [...], note? }]           tables for a fixed window, upserted
//   events:    [{ kind, date, ... }]                             replaces this source's events in [from, to]
//   notes:     [{ date, label, kind }]                           timeline notes, upserted
//   owns?:     { metrics: [prefix], snapshots: [prefix] }        connector loads only: what to clear first
//   range?:    { from }                                          connector loads only: a delta (lib/adsSync.js), daily
//                                                                facts are replaced from this date on, older ones stay
//   sync?:     { mode: 'full' | 'delta', ... }                   lib/adsSync.js plan(), kept in the source's status
//   status?:   { state, note }
//   changes?:  [{ id, at, who, ... }]                           ad platforms' change log (lib/changeLog.js): each change
//                                                                stored once as kind adchange, never cleared by a sync
//   change_log?: { available, reason?, from, to, read }          what the change log read, kept in the source's status
//   tz?:       IANA time zone the source counts its days in       kept as day_tz (lib/freshness.js)
//   ad_days?:  [{ date, ad_id, ad, ad_set, campaign, spend, impressions, clicks }]  connector loads only: facts per ad
//                                                                and day (lib/adResults.js), kind adday, replaced from
//                                                                range.from (or from) on; absent = keep what is stored }

const store = require('./store');
const freshness = require('./freshness');
const numberHistory = require('./numberHistory');

const SOURCE = /^[a-z0-9_]{2,30}$/;
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const OWNED = /^[a-z0-9_]{2,40}$/;
const str = (v, n = 120) => String(v == null ? '' : v).slice(0, n);

async function ingest(p, how = 'api') {
  if (!p || !SOURCE.test(p.source || '')) throw Object.assign(new Error('source missing or invalid'), { status: 400 });
  const src = p.source;
  let m = 0, s = 0, e = 0;

  // A connector returns the complete window it owns: the facts of that source it no longer returns are cleared, so
  // sample or obsolete metrics cannot remain visible after a successful live pull. The new facts are written first and
  // only then the stale ones removed, so a page loaded during a sync never finds the source empty (2026-12-14: the
  // Google Ads tables read "No Google Ads configuration yet" for the 30 s its sync took). Failed pulls never reach
  // ingest(), so the last successful result remains available.
  // A connector that covers only part of a source says so with `owns` (metric and snapshot key prefixes):
  // only those facts are cleared, and the rest of the source stays as it was.
  let owned = null;
  if (how === 'connector') {
    const prefixes = (list) => (Array.isArray(list) ? list.filter((x) => OWNED.test(x)) : []);
    const scope = p.owns ? { metric: prefixes(p.owns.metrics), snapshot: prefixes(p.owns.snapshots) } : { metric: [''], snapshot: [''] };
    owned = {};
    // A delta (lib/adsSync.js) replaces the daily facts from range.from on (the date is the third part of a metric key);
    // its snapshots come already merged with the stored ones, so they are replaced as usual.
    const since = p.range && DATE.test(p.range.from || '') ? p.range.from : null;
    for (const kind of ['metric', 'snapshot']) {
      owned[kind] = new Set();
      for (const pre of scope[kind]) {
        for (const k of await store.keys(kind, `${src}|${pre}`)) if (kind !== 'metric' || !since || String(k.split('|')[2] || '') >= since) owned[kind].add(k);
      }
    }
  }
  const written = { metric: new Set(), snapshot: new Set() };
  // History of each number (lib/numberHistory.js, asked 2026-12-16): the days this load touches, read before its writes.
  // A failure here never stops the load: the numbers are stored, only their history misses this load.
  let hist = null, cleared = [];
  if (how !== 'seed') {
    try { hist = await numberHistory.prepare(store, src, p.metrics, owned ? [...owned.metric] : []); }
    catch (e) { console.warn('number history: not read for', src, e.message); }
  }

  for (const r of p.metrics || []) {
    if (!DATE.test(r.date || '') || !r.metric || !Number.isFinite(Number(r.value))) continue;
    const row = { source: src, metric: str(r.metric, 60), date: r.date, dim: str(r.dim, 40), dim_value: str(r.dim_value), value: Number(r.value) };
    const k = [src, row.metric, row.date, row.dim, row.dim_value].join('|');
    await store.upsert('metric', k, row);
    written.metric.add(k);
    if (hist) hist.rows.push(row);
    m++;
  }
  for (const sn of p.snapshots || []) {
    if (!sn.key || !DATE.test(sn.from || '') || !DATE.test(sn.to || '')) continue;
    // Attribution reports have one row per date/UTM/landing/city combination.
    // A snapshot is one JSON cell in the managed MySQL service, so cap it at a
    // size that remains queryable; the UI renders its top 100 rows.
    const row = { source: src, key: str(sn.key, 40), from: sn.from, to: sn.to, note: str(sn.note, 300), rows: (sn.rows || []).slice(0, 1000), pulled_at: p.pulled_at || new Date().toISOString() };
    const k = [src, row.key, row.from, row.to].join('|');
    await store.upsert('snapshot', k, row);
    written.snapshot.add(k);
    s++;
  }
  if (owned) {
    for (const kind of ['metric', 'snapshot']) {
      const stale = [...owned[kind]].filter((k) => !written[kind].has(k));
      if (stale.length) await store.removeKeys(kind, stale);
      if (kind === 'metric') cleared = stale;
    }
  }
  if (hist) {
    try { await numberHistory.commit(store, hist, { removed: cleared, at: p.pulled_at || new Date().toISOString() }); }
    catch (e) { console.warn('number history: not saved for', src, e.message); }
  }
  if (Array.isArray(p.events) && DATE.test(p.from || '') && DATE.test(p.to || '')) {
    const old = (await store.list('event')).filter((x) => x.source === src && x.date >= p.from && x.date <= p.to);
    for (const x of old) await store.remove('event', x._k);
    let i = 0;
    for (const ev of p.events.slice(0, 5000)) {
      if (!DATE.test(ev.date || '')) continue;
      // The event's attribution (traffic source, channel) travels in `channel`; `source` is the load
      // source (which tool the event came from), so the two never overwrite each other again.
      // Stable key: the record id (e.g. the HubSpot contact id) when present, otherwise the
      // position in the load. A later sync replaces the row instead of adding a copy.
      const id = ev.id != null && String(ev.id) !== '' ? `c${str(ev.id, 60)}` : `n${i}`;
      i++;
      await store.upsert('event', `${src}|${ev.date}|${id}`, { ...ev, source: src, channel: str(ev.channel || ev.source || '', 60) });
      e++;
    }
  }
  for (const n of p.notes || []) {
    if (!DATE.test(n.date || '') || !n.label) continue;
    const id = n.id || `${n.date}-${src}-${str(n.label, 30).replace(/\W+/g, '-')}`;
    await store.upsert('note', id, { id, date: n.date, label: str(n.label, 140), kind: n.kind || 'other' });
  }
  // Facts per ad (lib/adResults.js, asked 2026-12-16): one row per source, day and ad, kept apart from the metrics so
  // api/data and every page that lists the metrics stay their size. The load's days are replaced: written first, then
  // the stored ones of those days it no longer has removed. A load without ad_days (the read failed) keeps them all.
  let a = 0;
  if (how === 'connector' && Array.isArray(p.ad_days)) {
    const since = p.range && DATE.test(p.range.from || '') ? p.range.from : DATE.test(p.from || '') ? p.from : '';
    const old = (await store.keys('adday', `${src}|`)).filter((k) => String(k.split('|')[1] || '') >= since);
    const wrote = new Set();
    for (const r of p.ad_days.slice(0, 60000)) {
      if (!r || !DATE.test(r.date || '') || r.ad_id == null || String(r.ad_id) === '' || (since && r.date < since)) continue;
      const k = `${src}|${r.date}|${str(r.ad_id, 80)}`;
      const row = { source: src, date: r.date, ad_id: str(r.ad_id, 80), ad: str(r.ad, 200), ad_set: str(r.ad_set, 200), campaign: str(r.campaign, 200),
        spend: Math.round((Number(r.spend) || 0) * 100) / 100, impressions: Number(r.impressions) || 0, clicks: Number(r.clicks) || 0 };
      await store.upsert('adday', k, row);
      wrote.add(k);
      a++;
    }
    const stale = old.filter((k) => !wrote.has(k));
    if (stale.length) await store.removeKeys('adday', stale);
  }
  // Change log (lib/changeLog.js): a change is immutable, so one already stored is not written again.
  let c = 0;
  if (Array.isArray(p.changes) && p.changes.length) {
    const have = new Set(await store.keys('adchange', `${src}|`));
    for (const ch of p.changes.slice(0, 20000)) {
      if (!ch || !ch.id || !ch.at) continue;
      const k = `${src}|${str(ch.id, 200)}`;
      if (have.has(k)) continue;
      await store.upsert('adchange', k, { ...ch, source: src });
      have.add(k);
      c++;
    }
  }
  const at = p.pulled_at || new Date().toISOString();
  // The value of each of the last days this load covers, against the previous loads: a day becomes final once it stays
  // the same for 24 hours of loads (lib/freshness.js "Data complete through").
  const values = freshness.dayValues(p);
  if (Object.keys(values).length) {
    const seen = (await store.list('dayseen')).find((x) => x._k === src) || null;
    await store.upsert('dayseen', src, freshness.observe(seen, values, at));
  }
  const prev = (await store.list('source')).find((x) => x._k === src) || {};
  const status = {
    ...prev,
    state: (p.status && p.status.state) || 'connected',
    note: (p.status && p.status.note) || prev.note || '',
    last_sync: at,
    window: p.from && p.to ? `${p.from} to ${p.to}` : prev.window || '',
  };
  if (p.tz) status.day_tz = str(p.tz, 60);
  if (p.change_log && typeof p.change_log === 'object') status.change_log = { ...p.change_log, reason: str(p.change_log.reason, 200), stored: c };
  // Ad platforms (lib/adsSync.js): when the last full load ran and where it started, which decides the next mode.
  if (how === 'connector' && p.sync && (p.sync.mode === 'full' || p.sync.mode === 'delta')) {
    status.sync_mode = p.sync.mode;
    status.delta_from = p.sync.mode === 'delta' ? p.sync.from : '';
    if (p.sync.mode === 'full') { status.last_full = status.last_sync; status.full_from = p.from || ''; }
  }
  delete status._k; delete status._at;
  await store.upsert('source', src, status);
  const log = { source: src, at: new Date().toISOString(), how, metrics: m, snapshots: s, events: e, ...(status.sync_mode && p.sync ? { mode: p.sync.mode } : {}), ...(c ? { changes: c } : {}), ...(a ? { ad_days: a } : {}) };
  await store.upsert('synclog', `${log.at}|${src}`, log);
  return log;
}

module.exports = ingest;
