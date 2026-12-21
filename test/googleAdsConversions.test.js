'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const g = require('../lib/googleAdsConversions');

const NOW = Date.parse('2026-12-16T20:00:00Z');
const NOW_S = Math.floor(NOW / 1000);
const ago = (hours) => NOW_S - Math.round(hours * 3600);
const ACTION = 'customers/9311614388/conversionActions/777';

function memStore(rows = []) {
  const items = [...rows];
  return {
    items,
    list: async (kind) => items.filter((i) => i.kind === kind).map((i) => ({ ...i.data, _k: i.k })),
    upsert: async (kind, k, data) => {
      const at = items.findIndex((i) => i.kind === kind && i.k === k);
      if (at >= 0) items[at] = { kind, k, data }; else items.push({ kind, k, data });
    },
    remove: async (kind, k) => { const at = items.findIndex((i) => i.kind === kind && i.k === k); if (at >= 0) items.splice(at, 1); },
  };
}

// An external account created 2 hours ago that clicked a Google ad 30 hours ago (HubSpot first visit).
const row = (over = {}) => ({
  uid: 'u1', ts: ago(2), email: ' Ana@Example.com ', name: 'Ana Pérez', company: '', is_test: '', qa: 0,
  src: 'google', med: 'cpc', camp: 'from-lovable-search-en', gclid: '', gurl: '', gts: 0, ginit: '', pinurl: '', firstts: ago(3), ...over,
});
const visit = (hoursAgo = 30, url = 'https://go.think4ever.com/ready?utm_source=google&utm_medium=cpc&gad_source=1&gclid=CjGCLID_hub') => ({ url, ts: ago(hoursAgo) });
const hubspotWith = (map) => async () => new Map(Object.entries(map));

function withEnv(vars, fn) {
  const keys = ['GOOGLE_ADS_CONVERSIONS', 'GOOGLE_ADS_CONVERSIONS_EVERY_MINUTES', 'GOOGLE_ADS_CONVERSION_ACTION_ID', 'HUBSPOT_TOKEN',
    'GOOGLE_ADS_CONVERSIONS_API', 'GOOGLE_DATAMANAGER_REFRESH_TOKEN', 'GOOGLE_ADS_LOGIN_CUSTOMER_ID', 'GOOGLE_ADS_DEVELOPER_TOKEN', 'GOOGLE_ADS_API_VERSION', ...g.REQUIRED];
  const prev = Object.fromEntries(keys.map((k) => [k, process.env[k]]));
  for (const k of keys) delete process.env[k];
  Object.assign(process.env, vars);
  g.resetBackoff();
  return Promise.resolve(fn()).finally(() => { for (const k of keys) { if (prev[k] === undefined) delete process.env[k]; else process.env[k] = prev[k]; } g.resetBackoff(); });
}
const ALL_VARS = Object.fromEntries(g.REQUIRED.map((k) => [k, 'x']));

test('conversion action: a bare id or the whole resource name; time in UTC with its offset', () => {
  assert.equal(g.conversionAction('777', '9311614388'), ACTION);
  assert.equal(g.conversionAction(ACTION, '1'), ACTION);
  assert.equal(g.conversionAction('abc', '9311614388'), '');
  assert.equal(g.conversionAction('', '9311614388'), '');
  assert.equal(g.googleTime(Date.parse('2026-12-16T15:04:05Z') / 1000), '2026-12-16 15:04:05+00:00');
});

test('mode: off unless GOOGLE_ADS_CONVERSIONS says dry, test or live', () => withEnv({}, () => {
  assert.equal(g.mode(), 'off');
  for (const [v, m] of [['dry', 'dry'], ['TEST', 'test'], ['live', 'live'], ['1', 'live'], ['nope', 'off']]) {
    process.env.GOOGLE_ADS_CONVERSIONS = v;
    assert.equal(g.mode(), m);
  }
}));

