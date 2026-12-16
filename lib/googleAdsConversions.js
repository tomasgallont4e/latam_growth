'use strict';
// Google Ads offline conversions: one "account_created (platform)" per new external account that came from a
// Google ad click, uploaded with its click id (2026-12-16).
//
// The portal creates accounts on the server, so no Google tag sees the sign-up: the Google Ads conversion so far was
// sign_up_start (the sign-up click on the landing). This job does for Google Ads what lib/metaCapi.js does for Meta:
// it reads the new accounts from PostHog and uploads each one to a conversion action of type "Import from clicks",
// so campaigns can count accounts instead of clicks.
//
// - Where it goes: Google's Data Manager API (POST datamanager.googleapis.com/v1/events:ingest), the default. On
//   Dec 16, 2026 the Google Ads API's customers/{id}:uploadClickConversions answered every upload of this account
//   with CUSTOMER_NOT_ALLOWLISTED_FOR_THIS_FEATURE ("New integrations for uploading click conversions should use the
//   Data Manager API"); GOOGLE_ADS_CONVERSIONS_API=googleads still selects it. Data Manager needs a refresh token with
//   the https://www.googleapis.com/auth/datamanager scope (GOOGLE_DATAMANAGER_REFRESH_TOKEN; without it the Google
//   Ads refresh token is tried, which carries only adwords) and the API turned on in the OAuth client's Cloud
//   project. It needs no developer token. It answers with a request id and checks the events later: each live run
//   first reads the status of what earlier runs sent (requestStatus:retrieve) and settles each account.
//
// - Click id, first choice: PostHog (gclid in an event URL or property, or the person's $initial_gclid). On Dec 16,
//   2026 PostHog had none: the landing is not in PostHog and only fbclid reaches the portal URL.
// - Click id, second choice: HubSpot. The landing's HubSpot code keeps the contact's first page view
//   (hs_analytics_first_url, hs_analytics_first_timestamp), and a Google ad click lands with ?gclid=...; HubSpot
//   files those contacts under hs_analytics_source = PAID_SEARCH. One search per run (contacts whose first visit is
//   PAID_SEARCH and inside the click window), matched to the accounts by e-mail. Dec 16, 2026, last 7 days:
//   41 contacts with a gclid, 35 of them with an account (26 with first-touch google / cpc).
// - gclid only. gbraid and wbraid (iOS) cannot go to a "count one" action (ONE_PER_CLICK_..._WITH_BRAID), so an
//   account with only those is left out ('braid_only').
// - Conversion time: the account_created time, in UTC with its offset ('yyyy-mm-dd hh:mm:ss+00:00'). A click must be
//   seen before the account (5 minutes of clock slack; then the conversion time moves to one second after the click),
//   inside the action's 30-day click window, and at least 6 hours old (Google answers TOO_RECENT_CLICK before that;
//   the account waits for a later run).
// - Same accounts as Meta's: internal and test accounts never go (metaCapi.skipReason), only accounts of the last
//   7 days, each one once: an upload is recorded in the store (kind 'gads_conv_sent'; with Data Manager first as
//   state 'pending', then 'accepted' when Google's status says so), a click Google will never take (unparseable,
//   expired, not found, before the click) in 'gads_conv_fail'. order_id (Data Manager transactionId) =
//   reg_<portal_user_id>, so Google itself drops a second upload of the same account.
// - One bad click never stops the others (partialFailure; with Data Manager the events a 400 names are set aside
//   and the rest go again once). Errors that can pass (too recent, quota, a new action) are not recorded and the
//   account goes again in the next run; when a run gets nothing accepted and only such errors, or Google refuses
//   the whole call (401, 403, 429, 5xx), the timer waits BACKOFF_HOURS before trying again.
//
// Modes, from GOOGLE_ADS_CONVERSIONS:
//   unset or off -> nothing, not even the PostHog query
//   dry          -> builds the uploads and logs counts, calls nothing at Google
//   test         -> sends the newest 25 with validateOnly (Google checks them, stores nothing); records nothing
//   live         -> uploads, records each accepted account once
// Needs the Google Ads connector's OAuth variables (GOOGLE_ADS_CUSTOMER_ID, _CLIENT_ID, _CLIENT_SECRET, _REFRESH_TOKEN,
// and GOOGLE_ADS_LOGIN_CUSTOMER_ID when access goes through a manager account), GOOGLE_DATAMANAGER_REFRESH_TOKEN,
// GOOGLE_ADS_CONVERSION_ACTION_ID (the action's id or its resource name customers/<id>/conversionActions/<id>) and
// the PostHog variables; HUBSPOT_TOKEN for the HubSpot click; GOOGLE_ADS_DEVELOPER_TOKEN only with googleads.
// Runs after the connectors in the 6-hour sync and on its own timer every GOOGLE_ADS_CONVERSIONS_EVERY_MINUTES
// (default 60, at least 15; 0 turns the timer off). No e-mail or click id ever reaches the logs: counts only.
const metaCapi = require('./metaCapi');

