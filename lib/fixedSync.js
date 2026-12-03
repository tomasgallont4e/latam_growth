'use strict';
// Fixed sync for the Rocket readout of the LATAM Daily: weekdays at 4:30 pm Bogotá, so the readout copied from the
// Rocket view carries that afternoon's data. It runs apart from the automatic sync every SYNC_EVERY_HOURS hours
// (server.js autoSync) and never calls Clarity, whose data export allows only a few calls a day
// (lib/connectors.js CLARITY_CALLS). Bogotá is UTC-5 all year, without daylight saving.
//
// Service variables: FIXED_SYNC=0 turns it off (AUTO_SYNC=0 turns off both); FIXED_SYNC_AT=HH:MM changes the
// Bogotá time (default 16:30).

const BOGOTA_OFFSET_MIN = -5 * 60;
const DEFAULT_AT = { hour: 16, minute: 30 };
const SKIP = new Set(['clarity']);

// "16:30" -> { hour: 16, minute: 30 }; anything else -> the default.
function parseAt(value) {
  const m = /^\s*(\d{1,2}):(\d{2})\s*$/.exec(String(value || ''));
  if (!m) return { ...DEFAULT_AT };
  const hour = Number(m[1]), minute = Number(m[2]);
  return hour <= 23 && minute <= 59 ? { hour, minute } : { ...DEFAULT_AT };
}

// The first weekday (Monday to Friday) at `at` Bogotá time strictly after `now`, as a Date.
function nextRun(now = new Date(), at = DEFAULT_AT) {
  const offset = BOGOTA_OFFSET_MIN * 60e3;
  const local = new Date(now.getTime() + offset); // Bogotá wall clock read with the UTC getters
  const day = new Date(Date.UTC(local.getUTCFullYear(), local.getUTCMonth(), local.getUTCDate(), at.hour, at.minute));
  for (let i = 0; i < 8; i++) {
    const weekday = day.getUTCDay();
    if (weekday >= 1 && weekday <= 5 && day.getTime() > local.getTime()) return new Date(day.getTime() - offset);
    day.setUTCDate(day.getUTCDate() + 1);
  }
  throw new Error('no weekday found'); // unreachable: a week always has a weekday
}

// Connector keys the fixed sync runs, in the connectors' order: every configured one except Clarity.
function sourcesFor(keys, isConfigured = () => true) {
  return keys.filter((k) => !SKIP.has(k) && isConfigured(k));
}

function enabled(env = process.env) {
  return env.AUTO_SYNC !== '0' && env.FIXED_SYNC !== '0';
}

module.exports = { BOGOTA_OFFSET_MIN, DEFAULT_AT, SKIP, parseAt, nextRun, sourcesFor, enabled };