test('click: PostHog gclid first, else the HubSpot first visit; a click after the account is never used', () => {
  assert.deepEqual(g.clickOf(row({ gurl: 'https://portal.think4ever.com/?gclid=CjPH ', gts: ago(10) })), { gclid: 'CjPH', clickTs: ago(10), from: 'posthog' });
  assert.deepEqual(g.clickOf(row({ ginit: 'CjInit', firstts: ago(12) })), { gclid: 'CjInit', clickTs: ago(12), from: 'posthog' });
  const v = visit();
  assert.deepEqual(g.clickOf(row({ hs_first_url: v.url, hs_first_ts: v.ts })), { gclid: 'CjGCLID_hub', clickTs: v.ts, from: 'hubspot' });
  // HubSpot first visit an hour after the account: not the click that brought the account.
  assert.equal(g.clickOf(row({ ts: ago(5), hs_first_url: v.url, hs_first_ts: ago(4) })), null);
  // Two minutes after (clock slack): kept, and the conversion moves to one second after the click.
  const late = row({ ts: ago(10), hs_first_url: v.url, hs_first_ts: ago(10) + 120 });
  const click = g.clickOf(late);
  assert.equal(click.from, 'hubspot');
  const conv = g.buildConversion(late, click, ACTION);
  assert.equal(conv.conversionDateTime, g.googleTime(ago(10) + 121));
  assert.equal(conv.orderId, 'reg_u1');
  assert.equal(conv.gclid, 'CjGCLID_hub');
  assert.equal(conv.conversionAction, ACTION);
  assert.deepEqual(g.clickOf(row({ hs_first_url: 'https://go.think4ever.com/?gbraid=0AAA', hs_first_ts: ago(30) })), { braid: true });
  assert.equal(g.clickOf(row()), null);
});

test('click skips: under 6 hours waits, older than 30 days before the account, braid only, none', () => {
  assert.equal(g.clickSkip({ gclid: 'a', clickTs: ago(3) }, row(), NOW_S), 'click_under_6_hours');
  assert.equal(g.clickSkip({ gclid: 'a', clickTs: ago(7) }, row(), NOW_S), '');
  assert.equal(g.clickSkip({ gclid: 'a', clickTs: ago(2 + 31 * 24) }, row(), NOW_S), 'click_older_than_30_days');
  assert.equal(g.clickSkip({ braid: true }, row(), NOW_S), 'braid_only');
  assert.equal(g.clickSkip(null, row(), NOW_S), 'no_click');
});

test('dry run: counts only, no upload; internal, test, old and already sent accounts are left out', () => withEnv({ GOOGLE_ADS_CONVERSIONS: 'dry' }, async () => {
  const store = memStore([{ kind: g.STORE_KIND, k: 'u5', data: {} }, { kind: g.FAIL_KIND, k: 'u6', data: {} }]);
  let uploads = 0;
  const rows = [
    row(), row(), // the same account twice counts once
    row({ uid: 'u2', email: 'ana@think4ever.com' }),
    row({ uid: 'u3', src: 'test', med: 'test' }),
    row({ uid: 'u4', ts: ago(8 * 24) }),
    row({ uid: 'u5', email: 'b@example.com' }), row({ uid: 'u6', email: 'c@example.com' }),
    row({ uid: 'u7', email: 'd@example.com' }), // no click anywhere
    row({ uid: 'u8', email: 'e@example.com', gurl: 'https://portal.think4ever.com/?gclid=CjPH', gts: ago(9) }),
  ];
  const r = await g.run({ store, rows, now: NOW, action: ACTION, hubspot: hubspotWith({ 'ana@example.com': visit() }), upload: async () => { uploads++; return {}; } });
  assert.equal(r.mode, 'dry');
  assert.equal(r.eligible, 2);
  assert.equal(r.gclid_hubspot, 1);
  assert.equal(r.gclid_posthog, 1);
  assert.equal(r.sent, 0);
  assert.equal(uploads, 0);
  assert.equal(r.skipped.internal, 1);
  assert.equal(r.skipped.test, 1);
  assert.equal(r.skipped.older_than_7_days, 1);
  assert.equal(r.skipped.already_done, 2);
  assert.equal(r.skipped.no_click, 1);
  assert.deepEqual(r.order_ids.sort(), ['reg_u1', 'reg_u8']);
  assert.equal(store.items.length, 2, 'dry records nothing');
}));