const STORE_KIND = 'gads_conv_sent';
const FAIL_KIND = 'gads_conv_fail';
const WINDOW_DAYS = 7;
const CLICK_WINDOW_DAYS = 30;
const MIN_CLICK_AGE_SECONDS = 6 * 3600;
const CLICK_AFTER_SLACK_SECONDS = 300;
const QUERY_LIMIT = 10000;
const HUBSPOT_PAGE = 100;
const HUBSPOT_MAX_PAGES = 50;
const UPLOAD_BATCH = 2000;
const TEST_MAX = 25;
const EVERY_MINUTES_DEFAULT = 60;
const EVERY_MINUTES_MIN = 15;
const BACKOFF_HOURS = 3;
const PENDING_MAX_HOURS = 48;
const DM_URL = 'https://datamanager.googleapis.com/v1';
const GOOGLE_VARS = ['GOOGLE_ADS_CUSTOMER_ID', 'GOOGLE_ADS_CLIENT_ID', 'GOOGLE_ADS_CLIENT_SECRET', 'GOOGLE_ADS_REFRESH_TOKEN'];
const POSTHOG_VARS = ['POSTHOG_HOST', 'POSTHOG_PROJECT_ID', 'POSTHOG_API_KEY'];
const REQUIRED = [...GOOGLE_VARS, ...POSTHOG_VARS, 'GOOGLE_ADS_CONVERSION_ACTION_ID'];
// Errors about one click that no retry will fix: the account is recorded in FAIL_KIND and never sent again.
// Google Ads API names, then Data Manager's (ProcessingErrorReason without its PROCESSING_ERROR_REASON_ prefix).
const PERMANENT = new Set([
  'UNPARSEABLE_GCLID', 'CONVERSION_PRECEDES_EVENT', 'CONVERSION_PRECEDES_CLICK', 'CONVERSION_PRECEDES_GCLID',
  'EXPIRED_EVENT', 'EXPIRED_CLICK', 'EXPIRED_GCLID', 'EVENT_NOT_FOUND', 'CLICK_NOT_FOUND', 'GCLID_NOT_FOUND',
  'CONVERSION_TRACKING_NOT_ENABLED_AT_IMPRESSION_TIME', 'ONE_PER_CLICK_CONVERSION_ACTION_NOT_PERMITTED_WITH_BRAID',
  'INVALID_GCLID', 'INVALID_GBRAID', 'INVALID_WBRAID', 'EVENT_TOO_OLD', 'INVALID_CLICK', 'INVALID_OPERATING_ACCOUNT_FOR_CLICK',
  'OPERATING_ACCOUNT_MISMATCH_FOR_AD_IDENTIFIER', 'INVALID_AD_IDENTIFIERS', 'INVALID_EVENT', 'INVALID_FORMAT', 'DENIED_CONSENT',
]);
// Google already has this account's conversion: counts as sent.
const ALREADY = new Set(['CLICK_CONVERSION_ALREADY_EXISTS', 'ORDER_ID_ALREADY_IN_USE', 'DUPLICATE_ORDER_ID', 'DUPLICATE_TRANSACTION_ID', 'DUPLICATE_GCLID']);

const env = (k) => String(process.env[k] || '').trim();
const clean = (v) => { const s = String(v == null ? '' : v).trim(); return ['null', 'none', 'undefined'].includes(s.toLowerCase()) ? '' : s; };
const normEmail = (v) => clean(v).toLowerCase();
const configured = () => REQUIRED.every((k) => env(k));
const customerId = () => env('GOOGLE_ADS_CUSTOMER_ID').replace(/-/g, '');
// Which API takes the uploads: 'datamanager' (default) or 'googleads' (GOOGLE_ADS_CONVERSIONS_API).
const api = () => (env('GOOGLE_ADS_CONVERSIONS_API').toLowerCase() === 'googleads' ? 'googleads' : 'datamanager');
const dmRefreshToken = () => env('GOOGLE_DATAMANAGER_REFRESH_TOKEN') || env('GOOGLE_ADS_REFRESH_TOKEN');
// Long tokens (click ids, request ids) out of anything that can reach a log; Google's UPPER_CASE reasons stay.
const redact = (t) => String(t || '').replace(/[A-Za-z0-9_-]{20,}/g, (w) => (/^[A-Z0-9_]+$/.test(w) ? w : '<id>'));

function mode() {
  const v = env('GOOGLE_ADS_CONVERSIONS').toLowerCase();
  if (v === 'live' || v === '1') return 'live';
  if (v === 'test') return 'test';
  if (v === 'dry') return 'dry';
  return 'off';
}

