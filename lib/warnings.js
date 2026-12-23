'use strict';
// Automatic warnings (asked 2026-12-16, analyst list item 18: "no views for several hours, spend without sign-ups, budget
// almost used, failed load, late data"). Computed when the page asks, from what the dashboard already stores; nothing
// is sent to anyone. The thresholds are in RULES and the page prints them.
const channels = require('../public/js/channels');
const campaignLinks = require('./campaignLinks');
const adRegister = require('./adRegister');
const records = require('./records');
const hourly = require('./hourly');

const RULES = {
  lost_visits_hours: 3,          // a paid campaign with clicks and no visits for this many hours in a row (lib/hourly.js)
  site_quiet_hours: 6,           // GA4 shows no visit to the site for this many hours up to its last read (it runs 2-4 h late)
  spend_days: 3,                 // whole days (Bogota) read for spend without sign-ups, yesterday included, today not
  spend_min_usd: 30,             // spend in those days below this is not reported
  budget_used: 0.9,              // share of a plan line or a campaign's total budget spent
  late_hours: 13,                // no load for this long (two 6-hour syncs and one hour of margin)
  late_hours_by_source: { clarity: 30, gtm: null },   // null = loaded by hand, never late
};
const NAMES = { hubspot: 'HubSpot', ga4: 'GA4', gtm: 'Google Tag Manager', posthog: 'PostHog', clarity: 'Clarity', meta: 'Meta', linkedin: 'LinkedIn', linkedin_ads: 'LinkedIn Ads', google_ads: 'Google Ads', reddit_ads: 'Reddit Ads', tiktok_ads: 'TikTok Ads' };
const AD_SOURCES = ['google_ads', 'meta', 'linkedin_ads', 'reddit_ads', 'tiktok_ads'];
const adSource = (s) => AD_SOURCES.find((p) => s === p || String(s || '').startsWith(`${p}_`)) || null;
const round = (v) => Math.round((Number(v) || 0) * 100) / 100;
const money = (v) => `US$${round(v).toLocaleString('en-US', { minimumFractionDigits: 0, maximumFractionDigits: 2 })}`;
const ENDED = /paused|completed|removed|archived|deleted|ended|stopped/i;

