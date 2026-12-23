'use strict';
// What each campaign section reads, written to the service logs after every sync. Added 2026-12-10, the day LATAM
// wave 1 and Anything.com launched, so anyone with the logs can check that every new campaign lands in the right tab:
//   - ad platforms: every campaign with spend, impressions or clicks in the last 3 days, under the section
//     lib/latamScope.js reads it in (LATAM when no other campaign claims it);
//   - Google Ads setup: the enabled campaigns, their dates, countries and how many ads are approved or disapproved;
//   - GA4 sessions and PostHog accounts per section (public/js/channels.js campaignKey), and the first-touch campaigns
//     behind the accounts, to spot a campaign name that no rule knows;
//   - per ad campaign, clicks next to the GA4 sessions and PostHog accounts that carry the same utm_campaign, with the
//     source/medium, landing page and utm_content GA4 saw, and the visits to a campaign landing that arrived with no
//     utm_campaign (an ad whose URL parameters are missing). Added 2026-12-10 to check the team's UTM sheet;
//   - Google Ads tracking: the URL each ad sends people to (final URL plus the suffix of the ad, ad group, campaign or
//     account), its UTMs, and what does not match the rule "utm_campaign = campaign name" or the campaign's landing.
//   - GA4 sign-up steps per section (Continue with Google, email sent, code confirmed), the landing sign-up starts and
//     how complete the stored steps are, next to the PostHog accounts.
//   - HubSpot accounts that have used credits per section (2026-12-13, Product usage "Who is using credits"): accounts,
//     free and paid, used in the last 7 days, and how many rows are stored.
//   - Every PostHog event name (no $ events) with its count over the last 30 days (2026-12-13, to answer whether the
//     portal sends credit purchases or subscriptions), so a new product event shows up in the logs.
// Campaign names and sums only: no people, emails or ids.
const channels = require('../public/js/channels');
const launch = require('../public/js/launch');
const { separateCampaigns } = require('./latamScope');

const PLATFORMS = ['google_ads', 'meta', 'linkedin_ads', 'reddit_ads', 'tiktok_ads'];
const AD_METRICS = { ad_spend: 'spend', ad_impressions: 'impressions', ad_clicks: 'clicks' };
const DAY = 864e5;
const iso = (t) => new Date(t).toISOString().slice(0, 10);
const round = (n) => Math.round((Number(n) || 0) * 100) / 100;

// The newest stored snapshot of a source and key (one per sync window).
function latestSnapshot(snapshots, source, key) {
  return (snapshots || []).filter((s) => s && s.source === source && s.key === key && Array.isArray(s.rows))
    .sort((a, b) => String(b.pulled_at || b.to || '').localeCompare(String(a.pulled_at || a.to || '')))[0] || null;
}

