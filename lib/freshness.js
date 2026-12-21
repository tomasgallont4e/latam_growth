'use strict';
// "Data complete through" per source (asked 2026-12-16), from the days that really arrived and stopped changing, not
// from the time of the last load. On 16 Dec Reddit Ads read 21 USD for 15 Dec in the morning and about 60 USD later the
// same day: a day the platform has sent is not yet a final day.
//   - Every load (lib/ingest.js) records, per day of its last HORIZON days, one value: the sum of every daily fact the
//     load carries for that day plus its events (observe). The record keeps since (the first load that saw the current
//     value) and seen (the last load that saw it), as kind dayseen, one record per source.
//   - A day is final once its value stayed the same for STABLE_HOURS of loads (seen - since >= 24 h) and a load saw it
//     at least STABLE_HOURS after the day ended (UTC midnight), so a day that read 0 while it was still running is not
//     final yet. Five dumps of api/data on 15-16 Dec showed every day of three days ago or older unchanged, and the
//     last two days still moving.
//   - A day older than the horizon counts as final: the ad platforms are re-read for the last ADS_DELTA_DAYS days only
//     (lib/adsSync.js, default 7, "the platforms still adjust spend, clicks and conversions for a few days").
//   - A day after the last day the source loaded, or before its first, is not received.
// Days are the source's own: Google Ads, Meta, Reddit Ads and GA4 send their time zone (day_tz); PostHog and LinkedIn
// count UTC days; without a known time zone the day is taken in Bogota and tz_known is false. Clarity keeps the last
// 72 hours only and has no days: it gets no date.
const { settings } = require('./adsSync');

const STABLE_HOURS = 24;
const STABLE_MS = STABLE_HOURS * 3600e3;
const DAY_TZ = { posthog: 'UTC', linkedin_ads: 'UTC', linkedin: 'UTC' };
const NO_DAYS = new Set(['clarity', 'gtm']);
const FALLBACK = 'America/Bogota';
const DATE = /^\d{4}-\d{2}-\d{2}$/;

const horizon = (env = process.env) => settings(env).deltaDays;
const validTz = (tz) => { if (!tz) return false; try { new Intl.DateTimeFormat('en-US', { timeZone: tz }); return true; } catch (e) { return false; } };
const addDays = (d, n) => new Date(Date.parse(`${d}T12:00:00Z`) + n * 864e5).toISOString().slice(0, 10);
const windowOf = (w) => { const m = /^(\d{4}-\d{2}-\d{2}) to (\d{4}-\d{2}-\d{2})$/.exec(String(w || '').trim()); return m && m[1] <= m[2] ? { from: m[1], to: m[2] } : null; };
const round = (v) => Math.round(v * 1e4) / 1e4;
const own = (o, k) => Object.prototype.hasOwnProperty.call(o, k);

// The value of each day the load covers, for its last `days` days: { 'YYYY-MM-DD': number }. A covered day without rows
// is 0 (the load read it and found nothing). A load without a valid `to` covers nothing.
function dayValues(p, days = horizon()) {
  const to = p && DATE.test(p.to || '') ? p.to : null;
  if (!to) return {};
  const start = p.range && DATE.test(p.range.from || '') ? p.range.from : DATE.test(p.from || '') ? p.from : to;
  const first = start > addDays(to, -(days - 1)) ? start : addDays(to, -(days - 1));
  const out = {};
  for (let d = first; d <= to; d = addDays(d, 1)) out[d] = 0;
  for (const r of p.metrics || []) if (r && own(out, r.date) && Number.isFinite(Number(r.value))) out[r.date] += Number(r.value);
  for (const e of Array.isArray(p.events) ? p.events : []) if (e && own(out, e.date)) out[e.date] += 1;
  for (const d of Object.keys(out)) out[d] = round(out[d]);
  return out;
}

// The next dayseen record from prev (or nothing), the values of this load and its time. Days older than the horizon
// of the newest day are dropped.
function observe(prev, values, at, days = horizon()) {
  const was = (prev && prev.days) || {};
  const out = { started: (prev && prev.started) || at, last: at, days: {} };
  const dates = Object.keys(values);
  const newest = [...dates, ...Object.keys(was)].sort().pop();
  const keepFrom = newest ? addDays(newest, -(days - 1)) : null;
  for (const [d, e] of Object.entries(was)) if (keepFrom && d >= keepFrom) out.days[d] = e;
  for (const d of dates) {
    const e = was[d];
    out.days[d] = e && e.v === values[d] ? { v: e.v, since: e.since, seen: at } : { v: values[d], since: at, seen: at };
  }
  return out;
}

// key: source key; status: { last_sync, window, day_tz }; seen: its dayseen record. null for a source without days.
// through: the last final day (every earlier day of the window is final too); received: the last day loaded;
// not_final: the days after `through` that arrived but are not final; days: the state of each day of the horizon.
function completeThrough(key, status, seen, { now = Date.now(), days = horizon() } = {}) {
  const s = status || {};
  if (NO_DAYS.has(key)) return null;
  const t = Date.parse(s.last_sync || '');
  const win = windowOf(s.window);
  if (!Number.isFinite(t) || !win) return null;
  const given = validTz(s.day_tz) ? s.day_tz : validTz(DAY_TZ[key]) ? DAY_TZ[key] : null;
  const hFrom = addDays(win.to, -(days - 1));
  const start = win.from > hFrom ? win.from : hFrom;
  const rec = (seen && seen.days) || {};
  const state = {};
  for (let d = start; d <= win.to; d = addDays(d, 1)) {
    const e = rec[d];
    const seenAt = e ? Date.parse(e.seen) : NaN;
    const ended = Date.parse(`${addDays(d, 1)}T00:00:00Z`);
    state[d] = e && seenAt - Date.parse(e.since) >= STABLE_MS && seenAt - ended >= STABLE_MS ? 'final' : 'not_final';
  }
  // Every day before the horizon counts as final; a window that starts inside the horizon has none.
  let through = win.from < start ? addDays(start, -1) : null;
  for (let d = start; d <= win.to && state[d] === 'final'; d = addDays(d, 1)) through = d;
  const started = Date.parse((seen && seen.started) || '');
  return {
    through, from: win.from, received: win.to, horizon_from: start, stable_hours: STABLE_HOURS,
    not_final: Object.keys(state).filter((d) => state[d] !== 'final' && (!through || d > through)),
    days: state,
    // The first day after the dayseen record starts, no day can be final yet: the page says it is still checking.
    checking_since: Number.isFinite(started) && now - started < STABLE_MS ? new Date(started).toISOString() : null,
    tz: given || FALLBACK, tz_known: !!given, as_of: new Date(t).toISOString(),
  };
}

// The state of one day of a source, from its completeThrough: 'final', 'not_final' or 'not_received'.
function dayState(complete, date) {
  if (!complete || !DATE.test(date || '')) return 'not_received';
  if (date > complete.received || date < complete.from) return 'not_received';
  if (complete.days && complete.days[date]) return complete.days[date];
  return date < complete.horizon_from ? 'final' : 'not_received';
}

module.exports = { completeThrough, dayValues, observe, dayState, DAY_TZ, STABLE_HOURS };
