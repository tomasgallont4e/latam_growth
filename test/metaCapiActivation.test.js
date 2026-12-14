'use strict';
// Activation events for Meta (QualifiedIdea, BuilderActivated): their own switch, never touching the
// CompleteRegistration job that runs live.
const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('crypto');
const capi = require('../lib/metaCapi');

const sha = (v) => crypto.createHash('sha256').update(v).digest('hex');
const NOW = Date.parse('2026-12-14T15:00:00Z');
const ago = (days) => Math.floor(NOW / 1000) - Math.round(days * 86400);

function memStore(rows = []) {
  const items = [...rows];
  return {
    items,
    list: async (kind) => items.filter((i) => i.kind === kind).map((i) => ({ ...i.data, _k: i.k })),
    upsert: async (kind, k, data) => { items.push({ kind, k, data }); },
  };
}

const UA = 'Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 Chrome/131 Mobile';
const reg = (over = {}) => ({
  uid: 'u1', ts: ago(2), email: 'ana@example.com', fn: 'Ana', ln: 'Pérez', name: 'Ana Pérez', company: '',
  method: 'google', build_mode: 'scratch', is_test: '', qa: 0, src: 'an', med: 'paid_social', camp: 'launch_meta_otros_202612',
  ua: UA, ip: '190.1.2.3', country: 'CO', fburl: '', ...over,
});
const act = (over = {}) => ({
  uid: 'u1', qts: ago(1), qlen: '55', qstep: 'idea_submitted', bts: 0, bstep: '',
  email: ' Ana@Example.com ', fn: 'Ana', ln: 'Pérez', name: 'Ana Pérez', company: '', method: 'google', build_mode: 'scratch',
  is_test: '', qa: 0, src: 'an', med: 'paid_social', camp: 'launch_meta_otros_202612',
  ua: UA, ip: '190.1.2.3', country: 'CO', fbid: '', fburl: '', fbts: 0, fbinit: '', pinurl: '', firstts: ago(2), fbc_raw: '', fbp_raw: '', ...over,
});

const KEYS = ['META_CAPI_ACTIVATION', 'META_CAPI_ACTIVATION_TEST_CODE', 'CAPI_IDEA_MIN_CHARS', 'META_CAPI_TEST_CODE', 'META_CAPI_LIVE', 'CAPI_EVERY_MINUTES', 'HUBSPOT_TOKEN', ...capi.REQUIRED];
function withEnv(vars, fn) {
  const prev = Object.fromEntries(KEYS.map((k) => [k, process.env[k]]));
  for (const k of KEYS) delete process.env[k];
  Object.assign(process.env, vars);
  return Promise.resolve(fn()).finally(() => { for (const k of KEYS) { if (prev[k] === undefined) delete process.env[k]; else process.env[k] = prev[k]; } });
}
const noHubspot = async () => new Map();

test('activation mode: off unless META_CAPI_ACTIVATION says otherwise; test needs its own code', () => withEnv({}, () => {
  assert.equal(capi.activationMode(), 'off');
  process.env.META_CAPI_ACTIVATION = 'dry'; assert.equal(capi.activationMode(), 'dry');
  process.env.META_CAPI_ACTIVATION = 'test'; assert.equal(capi.activationMode(), 'dry', 'test without a code never sends');
  process.env.META_CAPI_TEST_CODE = 'REGCODE'; assert.equal(capi.activationMode(), 'dry', 'the registrations test code is not borrowed');
  process.env.META_CAPI_ACTIVATION_TEST_CODE = 'TEST42'; assert.equal(capi.activationMode(), 'test');
  process.env.META_CAPI_ACTIVATION = 'live'; assert.equal(capi.activationMode(), 'live');
  process.env.META_CAPI_ACTIVATION = '1'; assert.equal(capi.activationMode(), 'live');
  process.env.META_CAPI_ACTIVATION = 'off'; assert.equal(capi.activationMode(), 'off');
}));