function campaignMap({ metrics = [], snapshots = [], today = iso(Date.now()), days = 3 } = {}) {
  const from = iso(Date.parse(`${today}T00:00:00Z`) - (days - 1) * DAY);
  const inWindow = (r) => r && r.date >= from && r.date <= today;

  const ads = new Map();
  const adRows = metrics.filter((r) => inWindow(r) && PLATFORMS.includes(r.source) && r.dim === 'campaign' && AD_METRICS[r.metric]);
  for (const r of separateCampaigns(adRows)) {
    const platform = PLATFORMS.find((p) => r.source === p || r.source.startsWith(`${p}_`));
    const section = r.source === platform ? 'latam' : r.source.slice(platform.length + 1);
    const k = `${platform}|${section}|${r.dim_value}`;
    const row = ads.get(k) || { platform, section, campaign: r.dim_value, spend: 0, impressions: 0, clicks: 0 };
    row[AD_METRICS[r.metric]] += Number(r.value) || 0;
    ads.set(k, row);
  }

  const sumBy = (metric, dim, keyOf) => {
    const out = {};
    for (const r of metrics) {
      if (!inWindow(r) || r.metric !== metric || r.dim !== dim) continue;
      const key = keyOf(String(r.dim_value || ''));
      if (key) out[key] = (out[key] || 0) + (Number(r.value) || 0);
    }
    return out;
  };
  // ga_campaign_geo_sessions: dim_value "<campaign key>|<country>"; ph_accounts_utm: "source|medium|campaign|content".
  const sessions = sumBy('ga_campaign_geo_sessions', 'campaign_country', (v) => v.split('|')[0]);
  const accounts = sumBy('ph_accounts_utm', 'utm', (v) => channels.campaignKey(v.split('|')[2]));
  const accountCampaigns = sumBy('ph_accounts_utm', 'utm', (v) => `${channels.campaignKey(v.split('|')[2])}:${v.split('|')[2] || '(none)'}`);
  // Builders (first builder step, ph_activated_utm) by section and by first-touch utm_campaign.
  const builders = sumBy('ph_activated_utm', 'utm', (v) => channels.campaignKey(v.split('|')[2]));
  const builderCampaigns = sumBy('ph_activated_utm', 'utm', (v) => v.split('|')[2] || '(none)');

  // GA4 sessions by utm_campaign, from every part of the utm_attribution snapshot (lib/connectors.js).
  const parts = (snapshots || []).filter((x) => x && x.source === 'ga4' && /^utm_attribution(_\d+)?$/.test(String(x.key || '')) && Array.isArray(x.rows));
  const gaCampaigns = {}, untagged = {};
  const bump = (o, k, n) => { o[k] = (o[k] || 0) + n; };
  for (const part of parts) {
    for (const r of part.rows) {
      if (!r || !inWindow(r)) continue;
      const n = Number(r.sessions) || 0;
      if (!n) continue;
      const campaign = String(r.campaign || '').trim();
      const page = String(r.landing_page || '').split('?')[0] || '(not set)';
      const sm = `${r.source || '(not set)'}/${r.medium || '(not set)'}`;
      if (!campaign || /^\(?(not set|none|direct|organic|referral)\)?$/i.test(campaign)) {
        // /es/: HubSpot's language prefix (/developer-network-co became /es/developer-network-co on 2026-12-11). Every /start
        // page counts, LATAM's too (/es/start and the Brazil page took the LATAM ads from /latam that day).
        if (channels.landingKey(page) !== 'latam' || channels.startPageRegion(page) || /^\/(es\/)?(latam|developer-network)/i.test(page)) bump(untagged, `${page} ${sm}`, n);
        continue;
      }
      const e = gaCampaigns[campaign] || (gaCampaigns[campaign] = { sessions: 0, sm: {}, pages: {}, contents: {} });
      e.sessions += n; bump(e.sm, sm, n); bump(e.pages, page, n); bump(e.contents, String(r.content || '(not set)'), n);
    }
  }
  // GA4 sign-up steps (views/landing.js A.signupAttempts): a step is in a campaign by its campaign, or else by its entry page.
  const STEP = { google_clicked: 'google', signup_submitted: 'email', auth_completed: 'code' };
  const signupSteps = {};
  const stepRows = (snapshots || []).filter((x) => x && x.source === 'ga4' && /^inapp_signup(_\d+)?$/.test(String(x.key || '')) && Array.isArray(x.rows)).flatMap((x) => x.rows);
  for (const r of stepRows) {
    if (!r || !inWindow(r) || !STEP[r.event]) continue;
    // The campaign first, then the entry page; a launch_ campaign with no code follows the page (channels.visitKey).
    const section = channels.visitKey(r.campaign, r.landing);
    const e = signupSteps[section] || (signupSteps[section] = { google: 0, email: 0, code: 0 });
    e[STEP[r.event]] += Number(r.users) || 0;
  }
  const signupStarts = sumBy('ga_signup_start_users', 'utm', (v) => channels.campaignKey(v.split('|')[2]));
  const stepCoverage = ((latestSnapshot(snapshots, 'ga4', 'inapp_signup_coverage') || {}).rows || [])[0] || null;
  const accountContents = sumBy('ph_accounts_utm', 'utm', (v) => { const [s, m, c, ct] = v.split('|'); return c ? `${c}|${s}/${m}|${ct || '(not set)'}` : ''; });

  const config = latestSnapshot(snapshots, 'google_ads', 'ads_config');
  const configAds = latestSnapshot(snapshots, 'google_ads', 'ads_config_ads');
  const approvals = new Map();
  for (const a of (configAds && configAds.rows) || []) {
    if (!a || !a.campaign || a.status === 'REMOVED') continue;
    const e = approvals.get(a.campaign) || {};
    const st = a.approval || 'UNKNOWN';
    e[st] = (e[st] || 0) + 1;
    approvals.set(a.campaign, e);
  }
  // Each ad of an enabled campaign (2026-12-13, "estan disponibles y listos"): ad and ad group status, Google's review and
  // the landing path, so the log says which ad serves and whether the live one is the approved one.
  const adList = new Map();
  for (const a of (configAds && configAds.rows) || []) {
    if (!a || !a.campaign || a.status === 'REMOVED') continue;
    let path = '';
    try { path = new URL(String((a.final_urls || [])[0] || '')).pathname; } catch (e) { path = '(no final URL)'; }
    const list = adList.get(a.campaign) || [];
    list.push({ id: a.ad_id || '?', status: a.status || '?', group: a.ad_group_status || '?', approval: a.approval || 'UNKNOWN', review: a.review || '', policy: (a.policy || []).join(', '), path,
      live: a.status === 'ENABLED' && a.ad_group_status === 'ENABLED' });
    adList.set(a.campaign, list);
  }
  const google = ((config && config.rows) || []).filter((c) => c && c.campaign && c.status === 'ENABLED').map((c) => ({
    section: channels.campaignKey(c.campaign), campaign: c.campaign, status: c.primary_status || c.status,
    start: c.start || '', end: c.end || '', countries: (c.countries || []).length ? c.countries : ['every country'],
    ads: approvals.get(c.campaign) || {}, adList: adList.get(c.campaign) || [],
  }));

  // The URL each Google ad opens: final URL + the nearest final URL suffix (ad, ad group, campaign, account).
  const account = ((latestSnapshot(snapshots, 'google_ads', 'ads_config_account') || {}).rows || [])[0] || {};
  const campById = new Map(((config && config.rows) || []).filter((c) => c && c.campaign).map((c) => [String(c.campaign_id || c.campaign), c]));
  const recent = iso(Date.parse(`${from}T00:00:00Z`) - 30 * DAY);
  const tracking = new Map();
  for (const a of (configAds && configAds.rows) || []) {
    if (!a || !a.campaign || a.status === 'REMOVED') continue;
    const c = campById.get(String(a.campaign_id || a.campaign)) || {};
    if (c.status === 'REMOVED' || (c.end && c.end < recent)) continue;
    const suffix = a.final_url_suffix || a.ad_group_final_url_suffix || c.final_url_suffix || account.final_url_suffix || '';
    const final = String((a.final_urls || [])[0] || '');
    let url = null;
    try { url = new URL(final + (suffix ? (final.includes('?') ? '&' : '?') + suffix : '')); } catch (e) { url = null; }
    const q = (k) => (url && url.searchParams.get(`utm_${k}`)) || '';
    const utm = { source: q('source'), medium: q('medium'), campaign: q('campaign'), content: q('content'), term: q('term') };
    const section = channels.campaignKey(a.campaign);
    const issues = [];
    if (!url) issues.push('no final URL');
    if (url && !utm.campaign) issues.push('no utm_campaign');
    else if (url && utm.campaign !== a.campaign) issues.push(`utm_campaign ${utm.campaign} differs from the campaign name`);
    if (url && (!utm.source || !utm.medium)) issues.push('utm_source or utm_medium missing');
    if (url && utm.campaign && channels.campaignKey(utm.campaign) !== section) issues.push(`utm_campaign reads in ${channels.campaignKey(utm.campaign)}`);
    if (url && channels.landingKey(url.pathname, utm.campaign) !== section) issues.push(`landing ${url.pathname} belongs to ${channels.landingKey(url.pathname, utm.campaign)}`);
    if (a.tracking_template || c.tracking_template || account.tracking_template) issues.push('tracking template set');
    const where = url ? `${url.host}${url.pathname}` : '(none)';
    const k = [a.campaign, c.status || '', where, utm.source, utm.medium, utm.campaign, utm.content, utm.term, issues.join('; ')].join('|');
    const e = tracking.get(k) || { section, campaign: a.campaign, status: c.status || '', where, utm, issues, ads: 0 };
    e.ads += 1;
    tracking.set(k, e);
  }
  const googleTracking = { autoTagging: account.auto_tagging === true, rows: [...tracking.values()].sort((x, y) => x.section.localeCompare(y.section) || x.campaign.localeCompare(y.campaign)) };
  const redditTracking = adUrlChecks(latestSnapshot(snapshots, 'reddit_ads', 'ads_urls'));
  const tiktokTracking = adUrlChecks(latestSnapshot(snapshots, 'tiktok_ads', 'ads_urls'));
  const credits = creditUsersBySection(snapshots, today);
  const since30 = iso(Date.parse(`${today}T00:00:00Z`) - 29 * DAY);
  const phEvents = {};
  for (const r of metrics) if (r && r.source === 'posthog' && r.metric === 'ph_event' && r.date >= since30 && r.date <= today) phEvents[r.dim_value] = (phEvents[r.dim_value] || 0) + (Number(r.value) || 0);

  // Global launch quality by country since the launch day (2026-12-14, India looked too high): GA4 sessions, engaged
  // share and seconds per session (all and Meta Audience Network), PostHog accounts and ad clicks of the same country.
  const launchDay = String(launch.COUNT_FROM).slice(0, 10);
  const gq = latestSnapshot(snapshots, 'ga4', 'global_country_quality');
  const globalCountries = !gq ? null : (() => {
    const byCountry = new Map(gq.rows.map((r) => [r.country, { ...r, accounts: 0, clicks: 0, meta_clicks: 0 }]));
    const row = (country) => byCountry.get(country) || byCountry.set(country, { country, sessions: 0, engaged: 0, seconds: 0, an_sessions: 0, an_engaged: 0, an_seconds: 0, accounts: 0, clicks: 0, meta_clicks: 0 }).get(country);
    for (const r of metrics) {
      if (!r || r.dim !== 'campaign_country' || r.date < launchDay || r.date > today || !String(r.dim_value || '').startsWith('global|')) continue;
      const country = String(r.dim_value).slice(7), v = Number(r.value) || 0;
      if (r.source === 'posthog' && r.metric === 'ph_accounts_campaign_geo') row(country).accounts += v;
      else if (r.metric === 'ad_clicks_campaign_geo') { row(country).clicks += v; if (/^meta/.test(r.source)) row(country).meta_clicks += v; }
    }
    return { since: launchDay, rows: [...byCountry.values()].sort((a, b) => b.sessions - a.sessions || b.accounts - a.accounts) };
  })();

  const order = (a, b) => a.platform.localeCompare(b.platform) || a.section.localeCompare(b.section) || b.spend - a.spend || b.impressions - a.impressions;
  return { from, to: today, globalCountries, ads: [...ads.values()].sort(order), sessions, accounts, accountCampaigns, builders, builderCampaigns, google, gaCampaigns, untagged, accountContents, googleTracking, redditTracking, tiktokTracking, signupSteps, signupStarts, stepRows: stepRows.length, stepCoverage, credits, phEvents, phSince: since30 };
}

