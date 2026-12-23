'use strict';
// Customer path by campaign and by ad, and return of users (asked 2026-12-16, analyst list items 6 and 19).
//
// The PostHog connector (lib/connectors.js posthog) runs pathSql once per sync: one row per account day and first-touch
// source|medium|campaign|content (the ph_accounts_utm key), External and Unknown people only, tests left out, with how
// many of those people reached each later step and how many came back after 1 and 7 days. The rows are stored as the
// snapshot customer_path (coverage row) + customer_path_1..N (the rows).
//
// build() joins them with the steps that happen before the account and with the money:
//   visits    GA4 landing sessions by UTM (executive_landing_utm, the Ad results page's source)
//   started   PostHog ph_signup_starts_utm (first registration_started, account_created or $identify)
//   spend     ad_spend per ad campaign, joined to its utm_campaign by the campaign links (lib/campaignLinks.js);
//             per ad, the ad's own spend (lib/adResults.js groups by utm_campaign + utm_content)
// Visits and sign-up starts are counted on their own day; the later steps belong to the people whose account was
// created in the dates (a cohort), whenever they reached the step.
const channels = require('../public/js/channels');
const campaignLinks = require('./campaignLinks');
const adResults = require('./adResults');

const KEY = 'customer_path';
// Steps after the account: the PostHog event(s) that mark each one, at least once per person.
const STEPS = [
  { id: 'visits', label: 'Visits', source: 'GA4 landing sessions with these UTM tags. Sessions, not people.' },
  { id: 'started', label: 'Sign-up started', source: 'PostHog: first registration_started, account_created or $identify per person.' },
  { id: 'accounts', label: 'Account', source: 'PostHog: first account_created or $identify per person (the Accounts step of every tab).' },
  { id: 'verified', label: 'Verified e-mail', events: ['account_verified'] },
  { id: 'workspace', label: 'Workspace opened', events: ['signed_in', 'project_created'] },
  { id: 'idea', label: 'Idea written', events: ['idea_submitted'] },
  { id: 'blueprint', label: 'Blueprint ready', events: ['analysis_ready'] },
  { id: 'screens', label: 'Screens built', events: ['ui_built'] },
  { id: 'published', label: 'App published', events: ['deploy_completed'] },
  { id: 'paid', label: 'Payment', events: ['subscription_started'], note: 'subscription_started, without the Nov 12 history load (properties.source backfill).' },
];
const COHORT = STEPS.slice(3).map((s) => s.id);
// Activity that counts as coming back: things a person does, not things the platform sends on its own.
const RETURN_EVENTS = ['signed_in', 'credits_used', 'project_created', 'idea_submitted', 'first_step_chosen', 'project_imported', 'deploy_started'];
const RETENTION = ['d1_eligible', 'd1_back', 'd7_eligible', 'd7_back'];
const FIELDS = ['accounts', ...COHORT, ...RETENTION];
const RETURN_NOTE = 'Came back after 1 day = at least one of these events 24 hours or more after the account was created: '
  + `${RETURN_EVENTS.join(', ')}. After 7 days = the same, 7 × 24 hours or more after. Only accounts old enough to have had the chance are counted.`;

const q = (v) => `'${String(v).replace(/'/g, "\\'")}'`;
const list = (a) => a.map(q).join(', ');