test('off: run() is the registrations job alone, with no activation query and no activation key', async () => withEnv({}, async () => {
  let sends = 0;
  const r = await capi.run({
    store: memStore(), rows: [reg()], now: NOW, hubspot: noHubspot,
    activationRows: { get length() { throw new Error('activation rows must not be read when off'); } },
    send: async () => { sends++; return {}; },
  });
  assert.equal(r.mode, 'dry');
  assert.equal(r.activation, undefined);
  assert.equal(sends, 0);
  assert.ok(!capi.logLine(r).includes('| act'));
}));

test('steps: QualifiedIdea from the idea, BuilderActivated from the builder step, each at its own time', () => withEnv({}, () => {
  const steps = capi.activationSteps(act({ bts: ago(0.5), bstep: 'analysis_ready' }));
  assert.deepEqual(steps.map((s) => [s.name, s.id]), [['QualifiedIdea', 'qidea_u1'], ['BuilderActivated', 'builder_u1']]);
  assert.equal(steps[0].ts, ago(1));
  assert.deepEqual(steps[0].custom, { content_name: 'idea_submitted', idea_min_chars: 40, idea_length: 55 });
  assert.deepEqual(steps[1].custom, { content_name: 'analysis_ready' });
  // The first qualifying step was a builder step (no idea length).
  const viaBuilder = capi.activationSteps(act({ qlen: '', qstep: 'project_imported', bts: ago(1), bstep: 'project_imported' }));
  assert.deepEqual(viaBuilder[0].custom, { content_name: 'project_imported', idea_min_chars: 40 });
  assert.deepEqual(capi.activationSteps(act({ uid: '' })), []);
  assert.deepEqual(capi.activationSteps(act({ qts: 0 })), []);
}));

test('event: same hashed matching as CompleteRegistration, custom event name and its own event_id', () => withEnv({}, () => {
  const [step] = capi.activationSteps(act());
  const e = capi.buildActivationEvent({ ...act(), ts: step.ts }, step);
  const r = capi.buildEvent(reg({ email: ' Ana@Example.com ' }));
  assert.equal(e.event_name, 'QualifiedIdea');
  assert.equal(e.event_id, 'qidea_u1');
  assert.equal(e.event_time, ago(1));
  assert.equal(e.action_source, 'website');
  assert.deepEqual(e.user_data.em, [sha('ana@example.com')]);
  assert.deepEqual(e.user_data.external_id, r.user_data.external_id, 'same external_id as the registration, so Meta joins them');
  assert.deepEqual(e.user_data.country, [sha('co')]);
  assert.equal(e.user_data.client_user_agent, UA);
  assert.ok(!JSON.stringify(e).toLowerCase().includes('ana@example.com'));
}));

test('a click seen after the account but before the idea is sent with the idea (not with the registration)', () => withEnv({}, () => {
  const created = ago(3);
  const click = ago(2);
  const row = act({ qts: ago(1), fbid: 'IwAR123', fbts: click, firstts: created });
  const [step] = capi.activationSteps(row);
  const e = capi.buildActivationEvent({ ...row, ts: step.ts }, step);
  assert.equal(e.user_data.fbc, `fb.1.${click * 1000}.IwAR123`);
  const asRegistration = capi.buildEvent({ ...reg(), ts: created, fbid: 'IwAR123', fbts: click, firstts: created });
  assert.equal(asRegistration.user_data.fbc, undefined);
  // A click after the step itself is never sent.
  const late = act({ qts: ago(1), fbid: 'IwAR9', fbts: ago(0.5) });
  const [s2] = capi.activationSteps(late);
  assert.equal(capi.buildActivationEvent({ ...late, ts: s2.ts }, s2).user_data.fbc, undefined);
}));

