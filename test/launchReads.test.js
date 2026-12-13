'use strict';
// lib/launchReads.js: PostHog is synced 3 minutes after each global launch read, so the reads never wait for the 6-hour sync.
const test = require('node:test');
const assert = require('node:assert/strict');
const { plan, schedule } = require('../lib/launchReads');

const READS = [{ key: 'first', at: '2026-12-13 18:00' }, { key: 'day', at: '2026-12-14 09:00' }];
const at = (iso) => Date.parse(iso);

test('the reads still to come are synced 3 minutes after their Bogota time', () => {
  const now = at('2026-12-13T21:30:00Z'); // 4:30 pm in Bogota
  const due = plan(now, READS);
  assert.deepEqual(due.map((r) => [r.key, new Date(r.due).toISOString()]), [['first', '2026-12-13T23:03:00.000Z'], ['day', '2026-12-14T14:03:00.000Z']]);
  assert.deepEqual(plan(at('2026-12-14T00:00:00Z'), READS).map((r) => r.key), ['day'], 'a read already past is left out');
  assert.deepEqual(plan(at('2026-12-01T00:00:00Z'), READS), [], 'nothing more than a week ahead');
});

test('a sync already running is waited for, and a failed one is tried again', async () => {
  const timers = [], logs = [];
  const timer = (fn, ms) => timers.push({ fn, ms });
  let busy = true, runs = 0, fail = true;
  const run = async () => { runs++; if (fail) { fail = false; throw new Error('PostHog 502'); } return { metrics: 10, events: 0 }; };
  schedule({ run, busy: () => busy, log: (l) => logs.push(l), warn: (l) => logs.push(l), now: at('2026-12-13T22:00:00Z'), timer, reads: READS });
  assert.deepEqual(timers.map((t) => t.ms), [63 * 60e3, (16 * 60 + 3) * 60e3]);
  await timers[0].fn(); // busy: waits
  assert.equal(runs, 0);
  assert.equal(timers[2].ms, 2 * 60e3);
  busy = false;
  await timers[2].fn(); // fails: tried again
  assert.equal(runs, 1);
  await timers[3].fn();
  assert.equal(runs, 2);
  assert.ok(logs.some((l) => /launch read sync first: posthog 10 0/.test(l)));
});