// The HogQL. The helpers are the PostHog connector's own (accountType, firstTouchUtm, notTestUtm), so this table counts
// the same people as ph_accounts_utm. projectEvent: POSTHOG_PROJECT_CREATED_EVENT (project_created by default).
function pathSql({ from, to, accountType, firstTouchUtm, notTestUtm, projectEvent = 'project_created' }) {
  const step = (id) => STEPS.find((s) => s.id === id).events.map((e) => (e === 'project_created' ? projectEvent : e));
  const has = (id) => `countIf(event IN (${list(step(id))})) > 0 AS ${id}`;
  const events = [...new Set(['$identify', 'account_created', ...COHORT.flatMap(step), ...RETURN_EVENTS.map((e) => (e === 'project_created' ? projectEvent : e))])];
  const back = (days) => `dateDiff('second', first_at, last_active) >= ${days * 86400}`;
  const old = (days) => `dateDiff('second', first_at, now()) >= ${days * 86400}`;
  return `SELECT toString(toDate(first_at)) AS d, source, medium, campaign, content, count() AS accounts,
      ${COHORT.map((id) => `countIf(${id}) AS ${id}`).join(', ')},
      countIf(${old(1)}) AS d1_eligible, countIf(${old(1)} AND ${back(1)}) AS d1_back,
      countIf(${old(7)}) AS d7_eligible, countIf(${old(7)} AND ${back(7)}) AS d7_back
    FROM (SELECT person_id,
        minIf(timestamp, event IN ('$identify', 'account_created')) AS first_at,
        argMinIf(${accountType}, tuple(timestamp, uuid), event IN ('$identify', 'account_created')) AS account_type,
        any(${firstTouchUtm('utm_source')}) AS source, any(${firstTouchUtm('utm_medium')}) AS medium, any(${firstTouchUtm('utm_campaign')}) AS campaign, any(${firstTouchUtm('utm_content')}) AS content,
        ${COHORT.filter((id) => id !== 'paid').map(has).join(', ')},
        countIf(event = 'subscription_started' AND coalesce(toString(properties.source), '') != 'backfill') > 0 AS paid,
        maxIf(timestamp, event IN (${list(RETURN_EVENTS.map((e) => (e === 'project_created' ? projectEvent : e)))})) AS last_active
      FROM events WHERE event IN (${list(events)}) AND timestamp >= toDate('${from}') AND timestamp < addDays(toDate('${to}'), 1)
        AND person.created_at >= toDate('${from}') AND coalesce(toString(properties.qa_probe), '') NOT IN ('true', '1')
      GROUP BY person_id HAVING countIf(event IN ('$identify', 'account_created')) > 0)
    WHERE account_type != 'Internal' AND ${notTestUtm}
    GROUP BY d, source, medium, campaign, content ORDER BY d LIMIT 10000`;
}

// PostHog result rows -> stored rows { date, utm, accounts, verified, ..., d7_back }. utmKey: the connector's
// accountUtmKey, so the key matches ph_accounts_utm. Two campaigns that differ only after 29 characters add up.
function rowsFrom(results, utmKey, isTest = channels.isTest) {
  const by = new Map();
  for (const r of results || []) {
    const [d, source, medium, campaign, content, ...nums] = r;
    if (!/^\d{4}-\d{2}-\d{2}$/.test(String(d)) || isTest({ source, medium, campaign })) continue;
    const utm = utmKey(source, medium, campaign, content), k = `${d}|${utm}`;
    const row = by.get(k) || { date: String(d), utm, ...Object.fromEntries(FIELDS.map((f) => [f, 0])) };
    FIELDS.forEach((f, i) => { row[f] += Number(nums[i]) || 0; });
    by.set(k, row);
  }
  return [...by.values()];
}

// The stored rows: the newest coverage row and its parts of the same window.
function stored(snapshots) {
  const mine = (snapshots || []).filter((s) => s && s.source === 'posthog' && (s.key === KEY || new RegExp(`^${KEY}_\\d+$`).test(String(s.key))));
  const head = mine.filter((s) => s.key === KEY).sort((a, b) => String(b.pulled_at || '').localeCompare(String(a.pulled_at || '')))[0];
  const cov = head && head.rows && head.rows[0];
  if (!cov || cov.available !== true) return { coverage: cov || null, rows: null };
  const rows = mine.filter((s) => s.key !== KEY && s.from === head.from && s.to === head.to).flatMap((s) => s.rows || []);
  return { coverage: { ...cov, pulled_at: head.pulled_at || null, from: head.from, to: head.to }, rows };
}