test('dry: builds both events, skips internal, test, e-mail-less and old steps, sends nothing', async () => withEnv({ META_CAPI_ACTIVATION: 'dry' }, async () => {
  let sends = 0;
  const rows = [
    act({ bts: ago(0.5), bstep: 'analysis_ready' }),
    act({ uid: 'u2', email: 'dev@think4ever.com' }),
    act({ uid: 'u3', is_test: 'true' }),
    act({ uid: 'u4', email: '' }),
    act({ uid: 'u5', qts: ago(9), bts: ago(1), bstep: 'ui_built' }),
    act({ uid: 'u6', camp: 'qa_utm_check_20261202', src: 'test', med: 'test' }),
  ];
  const r = await capi.runActivation({ store: memStore(), rows, now: NOW, hubspot: noHubspot, send: async () => { sends++; return {}; } });
  assert.equal(r.mode, 'dry');
  assert.equal(sends, 0);
  assert.deepEqual(r.event_ids.sort(), ['builder_u1', 'builder_u5', 'qidea_u1']);
  assert.deepEqual(r.by_event, { QualifiedIdea: 1, BuilderActivated: 2 });
  assert.deepEqual(r.skipped, { internal: 1, test: 2, no_email: 1, older_than_7_days: 1 });
  assert.equal(r.with_country, 3);
}));

test('test mode: newest 25 only, with the activation test code, nothing recorded', async () => withEnv({ META_CAPI_ACTIVATION: 'test', META_CAPI_ACTIVATION_TEST_CODE: 'TEST42' }, async () => {
  const rows = Array.from({ length: 40 }, (_, i) => act({ uid: `u${i}`, email: `p${i}@example.com`, qts: ago(5) + i * 600 }));
  const calls = [];
  const store = memStore();
  const r = await capi.runActivation({ store, rows, now: NOW, hubspot: noHubspot, send: async (batch, code) => { calls.push({ n: batch.length, code, first: batch[0].event_time }); return { events_received: batch.length }; } });
  assert.equal(r.mode, 'test');
  assert.equal(calls.length, 1);
  assert.equal(calls[0].code, 'TEST42');
  assert.equal(calls[0].n, capi.ACT_TEST_MAX);
  assert.equal(calls[0].first, ago(5) + 39 * 600, 'newest first');
  assert.equal(r.events_received, 25);
  assert.equal(store.items.length, 0);
}));

test('live: each event once, in its own store kind; registrations go on as before', async () => withEnv({ META_CAPI_ACTIVATION: 'live', META_CAPI_LIVE: '1' }, async () => {
  const store = memStore();
  const sent = [];
  const send = async (batch, code) => { sent.push({ names: batch.map((e) => e.event_name), code }); return { events_received: batch.length }; };
  const opts = { store, rows: [reg()], activationRows: [act({ bts: ago(0.5), bstep: 'analysis_ready' })], send, now: NOW, hubspot: noHubspot };
  const r1 = await capi.run(opts);
  assert.equal(r1.mode, 'live');
  assert.equal(r1.sent, 1);
  assert.equal(r1.activation.mode, 'live');
  assert.equal(r1.activation.sent, 2);
  assert.deepEqual(sent.map((s) => s.names), [['CompleteRegistration'], ['QualifiedIdea', 'BuilderActivated']]);
  assert.ok(sent.every((s) => s.code === ''), 'live sends carry no test code');
  assert.deepEqual(store.items.filter((i) => i.kind === capi.ACT_STORE_KIND).map((i) => i.k).sort(), ['builder_u1', 'qidea_u1']);
  assert.deepEqual(store.items.filter((i) => i.kind === capi.STORE_KIND).map((i) => i.k), ['u1']);
  const line = capi.logLine(r1);
  assert.ok(line.startsWith('capi live eligible 1 sent 1 received 1 '), 'the registrations part of the line does not change');
  assert.ok(line.includes('| act live eligible 2 sent 2 received 2 qualified 1 builder 1'));
  const r2 = await capi.run(opts);
  assert.equal(r2.sent, 0);
  assert.equal(r2.activation.sent, 0);
  assert.deepEqual(r2.activation.skipped, { already_sent: 2 });
}));

