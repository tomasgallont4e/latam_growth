'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('crypto');
const capi = require('../lib/metaCapi');

const sha = (v) => crypto.createHash('sha256').update(v).digest('hex');
const NOW = Date.parse('2026-11-18T23:00:00Z');
const ts = (daysAgo) => Math.floor(NOW / 1000) - Math.round(daysAgo * 86400);

function memStore(rows = []) {
  const items = [...rows];
  return {
    items,
    list: async (kind) => items.filter((i) => i.kind === kind).map((i) => ({ ...i.data, _k: i.k })),
    upsert: async (kind, k, data) => { items.push({ kind, k, data }); },
  };
}

const row = (over = {}) => ({
  uid: 'u1', ts: ts(1), email: ' Ana@Example.com ', fn: 'Ana', ln: 'Pérez', name: 'Ana Pérez', company: '',
  method: 'google', build_mode: 'scratch', is_test: '', qa: 0, src: 'google', med: 'cpc', camp: 'early_builders_co_202611',
  ua: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/130', ip: '190.1.2.3', fburl: '', ...over,
});

function withEnv(vars, fn) {
  const keys = ['META_CAPI_TEST_CODE', 'META_CAPI_LIVE', 'CAPI_EVERY_MINUTES', 'HUBSPOT_TOKEN', ...capi.REQUIRED];
  const prev = Object.fromEntries(keys.map((k) => [k, process.env[k]]));
  for (const k of keys) delete process.env[k];
  Object.assign(process.env, vars);
  return Promise.resolve(fn()).finally(() => { for (const k of keys) { if (prev[k] === undefined) delete process.env[k]; else process.env[k] = prev[k]; } });
}

test('event: hashed email, names and account id; browser data only when present; event_id reg_<id>', () => {
  const e = capi.buildEvent(row());
  assert.equal(e.event_name, 'CompleteRegistration');
  assert.equal(e.event_id, 'reg_u1');
  assert.equal(e.action_source, 'website');
  assert.deepEqual(e.user_data.em, [sha('ana@example.com')]);
  assert.deepEqual(e.user_data.fn, [sha('ana')]);
  assert.deepEqual(e.user_data.ln, [sha('pérez')]);
  assert.deepEqual(e.user_data.external_id, [sha('u1')]);
  assert.equal(e.user_data.client_ip_address, '190.1.2.3');
  assert.ok(!JSON.stringify(e).includes('ana@example.com'), 'no plain email in the event');
  const noUa = capi.buildEvent(row({ ua: '', ip: '190.1.2.3' }));
  assert.equal(noUa.user_data.client_user_agent, undefined);
  assert.equal(noUa.user_data.client_ip_address, undefined, 'never an IP without the browser that sent it');
});

test('names fall back to the full name; fbc comes from an fbclid URL', () => {
  const e = capi.buildEvent(row({ fn: 'null', ln: '', name: 'Luis Carlos Gómez' }));
  assert.deepEqual(e.user_data.fn, [sha('luis')]);
  assert.deepEqual(e.user_data.ln, [sha('carlosgómez')]);
  assert.equal(capi.fbcFrom('https://go.think4ever.com/latam?fbclid=AbC123&x=1', 100), 'fb.1.100000.AbC123');
  assert.equal(capi.fbcFrom('https://go.think4ever.com/latam', 100), '');
});

test('internal, test, old and email-less accounts are left out', () => {
  const now = Math.floor(NOW / 1000);
  assert.equal(capi.skipReason(row(), now), '');
  assert.equal(capi.skipReason(row({ email: 'dev@think4ever.com' }), now), 'internal');
  assert.equal(capi.skipReason(row({ is_test: 'true' }), now), 'test');
  assert.equal(capi.skipReason(row({ qa: 1 }), now), 'test');
  assert.equal(capi.skipReason(row({ email: '' }), now), 'no_email');
  assert.equal(capi.skipReason(row({ uid: '' }), now), 'no_account_id');
  assert.equal(capi.skipReason(row({ ts: ts(8) }), now), 'older_than_7_days');
});

test('dry run sends nothing and returns no emails', async () => withEnv({}, async () => {
  let calls = 0;
  const r = await capi.run({ store: memStore(), rows: [row(), row({ uid: 'u2', email: 'x@think4ever.com' })], send: async () => { calls++; }, now: NOW });
  assert.equal(r.mode, 'dry');
  assert.equal(calls, 0);
  assert.equal(r.eligible, 1);
  assert.deepEqual(r.skipped, { internal: 1 });
  assert.deepEqual(r.event_ids, ['reg_u1']);
  assert.ok(!JSON.stringify(r).toLowerCase().includes('example.com'));
}));