const key29 = adResults.key29;
const BLANK = new Set(['', '(not set)', 'not set', '(not provided)', 'null', 'undefined']);
const blank = (v) => BLANK.has(String(v == null ? '' : v).trim().toLowerCase());
const round = (v) => Math.round((Number(v) || 0) * 100) / 100;
const AD_SOURCES = ['google_ads', 'meta', 'linkedin_ads', 'reddit_ads'];
const adSource = (s) => AD_SOURCES.find((p) => s === p || String(s || '').startsWith(`${p}_`)) || null;
const blankRow = () => ({ spend: 0, visits: 0, started: 0, ...Object.fromEntries(FIELDS.map((f) => [f, 0])) });

// Costs and rates of one row: cost of each step (spend ÷ people at the step), share of accounts at each step, return rates.
function finish(r) {
  const out = { ...r, spend: round(r.spend) };
  out.cost = {};
  for (const s of STEPS) {
    const n = Number(r[s.id]) || 0;
    out.cost[s.id] = r.spend > 0 && n > 0 ? round(r.spend / n) : null;
  }
  out.d1_rate = r.d1_eligible ? r.d1_back / r.d1_eligible : null;
  out.d7_rate = r.d7_eligible ? r.d7_back / r.d7_eligible : null;
  return out;
}

// One path table for the dates. program: a channels.CAMPAIGNS key (latam, rocket, ...) or '' for all.
function build({ snapshots = [], metrics = [], adDays = [], links = [], from, to, program = '' } = {}) {
  ({ snapshots, metrics } = channels.separateCommunities({ snapshots, metrics }));
  const inWindow = (d) => (!from || d >= from) && (!to || d <= to);
  const inProgram = (campaign) => !program || channels.campaignKey(campaign) === program;
  const st = stored(snapshots);
  const camps = new Map();
  const row = (campaign) => {
    const k = blank(campaign) ? '(not set)' : key29(campaign);
    if (!camps.has(k)) camps.set(k, { key: k, campaign: blank(campaign) ? '(not set)' : String(campaign), program: channels.campaignKey(blank(campaign) ? '' : campaign), platforms: new Set(), ...blankRow() });
    return camps.get(k);
  };

  // Cohort steps and return, by the account's first-touch campaign.
  for (const r of st.rows || []) {
    if (!r || !inWindow(String(r.date || ''))) continue;
    const campaign = String(r.utm || '').split('|')[2];
    if (!inProgram(campaign)) continue;
    const c = row(campaign);
    for (const f of FIELDS) c[f] += Number(r[f]) || 0;
  }
  // Visits (GA4 landing sessions) and sign-up starts (PostHog), on their own day.
  const landing = adResults.landingRows(snapshots);
  for (const r of landing || []) {
    if (!r || !inWindow(String(r.date || '')) || !inProgram(r.campaign)) continue;
    row(r.campaign).visits += Number(r.sessions) || 0;
  }
  for (const m of metrics) {
    if (!m || m.source !== 'posthog' || m.metric !== 'ph_signup_starts_utm' || !inWindow(String(m.date || ''))) continue;
    const campaign = String(m.dim_value || '').split('|')[2];
    if (inProgram(campaign)) row(campaign).started += Number(m.value) || 0;
  }
  // Spend per ad campaign, under the utm_campaign its link carries.
  const joinOf = campaignLinks.joinKey(links);
  for (const m of metrics) {
    const src = m && m.metric === 'ad_spend' && m.dim === 'campaign' ? adSource(m.source) : null;
    if (!src || !inWindow(String(m.date || '')) || !Number(m.value)) continue;
    const utm = joinOf(m.dim_value);
    if (!inProgram(utm) && !inProgram(m.dim_value)) continue;
    const c = row(utm);
    c.spend += Number(m.value) || 0;
    c.platforms.add(src);
  }
  const campaigns = [...camps.values()].map((c) => finish({ ...c, platforms: [...c.platforms] }))
    .filter((c) => c.spend || c.visits || c.started || c.accounts)
    .sort((a, b) => b.spend - a.spend || b.accounts - a.accounts || b.visits - a.visits);

  // Per ad: the Ad results groups (one per utm_campaign + utm_content), with the path rows of the same tags.
  const byTags = new Map();
  for (const r of st.rows || []) {
    if (!r || !inWindow(String(r.date || ''))) continue;
    const parts = String(r.utm || '').split('|');
    if (blank(parts[2]) || blank(parts[3])) continue;
    const k = `${key29(parts[2])}|${key29(parts[3])}`;
    const t = byTags.get(k) || Object.fromEntries(FIELDS.map((f) => [f, 0]));
    for (const f of FIELDS) t[f] += Number(r[f]) || 0;
    byTags.set(k, t);
  }
  const ar = adResults.build({ adDays, snapshots, metrics, links, from, to });
  const ads = ar.rows.filter((g) => g.joinable && inProgram(g.utm_campaign)).map((g) => {
    const t = byTags.get(g.key) || Object.fromEntries(FIELDS.map((f) => [f, 0]));
    const names = [...new Set(g.ads.map((a) => a.ad))];
    return finish({ key: g.key, utm_campaign: g.utm_campaign, utm_content: g.utm_content, platforms: g.platforms, campaigns: g.campaigns,
      ads: names.slice(0, 5), ad_count: g.ads.length, spend: g.spend, clicks: g.clicks, visits: g.sessions || 0, started: g.signups || 0, ...t });
  }).filter((a) => a.spend || a.visits || a.accounts).sort((a, b) => b.spend - a.spend || b.accounts - a.accounts);
  const noTags = ar.rows.filter((g) => !g.joinable && inProgram((g.campaigns || [])[0] || '')).reduce((n, g) => n + (Number(g.spend) || 0), 0);

  const total = blankRow();
  for (const c of campaigns) for (const f of Object.keys(total)) total[f] += Number(c[f]) || 0;
  return {
    from: from || null, to: to || null, program: program || null,
    available: !!st.rows, coverage: st.coverage, steps: STEPS, return_events: RETURN_EVENTS, return_note: RETURN_NOTE,
    landing_ready: !!landing, totals: finish(total), campaigns, ads, ads_without_tags_spend: round(noTags),
  };
}