test('off: nothing runs, not even the PostHog query; forceDry still previews', () => withEnv({}, async () => {
  const r = await g.run({ store: memStore(), rows: null, now: NOW });
  assert.deepEqual(r, { mode: 'off' });
  const p = await g.run({ store: memStore(), forceDry: true, rows: [row()], now: NOW, hubspot: hubspotWith({ 'ana@example.com': visit() }) });
  assert.equal(p.mode, 'dry');
  assert.equal(p.eligible, 1);
  let opts;
  const store = memStore();
  const v = await g.run({ store, forceTest: true, rows: [row()], now: NOW, action: ACTION, hubspot: hubspotWith({ 'ana@example.com': visit() }), upload: async (c, o) => { opts = o; return { results: [{}] }; } });
  assert.equal(v.mode, 'test');
  assert.equal(opts.validateOnly, true);
  assert.equal(v.accepted, 1);
  assert.equal(store.items.length, 0, 'a validateOnly check records nothing');
}));

test('HubSpot is not asked when PostHog already has every click', () => withEnv({ GOOGLE_ADS_CONVERSIONS: 'dry' }, async () => {
  let asked = 0;
  const r = await g.run({ store: memStore(), rows: [row({ gurl: 'https://x/?gclid=Cj1', gts: ago(9) })], now: NOW, hubspot: async () => { asked++; return new Map(); } });
  assert.equal(asked, 0);
  assert.equal(r.eligible, 1);
}));

test('live (Google Ads API): accepted and already existing are recorded as sent, a dead click as failed, a too recent one comes back later', () => withEnv({ ...ALL_VARS, GOOGLE_ADS_CONVERSIONS: 'live', GOOGLE_ADS_CONVERSIONS_API: 'googleads' }, async () => {
  const store = memStore();
  const emails = ['a@example.com', 'b@example.com', 'c@example.com', 'd@example.com'];
  const rows = emails.map((email, i) => row({ uid: `u${i + 1}`, email }));
  const hub = Object.fromEntries(emails.map((e) => [e, visit()]));
  let call;
  const upload = async (conversions, opts) => {
    call = { conversions, opts };
    return {
      results: [{ gclid: 'x' }, {}, {}, {}],
      partialFailureError: { code: 3, message: 'partial', details: [{ '@type': 'type.googleapis.com/google.ads.googleads.v21.errors.GoogleAdsFailure', errors: [
        { errorCode: { conversionUploadError: 'CLICK_CONVERSION_ALREADY_EXISTS' }, location: { fieldPathElements: [{ fieldName: 'conversions', index: '1' }] } },
        { errorCode: { conversionUploadError: 'EXPIRED_EVENT' }, location: { fieldPathElements: [{ fieldName: 'conversions', index: '2' }, { fieldName: 'gclid' }] } },
        { errorCode: { conversionUploadError: 'TOO_RECENT_CONVERSION_ACTION' }, location: { fieldPathElements: [{ fieldName: 'conversions', index: '3' }] } },
      ] }] },
    };
  };
  const r = await g.run({ store, rows, now: NOW, action: ACTION, hubspot: hubspotWith(hub), upload });
  assert.equal(call.opts.validateOnly, false);
  assert.equal(call.conversions.length, 4);
  assert.equal(r.accepted, 2);
  assert.equal(r.failed, 1);
  assert.equal(r.retry_later, 1);
  assert.deepEqual(r.errors, { CLICK_CONVERSION_ALREADY_EXISTS: 1, EXPIRED_EVENT: 1, TOO_RECENT_CONVERSION_ACTION: 1 });
  assert.deepEqual(store.items.filter((i) => i.kind === g.STORE_KIND).map((i) => i.k).sort(), ['u1', 'u2']);
  assert.deepEqual(store.items.filter((i) => i.kind === g.FAIL_KIND).map((i) => i.k), ['u3']);
  // The next run sends only the one that has to come back.
  let next;
  await g.run({ store, rows, now: NOW, action: ACTION, hubspot: hubspotWith(hub), upload: async (c) => { next = c; return { results: [{}] }; } });
  assert.deepEqual(next.map((c) => c.orderId), ['reg_u4']);
  assert.ok(!JSON.stringify(store.items).includes('example.com'), 'no e-mail in the store');
}));

