'use strict';
// The global launch reads (public/js/launch.js READS, 6:00 pm on launch day and 9:00 am the next day, Bogota time) need
// PostHog read after their time, or the Global view shows them as waiting. The 6-hour sync seldom falls right after a read
// (on 2026-12-13 it ran at 2:22 pm and 8:22 pm), so the server also syncs PostHog on its own 3 minutes after each read.
// A PostHog sync already running then may have started before the read: wait for it and sync again.
const L = require('../public/js/launch');

const AFTER_MS = 3 * 60e3, RETRY_MS = 2 * 60e3, MAX_AHEAD_MS = 7 * 864e5, TRIES = 10;
const bogotaMs = (at) => Date.parse(`${at.replace(' ', 'T')}:00-05:00`);

// The reads still to come within a week, each with the moment its sync is due.
function plan(now = Date.now(), reads = L.READS) {
  return reads.map((r) => ({ key: r.key, at: r.at, due: bogotaMs(r.at) + AFTER_MS })).filter((r) => r.due > now && r.due - now <= MAX_AHEAD_MS);
}

// run(): the PostHog sync; busy(): whether one is running. Returns the reads it scheduled.
function schedule({ run, busy, log = console.log, warn = console.error, now = Date.now(), timer = setTimeout, reads = L.READS }) {
  const due = plan(now, reads);
  for (const r of due) {
    const go = async (left) => {
      if (busy()) {
        if (left > 0) { log(`launch read sync ${r.key}: PostHog is syncing, again in 2 min`); timer(() => go(left - 1), RETRY_MS); }
        return;
      }
      try { const res = await run(); log(`launch read sync ${r.key}: posthog ${res && res.metrics} ${res && res.events}`); }
      catch (e) {
        warn(`launch read sync ${r.key}:`, e.message);
        if (left > 0) timer(() => go(left - 1), RETRY_MS);
      }
    };
    timer(() => go(TRIES), r.due - now);
    log(`launch read sync ${r.key} scheduled for ${r.at} Bogota + 3 min`);
  }
  return due;
}

module.exports = { plan, schedule };