// customers/<cid>/conversionActions/<id> from the variable (a bare id or the whole resource name).
function conversionAction(value = env('GOOGLE_ADS_CONVERSION_ACTION_ID'), cid = customerId()) {
  const v = clean(value);
  if (/^customers\/\d+\/conversionActions\/\d+$/.test(v)) return v;
  return /^\d+$/.test(v) && cid ? `customers/${cid}/conversionActions/${v}` : '';
}

// The click id of a URL (the text may hold several URLs separated by spaces), or ''.
function paramFromUrl(url, name) {
  const m = new RegExp(`[?&#]${name}=([^&#\\s]+)`).exec(clean(url));
  return m ? decodeURIComponent(m[1]) : '';
}
const gclidFromUrl = (url) => paramFromUrl(url, 'gclid');
const braidFromUrl = (url) => paramFromUrl(url, 'gbraid') || paramFromUrl(url, 'wbraid');

// 'yyyy-mm-dd hh:mm:ss+00:00', the format the Google Ads API asks for.
function googleTime(seconds) {
  return `${new Date(seconds * 1000).toISOString().slice(0, 19).replace('T', ' ')}+00:00`;
}

// The click of one account: { gclid, clickTs, from } or { braid: true } or null. row.ts is the account time.
// PostHog first, then the HubSpot first visit (row.hs_first_url / row.hs_first_ts, filled in by run()).
function clickOf(row) {
  const created = Number(row.ts) || 0;
  const late = (seen) => created && seen > created + CLICK_AFTER_SLACK_SECONDS;
  const candidates = [
    { id: clean(row.gclid) || gclidFromUrl(row.gurl), ts: Number(row.gts) || 0, from: 'posthog' },
    { id: clean(row.ginit) || gclidFromUrl(row.pinurl), ts: Number(row.firstts) || 0, from: 'posthog' },
    { id: gclidFromUrl(row.hs_first_url), ts: Number(row.hs_first_ts) || 0, from: 'hubspot' },
  ];
  for (const c of candidates) {
    if (c.id && c.ts > 0 && !late(c.ts)) return { gclid: c.id, clickTs: c.ts, from: c.from };
  }
  if (braidFromUrl(row.gurl) || braidFromUrl(row.pinurl) || braidFromUrl(row.hs_first_url)) return { braid: true };
  return null;
}

// Why an account with a click is not uploaded now ('' when it is). 'click_under_6_hours' comes back in a later run.
function clickSkip(click, row, nowSeconds) {
  if (!click) return 'no_click';
  if (click.braid) return 'braid_only';
  const created = Number(row.ts) || 0;
  if (created - click.clickTs > CLICK_WINDOW_DAYS * 86400) return 'click_older_than_30_days';
  if (nowSeconds - click.clickTs < MIN_CLICK_AGE_SECONDS) return 'click_under_6_hours';
  return '';
}

function buildConversion(row, click, action) {
  const ts = Math.max(Number(row.ts) || 0, click.clickTs + 1);
  return {
    conversionAction: action,
    conversionDateTime: googleTime(ts),
    gclid: click.gclid,
    orderId: `reg_${clean(row.uid)}`,
  };
}

// One row per person whose first account_created falls in the last 7 days, with the first event that carried a
// gclid (URL or property) and the person's $initial_gclid. Same account columns as metaCapi's ACCOUNTS_SQL.
const s = (x) => `coalesce(toString(${x}), '')`;
const fromPersonOrSet = (k) => `coalesce(nullIf(any(${s(`person.properties.${k}`)}), ''), argMinIf(${s(`properties.$set.${k}`)}, timestamp, event = 'account_created'))`;
const personProp = (k) => `maxIf(${s(`person.properties.${k}`)}, ${s(`person.properties.${k}`)} != '')`;
const HAS_GCLID = `(position(${s('properties.$current_url')}, 'gclid=') > 0`
  + ` OR position(${s('properties.$initial_current_url')}, 'gclid=') > 0`
  + ` OR position(${s('properties.$set_once.$initial_current_url')}, 'gclid=') > 0`
  + ` OR ${s('properties.gclid')} NOT IN ('', 'null', 'None'))`;
