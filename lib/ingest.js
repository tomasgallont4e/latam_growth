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
//   status?:   { state, note } }

const store = require('./store');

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

  for (const r of p.metrics || []) {
    if (!DATE.test(r.date || '') || !r.metric || !Number.isFinite(Number(r.value))) continue;
    const row = { source: src, metric: str(r.metric, 60), date: r.date, dim: str(r.dim, 40), dim_value: str(r.dim_value), value: Number(r.value) };
    const k = [src, row.metric, row.date, row.dim, row.dim_value].join('|');
    await store.upsert('metric', k, row);
    written.metric.add(k);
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
    }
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
  const prev = (await store.list('source')).find((x) => x._k === src) || {};
  const status = {
    ...prev,
    state: (p.status && p.status.state) || 'connected',
    note: (p.status && p.status.note) || prev.note || '',
    last_sync: p.pulled_at || new Date().toISOString(),
    window: p.from && p.to ? `${p.from} to ${p.to}` : prev.window || '',
  };
  // Ad platforms (lib/adsSync.js): when the last full load ran and where it started, which decides the next mode.
  if (how === 'connector' && p.sync && (p.sync.mode === 'full' || p.sync.mode === 'delta')) {
    status.sync_mode = p.sync.mode;
    status.delta_from = p.sync.mode === 'delta' ? p.sync.from : '';
    if (p.sync.mode === 'full') { status.last_full = status.last_sync; status.full_from = p.from || ''; }
  }
  delete status._k; delete status._at;
  await store.upsert('source', src, status);
  const log = { source: src, at: new Date().toISOString(), how, metrics: m, snapshots: s, events: e, ...(status.sync_mode && p.sync ? { mode: p.sync.mode } : {}) };
  await store.upsert('synclog', `${log.at}|${src}`, log);
  return log;
}

module.exports = ingest;