// The HubSpot credit_users list (head + parts 1..N, lib/connectors.js creditUserSnapshots) counted per section.
function creditUsersBySection(snapshots, today) {
  const head = latestSnapshot(snapshots, 'hubspot', 'credit_users');
  const cov = head && head.rows[0];
  if (!cov) return null;
  if (cov.available !== true) return { error: String(cov.reason || 'not available').slice(0, 120) };
  const part = (s) => Number(String(s.key).slice(13));
  const rows = (snapshots || []).filter((s) => s && s.source === 'hubspot' && /^credit_users_\d+$/.test(String(s.key || '')) && s.from === head.from && s.to === head.to
    && part(s) <= (Number(cov.parts) || 0) && Array.isArray(s.rows)).flatMap((s) => s.rows);
  const weekAgo = iso(Date.parse(`${today}T12:00:00Z`) - 6 * DAY);
  const by = {};
  for (const r of rows) {
    const k = channels.campaignKey(r.campaign);
    const e = by[k] || (by[k] = { accounts: 0, free: 0, paid: 0, used_7d: 0, over_500: 0, early_builders: 0 });
    if ((Number(r.used) || 0) > 500) e.over_500 += 1;
    if (r.early_builder) e.early_builders += 1;
    e.accounts += 1;
    if (r.tier === 'free') e.free += 1;
    if (r.tier === 'paid') e.paid += 1;
    if (r.last_used && r.last_used >= weekAgo) e.used_7d += 1;
  }
  return { by, stored: rows.length, accounts: Number(cov.accounts) || 0, parts: Number(cov.parts) || 0, withEmail: rows.filter((r) => r.email).length };
}