const ACCOUNTS_SQL = `SELECT uid, ts, email, name, company, is_test, qa, src, med, camp, gclid, gurl, gts, ginit, pinurl, firstts FROM (
  SELECT person_id,
    argMinIf(${s('properties.portal_user_id')}, timestamp, event = 'account_created') AS uid,
    toUnixTimestamp(minIf(timestamp, event = 'account_created')) AS ts,
    ${fromPersonOrSet('email')} AS email,
    ${fromPersonOrSet('name')} AS name,
    any(${s('person.properties.company')}) AS company,
    any(${s('person.properties.is_test')}) AS is_test,
    maxIf(1, event = 'account_created' AND ${s('properties.qa_probe')} IN ('true', '1')) AS qa,
    any(${s('person.properties.utm_source_first')}) AS src,
    any(${s('person.properties.utm_medium_first')}) AS med,
    any(${s('person.properties.utm_campaign_first')}) AS camp,
    argMinIf(${s('properties.gclid')}, timestamp, ${HAS_GCLID}) AS gclid,
    argMinIf(concat(${s('properties.$current_url')}, ' ', ${s('properties.$initial_current_url')}, ' ', ${s('properties.$set_once.$initial_current_url')}), timestamp, ${HAS_GCLID}) AS gurl,
    toUnixTimestamp(minIf(timestamp, ${HAS_GCLID})) AS gts,
    ${personProp('$initial_gclid')} AS ginit,
    ${personProp('$initial_current_url')} AS pinurl,
    toUnixTimestamp(min(timestamp)) AS firstts,
    countIf(event = 'account_created') AS created
  FROM events
  WHERE timestamp >= now() - INTERVAL 37 DAY
    AND person_id IN (SELECT person_id FROM events WHERE event = 'account_created' AND timestamp >= now() - INTERVAL ${WINDOW_DAYS} DAY)
  GROUP BY person_id
  HAVING created > 0 AND minIf(timestamp, event = 'account_created') >= now() - INTERVAL ${WINDOW_DAYS} DAY
) ORDER BY ts LIMIT ${QUERY_LIMIT}`;
const COLS = ['uid', 'ts', 'email', 'name', 'company', 'is_test', 'qa', 'src', 'med', 'camp', 'gclid', 'gurl', 'gts', 'ginit', 'pinurl', 'firstts'];

async function posthogRows({ fetchFn = fetch } = {}) {
  const host = env('POSTHOG_HOST').replace(/\/$/, '');
  const r = await fetchFn(`${host}/api/projects/${env('POSTHOG_PROJECT_ID')}/query/`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${env('POSTHOG_API_KEY')}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ query: { kind: 'HogQLQuery', query: ACCOUNTS_SQL } }),
  });
  const text = await r.text();
  if (!r.ok) throw new Error(`PostHog ${r.status} ${text.slice(0, 200)}`);
  const j = text ? JSON.parse(text) : {};
  const results = j.results || [];
  if (results.length >= QUERY_LIMIT || j.hasMore === true) console.warn('gads conversions: PostHog query hit its row limit; the newest accounts may be missing');
  return results.map((vals) => Object.fromEntries(COLS.map((c, i) => [c, vals[i]])));
}

// HubSpot contacts whose first visit was a paid search click inside the click window: Map email -> { url, ts }.
// Empty without HUBSPOT_TOKEN. A failure leaves out what was not read and never stops the run.
async function hubspotPaidSearchVisits({ fetchFn = fetch, now = Date.now(), log = console } = {}) {
  const out = new Map();
  const token = env('HUBSPOT_TOKEN');
  if (!token) return out;
  const since = now - (CLICK_WINDOW_DAYS + WINDOW_DAYS) * 86400e3;
  let after;
  try {
    for (let page = 0; page < HUBSPOT_MAX_PAGES; page++) {
      const body = {
        filterGroups: [{ filters: [
          { propertyName: 'hs_analytics_source', operator: 'EQ', value: 'PAID_SEARCH' },
          { propertyName: 'hs_analytics_first_timestamp', operator: 'GTE', value: String(since) },
        ] }],
        properties: ['email', 'hs_analytics_first_url', 'hs_analytics_first_timestamp'],
        sorts: [{ propertyName: 'hs_analytics_first_timestamp', direction: 'ASCENDING' }],
        limit: HUBSPOT_PAGE,
      };
      if (after) body.after = after;
      const r = await fetchFn('https://api.hubapi.com/crm/v3/objects/contacts/search', {
        method: 'POST', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }, body: JSON.stringify(body),
      });
      if (!r.ok) { log.log(`gads conversions: HubSpot search answered ${r.status}; going on with what was read`); break; }
      const j = await r.json().catch(() => ({}));
      for (const c of j.results || []) {
        const p = c.properties || {};
        const email = normEmail(p.email);
        const url = clean(p.hs_analytics_first_url);
        const ts = metaCapi.hubspotSeconds(p.hs_analytics_first_timestamp);
        if (email && url && ts && !out.has(email)) out.set(email, { url, ts });
      }
      after = j.paging && j.paging.next && j.paging.next.after;
      if (!after) break;
    }
  } catch (e) {
    log.log(`gads conversions: HubSpot search failed (${(e && e.message) || e}); going on with what was read`);
  }
  return out;
}

// OAuth access token from a refresh token (the Google Ads connector's by default) and the connector's OAuth client.
async function accessToken(fetchFn = fetch, refreshToken = env('GOOGLE_ADS_REFRESH_TOKEN')) {
  const r = await fetchFn('https://oauth2.googleapis.com/token', {
    method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ grant_type: 'refresh_token', refresh_token: refreshToken, client_id: env('GOOGLE_ADS_CLIENT_ID'), client_secret: env('GOOGLE_ADS_CLIENT_SECRET') }).toString(),
  });
  const j = await r.json().catch(() => ({}));
  if (!r.ok || !j.access_token) throw new Error(`Google OAuth ${r.status} ${(j && (j.error_description || j.error)) || ''}`.trim());
  return j.access_token;
}

