'use strict';
// What each portal user did and how far they got, read live from PostHog for Product usage (asked 2026-12-16: "no
// estoy viendo qué hace cada usuario, ni hasta dónde llegó"). Read-only, like lib/productMetrics.js: the same
// POSTHOG_* variables and internal-account rule, nothing written to the database, answers cached in memory for a few
// minutes. Unlike the synced product_usage rows this answer carries the email and portal user id, as the HubSpot
// "Who is using credits" table already does, because the page is about single users. Internal and test accounts are
// left out. Times are epoch seconds (UTC); the page writes them in Bogota.
const internal = require('./internal');
const channels = require('../public/js/channels');
const steps = require('../public/js/productPeople');

const ROW_LIMIT = 5000;
const DAYS = [1, 7, 30, 90];
const PID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
// Noise left out of one person's timeline: autocapture clicks, vitals, page leaves and identity bookkeeping.
const NOISE = ['$autocapture', '$web_vitals', '$pageleave', '$set', '$identify', '$feature_flag_called', '$groupidentify', '$opt_in', '$create_alias', '$merge_dangerously', '$snapshot', 'survey shown', '$dead_click'];

function fail(status, message) {
  const e = new Error(message);
  e.status = status;
  return e;
}
const num = (v) => (Number.isFinite(Number(v)) ? Number(v) : 0);
const when = (v) => (num(v) > 1e9 ? Math.round(num(v)) : null);
const text = (v, max = 160) => { const s = v == null ? '' : String(v).trim(); return s && s !== '(not set)' && s !== 'null' ? s.slice(0, max) : ''; };

