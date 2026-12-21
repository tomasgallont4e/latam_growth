'use strict';
// Change log of the ad platforms (asked 2026-12-16: "who changed what and when"). Each ad sync reads the platform's own
// history of changes and stores every change once, as kind 'adchange' (lib/ingest.js). Syncs never delete them, so the
// log keeps growing past what each platform keeps (Google Ads answers only the last 30 days).
//   - Google Ads: the change_event report. Who is the Google account's email; via says from where (web, script, API,
//     automated rule). Old and new value of each changed field.
//   - Meta: the activities of each ad account (/act_<id>/activities). Who is the person or app; the values come from
//     extra_data when Meta sends them. Billing and payment events keep who and when only, never their details.
// Reddit Ads and LinkedIn Ads have no change history the dashboard can read: since 2026-12-16 each of their syncs compares
// the campaigns and ads with the previous sync (lib/adRegister.js diff) and stores what changed, without a person and
// with the time of the sync that found it.
const crypto = require('crypto');

const MAX_CHANGES = 12; // fields listed per change
const MAX_VALUE = 160; // characters per value

const hash = (o) => crypto.createHash('sha1').update(JSON.stringify(o)).digest('hex').slice(0, 12);
const cut = (v, n = MAX_VALUE) => { const s = String(v == null ? '' : v); return s.length > n ? `${s.slice(0, n - 1)}…` : s; };
const camel = (p) => String(p).replace(/_([a-z])/g, (m, c) => c.toUpperCase());
const words = (s) => String(s || '').toLowerCase().replace(/_/g, ' ').replace(/^\w/, (c) => c.toUpperCase());

// Offset in ms of a time zone at an instant (Intl only, no library).
function tzOffset(ms, tz) {
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone: tz, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' })
    .formatToParts(new Date(ms)).map((p) => [p.type, p.value]));
  const asUtc = Date.UTC(+parts.year, +parts.month - 1, +parts.day, +parts.hour, +parts.minute, +parts.second);
  return asUtc - Math.floor(ms / 1000) * 1000;
}
// '2026-12-16 10:23:45.123456' in a time zone -> ISO in UTC. null when it cannot be read.
function zonedToUtc(local, tz) {
  const m = /^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2}):(\d{2})(\.\d+)?/.exec(String(local || ''));
  if (!m) return null;
  const guess = Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], +m[6], m[7] ? Math.round(Number(m[7]) * 1000) : 0);
  let zone = tz || 'UTC';
  try { new Intl.DateTimeFormat('en-US', { timeZone: zone }); } catch (e) { zone = 'UTC'; }
  let t = guess - tzOffset(guess, zone);
  t = guess - tzOffset(t, zone); // second pass for the hours around a daylight-saving change
  return new Date(t).toISOString();
}

// ---------- Google Ads (change_event)
const GOOGLE_VIA = {
  GOOGLE_ADS_WEB_CLIENT: 'Google Ads (web)', GOOGLE_ADS_AUTOMATED_RULE: 'Automated rule', GOOGLE_ADS_SCRIPTS: 'Google Ads script',
  GOOGLE_ADS_BULK_UPLOAD: 'Bulk upload', GOOGLE_ADS_API: 'API', GOOGLE_ADS_EDITOR: 'Google Ads Editor', GOOGLE_ADS_MOBILE_APP: 'Google Ads app',
  GOOGLE_ADS_RECOMMENDATIONS: 'Recommendations', GOOGLE_ADS_RECOMMENDATIONS_SUBSCRIPTION: 'Auto-applied recommendations',
  SEARCH_ADS_360_SYNC: 'Search Ads 360', SEARCH_ADS_360_POST: 'Search Ads 360', INTERNAL_TOOL: 'Google (internal)', OTHER: 'Other',
};
const GOOGLE_ACTION = { CREATE: 'Created', UPDATE: 'Changed', REMOVE: 'Removed' };