// One uploadClickConversions call. The tokens go in headers, never in the URL.
async function uploadToGoogle(conversions, { validateOnly = false, fetchFn = fetch } = {}) {
  const token = await accessToken(fetchFn);
  const headers = { Authorization: `Bearer ${token}`, 'developer-token': env('GOOGLE_ADS_DEVELOPER_TOKEN'), 'Content-Type': 'application/json' };
  if (env('GOOGLE_ADS_LOGIN_CUSTOMER_ID')) headers['login-customer-id'] = env('GOOGLE_ADS_LOGIN_CUSTOMER_ID').replace(/-/g, '');
  const v = env('GOOGLE_ADS_API_VERSION') || 'v21';
  const r = await fetchFn(`https://googleads.googleapis.com/${v}/customers/${customerId()}:uploadClickConversions`, {
    method: 'POST', headers, body: JSON.stringify({ conversions, partialFailure: true, validateOnly }),
  });
  const text = await r.text();
  let j = {};
  try { j = text ? JSON.parse(text) : {}; } catch { j = { raw: text.slice(0, 300) }; }
  if (!r.ok) {
    const err = Array.isArray(j) ? j[0] && j[0].error : j.error;
    const codes = errorCodes(err && err.details);
    throw Object.assign(new Error(`Google Ads ${r.status} ${codes.join(',') || (err && err.message) || text.slice(0, 200)}`.trim()), { status: r.status, codes });
  }
  return j;
}

// Data Manager: the destination is the conversion action (its numeric id) in the Google Ads account; loginAccount is
// the manager account when access goes through one, as login-customer-id does for the Google Ads API.
function dmDestination(action) {
  const dest = { operatingAccount: { accountType: 'GOOGLE_ADS', accountId: customerId() }, productDestinationId: String(action || '').split('/').pop() };
  const login = env('GOOGLE_ADS_LOGIN_CUSTOMER_ID').replace(/-/g, '');
  if (login && login !== customerId()) dest.loginAccount = { accountType: 'GOOGLE_ADS', accountId: login };
  return dest;
}

// One conversion (buildConversion's shape) as a Data Manager event: gclid only, time in RFC 3339.
function dmEvent(c) {
  return {
    adIdentifiers: { gclid: c.gclid },
    eventTimestamp: String(c.conversionDateTime).replace(' ', 'T').replace(/\+00:00$/, 'Z'),
    transactionId: c.orderId,
    eventSource: 'WEB',
  };
}

// Data Manager ProcessingErrorReason -> the short name used in PERMANENT, ALREADY and the logs.
const reasonCode = (reason) => String(reason || 'UNSPECIFIED').replace(/^PROCESSING_ERROR_REASON_/, '').replace(/^PROCESSING_ERROR_/, '');

// One events:ingest call (at most 2000 events). Answers { requestId }; Google checks the events later. A refused
// call throws with status, the error reasons and, when Google names events (events[3]...), Map index -> reason.
async function ingestToDataManager(conversions, { validateOnly = false, fetchFn = fetch } = {}) {
  const token = await accessToken(fetchFn, dmRefreshToken());
  const body = { destinations: [dmDestination(conversions[0] && conversions[0].conversionAction)], events: conversions.map(dmEvent), validateOnly };
  const r = await fetchFn(`${DM_URL}/events:ingest`, {
    method: 'POST', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }, body: JSON.stringify(body),
  });
  const text = await r.text();
  let j = {};
  try { j = text ? JSON.parse(text) : {}; } catch { j = { raw: text.slice(0, 300) }; }
  if (!r.ok) {
    const err = j.error || {};
    const reasons = [];
    const indices = new Map();
    for (const d of err.details || []) {
      if (d.reason) reasons.push(String(d.reason));
      for (const f of d.fieldViolations || []) {
        const m = /^events\[(\d+)\]/.exec(String(f.field || ''));
        if (m && !indices.has(Number(m[1]))) indices.set(Number(m[1]), String(f.reason || 'INVALID_ARGUMENT'));
      }
    }
    const why = reasons.join(',') || err.status || '';
    throw Object.assign(new Error(redact(`Data Manager ${r.status} ${why} ${String(err.message || text).slice(0, 160)}`).trim()), { status: r.status, codes: reasons, indices });
  }
  return j;
}

// requestStatus:retrieve for one earlier ingest.
async function requestStatus(requestId, { fetchFn = fetch } = {}) {
  const token = await accessToken(fetchFn, dmRefreshToken());
  const r = await fetchFn(`${DM_URL}/requestStatus:retrieve?requestId=${encodeURIComponent(requestId)}`, { headers: { Authorization: `Bearer ${token}` } });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw Object.assign(new Error(`Data Manager status ${r.status}`), { status: r.status });
  return j;
}