// The Reddit ads' URLs (lib/connectors.js redditAdUrls, 2026-12-13), checked with the Google rule: utm_campaign = the
// campaign name, utm_source and utm_medium set, and a landing of the same section. null when never read.
function adUrlChecks(snap) {
  if (!snap) return null;
  const first = snap.rows[0] || {};
  if (first.available === false) return { error: first.error || 'not read', rows: [] };
  const grouped = new Map();
  for (const a of snap.rows) {
    if (!a || !a.campaign) continue;
    let url = null;
    try { url = a.url ? new URL(a.url) : null; } catch (e) { url = null; }
    const q = (k) => (url && url.searchParams.get(`utm_${k}`)) || '';
    const utm = { source: q('source'), medium: q('medium'), campaign: q('campaign'), content: q('content') };
    const section = channels.campaignKey(a.campaign);
    const issues = [];
    if (!url) issues.push(a.url ? 'URL not readable' : `no URL${a.fields ? ` (fields: ${a.fields})` : ''}`);
    if (url && !utm.campaign) issues.push('no utm_campaign');
    else if (url && utm.campaign !== a.campaign) issues.push(`utm_campaign ${utm.campaign} differs from the campaign name`);
    if (url && (!utm.source || !utm.medium)) issues.push('utm_source or utm_medium missing');
    if (url && utm.campaign && channels.campaignKey(utm.campaign) !== section) issues.push(`utm_campaign reads in ${channels.campaignKey(utm.campaign)}`);
    if (url && channels.landingKey(url.pathname, utm.campaign) !== section) issues.push(`landing ${url.pathname} belongs to ${channels.landingKey(url.pathname, utm.campaign)}`);
    const where = url ? `${url.host}${url.pathname}` : '(none)';
    const k = [a.campaign, a.status, where, utm.source, utm.medium, utm.campaign, utm.content, issues.join('; ')].join('|');
    const e = grouped.get(k) || { section, campaign: a.campaign, status: a.status || '', where, utm, issues, ads: 0 };
    e.ads += 1;
    grouped.set(k, e);
  }
  return { rows: [...grouped.values()].sort((x, y) => x.section.localeCompare(y.section) || x.campaign.localeCompare(y.campaign)) };
}

