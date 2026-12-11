'use strict';
// Meta Conversions API: one CompleteRegistration per new external account.
//
// The portal creates accounts on the server (account_created in PostHog, since 2026-10-29), so the
// Meta Pixel in the browser never sees the sign-up. This job reads those accounts from PostHog and
// sends them to the company dataset, so paid campaigns can optimize for accounts instead of clicks.
//
// - event_id = reg_<portal_user_id>: the same id a pixel on the portal would use, so Meta drops the
//   duplicate if both ever arrive. event_time is the account_created time.
// - Matching: email, first and last name and the account id, hashed with SHA-256 as Meta requires.
//   From the same person's BROWSER events in PostHog (posthog-js, $lib = web, with a real user agent):
//   user agent, IP and the GeoIP country (ISO two-letter code in lower case, hashed). account_created is
//   sent by the server, so its IP and GeoIP are the server's and are never sent.
// - Click id (2026-12-11): fbc = fb.1.<ms of the first event that carried the fbclid>.<fbclid>, read from
//   the event URL ($current_url, $initial_current_url), the fbclid event property, or else the person's
//   $initial_fbclid. A click first seen after the account was created is not sent. An _fbc or _fbp value
//   captured in PostHog is sent as is when it has Meta's format; neither is ever made up.
// - Click id from HubSpot (2026-12-11): the e-mail sign-up on the landings opens the portal without the
//   fbclid, so PostHog never sees it. When PostHog has no click, the contact's first page view in HubSpot
//   (hs_analytics_first_url and hs_analytics_first_timestamp, recorded by the landing's HubSpot code) is
//   read by e-mail with HUBSPOT_TOKEN, under the same rule: a click first seen after the account is not sent.
//   If HubSpot fails (429, 403, network), the run goes on with PostHog alone.
// - Internal and test accounts are never sent (lib/internal.js, channels.isTest, is_test, qa_probe).
// - Meta only accepts website events up to 7 days old, so the window is the last 7 days.
// - Each account is sent once: live sends are recorded in the store (kind 'capi_sent').
// - When it runs: after the connectors in the 6-hour sync, and on its own timer every CAPI_EVERY_MINUTES
//   (default 30, at least 5; 0 turns the timer off), so a new account reaches Meta within about half an
//   hour instead of in 6-hour batches. The timer does nothing in dry mode.
//
// Modes, from the service variables:
//   no META_CAPI_LIVE and no META_CAPI_TEST_CODE -> dry: builds the events, sends nothing
//   META_CAPI_TEST_CODE set                       -> test: sends to Events Manager > Test events only
//   META_CAPI_LIVE=1 (and no test code)            -> live: real events, recorded as sent
// Needs META_PIXEL_ID, META_CAPI_TOKEN and the PostHog variables. No email ever leaves this module
// except hashed inside the request to Meta; summaries carry counts and event ids only.
const crypto = require('crypto');
const internal = require('./internal');
const channels = require('../public/js/channels');

const GRAPH_VERSION = /^v\d+\.\d+$/.test(process.env.META_GRAPH_VERSION || '') ? process.env.META_GRAPH_VERSION : 'v23.0';
const WINDOW_DAYS = 7;
const SOURCE_URL = 'https://portal.think4ever.com/';
const STORE_KIND = 'capi_sent';
const REQUIRED = ['META_PIXEL_ID', 'META_CAPI_TOKEN', 'POSTHOG_HOST', 'POSTHOG_PROJECT_ID', 'POSTHOG_API_KEY'];
// 702 external accounts in 3.5 days (Dec 8-11, 2026): a week can pass 2,000, and rows ordered by time
// past the limit would drop the newest accounts. connectors.js reads PostHog with the same limit.
const QUERY_LIMIT = 10000;
const EVERY_MINUTES_DEFAULT = 30;
const EVERY_MINUTES_MIN = 5;
// A click seen this long after the account event still counts (clock skew between browser and server).
const CLICK_AFTER_SLACK_SECONDS = 300;
// HubSpot batch read takes up to 100 contacts per call.
const HUBSPOT_BATCH = 100;