test('test mode sends with the test code and records nothing', async () => withEnv({ META_CAPI_TEST_CODE: 'TEST123' }, async () => {
  const store = memStore();
  let code;
  const r = await capi.run({ store, rows: [row()], send: async (ev, c) => { code = c; return { events_received: ev.length }; }, now: NOW });
  assert.equal(r.mode, 'test');
  assert.equal(code, 'TEST123');
  assert.equal(r.events_received, 1);
  assert.equal(store.items.length, 0);
}));

test('live mode records each account and never sends it twice; forceDry overrides live', async () => withEnv({ META_CAPI_LIVE: '1' }, async () => {
  const store = memStore();
  let sent = 0;
  const send = async (ev) => { sent += ev.length; return { events_received: ev.length }; };
  const rows = [row(), row(), row({ uid: 'u3' })];
  const first = await capi.run({ store, rows, send, now: NOW });
  assert.equal(first.mode, 'live');
  assert.equal(first.sent, 2, 'duplicate rows of one account count once');
  const second = await capi.run({ store, rows, send, now: NOW });
  assert.equal(second.sent, 0);
  assert.deepEqual(second.skipped, { already_sent: 2 });
  assert.equal(sent, 2);
  const preview = await capi.run({ store: memStore(), rows, send, now: NOW, forceDry: true });
  assert.equal(preview.mode, 'dry');
  assert.equal(sent, 2);
}));

// 2026-12-11: fbc from the first fbclid, fbp only when captured, country from browser GeoIP, own 30-minute timer.
const H = 3600;
const fbRow = (over = {}) => row({ fbid: '', fburl: '', fbts: 0, fbinit: '', pinurl: '', firstts: 0, fbc_raw: '', fbp_raw: '', country: '', ...over });

test('fbc: built from the first event that carried the fbclid, with that event time in ms', () => {
  const created = ts(1);
  const url = 'https://go.think4ever.com/latam?utm_source=fb&fbclid=IwAR1abc_-X&x=1';
  const e = capi.buildEvent(fbRow({ ts: created, fburl: `${url} ${url}`, fbts: created - 2 * H, firstts: created - 3 * H }));
  assert.equal(e.user_data.fbc, `fb.1.${(created - 2 * H) * 1000}.IwAR1abc_-X`);
  const prop = capi.buildEvent(fbRow({ ts: created, fbid: 'IwPROP', fburl: 'https://go.think4ever.com/?fbclid=IwURL', fbts: created - H }));
  assert.equal(prop.user_data.fbc, `fb.1.${(created - H) * 1000}.IwPROP`, 'the fbclid property of that event wins over the URL text');
  // Unchanged: event_time is account_created, action_source website, the portal URL and reg_<id>.
  assert.equal(e.event_time, created);
  assert.equal(e.action_source, 'website');
  assert.equal(e.event_source_url, 'https://portal.think4ever.com/');
  assert.equal(e.event_id, 'reg_u1');
});

test('fbc: the person $initial_fbclid is the fallback, dated by the first event; no fbclid means no fbc', () => {
  const created = ts(1);
  const fromPerson = capi.buildEvent(fbRow({ ts: created, fbinit: 'IwINIT', firstts: created - 5 * H }));
  assert.equal(fromPerson.user_data.fbc, `fb.1.${(created - 5 * H) * 1000}.IwINIT`);
  const fromInitialUrl = capi.buildEvent(fbRow({ ts: created, pinurl: 'https://go.think4ever.com/latam?fbclid=IwPURL', firstts: created - H }));
  assert.equal(fromInitialUrl.user_data.fbc, `fb.1.${(created - H) * 1000}.IwPURL`);
  assert.equal(capi.buildEvent(fbRow({ ts: created, firstts: created - H })).user_data.fbc, undefined);
  assert.equal(capi.buildEvent(fbRow({ ts: created, fbinit: 'IwNOTIME' })).user_data.fbc, undefined, 'no time, no fbc');
});