test('live (Google Ads API): a run with nothing accepted and only errors that can pass waits before the timer tries again', () => withEnv({ ...ALL_VARS, GOOGLE_ADS_CONVERSIONS: 'live', GOOGLE_ADS_CONVERSIONS_API: 'googleads' }, async () => {
  assert.equal(g.due(NOW), true);
  const upload = async () => ({ partialFailureError: { details: [{ errors: [{ errorCode: { conversionUploadError: 'TOO_RECENT_CONVERSION_ACTION' }, location: { fieldPathElements: [{ fieldName: 'conversions', index: '0' }] } }] }] } });
  const r = await g.run({ store: memStore(), rows: [row()], now: NOW, action: ACTION, hubspot: hubspotWith({ 'ana@example.com': visit() }), upload });
  assert.equal(r.retry_later, 1);
  assert.equal(g.due(NOW + 3600e3), false);
  assert.equal(g.due(NOW + 3 * 3600e3 + 1), true);
}));

test('test mode: validateOnly, the newest 25 only, nothing recorded', () => withEnv({ ...ALL_VARS, GOOGLE_ADS_CONVERSIONS: 'test' }, async () => {
  const store = memStore();
  const rows = Array.from({ length: 30 }, (_, i) => row({ uid: `u${i}`, email: `p${i}@example.com`, ts: ago(2 + i) }));
  const hub = Object.fromEntries(rows.map((r) => [r.email, visit(60)]));
  let call;
  const r = await g.run({ store, rows, now: NOW, action: ACTION, hubspot: hubspotWith(hub), upload: async (conversions, opts) => { call = { conversions, opts }; return { results: conversions.map(() => ({})) }; } });
  assert.equal(call.opts.validateOnly, true);
  assert.equal(call.conversions.length, g.TEST_MAX);
  assert.equal(call.conversions[0].orderId, 'reg_u0', 'newest first');
  assert.equal(r.accepted, g.TEST_MAX);
  assert.equal(store.items.length, 0);
}));

test('live without a valid conversion action stops before calling Google', () => withEnv({ ...ALL_VARS, GOOGLE_ADS_CONVERSIONS: 'live', GOOGLE_ADS_CONVERSION_ACTION_ID: 'nope' }, async () => {
  let uploads = 0;
  await assert.rejects(g.run({ store: memStore(), rows: [row()], now: NOW, hubspot: hubspotWith({ 'ana@example.com': visit() }), upload: async () => { uploads++; return {}; } }), /GOOGLE_ADS_CONVERSION_ACTION_ID/);
  assert.equal(uploads, 0);
}));

test('partial failures: index as text or missing (first conversion); error codes of a failed request', () => {
  const m = g.partialFailures({ partialFailureError: { details: [{ errors: [
    { errorCode: { conversionUploadError: 'UNPARSEABLE_GCLID' }, location: { fieldPathElements: [{ fieldName: 'conversions' }] } },
    { errorCode: { conversionUploadError: 'TOO_RECENT_EVENT' }, location: { fieldPathElements: [{ fieldName: 'conversions', index: '4' }] } },
  ] }] } });
  assert.equal(m.get(0), 'UNPARSEABLE_GCLID');
  assert.equal(m.get(4), 'TOO_RECENT_EVENT');
  assert.equal(g.partialFailures({ results: [{}] }).size, 0);
  assert.deepEqual(g.errorCodes([{ errors: [{ errorCode: { authorizationError: 'USER_PERMISSION_DENIED' } }] }]), ['USER_PERMISSION_DENIED']);
});

test('Data Manager is the default API; GOOGLE_ADS_CONVERSIONS_API=googleads selects the Google Ads API', () => withEnv({}, () => {
  assert.equal(g.api(), 'datamanager');
  process.env.GOOGLE_ADS_CONVERSIONS_API = 'GoogleAds';
  assert.equal(g.api(), 'googleads');
  assert.ok(!g.REQUIRED.includes('GOOGLE_ADS_DEVELOPER_TOKEN'), 'Data Manager needs no developer token');
}));