// A page address without its query string, with ids and tokens masked: what the person opened, not who they are.
function cleanUrl(url) {
  const raw = text(url, 400);
  if (!raw) return '';
  let host = '', rest = raw;
  const m = /^[a-z]+:\/\/([^/?#]+)(.*)$/i.exec(raw);
  if (m) { host = m[1].toLowerCase().replace(/^www\./, ''); rest = m[2] || '/'; }
  const [pathPart, hashPart] = rest.split('#');
  const path = (pathPart || '/').split('?')[0];
  const hash = hashPart != null ? `#${hashPart.split('?')[0]}` : '';
  const mask = (s) => s.split('/').map((seg) => (/^\d+$/.test(seg) ? ':id' : seg.length >= 20 || /[0-9a-f]{8}-[0-9a-f]{4}/i.test(seg) || seg.includes('@') ? ':token' : seg)).join('/');
  // Child portal cells (child-2026…) are one product: shown as "portal cell".
  const shortHost = /^child-\d/.test(host) || /\.portal\.think4ever\.com$/.test(host) ? 'portal cell' : host;
  return `${shortHost}${mask(path)}${mask(hash)}`.slice(0, 160);
}

function createReader(opts = {}) {
  const env = opts.env || process.env;
  const fetchImpl = opts.fetch || ((...args) => fetch(...args));
  const nowMs = opts.now || (() => Date.now());
  const ttlMs = opts.ttlMs != null ? opts.ttlMs : 5 * 60 * 1000;
  const launch = () => (/^\d{4}-\d{2}-\d{2}$/.test(String(env.LAUNCH_DATE || '')) ? env.LAUNCH_DATE : '2026-10-01');
  const cache = new Map();
  const inflight = new Map();

  async function q(sql) {
    const host = String(env.POSTHOG_HOST || '').replace(/\/$/, '');
    const r = await fetchImpl(`${host}/api/projects/${encodeURIComponent(env.POSTHOG_PROJECT_ID)}/query/`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${env.POSTHOG_API_KEY}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ query: { kind: 'HogQLQuery', query: sql } }),
    });
    const body = await r.text();
    if (!r.ok) throw fail(502, `PostHog request failed (${r.status}) ${String(body || '').slice(0, 300)}`);
    let j;
    try { j = body ? JSON.parse(body) : {}; } catch { throw fail(502, 'PostHog returned an invalid response'); }
    return { rows: Array.isArray(j.results) ? j.results : [], hasMore: j.hasMore === true };
  }
  function configured() {
    if (!['POSTHOG_HOST', 'POSTHOG_PROJECT_ID', 'POSTHOG_API_KEY'].every((k) => String(env[k] || '').trim())) throw fail(409, 'PostHog is not configured.');
  }
  const qa = `coalesce(toString(properties.qa_probe), '') NOT IN ('true', '1')`;
  const person = (k) => `coalesce(toString(person.properties.${k}), '')`;
  const touch = (k) => `coalesce(nullIf(toString(person.properties.${k}_first), ''), nullIf(toString(person.properties.${k}), ''), nullIf(toString(person.properties.$initial_${k}), ''), '')`;
  const leftOut = () => `if(${internal.hogql({ email: person('email'), company: person('company'), name: person('name') })} OR ${channels.testSql(touch('utm_source'), touch('utm_medium'), touch('utm_campaign'))}, 1, 0)`;

  // One row per person with at least one portal event and activity in the last `days` days, newest activity first.
  const COLS = [
    ['pid', 'toString(person_id)'],
    ['uid', `argMaxIf(toString(properties.portal_user_id), timestamp, toString(properties.portal_user_id) != '')`],
    ['email', `any(${person('email')})`],
    ['country', `argMinIf(toString(properties.$geoip_country_name), timestamp, event = '$pageview' AND toString(properties.$geoip_country_name) != '')`],
    ['person_created', 'toUnixTimestamp(min(person.created_at))'],
    ['first_signin', `toUnixTimestamp(minIf(timestamp, event = 'signed_in'))`],
    ['last_signin', `toUnixTimestamp(maxIf(timestamp, event = 'signed_in'))`],
    ['last_seen', 'toUnixTimestamp(max(timestamp))'],
    ['t_account', `toUnixTimestamp(minIf(timestamp, event = 'account_created'))`],
    ['t_onboarding', `toUnixTimestamp(minIf(timestamp, event = 'onboarding_completed'))`],
    ['t_project', `toUnixTimestamp(minIf(timestamp, event = 'project_created'))`],
    ['t_choice', `toUnixTimestamp(minIf(timestamp, event = 'first_step_chosen'))`],
    ['t_ideasent', `toUnixTimestamp(minIf(timestamp, event = 'idea_submitted'))`],
    ['t_imported', `toUnixTimestamp(minIf(timestamp, event = 'project_imported'))`],
    ['t_analysis', `toUnixTimestamp(minIf(timestamp, event = 'analysis_ready'))`],
    ['t_ui', `toUnixTimestamp(minIf(timestamp, event = 'ui_built'))`],
    ['t_deploy_started', `toUnixTimestamp(minIf(timestamp, event = 'deploy_started'))`],
    ['t_deploy', `toUnixTimestamp(minIf(timestamp, event = 'deploy_completed'))`],
    ['t_paid', `toUnixTimestamp(minIf(timestamp, event = 'subscription_started'))`],
    ['t_cancelled', `toUnixTimestamp(maxIf(timestamp, event = 'subscription_cancelled'))`],
    ['n_signin', `countIf(event = 'signed_in')`],
    ['n_project', `uniqIf(toString(properties.project_id), event = 'project_created')`],
    ['n_idea', `countIf(event = 'idea_submitted')`],
    ['n_imported', `countIf(event = 'project_imported')`],
    ['n_analysis', `countIf(event = 'analysis_ready')`],
    ['n_ui', `countIf(event = 'ui_built')`],
    ['n_deploy_started', `countIf(event = 'deploy_started')`],
    ['n_deploy', `countIf(event = 'deploy_completed')`],
    ['n_credit', `countIf(event = 'credits_used')`],
    ['credits', `sumIf(coalesce(toFloat(properties.amount), 0), event = 'credits_used')`],
    ['credits_left', `argMaxIf(toFloat(properties.credits_remaining), timestamp, event = 'credits_used' AND properties.credits_remaining IS NOT NULL)`],
    ['choice', `argMinIf(toString(properties.choice), timestamp, event = 'first_step_chosen')`],
    ['import_source', `argMaxIf(toString(properties.import_source), timestamp, toString(properties.import_source) != '')`],
    ['plan', `argMaxIf(toString(properties.plan), timestamp, toString(properties.plan) != '')`],
    ['paid_plan', `argMinIf(toString(properties.plan_name), timestamp, event = 'subscription_started')`],
    ['locale', `argMaxIf(toString(properties.locale), timestamp, toString(properties.locale) != '')`],
    ['p_slow', `countIf(event = 'workspace_load_slow')`],
    ['p_failed', `countIf(event = 'workspace_load_failed')`],
    ['p_signin', `countIf(event = 'sign_in_failed')`],
    ['p_import', `countIf(event = 'import_failed')`],
    ['p_rage', `countIf(event = '$rageclick')`],
    ['source', `any(${touch('utm_source')})`],
    ['medium', `any(${touch('utm_medium')})`],
    ['campaign', `any(${touch('utm_campaign')})`],
    ['content', `any(${touch('utm_content')})`],
    ['signup', `any(${person('signup_source')})`],
    ['eb', `max(if(${person('program')} = 'developer_network', 1, 0))`],
    ['left_out', `max(${leftOut()})`],
    ['n_portal', `countIf(event NOT IN ('$pageview', '$rageclick'))`],
    // Device (asked 2026-12-19). idea_submitted and analysis_ready come from the portal server with no device, so the
    // device is the one the person's browser events show ($pageview, $rageclick). First and last, to see switches.
    ['t_analysis_last', `toUnixTimestamp(maxIf(timestamp, event = 'analysis_ready'))`],
    ['dev_first', `argMinIf(toString(properties.$device_type), timestamp, toString(properties.$device_type) IN ('Mobile', 'Desktop', 'Tablet'))`],
    ['dev_last', `argMaxIf(toString(properties.$device_type), timestamp, toString(properties.$device_type) IN ('Mobile', 'Desktop', 'Tablet'))`],
  ];

  function shape(r) {
    const c = {};
    COLS.forEach(([k], i) => { c[k] = r[i]; });
    const t = {
      account: when(c.t_account), onboarding: when(c.t_onboarding), project: when(c.t_project), choice: when(c.t_choice),
      idea: when(c.t_ideasent) && when(c.t_imported) ? Math.min(when(c.t_ideasent), when(c.t_imported)) : when(c.t_ideasent) || when(c.t_imported),
      ideasent: when(c.t_ideasent), imported: when(c.t_imported), analysis: when(c.t_analysis), ui: when(c.t_ui),
      deploy_started: when(c.t_deploy_started), deploy: when(c.t_deploy), paid: when(c.t_paid), cancelled: when(c.t_cancelled),
      analysis_last: when(c.t_analysis_last),
    };
    const left = c.credits_left == null || c.credits_left === '' ? null : num(c.credits_left);
    return {
      pid: text(c.pid, 40), uid: text(c.uid, 40), email: text(c.email, 200), country: text(c.country, 60),
      created: t.account || when(c.first_signin) || when(c.person_created), last_seen: when(c.last_seen), last_signin: when(c.last_signin),
      t,
      n: { signin: num(c.n_signin), project: num(c.n_project), idea: num(c.n_idea), imported: num(c.n_imported), analysis: num(c.n_analysis), ui: num(c.n_ui), deploy_started: num(c.n_deploy_started), deploy: num(c.n_deploy), credit: num(c.n_credit) },
      credits: Math.round(num(c.credits)), credits_left: num(c.n_credit) > 0 ? left : null,
      choice: text(c.choice, 20), import_source: text(c.import_source, 20), plan: text(c.plan, 40), paid_plan: text(c.paid_plan, 60), locale: text(c.locale, 12),
      problems: { slow: num(c.p_slow), failed: num(c.p_failed), signin: num(c.p_signin), import: num(c.p_import), rage: num(c.p_rage) },
      source: text(c.source, 80), medium: text(c.medium, 80), campaign: text(c.campaign, 120), content: text(c.content, 120), signup: text(c.signup, 60),
      early_builder: num(c.eb) === 1,
      device: { first: text(c.dev_first, 12), last: text(c.dev_last, 12) },
    };
  }

  async function loadPeople(days) {
    const since = Math.floor(nowMs() / 1000) - days * 86400;
    const list = steps.EVENTS.map((e) => `'${e}'`).join(', ');
    const r = await q(`SELECT ${COLS.map(([k, sql]) => `${sql} AS ${k}`).join(',\n  ')}
      FROM events
      WHERE event IN (${list}) AND timestamp >= toDate('${launch()}') AND ${qa}
      GROUP BY person_id
      HAVING n_portal > 0 AND left_out = 0 AND last_seen >= ${since}
      ORDER BY last_seen DESC
      LIMIT ${ROW_LIMIT + 1}`);
    const people = r.rows.slice(0, ROW_LIMIT).map(shape);
    return { days, since, from: launch(), people, truncated: r.hasMore || r.rows.length > ROW_LIMIT, pulled_at: new Date(nowMs()).toISOString(), internal_patterns: internal.PATTERNS, cached: false };
  }

  function cached(key, fn) {
    const hit = cache.get(key);
    if (hit && nowMs() - hit.at < ttlMs) return Promise.resolve({ ...hit.data, cached: true });
    if (inflight.has(key)) return inflight.get(key);
    const p = fn().then((data) => {
      cache.delete(key);
      cache.set(key, { at: nowMs(), data });
      while (cache.size > 40) cache.delete(cache.keys().next().value);
      return data;
    }).finally(() => inflight.delete(key));
    inflight.set(key, p);
    return p;
  }

  async function people(daysIn) {
    const days = daysIn == null || daysIn === '' ? 7 : Number(daysIn);
    if (!DAYS.includes(days)) throw fail(400, `days must be one of ${DAYS.join(', ')}`);
    configured();
    return cached(`people|${days}`, () => loadPeople(days));
  }

  // One person's events, newest 400, oldest first. Only the facts of each event; never the text a user typed.
  async function timeline(pidIn) {
    const pid = String(pidIn || '').trim().toLowerCase();
    if (!PID.test(pid)) throw fail(400, 'pid must be a PostHog person id');
    configured();
    return cached(`person|${pid}`, async () => {
      const r = await q(`SELECT toUnixTimestamp(timestamp) AS t, event,
          toString(properties.choice), toString(properties.import_source), toString(properties.build_mode),
          toFloat(properties.amount), toFloat(properties.credits_remaining), toFloat(properties.seconds), toFloat(properties.length),
          toString(properties.$current_url), toString(properties.plan_name), toString(properties.reason), toString(properties.project_id),
          toString(properties.locale), toString(properties.$exception_type), toString(properties.kind)
        FROM events
        WHERE toString(person_id) = '${pid}' AND timestamp >= toDate('${launch()}') AND event NOT IN (${NOISE.map((e) => `'${e}'`).join(', ')})
        ORDER BY timestamp DESC
        LIMIT 401`);
      const n = (v) => (v == null || v === '' || !Number.isFinite(Number(v)) ? null : Number(v));
      const events = r.rows.slice(0, 400).map(([t, e, choice, importSource, buildMode, amount, left, seconds, length, url, planName, reason, project, locale, exception, kind]) => {
        const p = {};
        if (text(choice)) p.choice = text(choice, 20);
        if (text(importSource)) p.import_source = text(importSource, 20);
        if (text(buildMode)) p.build_mode = text(buildMode, 20);
        if (n(amount) != null) p.amount = n(amount);
        if (n(left) != null) p.left = n(left);
        if (n(seconds) != null) p.seconds = Math.round(n(seconds));
        if (n(length) != null) p.length = Math.round(n(length));
        if (text(planName)) p.plan = text(planName, 60);
        if (text(reason)) p.reason = text(reason, 40);
        if (text(project)) p.project = text(project, 40);
        if (text(locale)) p.locale = text(locale, 12);
        if (text(exception)) p.exception = text(exception, 80);
        if (text(kind)) p.kind = text(kind, 40);
        const path = cleanUrl(url);
        if (path) p.path = path;
        return { t: when(t), e: text(e, 80), p };
      }).filter((x) => x.t).reverse();
      return { pid, events, truncated: r.hasMore || r.rows.length > 400, pulled_at: new Date(nowMs()).toISOString(), cached: false };
    });
  }

  // One line in the log after a restart, so the query is known to work without opening the page (counts only).
  function selfCheck(delayMs = 120000) {
    if (!['POSTHOG_HOST', 'POSTHOG_PROJECT_ID', 'POSTHOG_API_KEY'].every((k) => String(env[k] || '').trim())) return;
    const timer = setTimeout(() => {
      people(7).then((d) => {
        const f = steps.funnel(d.people);
        const builders = d.people.filter(steps.isBuilder).length;
        console.log(`product people check: ${d.people.length} people active in 7 days${d.truncated ? ' (row limit reached)' : ''}, ${d.people.filter((p) => p.email).length} with email, ${builders} builders | furthest step ${f.steps.map((s) => `${s.key} ${s.stopped}`).join(', ')}, no step ${f.none}`);
      }).catch((e) => console.warn('product people check failed:', String((e && e.message) || e).slice(0, 400)));
    }, delayMs);
    if (timer.unref) timer.unref();
  }

  return { people, timeline, selfCheck };
}

const reader = createReader();
module.exports = {
  createReader, cleanUrl, DAYS, ROW_LIMIT,
  people: (days) => reader.people(days), timeline: (pid) => reader.timeline(pid), selfCheck: (ms) => reader.selfCheck(ms),
};