test('an activation failure is reported and never hides the registrations', async () => withEnv({ META_CAPI_ACTIVATION: 'live', META_CAPI_LIVE: '1' }, async () => {
  const store = memStore();
  let n = 0;
  const send = async (batch) => { n++; if (batch[0].event_name !== 'CompleteRegistration') throw new Error('Meta 400 bad event'); return { events_received: batch.length }; };
  const r = await capi.run({ store, rows: [reg()], activationRows: [act()], send, now: NOW, hubspot: noHubspot });
  assert.equal(r.sent, 1);
  assert.equal(r.activation.error, 'Meta 400 bad event');
  assert.ok(capi.logLine(r).includes('| act live error Meta 400 bad event'));
  assert.equal(n, 2);
}));

test('dry preview from the admin endpoint never sends activation events either', async () => withEnv({ META_CAPI_ACTIVATION: 'live', META_CAPI_LIVE: '1' }, async () => {
  let n = 0;
  const r = await capi.run({ store: memStore(), forceDry: true, rows: [reg()], activationRows: [act()], send: async () => { n++; return {}; }, now: NOW, hubspot: noHubspot });
  assert.equal(n, 0);
  assert.equal(r.activation.mode, 'dry');
  assert.equal(r.activation.eligible, 1);
}));

test('HubSpot fills the click when PostHog has none, before the step', async () => withEnv({ META_CAPI_ACTIVATION: 'dry' }, async () => {
  const visit = ago(3);
  const hubspot = async (emails) => new Map(emails.map((e) => [String(e).trim().toLowerCase(), { url: 'https://go.think4ever.com/latam?utm_source=an&fbclid=HS77', ts: visit }]));
  const r = await capi.runActivation({ store: memStore(), rows: [act()], now: NOW, hubspot });
  assert.equal(r.with_fbc, 1);
  assert.equal(r.with_fbc_hubspot, 1);
}));

test('idea threshold: CAPI_IDEA_MIN_CHARS, default 40, inside the PostHog query', () => withEnv({}, () => {
  assert.equal(capi.ideaMinChars(), 40);
  const sql = capi.activationSql();
  assert.ok(sql.includes("event = 'idea_submitted' AND toInt(properties.length) >= 40"));
  for (const e of capi.BUILDER_EVENTS) assert.ok(sql.includes(`'${e}'`));
  assert.ok(sql.includes('INTERVAL 7 DAY') && sql.includes('INTERVAL 30 DAY'));
  assert.ok(sql.includes("coalesce(toString(properties.$lib), '') = 'web'"), 'browser data only from browser events');
  assert.ok(sql.includes('LIMIT 10000'));
  process.env.CAPI_IDEA_MIN_CHARS = '25';
  assert.equal(capi.ideaMinChars(), 25);
  assert.ok(capi.activationSql().includes('>= 25'));
  process.env.CAPI_IDEA_MIN_CHARS = 'abc';
  assert.equal(capi.ideaMinChars(), 40);
  assert.ok(capi.activationSql('1; DROP').includes('>= 40'), 'only a number reaches the query');
  assert.equal(capi.ACT_COLS.length, (sql.split(' FROM (')[0].match(/,/g) || []).length + 1, 'one column name per selected column');
}));

test('timer: a tick runs when registrations are dry but activation events are on', async () => withEnv({
  META_PIXEL_ID: '1', META_CAPI_TOKEN: 't', POSTHOG_HOST: 'h', POSTHOG_PROJECT_ID: '1', POSTHOG_API_KEY: 'k', META_CAPI_ACTIVATION: 'test', META_CAPI_ACTIVATION_TEST_CODE: 'T1',
}, async () => {
  let runs = 0;
  const log = { log() {}, error() {} };
  const s = capi.startSchedule({ runJob: async () => { runs++; return { mode: 'dry', eligible: 0, sent: 0 }; }, log, setIntervalFn: () => null });
  await s.tick();
  assert.equal(runs, 1);
  process.env.META_CAPI_ACTIVATION = 'off';
  await s.tick();
  assert.equal(runs, 1, 'nothing would be sent: no run');
}));