const dmFetch = (answer, calls = []) => async (url, opts = {}) => {
  calls.push({ url, opts });
  if (url.includes('oauth2')) return { ok: true, status: 200, json: async () => ({ access_token: 'AT' }) };
  return answer(url, opts);
};

test('Data Manager ingest: destination, events with gclid and RFC 3339 time, its own refresh token; a 400 names the events', () => withEnv({ ...ALL_VARS, GOOGLE_ADS_CUSTOMER_ID: '931-161-4388', GOOGLE_ADS_LOGIN_CUSTOMER_ID: '111-222-3333', GOOGLE_DATAMANAGER_REFRESH_TOKEN: 'dm-refresh' }, async () => {
  const calls = [];
  const conv = g.buildConversion(row({ ts: Date.parse('2026-12-16T15:04:05Z') / 1000 }), { gclid: 'CjA', clickTs: ago(30) }, ACTION);
  const res = await g.ingestToDataManager([conv], { validateOnly: true, fetchFn: dmFetch(() => ({ ok: true, status: 200, text: async () => '{"requestId":"r-1"}' }), calls) });
  assert.equal(res.requestId, 'r-1');
  assert.match(calls[0].opts.body, /refresh_token=dm-refresh/);
  const up = calls[1];
  assert.equal(up.url, 'https://datamanager.googleapis.com/v1/events:ingest');
  assert.equal(up.opts.headers.Authorization, 'Bearer AT');
  assert.equal(up.opts.headers['developer-token'], undefined);
  assert.deepEqual(JSON.parse(up.opts.body), {
    destinations: [{ operatingAccount: { accountType: 'GOOGLE_ADS', accountId: '9311614388' }, productDestinationId: '777', loginAccount: { accountType: 'GOOGLE_ADS', accountId: '1112223333' } }],
    events: [{ adIdentifiers: { gclid: 'CjA' }, eventTimestamp: '2026-12-16T15:04:05Z', transactionId: 'reg_u1', eventSource: 'WEB' }],
    validateOnly: true,
  });
  const bad = dmFetch(() => ({ ok: false, status: 400, text: async () => JSON.stringify({ error: { code: 400, status: 'INVALID_ARGUMENT', message: 'Invalid gclid CjAbcdefghijklmnopqrstuvwxyz', details: [
    { '@type': 'type.googleapis.com/google.rpc.ErrorInfo', reason: 'INVALID_ARGUMENT' },
    { '@type': 'type.googleapis.com/google.rpc.BadRequest', fieldViolations: [{ field: 'events[1].ad_identifiers.gclid', description: 'bad', reason: 'INVALID_GCLID' }] },
  ] } }) }));
  const err = await g.ingestToDataManager([conv, conv], { fetchFn: bad }).then(() => null, (e) => e);
  assert.equal(err.status, 400);
  assert.equal(err.indices.get(1), 'INVALID_GCLID');
  assert.ok(!err.message.includes('CjAbcdefghijklmnopqrstuvwxyz'), 'no click id in the error');
  assert.match(err.message, /^Data Manager 400 INVALID_ARGUMENT /, "Google's reason stays");
  const scope = dmFetch(() => ({ ok: false, status: 403, text: async () => JSON.stringify({ error: { status: 'PERMISSION_DENIED', details: [{ reason: 'ACCESS_TOKEN_SCOPE_INSUFFICIENT' }] } }) }));
  await assert.rejects(g.ingestToDataManager([conv], { fetchFn: scope }), /403 ACCESS_TOKEN_SCOPE_INSUFFICIENT/);
  // Without a manager account there is no loginAccount.
  delete process.env.GOOGLE_ADS_LOGIN_CUSTOMER_ID;
  assert.deepEqual(g.dmDestination(ACTION), { operatingAccount: { accountType: 'GOOGLE_ADS', accountId: '9311614388' }, productDestinationId: '777' });
}));