test('fbc: a click first seen after the account was created is not sent', () => {
  const created = ts(1);
  assert.equal(capi.buildEvent(fbRow({ ts: created, fbid: 'IwLATE', fbts: created + 2 * H })).user_data.fbc, undefined);
  const skew = capi.buildEvent(fbRow({ ts: created, fbid: 'IwSKEW', fbts: created + 60 }));
  assert.equal(skew.user_data.fbc, `fb.1.${created * 1000}.IwSKEW`, 'a minute of clock skew is kept, dated at the account');
});

test('fbc and fbp: a captured Meta cookie value is sent as is; nothing is made up', () => {
  const created = ts(1);
  const real = capi.buildEvent(fbRow({ ts: created, fbc_raw: 'fb.1.1765000000000.IwCOOKIE', fbp_raw: 'fb.1.1765000000000.1234567890', fbid: 'IwOTHER', fbts: created - H }));
  assert.equal(real.user_data.fbc, 'fb.1.1765000000000.IwCOOKIE');
  assert.equal(real.user_data.fbp, 'fb.1.1765000000000.1234567890');
  const junk = capi.buildEvent(fbRow({ ts: created, fbc_raw: 'IwNOTACOOKIE', fbp_raw: 'abc' }));
  assert.equal(junk.user_data.fbc, undefined);
  assert.equal(junk.user_data.fbp, undefined);
  assert.ok(!('fbp' in capi.buildEvent(row()).user_data), 'no fbp key when no page captured it');
});

test('country: hashed two-letter code in lower case from browser GeoIP; anything else is left out', () => {
  assert.deepEqual(capi.buildEvent(fbRow({ country: 'CO' })).user_data.country, [sha('co')]);
  assert.deepEqual(capi.buildEvent(fbRow({ country: ' mx ' })).user_data.country, [sha('mx')]);
  for (const bad of ['', 'null', 'Colombia', 'COL', '1A']) assert.equal(capi.buildEvent(fbRow({ country: bad })).user_data.country, undefined, bad);
  assert.ok(!JSON.stringify(capi.buildEvent(fbRow({ country: 'CO' }))).includes('"co"'), 'never in plain text');
});

test('query: country, user agent and IP come only from browser events; fbclid from URLs, the event property or the person', () => {
  const sql = capi.ACCOUNTS_SQL;
  const line = (alias) => sql.split('\n').find((l) => l.trim().endsWith(`AS ${alias},`));
  for (const alias of ['ua', 'ip', 'country']) {
    assert.match(line(alias), /\$raw_user_agent.*> 20 AND .*\$lib.*= 'web'/, `${alias} only from browser events`);
    assert.ok(!/account_created/.test(line(alias)), `${alias} never from account_created`);
  }
  assert.match(line('country'), /\$geoip_country_code/);
  for (const k of ['properties.$current_url', 'properties.$initial_current_url', 'properties.$set_once.$initial_current_url', 'properties.fbclid', 'person.properties.$initial_fbclid']) assert.ok(sql.includes(k), k);
  assert.match(sql, /person_id IN \(SELECT person_id FROM events WHERE event = 'account_created' AND timestamp >= now\(\) - INTERVAL 7 DAY\)/);
  assert.match(sql, /LIMIT 10000$/);
});

const LIVE_ENV = { META_CAPI_LIVE: '1', META_PIXEL_ID: '1', META_CAPI_TOKEN: 't', POSTHOG_HOST: 'https://posthog.invalid', POSTHOG_PROJECT_ID: '1', POSTHOG_API_KEY: 'k' };
const quietLog = () => { const lines = []; return { lines, log: (...a) => lines.push(a.join(' ')), error: (...a) => lines.push(a.join(' ')) }; };
const fakeInterval = () => { const calls = []; return { calls, fn: (f, ms) => { calls.push(ms); return { unref() {} }; } }; };

test('schedule: every 30 minutes by default, CAPI_EVERY_MINUTES changes it (at least 5) and 0 turns it off', async () => {
  await withEnv({}, () => {
    assert.equal(capi.everyMinutes(), 30);
    const iv = fakeInterval();
    const s = capi.startSchedule({ runJob: async () => ({}), log: quietLog(), setIntervalFn: iv.fn });
    assert.equal(s.minutes, 30);
    assert.deepEqual(iv.calls, [30 * 60e3]);
  });
  await withEnv({ CAPI_EVERY_MINUTES: '15' }, () => assert.equal(capi.everyMinutes(), 15));
  await withEnv({ CAPI_EVERY_MINUTES: '2' }, () => assert.equal(capi.everyMinutes(), 5));
  await withEnv({ CAPI_EVERY_MINUTES: 'abc' }, () => assert.equal(capi.everyMinutes(), 30));
  await withEnv({ CAPI_EVERY_MINUTES: '0' }, () => {
    const iv = fakeInterval();
    assert.equal(capi.startSchedule({ runJob: async () => ({}), log: quietLog(), setIntervalFn: iv.fn }), null);
    assert.equal(iv.calls.length, 0);
  });
});