const env = (k) => String(process.env[k] || '').trim();
const configured = () => REQUIRED.every((k) => env(k));
const mode = () => (env('META_CAPI_TEST_CODE') ? 'test' : env('META_CAPI_LIVE') === '1' ? 'live' : 'dry');

const sha = (v) => crypto.createHash('sha256').update(v, 'utf8').digest('hex');
// PostHog returns '' , 'null' or 'None' for a missing property depending on the path.
const clean = (v) => { const s = String(v == null ? '' : v).trim(); return ['null', 'none', 'undefined'].includes(s.toLowerCase()) ? '' : s; };
const normEmail = (v) => clean(v).toLowerCase();
// Names: lower case, no punctuation or spaces (Meta's normalization); accents stay as UTF-8.
const normName = (v) => clean(v).toLowerCase().replace(/[\s'".,\-_()]/g, '');

function splitName(row) {
  let fn = clean(row.fn), ln = clean(row.ln);
  const full = clean(row.name);
  if (!fn && full) fn = full.split(/\s+/)[0];
  if (!ln && full && full.split(/\s+/).length > 1) ln = full.split(/\s+/).slice(1).join(' ');
  return { fn, ln };
}

// The fbclid inside a URL, or '' (the text may hold several URLs separated by spaces).
function fbclidFromUrl(url) {
  const m = /[?&#]fbclid=([^&#\s]+)/.exec(clean(url));
  return m ? m[1] : '';
}

// fbc = fb.1.<ms>.<fbclid>, built from a URL that carried fbclid and the second it was first seen.
function fbcFrom(url, tsSeconds) {
  const id = fbclidFromUrl(url);
  return id ? `fb.1.${tsSeconds * 1000}.${id}` : '';
}

// Meta's own formats: fbc = fb.<subdomain index>.<ms>.<fbclid>, fbp = fb.<subdomain index>.<ms>.<random number>.
const FBC_RE = /^fb\.\d\.\d{10,13}\.\S+$/;
const FBP_RE = /^fb\.\d\.\d{10,13}\.\d+$/;

// fbc and fbp for one row; '' when there is nothing real to send.
function clickIds(row) {
  const created = Number(row.ts) || 0;
  const out = { fbc: '', fbp: '' };
  const capturedFbc = clean(row.fbc_raw);
  if (FBC_RE.test(capturedFbc)) out.fbc = capturedFbc;
  else {
    // First choice: the first event that carried the fbclid (its own time). Else the person's $initial_fbclid,
    // dated by the person's first event in the window (PostHog sets it from that first visit).
    let id = clean(row.fbid) || fbclidFromUrl(row.fburl);
    let seen = Number(row.fbts) || 0;
    if (!id || !seen) { id = clean(row.fbinit) || fbclidFromUrl(row.pinurl); seen = Number(row.firstts) || 0; }
    const afterAccount = created && seen > created + CLICK_AFTER_SLACK_SECONDS;
    if (id && seen > 0 && !afterAccount) out.fbc = `fb.1.${Math.min(seen, created || seen) * 1000}.${id}`;
    if (!out.fbc) {
      // Last choice: the contact's first page view in HubSpot (filled in by run() from hubspotFirstVisits).
      const hsId = fbclidFromUrl(row.hs_first_url);
      const hsSeen = Number(row.hs_first_ts) || 0;
      const hsLate = created && hsSeen > created + CLICK_AFTER_SLACK_SECONDS;
      if (hsId && hsSeen > 0 && !hsLate) out.fbc = `fb.1.${Math.min(hsSeen, created || hsSeen) * 1000}.${hsId}`;
    }
  }
  const capturedFbp = clean(row.fbp_raw);
  if (FBP_RE.test(capturedFbp)) out.fbp = capturedFbp;
  return out;
}

// Country for Meta: ISO 3166-1 alpha-2 in lower case, hashed. Anything else is left out.
function countryHash(code) {
  const c = clean(code).toLowerCase();
  return /^[a-z]{2}$/.test(c) ? sha(c) : '';
}

const isTrue = (v) => ['true', '1'].includes(clean(v).toLowerCase());

// Why a row is left out ('' when it is sent).
function skipReason(row, nowSeconds) {
  const email = normEmail(row.email);
  if (!clean(row.uid)) return 'no_account_id';
  if (!email.includes('@')) return 'no_email';
  if (isTrue(row.is_test) || isTrue(row.qa)) return 'test';
  if (internal.isInternal({ email, company: row.company, name: row.name })) return 'internal';
  if (channels.isTest({ source: clean(row.src), medium: clean(row.med), campaign: clean(row.camp) })) return 'test';
  const ts = Number(row.ts);
  if (!ts || nowSeconds - ts > WINDOW_DAYS * 86400 - 300) return 'older_than_7_days';
  if (ts > nowSeconds + 60) return 'future';
  return '';
}

function buildEvent(row) {
  const ts = Number(row.ts);
  const { fn, ln } = splitName(row);
  const user_data = { em: [sha(normEmail(row.email))], external_id: [sha(clean(row.uid))] };
  if (normName(fn)) user_data.fn = [sha(normName(fn))];
  if (normName(ln)) user_data.ln = [sha(normName(ln))];
  const ua = clean(row.ua), ip = clean(row.ip);
  if (ua.length > 20) {
    user_data.client_user_agent = ua;
    if (ip) user_data.client_ip_address = ip;
  }
  const country = countryHash(row.country);
  if (country) user_data.country = [country];
  const { fbc, fbp } = clickIds(row);
  if (fbc) user_data.fbc = fbc;
  if (fbp) user_data.fbp = fbp;
  const custom_data = { status: 'created', content_name: 'account_created' };
  if (clean(row.method)) custom_data.method = clean(row.method);
  if (clean(row.build_mode)) custom_data.build_mode = clean(row.build_mode);
  return {
    event_name: 'CompleteRegistration',
    event_time: ts,
    event_id: `reg_${clean(row.uid)}`,
    action_source: 'website',
    event_source_url: SOURCE_URL,
    user_data,
    custom_data,
  };
}

// One row per person whose FIRST account_created falls in the last 7 days. Browser user agent, IP and
// GeoIP country come from the same person's latest browser event in the last 30 days; the click id from
// the first event that carried an fbclid.
const s = (x) => `coalesce(toString(${x}), '')`;
// Person property, or the $set that account_created carries when the person record lacks it.
const fromPersonOrSet = (k) => `coalesce(nullIf(any(${s(`person.properties.${k}`)}), ''), argMinIf(${s(`properties.$set.${k}`)}, timestamp, event = 'account_created'))`;
// A browser event: sent by posthog-js with the visitor's user agent. The server's events (account_created)
// carry neither, so their IP and GeoIP never reach Meta.
const BROWSER = `(length(${s('properties.$raw_user_agent')}) > 20 AND ${s('properties.$lib')} = 'web')`;
const HAS_FBCLID = `(position(${s('properties.$current_url')}, 'fbclid=') > 0`
  + ` OR position(${s('properties.$initial_current_url')}, 'fbclid=') > 0`
  + ` OR position(${s('properties.$set_once.$initial_current_url')}, 'fbclid=') > 0`
  + ` OR ${s('properties.fbclid')} NOT IN ('', 'null', 'None'))`;
// Latest non-empty value of a person property.
const personProp = (k) => `maxIf(${s(`person.properties.${k}`)}, ${s(`person.properties.${k}`)} != '')`;
// Latest non-empty value of an event property.
const eventProp = (k) => `argMaxIf(${s(`properties.${k}`)}, timestamp, ${s(`properties.${k}`)} != '')`;
// A Meta cookie value (_fbc or _fbp) only if some page captured it; first the person, then the events.
const captured = (name) => `coalesce(${[personProp(`_${name}`), personProp(name), eventProp(`_${name}`), eventProp(name)].map((e) => `nullIf(${e}, '')`).join(', ')}, '')`;
const ACCOUNTS_SQL = `SELECT uid, ts, email, fname, lname, name, company, method, build_mode, is_test, qa, src, med, camp, ua, ip, country, fbid, fburl, fbts, fbinit, pinurl, firstts, fbc_raw, fbp_raw FROM (
  SELECT person_id,
    argMinIf(${s('properties.portal_user_id')}, timestamp, event = 'account_created') AS uid,
    toUnixTimestamp(minIf(timestamp, event = 'account_created')) AS ts,
    ${fromPersonOrSet('email')} AS email,
    ${fromPersonOrSet('first_name')} AS fname,
    ${fromPersonOrSet('last_name')} AS lname,
    ${fromPersonOrSet('name')} AS name,
    any(${s('person.properties.company')}) AS company,
    argMinIf(${s('properties.signup_source')}, timestamp, event = 'account_created') AS method,
    argMinIf(${s('properties.build_mode')}, timestamp, event = 'account_created') AS build_mode,
    any(${s('person.properties.is_test')}) AS is_test,
    maxIf(1, event = 'account_created' AND ${s('properties.qa_probe')} IN ('true', '1')) AS qa,
    any(${s('person.properties.utm_source_first')}) AS src,
    any(${s('person.properties.utm_medium_first')}) AS med,
    any(${s('person.properties.utm_campaign_first')}) AS camp,
    argMaxIf(${s('properties.$raw_user_agent')}, timestamp, ${BROWSER}) AS ua,
    argMaxIf(${s('properties.$ip')}, timestamp, ${BROWSER}) AS ip,
    argMaxIf(${s('properties.$geoip_country_code')}, timestamp, ${BROWSER} AND ${s('properties.$geoip_country_code')} != '') AS country,
    argMinIf(${s('properties.fbclid')}, timestamp, ${HAS_FBCLID}) AS fbid,
    argMinIf(concat(${s('properties.$current_url')}, ' ', ${s('properties.$initial_current_url')}, ' ', ${s('properties.$set_once.$initial_current_url')}), timestamp, ${HAS_FBCLID}) AS fburl,
    toUnixTimestamp(minIf(timestamp, ${HAS_FBCLID})) AS fbts,
    ${personProp('$initial_fbclid')} AS fbinit,
    ${personProp('$initial_current_url')} AS pinurl,
    toUnixTimestamp(min(timestamp)) AS firstts,
    ${captured('fbc')} AS fbc_raw,
    ${captured('fbp')} AS fbp_raw,
    countIf(event = 'account_created') AS created
  FROM events
  WHERE timestamp >= now() - INTERVAL 30 DAY
    AND person_id IN (SELECT person_id FROM events WHERE event = 'account_created' AND timestamp >= now() - INTERVAL ${WINDOW_DAYS} DAY)
  GROUP BY person_id
  HAVING created > 0 AND minIf(timestamp, event = 'account_created') >= now() - INTERVAL ${WINDOW_DAYS} DAY
) ORDER BY ts LIMIT ${QUERY_LIMIT}`;
const COLS = ['uid', 'ts', 'email', 'fn', 'ln', 'name', 'company', 'method', 'build_mode', 'is_test', 'qa', 'src', 'med', 'camp', 'ua', 'ip', 'country', 'fbid', 'fburl', 'fbts', 'fbinit', 'pinurl', 'firstts', 'fbc_raw', 'fbp_raw'];

async function posthogRows() {
  const host = env('POSTHOG_HOST').replace(/\/$/, '');
  const r = await fetch(`${host}/api/projects/${env('POSTHOG_PROJECT_ID')}/query/`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${env('POSTHOG_API_KEY')}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ query: { kind: 'HogQLQuery', query: ACCOUNTS_SQL } }),
  });
  const text = await r.text();
  if (!r.ok) throw new Error(`PostHog ${r.status} ${text.slice(0, 200)}`);
  const j = text ? JSON.parse(text) : {};
  const results = j.results || [];
  if (results.length >= QUERY_LIMIT || j.hasMore === true) console.warn('capi: PostHog accounts query hit its row limit; the newest accounts may be missing');
  return results.map((vals) => Object.fromEntries(COLS.map((c, i) => [c, vals[i]])));
}