test('live (Data Manager): sent accounts wait as pending; the next run settles them from the request status', () => withEnv({ ...ALL_VARS, GOOGLE_ADS_CONVERSIONS: 'live' }, async () => {
  const store = memStore();
  const emails = ['a@example.com', 'b@example.com', 'c@example.com'];
  const rows = emails.map((email, i) => row({ uid: `u${i + 1}`, email }));
  const hub = Object.fromEntries(emails.map((e) => [e, visit()]));
  const sends = [];
  const upload = async (conversions, opts) => { sends.push({ conversions, opts }); return { requestId: `req-${sends.length}` }; };
  const processing = async () => ({ requestStatusPerDestination: [{ requestStatus: 'PROCESSING' }] });
  const first = await g.run({ store, rows, now: NOW, action: ACTION, hubspot: hubspotWith(hub), upload, status: processing });
  assert.equal(first.api, 'datamanager');
  assert.equal(sends[0].opts.validateOnly, false);
  assert.equal(first.sent, 3);
  assert.equal(first.pending, 3);
  assert.equal(first.accepted, 0);
  const pend = store.items.filter((i) => i.kind === g.STORE_KIND);
  assert.deepEqual(pend.map((i) => [i.k, i.data.state, i.data.request_id, i.data.index]), [['u1', 'pending', 'req-1', 0], ['u2', 'pending', 'req-1', 1], ['u3', 'pending', 'req-1', 2]]);
  // Still processing an hour later: nothing goes again.
  const second = await g.run({ store, rows, now: NOW + 3600e3, action: ACTION, hubspot: hubspotWith(hub), upload, status: processing });
  assert.equal(second.waiting, 3);
  assert.equal(sends.length, 1);
  // Then Google answers: u1 in, u2's click does not exist, u3 too recent (goes again in this same run).
  const status = async (id) => {
    assert.equal(id, 'req-1');
    return { requestStatusPerDestination: [{ requestStatus: 'PARTIAL_SUCCESS', errorInfo: { errorCounts: [
      { reason: 'PROCESSING_ERROR_REASON_CLICK_NOT_FOUND', recordCount: '1', recordIndices: [1] },
      { reason: 'PROCESSING_ERROR_REASON_TOO_RECENT_CLICK', recordCount: '1', recordIndices: ['2'] },
    ] } }] };
  };
  const third = await g.run({ store, rows, now: NOW + 2 * 3600e3, action: ACTION, hubspot: hubspotWith(hub), upload, status });
  assert.equal(third.accepted, 1);
  assert.equal(third.failed, 1);
  assert.equal(third.retry_later, 1);
  assert.deepEqual(third.errors, { CLICK_NOT_FOUND: 1, TOO_RECENT_CLICK: 1 });
  assert.deepEqual(sends[1].conversions.map((c) => c.orderId), ['reg_u3']);
  const state = Object.fromEntries(store.items.filter((i) => i.kind === g.STORE_KIND).map((i) => [i.k, i.data.state]));
  assert.deepEqual(state, { u1: 'accepted', u3: 'pending' });
  assert.deepEqual(store.items.filter((i) => i.kind === g.FAIL_KIND).map((i) => [i.k, i.data.error]), [['u2', 'CLICK_NOT_FOUND']]);
  assert.ok(!JSON.stringify(store.items).includes('example.com'), 'no e-mail in the store');
}));