// Settles the accounts earlier live runs sent to Data Manager (state 'pending'): SUCCESS -> 'accepted'; an error
// Google names for an account -> failed (FAIL_KIND) or back to the queue; still PROCESSING -> waits, up to
// PENDING_MAX_HOURS, then back to the queue. errors carries Google's counts by reason.
async function settlePending({ store, status = requestStatus, now = Date.now() } = {}) {
  const out = { checked: 0, accepted: 0, failed: 0, retry: 0, waiting: 0, errors: {} };
  const at = new Date(now).toISOString();
  const groups = new Map();
  for (const p of await store.list(STORE_KIND)) {
    if (p.state !== 'pending') continue;
    const id = clean(p.request_id);
    if (!groups.has(id)) groups.set(id, []);
    groups.get(id).push(p);
  }
  const data = ({ _k, _at, ...rest }) => rest;
  const accept = async (p, note) => { out.accepted++; await store.upsert(STORE_KIND, p._k, { ...data(p), state: 'accepted', settled_at: at, ...(note ? { note } : {}) }); };
  const again = async (p) => { out.retry++; await store.remove(STORE_KIND, p._k); };
  const fail = async (p, code) => { out.failed++; await store.remove(STORE_KIND, p._k); await store.upsert(FAIL_KIND, p._k, { order_id: p.order_id, error: code, at }); };
  for (const [id, items] of groups) {
    const sentAt = Math.min(...items.map((p) => Date.parse(p.sent_at) || 0));
    let st = null;
    if (id) { try { st = await status(id); out.checked++; } catch { st = null; } }
    const d = (st && Array.isArray(st.requestStatusPerDestination) && st.requestStatusPerDestination[0]) || {};
    const s = String(d.requestStatus || '');
    if (s === 'SUCCESS') { for (const p of items) await accept(p); continue; }
    if (s === 'FAILED' || s === 'PARTIAL_SUCCESS') {
      const byIndex = new Map();
      const loose = [];
      for (const ec of (d.errorInfo && d.errorInfo.errorCounts) || []) {
        const code = reasonCode(ec.reason);
        out.errors[code] = (out.errors[code] || 0) + (Number(ec.recordCount) || 1);
        const idx = Array.isArray(ec.recordIndices) ? ec.recordIndices.map(Number) : [];
        if (!idx.length) loose.push(code);
        for (const i of idx) if (!byIndex.has(i)) byIndex.set(i, code);
      }
      for (const p of items) {
        let code = byIndex.get(Number(p.index));
        if (!code && s === 'FAILED' && loose.length === 1) code = loose[0];
        if (!code && loose.length) { await again(p); continue; } // Google did not say which ones: send again, duplicates come back as such
        if (!code) await accept(p);
        else if (ALREADY.has(code)) await accept(p, code);
        else if (PERMANENT.has(code)) await fail(p, code);
        else await again(p);
      }
      continue;
    }
    if (now - sentAt > PENDING_MAX_HOURS * 3600e3) { for (const p of items) await again(p); } else out.waiting += items.length;
  }
  return out;
}

// The error code names inside a GoogleAdsFailure detail list.
function errorCodes(details) {
  const out = [];
  for (const d of details || []) {
    for (const e of d.errors || []) {
      const code = e.errorCode ? Object.values(e.errorCode)[0] : '';
      if (code) out.push(String(code));
    }
  }
  return out;
}

// partialFailureError -> Map conversion index -> error code (the first one of each conversion).
function partialFailures(res) {
  const out = new Map();
  const pfe = res && res.partialFailureError;
  if (!pfe || !Array.isArray(pfe.details)) return out;
  for (const d of pfe.details) {
    for (const e of d.errors || []) {
      const el = ((e.location && e.location.fieldPathElements) || []).find((f) => f.fieldName === 'conversions');
      const i = el ? Number(el.index || 0) : 0;
      const code = e.errorCode ? String(Object.values(e.errorCode)[0]) : 'UNKNOWN';
      if (!out.has(i)) out.set(i, code);
    }
  }
  return out;
}

let backoffUntil = 0;

