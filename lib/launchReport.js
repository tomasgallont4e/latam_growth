'use strict';
// The global launch report (2026-12-11, launch checklist 7.1, 7.3 and 7.4), read from PostHog by lib/connectors.js:
// - ph_projects_campaign_geo: unique projects per day, campaign and country, for the Global view. The same projects as
//   ph_projects_utm, with the country of the person's first $identify (the event itself carries the server's).
// - launch_accounts: the sign-ups of the launch days by Bogota hour, country, language and campaign, for the two reads.
// - launch_tests: the test sign-ups, one by one, with their country and language. Never part of any total.
// One PostHog row per person goes through memory; only the groups above are stored. No email, name or id is kept.
const channels = require('../public/js/channels');
const campaignGeo = require('./geo');
const L = require('../public/js/launch');

const MAX_PEOPLE = 20000, MAX_TESTS = 200;
const DAY = /^\d{4}-\d{2}-\d{2}$/, AT = /^(\d{4}-\d{2}-\d{2})[ T](\d{2}):(\d{2})/;

function sql({ from, to, projectEvent, accountType, emailExpr, touchCols, contentExpr = "''" }) {
  const at = `toString(toTimeZone(timestamp, 'America/Bogota'))`, account = `event IN ('$identify', 'account_created')`, project = `event = '${projectEvent}'`;
  return `SELECT person_id,
      if(countIf(${account}) > 0, minIf(${at}, ${account}), '') AS first_account,
      if(countIf(${project}) > 0, minIf(${at}, ${project}), '') AS first_project,
      argMin(${accountType}, tuple(timestamp, uuid)) AS account_type,
      argMinIf(coalesce(nullIf(toString(properties.$geoip_country_name), ''), nullIf(toString(properties.$geoip_country), ''), nullIf(toString(person.properties.country), ''), nullIf(toString(person.properties.$geoip_country), ''), ''), tuple(timestamp, uuid), event = '$identify') AS country,
      ${touchCols},
      any(${emailExpr}) AS email,
      max(if(person.created_at >= toDate('${from}'), 1, 0)) AS is_new,
      groupUniqArrayIf(concat(coalesce(nullIf(toString(properties.portal_user_id), ''), toString(person_id)), '|', coalesce(nullIf(toString(properties.project_id), ''), toString(uuid)), '|', toString(toDate(timestamp))), ${project}) AS projects,
      max(timestamp) AS last_at,
      any(${contentExpr}) AS t_content
    FROM events WHERE event IN ('$identify', 'account_created', '${projectEvent}') AND timestamp >= toDate('${from}') AND timestamp < addDays(toDate('${to}'), 1)
      AND coalesce(toString(properties.qa_probe), '') NOT IN ('true', '1')
    GROUP BY person_id ORDER BY last_at DESC LIMIT ${MAX_PEOPLE + 1}`;
}

const text = (v) => { const s = String(v == null ? '' : v).trim(); return s === '(not set)' ? '' : s.slice(0, 80); };
const minute = (v) => { const m = AT.exec(String(v || '')); return m ? `${m[1]} ${m[2]}:${m[3]}` : ''; };
function kept(at, now) {
  const day = at.slice(0, 10), since = L.addHours(now, -24 * L.KEEP_LAST).slice(0, 10);
  return (day >= L.KEEP.from && day <= L.KEEP.to) || (day >= since && day >= L.KEEP.from);
}

// PostHog rows to one object per person.
function people(results) {
  return (results || []).slice(0, MAX_PEOPLE).map(([, created, project, type, country, source, medium, campaign, email, isNew, projects, , content]) => {
    const utm = { source: text(source), medium: text(medium), campaign: text(campaign) };
    // The campaign it counts in: a sign-up from a community link is Communities', not Global launch's.
    const key = channels.campaignKey(channels.communityCampaign({ ...utm, content: text(content) }));
    return { ...utm, key, created: minute(created), project: minute(project), internal: type === 'Internal', test: channels.isTest(utm),
      country: campaignGeo.fromName(country), email: String(email || '').trim().toLowerCase(), isNew: Number(isNew) === 1, projects: Array.isArray(projects) ? projects : [] };
  });
}

// Unique projects (portal user + project id, on the day of the first event) of External people by campaign and country.
function projectsByCountry(list) {
  const first = new Map();
  for (const p of list) {
    if (p.internal || p.test) continue;
    for (const raw of p.projects) {
      const cut = String(raw).lastIndexOf('|'), id = String(raw).slice(0, cut), date = String(raw).slice(cut + 1);
      if (cut < 1 || !DAY.test(date)) continue;
      const prev = first.get(id);
      if (!prev || date < prev.date) first.set(id, { date, dim_value: campaignGeo.key(p.key, p.country) });
    }
  }
  return campaignGeo.sumRows([...first.values()].map((r) => ({ metric: 'ph_projects_campaign_geo', date: r.date, dim: campaignGeo.DIM, dim_value: r.dim_value, value: 1 })));
}