test('Data Manager settle: no answer after 48 hours sends again; a duplicate counts as in; unnamed errors send again', () => withEnv({ ...ALL_VARS }, async () => {
  const sentAt = new Date(NOW - 49 * 3600e3).toISOString();
  const store = memStore([
    { kind: g.STORE_KIND, k: 'u1', data: { state: 'pending', request_id: 'old', index: 0, order_id: 'reg_u1', sent_at: sentAt } },
    { kind: g.STORE_KIND, k: 'u2', data: { state: 'pending', request_id: 'dup', index: 0, order_id: 'reg_u2', sent_at: sentAt } },
    { kind: g.STORE_KIND, k: 'u3', data: { state: 'pending', request_id: 'loose', index: 0, order_id: 'reg_u3', sent_at: sentAt } },
    { kind: g.STORE_KIND, k: 'u4', data: { state: 'accepted', order_id: 'reg_u4' } },
  ]);
  const answers = {
    old: { requestStatusPerDestination: [{ requestStatus: 'PROCESSING' }] },
    dup: { requestStatusPerDestination: [{ requestStatus: 'FAILED', errorInfo: { errorCounts: [{ reason: 'PROCESSING_ERROR_REASON_DUPLICATE_TRANSACTION_ID', recordCount: '1' }] } }] },
    loose: { requestStatusPerDestination: [{ requestStatus: 'PARTIAL_SUCCESS', errorInfo: { errorCounts: [{ reason: 'PROCESSING_ERROR_REASON_INTERNAL_ERROR', recordCount: '1' }] } }] },
  };
  const out = await g.settlePending({ store, status: async (id) => answers[id], now: NOW });
  assert.equal(out.accepted, 1);
  assert.equal(out.retry, 2);
  assert.deepEqual(store.items.map((i) => [i.k, i.data.state, i.data.note]), [['u2', 'accepted', 'DUPLICATE_TRANSACTION_ID'], ['u4', 'accepted', undefined]]);
}));

test('live (Data Manager): a 400 that names an event sets it aside and sends the rest once; a 403 waits before the timer tries again', () => withEnv({ ...ALL_VARS, GOOGLE_ADS_CONVERSIONS: 'live' }, async () => {
  const store = memStore();
  const emails = ['a@example.com', 'b@example.com'];
  const rows = emails.map((email, i) => row({ uid: `u${i + 1}`, email }));
  const hub = Object.fromEntries(emails.map((e) => [e, visit()]));
  const sends = [];
  const upload = async (conversions) => {
    sends.push(conversions.map((c) => c.orderId));
    if (sends.length === 1) throw Object.assign(new Error('Data Manager 400'), { status: 400, indices: new Map([[0, 'INVALID_GCLID']]) });
    return { requestId: 'req-2' };
  };
  const r = await g.run({ store, rows, now: NOW, action: ACTION, hubspot: hubspotWith(hub), upload, status: async () => ({}) });
  assert.deepEqual(sends, [['reg_u1', 'reg_u2'], ['reg_u2']]);
  assert.equal(r.failed, 1);
  assert.equal(r.pending, 1);
  assert.deepEqual(store.items.map((i) => [i.kind, i.k]), [[g.FAIL_KIND, 'u1'], [g.STORE_KIND, 'u2']]);
  assert.equal(store.items[1].data.index, 0, 'index inside the request that carried it');
  const denied = async () => { throw Object.assign(new Error('Data Manager 403 ACCESS_TOKEN_SCOPE_INSUFFICIENT'), { status: 403, indices: new Map() }); };
  await assert.rejects(g.run({ store: memStore(), rows, now: NOW, action: ACTION, hubspot: hubspotWith(hub), upload: denied, status: async () => ({}) }), /403/);
  assert.equal(g.due(NOW + 3600e3), false);
  assert.equal(g.due(NOW + 3 * 3600e3 + 1), true);
}));

test('upload (Google Ads API): one request with partialFailure, tokens in headers, a failed request throws with its error codes', () => withEnv({ ...ALL_VARS, GOOGLE_ADS_CUSTOMER_ID: '931-161-4388', GOOGLE_ADS_LOGIN_CUSTOMER_ID: '111-222-3333', GOOGLE_ADS_API_VERSION: 'v22' }, async () => {
  const calls = [];
  const fetchFn = async (url, opts) => {
    calls.push({ url, opts });
    if (url.includes('oauth2')) return { ok: true, status: 200, json: async () => ({ access_token: 'AT' }) };
    return { ok: true, status: 200, text: async () => JSON.stringify({ results: [{}] }) };
  };
  await g.uploadToGoogle([{ gclid: 'a' }], { validateOnly: true, fetchFn });
  const up = calls[1];
  assert.equal(up.url, 'https://googleads.googleapis.com/v22/customers/9311614388:uploadClickConversions');
  assert.equal(up.opts.headers.Authorization, 'Bearer AT');
  assert.equal(up.opts.headers['login-customer-id'], '1112223333');
  assert.deepEqual(JSON.parse(up.opts.body), { conversions: [{ gclid: 'a' }], partialFailure: true, validateOnly: true });
  assert.ok(!up.url.includes('AT'));
  const failing = async (url) => (url.includes('oauth2')
    ? { ok: true, status: 200, json: async () => ({ access_token: 'AT' }) }
    : { ok: false, status: 403, text: async () => JSON.stringify({ error: { code: 403, message: 'denied', details: [{ errors: [{ errorCode: { authorizationError: 'DEVELOPER_TOKEN_NOT_APPROVED' } }] }] } }) });
  await assert.rejects(g.uploadToGoogle([{ gclid: 'a' }], { fetchFn: failing }), /403 DEVELOPER_TOKEN_NOT_APPROVED/);
}));