// Return of users by campaign for the Product usage tab, from the same stored rows (all programs, or one).
function retention({ snapshots = [], from, to, program = '' } = {}) {
  ({ snapshots } = channels.separateCommunities({ snapshots }));
  const st = stored(snapshots);
  if (!st.rows) return { available: false, coverage: st.coverage };
  const by = new Map(), total = Object.fromEntries(['accounts', ...RETENTION].map((f) => [f, 0]));
  for (const r of st.rows) {
    if (!r || (from && r.date < from) || (to && r.date > to)) continue;
    const campaign = String(r.utm || '').split('|')[2];
    if (program && channels.campaignKey(campaign) !== program) continue;
    const k = blank(campaign) ? '(not set)' : campaign;
    const c = by.get(k) || { campaign: k, ...Object.fromEntries(['accounts', ...RETENTION].map((f) => [f, 0])) };
    for (const f of ['accounts', ...RETENTION]) { c[f] += Number(r[f]) || 0; total[f] += Number(r[f]) || 0; }
    by.set(k, c);
  }
  const rate = (c) => ({ ...c, d1_rate: c.d1_eligible ? c.d1_back / c.d1_eligible : null, d7_rate: c.d7_eligible ? c.d7_back / c.d7_eligible : null });
  return { available: true, coverage: st.coverage, note: RETURN_NOTE, total: rate(total), campaigns: [...by.values()].map(rate).sort((a, b) => b.accounts - a.accounts) };
}

module.exports = { KEY, STEPS, COHORT, FIELDS, RETURN_EVENTS, RETURN_NOTE, pathSql, rowsFrom, stored, build, retention };