// rows/hubspot/upload/now are injectable for tests. forceDry turns any mode into a dry run and forceTest into a
// validateOnly run that records nothing (admin checks from POST api/gads-conversions/run).
async function run({ store, forceDry = false, forceTest = false, rows: rowsIn, hubspot = hubspotPaidSearchVisits, upload, status = requestStatus, api: apiIn, now = Date.now(), action: actionIn } = {}) {
  const set = mode();
  if (set === 'off' && !forceDry && !forceTest) return { mode: 'off' };
  const m = forceDry ? 'dry' : forceTest ? 'test' : set;
  const via = apiIn || api();
  const send = upload || (via === 'googleads' ? uploadToGoogle : ingestToDataManager);
  const nowSeconds = Math.floor(now / 1000);
  const action = actionIn || conversionAction();
  // Data Manager answers later: a live run first settles what earlier runs sent.
  const settled = m === 'live' && via === 'datamanager' ? await settlePending({ store, status, now }) : null;
  const rows = rowsIn || await posthogRows();
  const done = new Set([...(await store.list(STORE_KIND)), ...(await store.list(FAIL_KIND))].map((r) => r._k));
  const skipped = {};
  const add = (why) => { skipped[why] = (skipped[why] || 0) + 1; };
  const seen = new Set();
  const accounts = [];
  for (const row of rows) {
    const uid = clean(row.uid);
    if (uid && seen.has(uid)) continue;
    if (uid) seen.add(uid);
    let why = metaCapi.skipReason(row, nowSeconds);
    if (!why && done.has(uid)) why = 'already_done';
    if (why) { add(why); continue; }
    accounts.push(row);
  }
  const needHubspot = accounts.some((r) => !(clickOf(r) || {}).gclid);
  const visits = needHubspot ? await hubspot({ now }) : new Map();
  const keep = [];
  const from = { posthog: 0, hubspot: 0 };
  for (const row of accounts) {
    const v = visits.get(normEmail(row.email));
    const r = v ? { ...row, hs_first_url: v.url, hs_first_ts: v.ts } : row;
    const click = clickOf(r);
    const why = clickSkip(click, r, nowSeconds);
    if (why) { add(why); continue; }
    from[click.from]++;
    keep.push({ row: r, click });
  }
  let conversions = keep.map((k) => ({ uid: clean(k.row.uid), conversion: buildConversion(k.row, k.click, action) }));
  if (m === 'test') conversions = conversions.sort((a, b) => (b.conversion.conversionDateTime > a.conversion.conversionDateTime ? 1 : -1)).slice(0, TEST_MAX);
  const summary = {
    mode: m, api: via, at: new Date(now).toISOString(), found: rows.length, accounts: accounts.length, eligible: conversions.length,
    gclid_posthog: from.posthog, gclid_hubspot: from.hubspot, hubspot_paid_search_contacts: visits.size, skipped,
    order_ids: conversions.map((c) => c.conversion.orderId),
  };
  const fromSettled = settled ? { accepted: settled.accepted, failed: settled.failed, retry_later: settled.retry, waiting: settled.waiting, errors: { ...settled.errors } } : {};
  if (m === 'dry' || !conversions.length) return { ...summary, sent: 0, ...fromSettled };
  if (!action) throw Object.assign(new Error('GOOGLE_ADS_CONVERSION_ACTION_ID is not set or not valid'), { status: 409 });
  if (via === 'datamanager') return ingestRun({ store, m, send, conversions, summary, settled, now });

  const errors = {};
  let accepted = 0, failed = 0, retry = 0;
  for (let i = 0; i < conversions.length; i += UPLOAD_BATCH) {
    const batch = conversions.slice(i, i + UPLOAD_BATCH);
    const res = await send(batch.map((c) => c.conversion), { validateOnly: m === 'test' });
    const fails = partialFailures(res);
    for (let j = 0; j < batch.length; j++) {
      const code = fails.get(j);
      const c = batch[j];
      if (code) errors[code] = (errors[code] || 0) + 1;
      if (!code || ALREADY.has(code)) {
        accepted++;
        if (m === 'live') await store.upsert(STORE_KIND, c.uid, { order_id: c.conversion.orderId, conversion_time: c.conversion.conversionDateTime, sent_at: new Date().toISOString(), ...(code ? { note: code } : {}) });
      } else if (PERMANENT.has(code)) {
        failed++;
        if (m === 'live') await store.upsert(FAIL_KIND, c.uid, { order_id: c.conversion.orderId, error: code, at: new Date().toISOString() });
      } else retry++;
    }
  }
  if (m === 'live' && !accepted && retry) backoffUntil = now + BACKOFF_HOURS * 3600e3;
  return { ...summary, sent: conversions.length, accepted, failed, retry_later: retry, errors };
}

