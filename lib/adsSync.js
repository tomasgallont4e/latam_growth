'use strict';
// Full and delta loads of the ad platforms (asked 2026-12-14). Until then every sync of Google Ads, Meta, LinkedIn Ads
// and Reddit Ads read each platform's whole history since the launch date, four times a day. Now:
//   - full: the whole history (each connector's own start date), once every ADS_FULL_EVERY_DAYS days (default 30), on
//     the first sync that finds no full load on record (the first one after this change), and with "Full reload" in
//     Data sources;
//   - delta: only the last ADS_DELTA_DAYS days (default 7: the platforms still adjust spend, clicks and conversions for
//     a few days) on every other sync. ingest() then replaces the daily facts of that range only, and the older days
//     stay as the last full load left them.
// Snapshots are tables for a window, so a delta is merged with the stored ones (mergeDelta). Other sources are not
// touched: plan() answers null and they keep reading their whole window.
const ADS_SOURCES = ['google_ads', 'meta', 'linkedin_ads', 'reddit_ads', 'tiktok_ads'];
const DAY = 864e5;
const DATE = /^\d{4}-\d{2}-\d{2}$/;
// Same size as lib/connectors.js chunkSnapshots: ingest keeps at most 1000 rows per snapshot, and 20 parts at most.
const CHUNK = 1000, MAX_CHUNKS = 20;
const iso = (t) => new Date(t).toISOString().slice(0, 10);
const whole = (v, d) => (Number.isFinite(Number(v)) && Number(v) >= 1 ? Math.floor(Number(v)) : d);

function settings(env = process.env) {
  return { deltaDays: whole(env.ADS_DELTA_DAYS, 7), fullEveryDays: whole(env.ADS_FULL_EVERY_DAYS, 30) };
}

// What the next sync of a source reads, from its stored status (lib/ingest.js writes last_full and full_from):
// { mode: 'full', reason } or { mode: 'delta', from, last_full }; null for a source that is not an ad platform.
function plan(source, status, { full = false, now = Date.now(), env = process.env } = {}) {
  if (!ADS_SOURCES.includes(source)) return null;
  const { deltaDays, fullEveryDays } = settings(env);
  const last = Date.parse((status && status.last_full) || '');
  if (full) return { mode: 'full', reason: 'asked' };
  if (!Number.isFinite(last) || !DATE.test(String((status && status.full_from) || ''))) return { mode: 'full', reason: 'no full load on record' };
  if (now - last >= fullEveryDays * DAY) return { mode: 'full', reason: `last full load ${iso(last)}, ${fullEveryDays} days or more ago` };
  return { mode: 'delta', from: iso(now - (deltaDays - 1) * DAY), last_full: iso(last) };
}

const available = (s) => !!(s && Array.isArray(s.rows) && s.rows[0] && s.rows[0].available === true);
const stamp = (s) => String(s.pulled_at || s.to || '');
const clean = ({ key, from, to, note, rows }) => ({ key, from, to, note, rows });