// HubSpot time: ISO text or epoch seconds/ms as text. Seconds, or 0 when it cannot be read.
function hubspotSeconds(v) {
  const raw = clean(v);
  if (/^\d{13}$/.test(raw)) return Math.floor(Number(raw) / 1000);
  if (/^\d{10}$/.test(raw)) return Number(raw);
  const t = Date.parse(raw);
  return Number.isFinite(t) ? Math.floor(t / 1000) : 0;
}

// First page view (URL and time) of each contact in HubSpot, by e-mail: Map email -> { url, ts }. Empty
// without HUBSPOT_TOKEN. A failure leaves out what was not read and never stops the run. Logs counts only.
async function hubspotFirstVisits(emails, { fetchFn = fetch, log = console } = {}) {
  const out = new Map();
  const token = env('HUBSPOT_TOKEN');
  const list = [...new Set((emails || []).map(normEmail).filter((e) => e.includes('@')))];
  if (!token || !list.length) return out;
  try {
    for (let i = 0; i < list.length; i += HUBSPOT_BATCH) {
      const r = await fetchFn('https://api.hubapi.com/crm/v3/objects/contacts/batch/read', {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          idProperty: 'email',
          properties: ['email', 'hs_analytics_first_url', 'hs_analytics_first_timestamp'],
          inputs: list.slice(i, i + HUBSPOT_BATCH).map((id) => ({ id })),
        }),
      });
      // 207: some e-mails have no contact; the ones found still come in results.
      if (!r.ok && r.status !== 207) { log.log(`capi: HubSpot first visits answered ${r.status}; going on without them`); break; }
      const j = await r.json().catch(() => ({}));
      for (const c of j.results || []) {
        const p = c.properties || {};
        const email = normEmail(p.email);
        const url = clean(p.hs_analytics_first_url);
        const ts = hubspotSeconds(p.hs_analytics_first_timestamp);
        if (email && url && ts) out.set(email, { url, ts });
      }
    }
  } catch (e) {
    log.log(`capi: HubSpot first visits failed (${(e && e.message) || e}); going on without them`);
  }
  return out;
}