// Global launch quality by country: one line, the 20 countries with most sessions plus the total.
function globalQualityLine(map) {
  const gc = map.globalCountries;
  const head = `campaign map ${gc ? gc.since : map.from}..${map.to} Global launch by country (GA4 sessions, engaged %, s per session | Meta Audience Network part | PostHog accounts, per 100 sessions | ad clicks, Meta)`;
  if (!gc) return `${head}: not read yet`;
  const pct = (a, b) => (b ? `${Math.round((a / b) * 100)}%` : '-');
  const per = (a, b) => (b ? `${Math.round(a / b)} s` : '-');
  const one = (r) => `${r.country} ${Math.round(r.sessions)} (${pct(r.engaged, r.sessions)}, ${per(r.seconds, r.sessions)})`
    + (r.an_sessions ? ` | an ${Math.round(r.an_sessions)} (${pct(r.an_engaged, r.an_sessions)}, ${per(r.an_seconds, r.an_sessions)})` : '')
    + ` | ${Math.round(r.accounts)} accounts${r.sessions ? ` (${(r.accounts / r.sessions * 100).toFixed(1)})` : ''} | ${Math.round(r.clicks)} clicks, Meta ${Math.round(r.meta_clicks)}`;
  const total = gc.rows.reduce((t, r) => { for (const k of Object.keys(t)) t[k] += Number(r[k]) || 0; return t; }, { sessions: 0, engaged: 0, seconds: 0, an_sessions: 0, an_engaged: 0, an_seconds: 0, accounts: 0, clicks: 0, meta_clicks: 0 });
  return `${head}: ${one({ country: 'TOTAL', ...total })}; ${gc.rows.slice(0, 20).map(one).join('; ') || 'none'}`;
}