// The delta's snapshots merged with the stored ones of the same source (store.list('snapshot') rows):
//   - a table split in parts (a head whose row has `chunks`, then key_1..N, lib/connectors.js chunkSnapshots): the
//     stored rows dated before the delta plus the delta's rows, cut into parts again;
//   - a table whose every row has a date: the same, in one snapshot;
//   - <campaign>_boosts (LinkedIn boosts): the delta's boosts plus the stored ones it no longer sees;
//   - any other table (coverage rows, settings, currency): the delta's rows, over the stored window.
// The merged window starts where the stored one did. A table the stored load could not read (available false) keeps
// the delta's window, so it never claims days nobody read. A table the delta could not read while the stored one
// could throws: the sync then fails like any failed pull and what is stored stays as it was.
function mergeDelta(snapshots, stored, from) {
  const mine = (stored || []).filter((s) => s && s.key);
  const latest = (key) => mine.filter((s) => s.key === key).sort((a, b) => stamp(b).localeCompare(stamp(a)))[0] || null;
  const fresh = snapshots || [];
  const byKey = new Map(fresh.map((s) => [s.key, s]));
  const isHead = (s) => !!(s && Array.isArray(s.rows) && s.rows[0] && Object.prototype.hasOwnProperty.call(s.rows[0], 'chunks'));
  const heads = new Set([...byKey.keys()].filter((k) => isHead(byKey.get(k)) || isHead(latest(k))));
  const partNo = (key, head) => (key.startsWith(`${head}_`) && /^\d+$/.test(key.slice(head.length + 1)) ? Number(key.slice(head.length + 1)) : null);
  const parts = (list, head, of) => list.filter((s) => partNo(s.key, head) != null && (!of || (s.from === of.from && s.to === of.to)))
    .sort((a, b) => partNo(a.key, head) - partNo(b.key, head));
  const headOf = (key) => [...heads].find((h) => partNo(key, h) != null) || null;
  const before = (r) => r && DATE.test(String(r.date || '')) && r.date < from;
  const out = [];

  for (const head of heads) {
    const nh = byKey.get(head), sh = latest(head);
    if (!available(nh) && available(sh)) throw new Error(`${head} could not be read for the last days (${String((nh.rows[0] || {}).reason || 'no reason given').slice(0, 120)}); the stored data stays as it was`);
    if (!available(nh) || !available(sh)) { out.push(nh, ...parts(fresh, head)); continue; }
    const rows = parts(fresh, head).flatMap((s) => s.rows || []).concat(parts(mine, head, sh).flatMap((s) => s.rows || []).filter(before));
    const note = (parts(fresh, head)[0] || {}).note || '';
    const cut = [];
    for (let i = 0; i < rows.length && cut.length < MAX_CHUNKS; i += CHUNK) cut.push({ key: `${head}_${cut.length + 1}`, from: sh.from, to: nh.to, note, rows: rows.slice(i, i + CHUNK) });
    out.push({ ...nh, from: sh.from, rows: [{ ...nh.rows[0], rows: rows.length, chunks: cut.length, truncated: !!nh.rows[0].truncated || rows.length > CHUNK * MAX_CHUNKS }] }, ...cut);
  }

  for (const s of fresh) {
    if (heads.has(s.key) || headOf(s.key)) continue;
    const st = latest(s.key);
    // A table with its own window (the brand accounts read the last 60 days whatever the sync reads) stays as it is.
    if (!st || s.from !== from) { out.push(s); continue; }
    const rows = Array.isArray(s.rows) ? s.rows : [];
    const first = rows[0];
    if (first && typeof first.available === 'boolean') {
      if (!first.available && available(st)) throw new Error(`${s.key} could not be read for the last days (${String(first.reason || 'no reason given').slice(0, 120)}); the stored data stays as it was`);
      out.push(first.available && available(st) ? { ...s, from: st.from < s.from ? st.from : s.from } : s);
    } else if (rows.length && rows.every((r) => r && DATE.test(String(r.date || '')))) {
      out.push({ ...s, from: st.from, rows: rows.concat((st.rows || []).filter(before)) });
    } else if (/_boosts$/.test(s.key)) {
      const seen = new Set(rows.map((r) => r && r.campaign_id));
      out.push({ ...s, from: st.from, rows: rows.concat((st.rows || []).filter((r) => r && !seen.has(r.campaign_id))) });
    } else {
      out.push({ ...s, from: st.from < s.from ? st.from : s.from });
    }
  }
  return out.map(clean);
}

// One log line per ads sync: which mode ran, why, and the window it read.
function logLine(source, p, load, result) {
  if (!p) return null;
  const what = p.mode === 'delta' ? `delta ${p.from}..${load.to} (last full ${p.last_full})` : `full ${load.from}..${load.to} (${p.reason})`;
  return `ads sync ${source} ${what}: ${result.metrics} daily rows, ${result.snapshots} tables`;
}

module.exports = { ADS_SOURCES, settings, plan, mergeDelta, logLine };