// The token goes in the body, never in the URL, so it stays out of proxy and access logs.
async function sendToMeta(events, testCode) {
  const body = { data: events, access_token: env('META_CAPI_TOKEN') };
  if (testCode) body.test_event_code = testCode;
  const r = await fetch(`https://graph.facebook.com/${GRAPH_VERSION}/${encodeURIComponent(env('META_PIXEL_ID'))}/events`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
  });
  const text = await r.text();
  let j = {};
  try { j = text ? JSON.parse(text) : {}; } catch { j = { raw: text.slice(0, 200) }; }
  if (!r.ok) throw new Error(`Meta ${r.status} ${(j.error && (j.error.error_user_msg || j.error.message)) || text.slice(0, 200)}`);
  return j;
}

// rows/send/now are injectable for tests. forceDry turns any mode into a dry run (admin preview).
async function run({ store, forceDry = false, rows: rowsIn, send = sendToMeta, now = Date.now(), hubspot = hubspotFirstVisits } = {}) {
  const m = forceDry ? 'dry' : mode();
  const nowSeconds = Math.floor(now / 1000);
  const rows = rowsIn || await posthogRows();
  const sent = new Set((await store.list(STORE_KIND)).map((r) => r._k));
  const skipped = {};
  const seen = new Set();
  const keep = [];
  for (const row of rows) {
    const uid = clean(row.uid);
    if (uid && seen.has(uid)) continue;
    if (uid) seen.add(uid);
    let why = skipReason(row, nowSeconds);
    if (!why && sent.has(uid)) why = 'already_sent';
    if (why) { skipped[why] = (skipped[why] || 0) + 1; continue; }
    keep.push(row);
  }
  // Accounts to send that PostHog gives no click for: their first page view in HubSpot.
  const need = keep.filter((r) => !clickIds(r).fbc);
  const visits = need.length ? await hubspot(need.map((r) => r.email)) : new Map();
  let fbcFromHubspot = 0;
  const events = keep.map((r) => {
    const v = visits.get(normEmail(r.email));
    if (!v || clickIds(r).fbc) return buildEvent(r);
    const withVisit = { ...r, hs_first_url: v.url, hs_first_ts: v.ts };
    if (clickIds(withVisit).fbc) fbcFromHubspot++;
    return buildEvent(withVisit);
  });
  const summary = {
    mode: m, at: new Date(now).toISOString(), found: rows.length, eligible: events.length, skipped,
    with_browser_match: events.filter((e) => e.user_data.client_user_agent).length,
    with_country: events.filter((e) => e.user_data.country).length,
    with_fbc: events.filter((e) => e.user_data.fbc).length,
    with_fbc_hubspot: fbcFromHubspot,
    with_fbp: events.filter((e) => e.user_data.fbp).length,
    event_ids: events.map((e) => e.event_id),
  };
  if (m === 'dry' || !events.length) return { ...summary, sent: 0 };

  const testCode = m === 'test' ? env('META_CAPI_TEST_CODE') : '';
  let received = 0;
  const messages = [];
  for (let i = 0; i < events.length; i += 500) {
    const batch = events.slice(i, i + 500);
    const res = await send(batch, testCode);
    received += Number(res.events_received || 0);
    if (Array.isArray(res.messages)) messages.push(...res.messages.map(String).slice(0, 5));
    if (m === 'live') {
      for (const e of batch) await store.upsert(STORE_KIND, e.event_id.slice(4), { event_id: e.event_id, event_time: e.event_time, sent_at: new Date().toISOString() });
    }
  }
  return { ...summary, sent: events.length, events_received: received, messages };
}