// One log line per ad platform, then the Google Ads setup, sessions and accounts.
function logLines(map) {
  const head = `campaign map ${map.from}..${map.to}`;
  const fmt = (r) => `${r.campaign} (spend ${round(r.spend)}, ${Math.round(r.impressions)} impr, ${Math.round(r.clicks)} clicks)`;
  const lines = PLATFORMS.map((p) => {
    const rows = map.ads.filter((r) => r.platform === p);
    if (!rows.length) return `${head} ${p}: no campaign rows`;
    const sections = [...new Set(rows.map((r) => r.section))];
    return `${head} ${p}: ${sections.map((s) => `${s} = ${rows.filter((r) => r.section === s).map(fmt).join('; ')}`).join(' | ')}`;
  });
  const g = map.google.map((c) => `${c.section}: ${c.campaign} ${c.status} ${c.start}..${c.end} [${c.countries.join(', ')}] ads ${Object.entries(c.ads).map(([k, n]) => `${k} ${n}`).join(', ') || 'none'}`);
  lines.push(`${head} google_ads enabled campaigns: ${g.join('; ') || 'none'}`);
  const adLine = (a) => `ad ${a.id} [${a.live ? 'LIVE' : `ad ${a.status}, group ${a.group}`}] ${a.approval}${a.review ? `/${a.review}` : ''}${a.policy ? ` (${a.policy})` : ''} -> ${a.path}`;
  const al = map.google.map((c) => `${c.campaign}: ${(c.adList || []).map(adLine).join('; ') || 'no ads'} => live and approved ${(c.adList || []).filter((a) => a.live && /^APPROVED/.test(a.approval)).length}`);
  lines.push(`${head} google_ads ads of enabled campaigns: ${al.join(' || ') || 'none'}`);
  lines.push(`${head} GA4 sessions by section: ${JSON.stringify(map.sessions)} | PostHog accounts by section: ${JSON.stringify(map.accounts)} | PostHog builders by section: ${JSON.stringify(map.builders || {})}`);
  lines.push(`${head} PostHog accounts by first-touch campaign: ${JSON.stringify(map.accountCampaigns)}`);
  lines.push(globalQualityLine(map));
  // Each ad campaign: clicks, then GA4 sessions and PostHog accounts with the same utm_campaign.
  const top = (o, n = 4) => Object.entries(o || {}).sort((a, b) => b[1] - a[1]).slice(0, n).map(([k, v]) => `${k} ${Math.round(v)}`).join(', ');
  const accByCampaign = {};
  for (const [k, n] of Object.entries(map.accountContents || {})) accByCampaign[k.split('|')[0]] = (accByCampaign[k.split('|')[0]] || 0) + n;
  const ga = map.gaCampaigns || {};
  const adNames = [...new Set(map.ads.map((r) => r.campaign))];
  const funnel = adNames.map((c) => {
    const own = map.ads.filter((r) => r.campaign === c);
    const clicks = own.reduce((t, r) => t + r.clicks, 0), spend = own.reduce((t, r) => t + r.spend, 0), b = (map.builderCampaigns || {})[c] || 0;
    return `${c}: ${Math.round(clicks)} clicks -> ${Math.round((ga[c] && ga[c].sessions) || 0)} GA4 sessions -> ${accByCampaign[c] || 0} accounts -> ${b} builders (spend ${round(spend)}${b ? `, ${round(spend / b)} per builder` : ''})`;
  });
  lines.push(`${head} ad clicks -> GA4 sessions -> PostHog accounts by utm_campaign: ${funnel.join('; ') || 'none'}`);
  const gaLines = Object.entries(ga).sort((a, b) => b[1].sessions - a[1].sessions)
    .map(([c, e]) => `${c} = ${Math.round(e.sessions)} (${top(e.sm, 3)} | pages ${top(e.pages, 3)} | content ${top(e.contents, 5)})`);
  lines.push(`${head} GA4 sessions by utm_campaign: ${gaLines.join('; ') || 'none'}`);
  lines.push(`${head} GA4 campaign-landing sessions with no utm_campaign: ${top(map.untagged, 8) || 'none'}`);
  lines.push(`${head} PostHog accounts by campaign|source/medium|content: ${top(map.accountContents, 40) || 'none'}`);
  const steps = Object.entries(map.signupSteps || {}).map(([k, e]) => `${k} google ${Math.round(e.google)}, email ${Math.round(e.email)}, code ${Math.round(e.code)}`).join(' | ');
  const cov = map.stepCoverage;
  lines.push(`${head} GA4 sign-up steps by section (people per day added up): ${steps || 'none'} | GA4 landing sign-up starts: ${JSON.stringify(map.signupStarts || {})} | stored steps ${map.stepRows || 0} rows${cov ? ` in ${cov.parts} part${cov.parts === 1 ? '' : 's'}, ${cov.truncated ? `complete from ${cov.complete_from}` : 'complete'}` : ''}`);
  const gt = map.googleTracking || { rows: [] };
  const tl = gt.rows.map((r) => `${r.section}: ${r.campaign} [${r.status}] ${r.ads} ad${r.ads === 1 ? '' : 's'} -> ${r.where} utm ${r.utm.source || '-'}/${r.utm.medium || '-'}/${r.utm.campaign || '-'}/${r.utm.content || '-'}${r.utm.term ? ` term ${r.utm.term}` : ''} ${r.issues.length ? `CHECK: ${r.issues.join('; ')}` : 'OK'}`);
  lines.push(`${head} google_ads tracking (auto-tagging ${gt.autoTagging ? 'on' : 'off'}): ${tl.join(' || ') || 'none'}`);
  for (const [name, rt] of [['reddit_ads', map.redditTracking], ['tiktok_ads', map.tiktokTracking]]) {
    const rl = rt ? rt.rows.map((r) => `${r.section}: ${r.campaign} [${r.status || '-'}] ${r.ads} ad${r.ads === 1 ? '' : 's'} -> ${r.where} utm ${r.utm.source || '-'}/${r.utm.medium || '-'}/${r.utm.campaign || '-'}/${r.utm.content || '-'} ${r.issues.length ? r.issues.join('; ') : 'OK'}`) : [];
    lines.push(`${head} ${name} tracking: ${!rt ? 'not read yet' : rt.error ? `not read (${rt.error})` : rl.join(' || ') || 'no ads'}`);
  }
  const cu = map.credits;
  lines.push(`${head} HubSpot accounts using credits by section: ${!cu ? 'not read yet' : cu.error ? `not read (${cu.error})` : `${JSON.stringify(cu.by)} | stored ${cu.stored} of ${cu.accounts} in ${cu.parts} part${cu.parts === 1 ? '' : 's'}, ${cu.withEmail} with email`}`);
  lines.push(`campaign map ${map.phSince}..${map.to} PostHog events (no $ events, landing and portal backend): ${top(map.phEvents, 80) || 'none'}`);
  return lines;
}

module.exports = { campaignMap, logLines, latestSnapshot };