test('schedule: a tick does nothing in dry mode or without the variables', async () => {
  let runs = 0;
  const runJob = async () => { runs++; return {}; };
  const { META_CAPI_LIVE, ...dryEnv } = LIVE_ENV;
  await withEnv(dryEnv, async () => {
    const s = capi.startSchedule({ runJob, log: quietLog(), setIntervalFn: fakeInterval().fn });
    assert.equal(await s.tick(), null, 'dry mode');
  });
  await withEnv({ META_CAPI_LIVE }, async () => {
    const s = capi.startSchedule({ runJob, log: quietLog(), setIntervalFn: fakeInterval().fn });
    assert.equal(await s.tick(), null, 'variables missing');
  });
  assert.equal(runs, 0);
});

test('schedule: live ticks send new accounts once, skip a run already going, and log counts only', async () => withEnv(LIVE_ENV, async () => {
  const store = memStore();
  let sent = 0;
  const send = async (ev) => { sent += ev.length; return { events_received: ev.length }; };
  let rows = [fbRow({ uid: 'a1', country: 'CO' })];
  let running = false;
  // Same guard as server.js runCapi: a second run while one is going answers 409.
  const runJob = async () => {
    if (running) throw Object.assign(new Error('Conversions API job already running'), { status: 409 });
    running = true;
    try { return await capi.run({ store, rows, send, now: NOW }); } finally { running = false; }
  };
  const log = quietLog();
  const s = capi.startSchedule({ runJob, log, setIntervalFn: fakeInterval().fn });
  const first = await s.tick();
  assert.equal(first.sent, 1);
  assert.equal(first.with_country, 1);
  rows = [fbRow({ uid: 'a1', country: 'CO' }), fbRow({ uid: 'a2', email: 'b@example.org' })];
  const [second, overlap] = await Promise.all([s.tick(), s.tick()]);
  assert.equal(second.sent, 1, 'only the new account');
  assert.deepEqual(second.skipped, { already_sent: 1 });
  assert.equal(overlap, null, 'a tick while a run is going is skipped');
  assert.equal(sent, 2);
  assert.ok(log.lines.some((l) => l.includes('capi skipped')));
  assert.ok(log.lines.some((l) => /^capi live eligible 1 sent 1 received 1 browser 1 country 1 fbc 0 fbp 0 /.test(l)), log.lines.join('\n'));
  assert.ok(!log.lines.join('\n').toLowerCase().includes('example'), 'no emails in the log');
}));

test('server: the 30-minute timer starts with the automatic sync and goes through runCapi (one run at a time)', () => {
  const src = require('fs').readFileSync(require('path').join(__dirname, '..', 'server.js'), 'utf8');
  const auto = src.indexOf("process.env.AUTO_SYNC === '0'");
  const timer = src.indexOf('metaCapi.startSchedule({ runJob: () => runCapi() })');
  assert.ok(auto > 0 && timer > auto, 'started only when the automatic sync is on');
  assert.match(src, /if \(capiRunning\) throw/);
});