// One log line per run: counts only, never ids or emails.
function logLine(r) {
  return ['capi', r.mode, 'eligible', r.eligible, 'sent', r.sent, 'received', r.events_received || 0,
    'browser', r.with_browser_match || 0, 'country', r.with_country || 0, 'fbc', r.with_fbc || 0, 'fbp', r.with_fbp || 0, 'fbc_hubspot', r.with_fbc_hubspot || 0,
    JSON.stringify(r.skipped || {})].join(' ');
}

// Minutes between the job's own runs: CAPI_EVERY_MINUTES (default 30, at least 5). 0 or off turns the timer off.
function everyMinutes() {
  const v = env('CAPI_EVERY_MINUTES').toLowerCase();
  if (!v) return EVERY_MINUTES_DEFAULT;
  if (v === '0' || v === 'off') return 0;
  const n = Number(v);
  return Number.isFinite(n) && n > 0 ? Math.max(EVERY_MINUTES_MIN, Math.round(n)) : EVERY_MINUTES_DEFAULT;
}

// The job's own timer, apart from the 6-hour sync. runJob is server.js's runCapi, which never runs twice at
// once (409 while a run is going); capi_sent keeps every account from being sent twice. In dry mode, or
// without the variables, a tick does nothing, so the timer never spends PostHog queries for nothing.
function startSchedule({ runJob, log = console, setIntervalFn = setInterval } = {}) {
  const minutes = everyMinutes();
  if (!minutes) { log.log('capi timer off (CAPI_EVERY_MINUTES=0)'); return null; }
  const tick = async () => {
    if (!configured() || mode() === 'dry') return null;
    try { const r = await runJob(); log.log(logLine(r)); return r; }
    catch (e) {
      if (e && e.status === 409) log.log('capi skipped: a run is already going');
      else log.error('capi', e && e.message);
      return null;
    }
  };
  const timer = setIntervalFn(tick, minutes * 60e3);
  if (timer && typeof timer.unref === 'function') timer.unref();
  log.log(`capi timer every ${minutes} min`);
  return { minutes, tick, timer };
}

module.exports = {
  run, configured, mode, buildEvent, skipReason, fbcFrom, fbclidFromUrl, clickIds, countryHash, logLine,
  hubspotFirstVisits, hubspotSeconds,
  everyMinutes, startSchedule, REQUIRED, ACCOUNTS_SQL, STORE_KIND, QUERY_LIMIT,
};