// The one resource inside old_resource / new_resource ({ campaign: {...} } -> {...}).
const inner = (r) => { const o = r && typeof r === 'object' ? r : {}; const k = Object.keys(o)[0]; return k ? o[k] : {}; };
const at = (obj, path) => String(path).split('.').reduce((o, p) => (o == null ? undefined : o[camel(p)] !== undefined ? o[camel(p)] : o[p]), obj);
function show(v, field, currency) {
  if (v === undefined || v === null || v === '') return '';
  if (/micros$/i.test(field) && Number.isFinite(Number(v))) return `${Math.round(Number(v) / 1e4) / 100}${currency ? ` ${currency}` : ''}`;
  if (Array.isArray(v)) return cut(v.map((x) => (x && typeof x === 'object' ? x.text || x.asset || JSON.stringify(x) : x)).join(', '));
  if (typeof v === 'object') return cut(JSON.stringify(v));
  return cut(v);
}
const fieldsOf = (cf) => (typeof cf === 'string' ? cf.split(',') : cf && Array.isArray(cf.paths) ? cf.paths : []).map((p) => p.trim()).filter(Boolean);
function googleLabel(type, res, resourceName) {
  const r = res || {};
  const ad = r.ad || {};
  if (r.keyword && r.keyword.text) return `${r.keyword.text}${r.keyword.matchType ? ` (${words(r.keyword.matchType)})` : ''}`;
  if (r.name) return cut(r.name, 120);
  if (ad.name) return cut(ad.name, 120);
  const id = String(resourceName || '').split('/').pop();
  if (type === 'AD_GROUP_AD' || type === 'AD') return `Ad ${id.split('~').pop()}`;
  if (r.type) return words(r.type);
  return id || words(type);
}

// rows: change_event results as the REST API returns them. names: resource name -> name (campaigns and ad groups).
function googleAdsChanges(rows, { names = {}, timeZone = 'UTC', currency = null, customer = null } = {}) {
  const out = [];
  for (const row of rows || []) {
    const e = row && row.changeEvent;
    if (!e || !e.changeDateTime) continue;
    const iso = zonedToUtc(e.changeDateTime, timeZone);
    if (!iso) continue;
    const type = e.changeResourceType || 'UNSPECIFIED';
    const oldR = inner(e.oldResource), newR = inner(e.newResource);
    const op = e.resourceChangeOperation || 'UPDATE';
    const fields = fieldsOf(e.changedFields);
    const changes = [];
    let seen = 0;
    for (const f of fields) {
      if (changes.length >= MAX_CHANGES) break;
      seen++;
      const from = show(at(oldR, f), f, currency), to = show(at(newR, f), f, currency);
      if (op === 'UPDATE' && from === to) continue;
      changes.push({ field: words(f.split('.').pop().replace(/_?micros$/i, '').replace(/([a-z])([A-Z])/g, '$1_$2')), from, to });
    }
    const id = `${iso}|${hash([e.changeDateTime, e.changeResourceName, op, fields, e.userEmail || ''])}`;
    out.push({
      id, platform: 'google_ads', at: iso, account: customer, who: e.userEmail || '', via: GOOGLE_VIA[e.clientType] || words(e.clientType || ''),
      action: GOOGLE_ACTION[op] || words(op), object_type: words(type), object: googleLabel(type, op === 'REMOVE' ? oldR : newR, e.changeResourceName),
      campaign: names[e.campaign] || (type === 'CAMPAIGN' ? names[e.changeResourceName] || null : null), ad_group: names[e.adGroup] || null,
      changes, more: fields.length - seen,
    });
  }
  return out;
}
// The query: the last `days` days (the API refuses more than 30), newest first, at most 10,000 changes.
function googleAdsQuery(now = Date.now(), days = 29) {
  const d = (ms) => new Date(ms).toISOString().slice(0, 10);
  return `SELECT change_event.change_date_time, change_event.change_resource_type, change_event.change_resource_name, change_event.client_type, change_event.user_email, change_event.resource_change_operation, change_event.changed_fields, change_event.old_resource, change_event.new_resource, change_event.campaign, change_event.ad_group FROM change_event WHERE change_event.change_date_time >= '${d(now - days * 864e5)}' AND change_event.change_date_time <= '${d(now + 864e5)}' ORDER BY change_event.change_date_time DESC LIMIT 10000`;
}