test('HubSpot: paid search contacts by page, keyed by e-mail; a failure keeps what was read', () => withEnv({ HUBSPOT_TOKEN: 't' }, async () => {
  const bodies = [];
  const pages = [
    { ok: true, json: async () => ({ results: [{ properties: { email: 'A@x.com', hs_analytics_first_url: 'https://go.think4ever.com/?gclid=1', hs_analytics_first_timestamp: '2026-12-15T10:00:00Z' } }], paging: { next: { after: '100' } } }) },
    { ok: false, status: 429, json: async () => ({}) },
  ];
  const fetchFn = async (url, opts) => { bodies.push(JSON.parse(opts.body)); return pages.shift(); };
  const out = await g.hubspotPaidSearchVisits({ fetchFn, now: NOW, log: { log() {} } });
  assert.equal(out.size, 1);
  assert.deepEqual(out.get('a@x.com'), { url: 'https://go.think4ever.com/?gclid=1', ts: Date.parse('2026-12-15T10:00:00Z') / 1000 });
  assert.equal(bodies[0].filterGroups[0].filters[0].value, 'PAID_SEARCH');
  assert.equal(bodies[1].after, '100');
  const none = await withEnv({}, () => g.hubspotPaidSearchVisits({ fetchFn: async () => { throw new Error('should not call'); } }));
  assert.equal(none.size, 0);
}));

test('log line: counts and error codes, never e-mails, click ids or order ids', () => {
  const line = g.logLine({ mode: 'live', accounts: 3, eligible: 2, sent: 2, accepted: 1, failed: 0, retry_later: 1, gclid_hubspot: 2, gclid_posthog: 0,
    hubspot_paid_search_contacts: 40, skipped: { no_click: 1 }, errors: { TOO_RECENT_EVENT: 1 }, order_ids: ['reg_u1'] });
  assert.match(line, /^gads conversions live accounts 3 eligible 2 sent 2 accepted 1 failed 0 retry 1/);
  assert.ok(!line.includes('reg_u1'));
  assert.equal(g.logLine({ mode: 'off' }), 'gads conversions off');
});

test('timer: every 60 minutes by default, at least 15, off with 0; a tick runs only in test or live', () => withEnv({ ...ALL_VARS }, async () => {
  assert.equal(g.everyMinutes(), 60);
  process.env.GOOGLE_ADS_CONVERSIONS_EVERY_MINUTES = '5';
  assert.equal(g.everyMinutes(), 15);
  process.env.GOOGLE_ADS_CONVERSIONS_EVERY_MINUTES = '0';
  const quiet = { log() {}, error() {} };
  assert.equal(g.startSchedule({ runJob: async () => ({}), log: quiet, setIntervalFn: () => null }), null);
  delete process.env.GOOGLE_ADS_CONVERSIONS_EVERY_MINUTES;
  let runs = 0;
  const sched = g.startSchedule({ runJob: async () => { runs++; return { mode: 'live' }; }, log: quiet, setIntervalFn: () => null, nowFn: () => NOW });
  process.env.GOOGLE_ADS_CONVERSIONS = 'dry';
  await sched.tick();
  assert.equal(runs, 0);
  process.env.GOOGLE_ADS_CONVERSIONS = 'live';
  await sched.tick();
  assert.equal(runs, 1);
}));