// The Data Manager half of a test or live run. test: validateOnly, nothing recorded, every event Google lets through
// counts as accepted. live: each account sent is recorded as 'pending' with the request id and its place in it;
// accepted, failed and retry_later are what settlePending resolved at the start of this run.
async function ingestRun({ store, m, send, conversions, summary, settled, now }) {
  const errors = { ...((settled && settled.errors) || {}) };
  let validated = 0, failedNow = 0, pending = 0;
  for (let i = 0; i < conversions.length; i += UPLOAD_BATCH) {
    let batch = conversions.slice(i, i + UPLOAD_BATCH);
    let res;
    try {
      res = await send(batch.map((c) => c.conversion), { validateOnly: m === 'test' });
    } catch (e) {
      const bad = (e && e.indices) || new Map();
      if (!bad.size) {
        const st = Number(e && e.status) || 0;
        if (m === 'live' && ([401, 403, 429].includes(st) || st >= 500)) backoffUntil = now + BACKOFF_HOURS * 3600e3;
        throw e;
      }
      for (const [j, code] of bad) {
        const c = batch[j];
        if (!c) continue;
        errors[code] = (errors[code] || 0) + 1;
        failedNow++;
        if (m === 'live') await store.upsert(FAIL_KIND, c.uid, { order_id: c.conversion.orderId, error: code, at: new Date(now).toISOString() });
      }
      batch = batch.filter((_, j) => !bad.has(j));
      if (!batch.length) continue;
      res = await send(batch.map((c) => c.conversion), { validateOnly: m === 'test' });
    }
    if (m === 'test') { validated += batch.length; continue; }
    const requestId = clean(res && res.requestId);
    for (let j = 0; j < batch.length; j++) {
      const c = batch[j];
      pending++;
      await store.upsert(STORE_KIND, c.uid, { state: 'pending', request_id: requestId, index: j, order_id: c.conversion.orderId, conversion_time: c.conversion.conversionDateTime, sent_at: new Date(now).toISOString() });
    }
  }
  if (m === 'test') return { ...summary, sent: conversions.length, accepted: validated, failed: failedNow, retry_later: 0, errors };
  return {
    ...summary, sent: conversions.length, pending, accepted: settled.accepted, failed: settled.failed + failedNow,
    retry_later: settled.retry, waiting: settled.waiting, errors,
  };
}

// One log line per run: counts and error codes only, never ids, click ids or e-mails.
function logLine(r) {
  if (!r || r.mode === 'off') return 'gads conversions off';
  return ['gads conversions', r.mode, 'accounts', r.accounts || 0, 'eligible', r.eligible || 0, 'sent', r.sent || 0,
    'accepted', r.accepted || 0, 'failed', r.failed || 0, 'retry', r.retry_later || 0, 'pending', r.pending || 0, 'waiting', r.waiting || 0,
    'gclid_posthog', r.gclid_posthog || 0, 'gclid_hubspot', r.gclid_hubspot || 0, 'hubspot_contacts', r.hubspot_paid_search_contacts || 0,
    JSON.stringify(r.skipped || {}), JSON.stringify(r.errors || {})].join(' ');
}

// Minutes between the job's own runs: GOOGLE_ADS_CONVERSIONS_EVERY_MINUTES (default 60, at least 15). 0 or off: no timer.
function everyMinutes() {
  const v = env('GOOGLE_ADS_CONVERSIONS_EVERY_MINUTES').toLowerCase();
  if (!v) return EVERY_MINUTES_DEFAULT;
  if (v === '0' || v === 'off') return 0;
  const n = Number(v);
  return Number.isFinite(n) && n > 0 ? Math.max(EVERY_MINUTES_MIN, Math.round(n)) : EVERY_MINUTES_DEFAULT;
}

// Whether a timer tick (or the 6-hour sync) should run now: variables set, mode test or live, and no backoff.
function due(now = Date.now()) {
  return configured() && ['test', 'live'].includes(mode()) && now >= backoffUntil;
}

// The job's own timer. runJob is server.js's runGoogleAdsConversions (one run at a time, 409 while one is going).
function startSchedule({ runJob, log = console, setIntervalFn = setInterval, nowFn = Date.now } = {}) {
  const minutes = everyMinutes();
  if (!minutes) { log.log('gads conversions timer off (GOOGLE_ADS_CONVERSIONS_EVERY_MINUTES=0)'); return null; }
  const tick = async () => {
    if (!due(nowFn())) return null;
    try { const r = await runJob(); log.log(logLine(r)); return r; }
    catch (e) {
      if (e && e.status === 409) log.log('gads conversions skipped: a run is already going');
      else log.error('gads conversions', e && e.message);
      return null;
    }
  };
  const timer = setIntervalFn(tick, minutes * 60e3);
  if (timer && typeof timer.unref === 'function') timer.unref();
  log.log(`gads conversions timer every ${minutes} min (mode ${mode()})`);
  return { minutes, tick, timer };
}

const resetBackoff = () => { backoffUntil = 0; };

module.exports = {
  run, mode, api, configured, due, conversionAction, clickOf, clickSkip, buildConversion, googleTime, gclidFromUrl,
  partialFailures, errorCodes, hubspotPaidSearchVisits, uploadToGoogle, ingestToDataManager, requestStatus, settlePending,
  dmDestination, dmEvent, reasonCode, logLine, everyMinutes, startSchedule, resetBackoff,
  REQUIRED, STORE_KIND, FAIL_KIND, ACCOUNTS_SQL, PERMANENT, ALREADY, TEST_MAX,
};