// metrics, snapshots: store lists. sources: server.js sourcesView(). synclog: store.list('synclog'). fails: store.list('syncfail').
// plans: store.list('budget_plan'). links: campaign links. nowMs: the time to judge "late" and "today" against.
function build({ metrics = [], snapshots = [], sources = [], synclog = [], fails = [], plans = [], links = [], nowMs = Date.now() } = {}) {
  const items = [];
  const add = (it) => items.push({ ...it, program: it.campaign ? channels.campaignKey(it.campaign) : null });
  const today = hourly.bogotaDay(nowMs);

  // 1. Failed loads: the last load of a source failed (server.js runSync writes it, the next good load clears it).
  for (const f of fails || []) {
    if (!f || !f.source) continue;
    add({ id: `failed|${f.source}`, level: 'error', kind: 'failed_load', source: f.source, since: f.at || null,
      title: `${NAMES[f.source] || f.source}: the last load failed`, text: `${f.error || 'No reason given.'} The pages show the data of the last good load.` });
  }

  // 2. Late data: no successful load for longer than the source's limit.
  const lastLog = {};
  for (const l of synclog || []) if (l && l.source && l.at && (!lastLog[l.source] || l.at > lastLog[l.source])) lastLog[l.source] = l.at;
  for (const s of sources || []) {
    if (!s || !s.key || s.auto !== true) continue;
    const limit = Object.prototype.hasOwnProperty.call(RULES.late_hours_by_source, s.key) ? RULES.late_hours_by_source[s.key] : RULES.late_hours;
    if (limit == null) continue;
    const last = [s.last_sync, lastLog[s.key]].filter(Boolean).map((t) => Date.parse(t)).filter(Number.isFinite).sort((a, b) => b - a)[0];
    if (!last) { add({ id: `late|${s.key}`, level: 'warning', kind: 'late_data', source: s.key, title: `${NAMES[s.key] || s.key}: no load yet`, text: 'The source is configured but has never loaded.' }); continue; }
    const hours = (nowMs - last) / 3600e3;
    if (hours > limit) add({ id: `late|${s.key}`, level: 'warning', kind: 'late_data', source: s.key, since: new Date(last).toISOString(),
      title: `${NAMES[s.key] || s.key}: data is ${Math.floor(hours)} hours old`, text: `Last good load ${new Date(last).toISOString().slice(0, 16).replace('T', ' ')} UTC. The limit is ${limit} hours.` });
  }

  // 3. No visits for several hours (the hourly tables).
  const hv = hourly.view({ snapshots, links, nowMs });
  // horizon.ga4 is GA4's last hour with a visit and ga4_read the last whole hour before its pull (lib/hourly.js): GA4
  // shows an hour 2 to 4 hours late, so only a longer gap is reported.
  if (hv.horizon.ga4 != null && hv.horizon.ga4_read != null) {
    const h = hv.horizon.ga4, gap = hv.horizon.ga4_read - h;
    if (gap >= RULES.site_quiet_hours && hv.site.sessions[h] > 0) {
      add({ id: 'site_quiet', level: 'error', kind: 'no_visits', source: 'ga4', since: hv.labels[h + 1],
        title: `No visits to the site for ${gap} hours`, text: `GA4's last visit to any page is in the hour of ${hv.labels[h]} and nothing after it up to ${hv.labels[hv.horizon.ga4_read]} (Bogota). GA4 usually shows an hour 2 to 4 hours late; past ${RULES.site_quiet_hours} hours, check that the pages load and the GA4 tag fires.` });
    }
  }
  for (const c of hv.campaigns) {
    for (const m of c.moments) {
      if (m.kind === 'lost' && m.open) add({ id: `lost|${c.key}`, level: 'warning', kind: 'no_visits', campaign: c.campaign, since: hv.labels[m.slot],
        title: `${c.campaign}: paid clicks but no visits for ${m.hours} hours`, text: `${m.text} Check the ad's link and the landing page.` });
    }
    // A stop in the last 24 hours read (the window runs to the end of today, past the hours read).
    const stop = c.moments.filter((m) => m.kind === 'stopped').pop();
    const recent = (hv.horizon.ads != null ? hv.horizon.ads : hv.labels.length - 1) - 24;
    if (stop && stop.slot >= recent && !c.moments.some((m) => m.kind === 'started' && m.slot > stop.slot)) {
      add({ id: `stopped|${c.key}`, level: 'info', kind: 'spend_stopped', campaign: c.campaign, since: hv.labels[stop.slot], title: `${c.campaign}: spend stopped`, text: stop.text });
    }
  }

  // 4. Spend without sign-ups: the last whole days, by the utm_campaign the ad campaign's link carries.
  const lastDay = hourly.shiftDay(today, -1), firstDay = hourly.shiftDay(today, -RULES.spend_days);
  const joinOf = campaignLinks.joinKey(links);
  const k29 = (v) => String(v == null ? '' : v).trim().toLowerCase().replace(/\|/g, '/').slice(0, 29);
  const spend = new Map();
  for (const m of metrics) {
    const src = m && m.dim === 'campaign' && (m.metric === 'ad_spend' || m.metric === 'ad_results' || m.metric === 'ad_clicks') ? adSource(m.source) : null;
    if (!src || m.date < firstDay || m.date > lastDay || !Number(m.value)) continue;
    const utm = joinOf(m.dim_value), k = k29(utm);
    const s = spend.get(k) || { utm, names: new Set(), platforms: new Set(), spend: 0, results: 0, clicks: 0 };
    s.names.add(m.dim_value); s.platforms.add(src);
    if (m.metric === 'ad_spend') s.spend += Number(m.value) || 0;
    else if (m.metric === 'ad_results') s.results += Number(m.value) || 0;
    else s.clicks += Number(m.value) || 0;
    spend.set(k, s);
  }
  const accounts = new Map();
  for (const m of metrics) {
    if (!m || m.source !== 'posthog' || m.metric !== 'ph_accounts_utm' || m.date < firstDay || m.date > lastDay) continue;
    const k = k29(String(m.dim_value || '').split('|')[2]);
    accounts.set(k, (accounts.get(k) || 0) + (Number(m.value) || 0));
  }
  for (const [k, s] of spend) {
    if (s.spend < RULES.spend_min_usd || (accounts.get(k) || 0) > 0) continue;
    const names = [...s.names];
    add({ id: `nosignup|${k}`, level: 'warning', kind: 'spend_no_signups', campaign: s.utm, since: firstDay,
      title: `${s.utm}: ${money(s.spend)} spent and no accounts`,
      text: `${firstDay} to ${lastDay}: ${money(s.spend)} on ${[...s.platforms].map((p) => NAMES[p]).join(', ')}, ${s.clicks.toLocaleString('en-US')} clicks, 0 accounts with this campaign as first touch.`
        + `${s.results ? ` The platform reports ${round(s.results)} results (for example lead forms), which do not create accounts.` : ''}${names.length > 1 || names[0] !== s.utm ? ` Ad campaigns: ${names.slice(0, 4).join(', ')}.` : ''}` });
  }

  // 5. Budget almost used: plan lines still running, and campaigns with a total budget.
  for (const p of plans || []) {
    if (!p || !p.id || !p.from || !p.to || p.to < today || !(Number(p.amount_usd) > 0)) continue;
    const r = records.planVsSpend({ plans: [p], metrics, from: p.from, to: p.to });
    const line = r.lines[0];
    if (!line) continue;
    const used = line.spend / Number(p.amount_usd);
    if (used >= RULES.budget_used) add({ id: `plan|${p.id}`, level: used >= 1 ? 'error' : 'warning', kind: 'budget', campaign: p.campaign || null, source: p.platform,
      title: `Plan line ${line.platform_name}${p.campaign ? ` · ${p.campaign}` : ''}: ${Math.round(used * 100)}% used`,
      text: `${money(line.spend)} of ${money(p.amount_usd)} spent between ${p.from} and ${p.to}${p.to > today ? `, ${Math.round((Date.parse(`${p.to}T12:00:00Z`) - Date.parse(`${today}T12:00:00Z`)) / 864e5)} days before the line ends` : ''}.` });
  }
  const reg = adRegister.registers(snapshots);
  const spendBy = new Map();
  for (const m of metrics) {
    const src = m && m.metric === 'ad_spend' && m.dim === 'campaign' ? adSource(m.source) : null;
    if (!src) continue;
    const k = `${src}|${String(m.dim_value || '').trim().toLowerCase()}`;
    const list = spendBy.get(k) || [];
    list.push(m); spendBy.set(k, list);
  }
  for (const c of reg.campaigns) {
    const total = Number(c.total_budget_usd);
    if (!(total > 0) || ENDED.test(String(c.status || '')) || (c.end && c.end < today)) continue;
    const rows = spendBy.get(`${c.platform}|${String(c.campaign || '').trim().toLowerCase()}`) || [];
    const spent = rows.filter((m) => (!c.start || m.date >= c.start) && (!c.end || m.date <= c.end)).reduce((n, m) => n + (Number(m.value) || 0), 0);
    const used = spent / total;
    if (used >= RULES.budget_used) add({ id: `budget|${c.platform}|${c.id || c.campaign}`, level: used >= 1 ? 'error' : 'warning', kind: 'budget', campaign: c.campaign, source: c.platform,
      title: `${c.campaign}: ${Math.round(used * 100)}% of its total budget used`,
      text: `${money(spent)} of ${money(total)} (${NAMES[c.platform] || c.platform}${c.start ? `, ${c.start} to ${c.end || 'no end date'}` : ''}). Spend is read up to the last load.` });
  }

  const order = { error: 0, warning: 1, info: 2 };
  items.sort((a, b) => order[a.level] - order[b.level] || String(b.since || '').localeCompare(String(a.since || '')));
  const counts = { error: 0, warning: 0, info: 0 };
  for (const it of items) counts[it.level]++;
  return { generated_at: new Date(nowMs).toISOString(), today, rules: RULES, counts, items, hourly_sources: hv.sources };
}

// A load error as stored: tokens and keys cut out, at most 200 characters.
function cleanError(message) {
  return String(message || 'Load failed.').replace(/(access_token|api_key|key|token|secret|password)=[^&\s"']+/gi, '$1=***')
    .replace(/Bearer\s+[A-Za-z0-9._~+/=-]+/g, 'Bearer ***').slice(0, 200);
}

module.exports = { RULES, build, cleanError };