// ---------- Meta (ad account activities)
const PRIVATE = /fund|bill|pay|charge|card|tax|invoice|credit|receipt|threshold/i;
const META_TYPE = { CAMPAIGN_GROUP: 'Campaign', CAMPAIGN: 'Ad set', ADGROUP: 'Ad', AD_SET: 'Ad set', AD: 'Ad', AD_ACCOUNT: 'Ad account', ACCOUNT: 'Ad account' };
function metaValue(v) {
  if (v === undefined || v === null || v === '') return '';
  if (typeof v === 'object') {
    if (v.value !== undefined) return cut(`${v.value}${v.currency ? ` ${v.currency}` : ''}`);
    return cut(JSON.stringify(v));
  }
  return cut(v);
}
// Meta writes times as 2026-12-16T15:20:11+0000; Date.parse wants +00:00.
const metaTime = (s) => { const t = Date.parse(String(s || '').replace(/([+-]\d{2})(\d{2})$/, '$1:$2')); return Number.isFinite(t) ? new Date(t).toISOString() : null; };
function metaActivities(rows, account) {
  const out = [];
  for (const a of rows || []) {
    const iso = metaTime(a && a.event_time);
    if (!iso) continue;
    const type = String(a.event_type || '');
    const what = a.translated_event_type || words(type);
    const changes = [];
    let detail = '';
    if (!PRIVATE.test(type) && a.extra_data) {
      let x = null;
      try { x = JSON.parse(a.extra_data); } catch (e) { x = null; }
      if (x && (x.old_value !== undefined || x.new_value !== undefined)) changes.push({ field: '', from: metaValue(x.old_value), to: metaValue(x.new_value) });
      else detail = cut(typeof a.extra_data === 'string' ? a.extra_data : JSON.stringify(a.extra_data));
    }
    const who = a.actor_name || '';
    out.push({
      id: `${iso}|${hash([a.event_time, type, a.object_id || '', a.actor_id || '', a.extra_data || ''])}`,
      platform: 'meta', at: iso, account, who, via: a.application_name || '',
      action: what, object_type: META_TYPE[String(a.object_type || '').toUpperCase()] || words(a.object_type || ''), object: cut(a.object_name || a.object_id || '', 120),
      campaign: null, ad_group: null, changes, more: 0, ...(detail ? { detail } : {}),
    });
  }
  return out;
}
const META_FIELDS = 'actor_id,actor_name,application_id,application_name,event_time,event_type,extra_data,object_id,object_name,object_type,translated_event_type';

// ---------- served to the page: newest first, the last `days` days, at most `max` changes.
function forView(rows, { now = Date.now(), days = 90, max = 1500 } = {}) {
  const since = new Date(now - days * 864e5).toISOString();
  return (rows || []).filter((r) => r && r.at && r.at >= since).map(({ _k, _at, ...r }) => r)
    .sort((a, b) => (a.at < b.at ? 1 : a.at > b.at ? -1 : 0)).slice(0, max);
}

// ---------- api/changes: every stored change of the Bogota days from..to (YYYY-MM-DD), newest first, at most `max`.
// The Change log page reads this, so it shows the whole history kept, not only the newest changes api/data carries.
const bogotaDay = (iso) => new Date(Date.parse(iso) - 5 * 36e5).toISOString().slice(0, 10);
function between(rows, { from, to, max = 20000 } = {}) {
  const out = (rows || []).filter((r) => r && r.at && Number.isFinite(Date.parse(r.at)))
    .filter((r) => { const d = bogotaDay(r.at); return (!from || d >= from) && (!to || d <= to); })
    .map(({ _k, _at, ...r }) => r)
    .sort((a, b) => (a.at < b.at ? 1 : a.at > b.at ? -1 : 0));
  const first = (rows || []).reduce((m, r) => (r && r.at && (!m || r.at < m) ? r.at : m), null);
  return { from: from || null, to: to || null, total: out.length, truncated: out.length > max, changes: out.slice(0, max), kept_since: first };
}

module.exports = { zonedToUtc, googleAdsChanges, googleAdsQuery, metaActivities, metaTime, META_FIELDS, forView, between, PRIVATE };
