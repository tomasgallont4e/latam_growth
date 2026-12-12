'use strict';
// Clarity's export allows 10 requests a day per project (lib/connectors.js, 2026-12-09). The restarts of 12-08 and
// 12-09 each spent three with an empty memory, and every sync after them got "429 Exceeded daily limit".
const test = require('node:test');
const assert = require('node:assert/strict');
const store = require('../lib/store');

// Each test loads the connectors again, so the cache starts empty as it does after a restart.
function freshConnectors() {
  delete require.cache[require.resolve('../lib/connectors')];
  return require('../lib/connectors').connectors;
}
const HOUR = 36e5;
const stored = (pulledAt) => ['live_insights', 'by_browser', 'by_acquisition'].map((key) => ({
  source: 'clarity', key, from: '2026-12-06', to: '2026-12-08', pulled_at: new Date(pulledAt).toISOString(),
  rows: [{ metric: 'Traffic', totalSessionCount: 120 }],
}));
function fakeClarity(t, answer) {
  const urls = [];
  t.mock.method(global, 'fetch', async (url) => {
    urls.push(String(url));
    const { status, body } = answer(String(url));
    return { ok: status < 400, status, text: async () => body };
  });
  return urls;
}
const limit = () => ({ status: 429, body: 'Exceeded daily limit' });
const ok = () => ({ status: 200, body: JSON.stringify([{ metricName: 'Traffic', information: [{ totalSessionCount: 130 }] }]) });

test.beforeEach(() => { process.env.CLARITY_TOKEN = 'x'; });

test('Clarity after a restart: a stored pull inside the window spends no request and keeps its time', async (t) => {
  const pulledAt = Date.now() - 2 * HOUR;
  t.mock.method(store, 'list', async (kind) => (kind === 'snapshot' ? stored(pulledAt) : []));
  const urls = fakeClarity(t, ok);
  const data = await freshConnectors().clarity();
  assert.equal(urls.length, 0);
  assert.equal(data.pulled_at, new Date(pulledAt).toISOString());
  assert.deepEqual(data.snapshots.map((s) => s.key), ['live_insights', 'by_browser', 'by_acquisition']);
});

test('Clarity: a 429 stops the run, and the next syncs wait for the window without asking again', async (t) => {
  t.mock.method(store, 'list', async () => []);
  const urls = fakeClarity(t, limit);
  const clarity = freshConnectors().clarity;
  await assert.rejects(clarity(), /^Error: 429 Exceeded daily limit$/);
  assert.equal(urls.length, 1);
  await assert.rejects(clarity(), /next Clarity request after/);
  assert.equal(urls.length, 1);
});

test('Clarity: with an old stored pull, a 429 keeps the stored data and its time, and the next sync asks nothing', async (t) => {
  const pulledAt = Date.now() - 30 * HOUR;
  t.mock.method(store, 'list', async (kind) => (kind === 'snapshot' ? stored(pulledAt) : []));
  const urls = fakeClarity(t, limit);
  const clarity = freshConnectors().clarity;
  const first = await clarity();
  assert.equal(urls.length, 1);
  assert.equal(first.pulled_at, new Date(pulledAt).toISOString());
  assert.equal(first.snapshots.find((s) => s.key === 'live_insights').rows[0].totalSessionCount, 120);
  await clarity();
  assert.equal(urls.length, 1);
});

test('Clarity: a good pull asks the three reports once and stamps the time of the request', async (t) => {
  t.mock.method(store, 'list', async () => []);
  const urls = fakeClarity(t, ok);
  const clarity = freshConnectors().clarity;
  const before = Date.now();
  const data = await clarity();
  assert.equal(urls.length, 3);
  assert.ok(Date.parse(data.pulled_at) >= before);
  assert.equal(data.snapshots.find((s) => s.key === 'live_insights').rows[0].totalSessionCount, 130);
  await clarity();
  assert.equal(urls.length, 3);
});