test('fbc from HubSpot: the first page view fills in when PostHog has no click; PostHog still wins', async () => withEnv({}, async () => {
  const created = ts(1);
  const visits = new Map([
    ['ana@example.com', { url: 'https://go.think4ever.com/latam?utm_source=an&fbclid=IwHUB_1&utm_campaign=x', ts: created - 2 * H }],
    ['bo@example.org', { url: 'https://go.think4ever.com/latam?fbclid=IwHUB_2', ts: created - H }],
    ['late@example.org', { url: 'https://go.think4ever.com/latam?fbclid=IwLATE', ts: created + 2 * H }],
    ['noclick@example.org', { url: 'https://go.think4ever.com/latam?utm_source=an', ts: created - H }],
  ]);
  let asked = [];
  const hubspot = async (emails) => { asked = emails; return visits; };
  const rows = [
    fbRow({ uid: 'a1', ts: created }),
    fbRow({ uid: 'a2', ts: created, email: 'bo@example.org', fbid: 'IwPOSTHOG', fbts: created - 3 * H }),
    fbRow({ uid: 'a3', ts: created, email: 'late@example.org' }),
    fbRow({ uid: 'a4', ts: created, email: 'noclick@example.org' }),
  ];
  const out = await capi.run({ store: memStore(), rows, hubspot, now: NOW });
  assert.equal(out.mode, 'dry');
  assert.equal(out.eligible, 4);
  assert.equal(out.with_fbc, 2, 'a1 from HubSpot, a2 from PostHog');
  assert.equal(out.with_fbc_hubspot, 1);
  assert.deepEqual(asked.sort(), [' Ana@Example.com ', 'late@example.org', 'noclick@example.org'].sort(), 'only accounts without a PostHog click are looked up');
  assert.ok(!JSON.stringify(out).toLowerCase().includes('example'), 'no emails in the summary');
  // The event itself: fbc from HubSpot dated by the first page view, in ms.
  const e = capi.buildEvent({ ...fbRow({ ts: created }), hs_first_url: visits.get('ana@example.com').url, hs_first_ts: created - 2 * H });
  assert.equal(e.user_data.fbc, `fb.1.${(created - 2 * H) * 1000}.IwHUB_1`);
  assert.equal(capi.buildEvent({ ...fbRow({ ts: created }), hs_first_url: 'https://go.think4ever.com/?fbclid=IwLATE', hs_first_ts: created + 2 * H }).user_data.fbc, undefined, 'a later visit is not sent');
  assert.equal(capi.logLine(out).includes(' fbc 2 fbp 0 fbc_hubspot 1 '), true, capi.logLine(out));
}));

test('HubSpot first visits: batch read by e-mail, 100 per call, 207 accepted, failures never stop the run', async () => withEnv({ HUBSPOT_TOKEN: 'tok' }, async () => {
  const calls = [];
  const fetchFn = async (url, opts) => {
    const body = JSON.parse(opts.body);
    calls.push({ url, auth: opts.headers.Authorization, n: body.inputs.length, idProperty: body.idProperty, props: body.properties });
    const results = body.inputs.slice(0, 2).map((x, i) => ({ properties: { email: x.id.toUpperCase(), hs_analytics_first_url: `https://go.think4ever.com/latam?fbclid=Iw${i}`, hs_analytics_first_timestamp: i ? '1765468931123' : '2026-12-11T16:02:11.000Z' } }));
    return { ok: false, status: 207, json: async () => ({ results }) };
  };
  const emails = Array.from({ length: 150 }, (_, i) => `p${i}@example.org`).concat(['P0@Example.org', 'no-at-sign']);
  const m = await capi.hubspotFirstVisits(emails, { fetchFn, log: quietLog() });
  assert.equal(calls.length, 2);
  assert.deepEqual(calls.map((c) => c.n), [100, 50]);
  assert.equal(calls[0].url, 'https://api.hubapi.com/crm/v3/objects/contacts/batch/read');
  assert.equal(calls[0].auth, 'Bearer tok');
  assert.equal(calls[0].idProperty, 'email');
  assert.deepEqual(calls[0].props, ['email', 'hs_analytics_first_url', 'hs_analytics_first_timestamp']);
  assert.equal(m.get('p0@example.org').ts, Math.floor(Date.parse('2026-12-11T16:02:11.000Z') / 1000));
  assert.equal(m.get('p1@example.org').ts, 1765468931);
  const log = quietLog();
  const failed = await capi.hubspotFirstVisits(['a@example.org'], { fetchFn: async () => ({ ok: false, status: 429, json: async () => ({}) }), log });
  assert.equal(failed.size, 0);
  const thrown = await capi.hubspotFirstVisits(['a@example.org'], { fetchFn: async () => { throw new Error('network down'); }, log });
  assert.equal(thrown.size, 0);
  assert.ok(log.lines.some((l) => l.includes('429')) && log.lines.some((l) => l.includes('network down')));
  assert.ok(!log.lines.join('\n').includes('example'), 'no emails in the log');
}));

test('HubSpot first visits: nothing is read without HUBSPOT_TOKEN', async () => withEnv({}, async () => {
  let calls = 0;
  const m = await capi.hubspotFirstVisits(['a@example.org'], { fetchFn: async () => { calls++; return {}; } });
  assert.equal(m.size, 0);
  assert.equal(calls, 0);
}));