// locales: Map of email to t4e_locale (HubSpot), or null when HubSpot could not be read.
function launchRows(list, locales, now) {
  const groups = new Map(), tests = [];
  let total = 0, known = 0;
  for (const p of list) {
    // The same people as Accounts created: created since the dashboard's start, on their first sign-up event.
    if (!p.created || !p.isNew || !kept(p.created, now)) continue;
    const language = L.languageOf({ campaign: p.campaign, locale: locales && locales.get(p.email) });
    if (p.test || p.internal) {
      tests.push({ at: p.created, country: p.country, language, source: p.source, medium: p.medium, campaign: p.campaign, key: p.key, why: p.test ? 'utm' : 'team', project: !!p.project });
      continue;
    }
    total++; if (language) known++;
    const row = { at: p.created.slice(0, 13), project: p.project ? p.project.slice(0, 13) : '', country: p.country, language, campaign: p.campaign, key: p.key };
    const k = Object.values(row).join('|');
    if (groups.has(k)) groups.get(k).n++; else groups.set(k, { ...row, n: 1 });
  }
  tests.sort((a, b) => b.at.localeCompare(a.at));
  return { rows: [...groups.values()].sort((a, b) => b.at.localeCompare(a.at)), tests, total, known };
}

// q: the connector's HogQL call. locales(): reads HubSpot, only when there are launch sign-ups to name. A failed try is
// repeated once, because the two reads depend on this report.
async function collect({ q, from, to, projectEvent, accountType, emailExpr, touchCols, contentExpr, chunkSnapshots, locales, wait = (ms) => new Promise((r) => setTimeout(r, ms)), now = L.bogota() }) {
  const query = sql({ from, to, projectEvent, accountType, emailExpr, touchCols, contentExpr });
  let res;
  try { res = await q(query); } catch (e) { await wait(3000); res = await q(query); }
  const results = Array.isArray(res.results) ? res.results : [], truncated = res.hasMore === true || results.length > MAX_PEOPLE;
  const list = people(results);
  let byEmail = null, languageNote = '';
  if (list.some((p) => p.created && p.isNew && p.email && kept(p.created, now))) {
    try { byEmail = await locales(); } catch (e) { languageNote = String(e.message || '').slice(0, 160); console.warn('launch report: HubSpot languages skipped:', languageNote); }
  }
  const out = launchRows(list, byEmail, now);
  const chunks = chunkSnapshots('launch_accounts', from, to, out.rows, 'Launch sign-ups by Bogota hour, country, language and campaign; project = the hour of the first project. External people, tests left out. No identifiers.');
  return {
    metrics: projectsByCountry(list),
    snapshots: [
      { key: 'launch_accounts', from, to, rows: [{ available: true, as_of: now, timezone: 'America/Bogota', accounts: out.total, language_known: out.known, language_source: byEmail ? 'hubspot' : 'campaign', ...(languageNote ? { language_error: languageNote } : {}), tests: out.tests.length, truncated, chunks: chunks.length }],
        note: 'Coverage of the launch reads. as_of = Bogota time of the PostHog read.' },
      ...chunks,
      { key: 'launch_tests', from, to, rows: out.tests.slice(0, MAX_TESTS), note: 'Test sign-ups (a test UTM or a team account), newest first, Bogota time. Shown only in the Global view and never counted.' },
    ],
  };
}

// The last good report, when this sync could not read it: the same rows, marked stale.
async function lastGood(store, reason) {
  const snaps = (await store.list('snapshot')).filter((s) => s && s.source === 'posthog' && /^launch_(accounts(_\d+)?|tests)$/.test(s.key));
  const head = snaps.filter((s) => s.key === 'launch_accounts' && s.rows && s.rows[0] && s.rows[0].available === true)
    .sort((a, b) => String(b.pulled_at || '').localeCompare(String(a.pulled_at || '')))[0];
  if (!head) return null;
  const metrics = (await store.list('metric')).filter((r) => r && r.source === 'posthog' && r.metric === 'ph_projects_campaign_geo')
    .map((r) => ({ metric: r.metric, date: r.date, dim: r.dim, dim_value: r.dim_value, value: Number(r.value) || 0 }));
  return { metrics, snapshots: snaps.filter((s) => s.from === head.from && s.to === head.to)
    .map((s) => ({ key: s.key, from: s.from, to: s.to, note: s.note, rows: s === head ? [{ ...s.rows[0], stale: true, stale_reason: String(reason || '').slice(0, 160) }] : s.rows })) };
}

module.exports = { collect, lastGood, sql, people, projectsByCountry, launchRows, MAX_PEOPLE };
