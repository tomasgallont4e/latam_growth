'use strict';
// Tracking health (asked 2026-12-16 by the analyst: "Tracking health for each page and ad: which pixels load, which
// links have no tags, which tags contain raw text"). The same day they found by hand that the Reddit Pixel does not load
// on the /start pages, that 16 visits arrived with {{site_source_name}} as their source and that the Google ads for India
// and Arabic carry no ad name (utm_content). This module finds those facts in the stored data:
//   - adLinks: the link of every ad of every platform (Google Ads from its configuration snapshots, Meta, Reddit Ads and
//     LinkedIn Ads from their ads_register) with its UTM tags and what is missing or wrong. Same rules as the Google and
//     Reddit tracking lines of lib/campaignMap.js: utm_campaign = the campaign name, utm_source and utm_medium set, a
//     landing of the campaign's own section; plus utm_content (the ad name) and a Think4Ever page.
//   - arrivedTags: the GA4 visits (utm_attribution and its parts) whose tags still hold a placeholder ({{ad.name}}…), the
//     visits to campaign landings with no utm_campaign, and the campaigns whose visits carry no utm_content.
//   - clicksVsVisits: ad clicks next to the GA4 visits that carry the campaign's name.
//   - pagesToScan and pageScan: which tags (GTM, GA4, Google Ads, Meta Pixel, Reddit Pixel, LinkedIn Insight, PostHog,
//     Clarity, HubSpot) the landing pages serve, in their HTML or in their Google Tag Manager container. A static check:
//     it proves the code is installed, not that it fires.
// Campaign names, pages and sums only: no people.
const channels = require('../public/js/channels');
const { latestSnapshot } = require('./campaignMap');

const PLATFORMS = ['google_ads', 'meta', 'linkedin_ads', 'reddit_ads', 'tiktok_ads'];
const NAME = { google_ads: 'Google Ads', meta: 'Meta', linkedin_ads: 'LinkedIn Ads', reddit_ads: 'Reddit Ads', tiktok_ads: 'TikTok Ads' };
const UTM = ['source', 'medium', 'campaign', 'content'];
const OUR_HOST = /(^|\.)think4ever\.com$/i;
const SCAN_HOSTS = new Set(['go.think4ever.com', 'think4ever.com']);
const GA4_HOST = 'go.think4ever.com';
const LEVELS = { error: 0, warning: 1, info: 2 };
const DAY = 864e5;
const EMPTY = new Set(['', '(not set)', '(none)', '(direct)', '(organic)', '(referral)', 'not set', 'none', 'direct', 'organic', 'referral', 'null', 'undefined']);

const str = (v) => String(v == null ? '' : v).trim();
const norm = (v) => str(v).toLowerCase();
const blank = (v) => EMPTY.has(norm(v));
const words = (s) => str(s).toLowerCase().replace(/_/g, ' ').replace(/^\w/, (c) => c.toUpperCase());
const iso = (t) => new Date(t).toISOString().slice(0, 10);
const addDays = (d, n) => iso(Date.parse(`${d}T00:00:00Z`) + n * DAY);
const platformOf = (source) => PLATFORMS.find((p) => source === p || String(source || '').startsWith(`${p}_`)) || null;
const sectionName = (key) => (channels.campaign(key) || { name: key }).name;
const pathOf = (page) => str(page).split(/[?#]/)[0];
const rowsOf = (snap) => (snap && Array.isArray(snap.rows) ? snap.rows : []);

// A placeholder an ad platform fills when the ad serves ({{site_source_name}}, {{ad.name}}, {keyword}, __CAMPAIGN_NAME__),
// left in the value as written: the visit arrived with the placeholder instead of the real value.
const PLACEHOLDER = /\{\{[^{}]*\}\}|\{[a-z_]+\}|%7b%7b|%7b[a-z_]+%7d/i;
const PLACEHOLDER_UPPER = /__[A-Z][A-Z_]*__/;
const isRaw = (v) => PLACEHOLDER.test(str(v)) || PLACEHOLDER_UPPER.test(str(v));

function parseUrl(u) {
  const s = str(u);
  if (!s) return null;
  try { return new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(s) ? s : `https://${s}`); } catch (e) { return null; }
}
const landingOf = (url) => (url ? `${url.host.toLowerCase()}${url.pathname.length > 1 ? url.pathname.replace(/\/+$/, '') : ''}` : '');

// ---------- Ad links
const TEXT = {
  no_url: ['warning', (x) => (x.unreadable ? 'The ad\'s link could not be read, so where it sends people is unknown.' : 'No link to a landing page: the ad sends no one to the site (a boosted post or a lead form), or its link was not read.')],
  not_our_site: ['warning', (x) => `The link opens ${x.host}, not a Think4Ever page: its visits are not measured on our site.`],
  no_utm_source: ['error', () => 'No utm_source in the tag: visits from this ad arrive with no source and count as untagged or Other.'],
  no_utm_source_dynamic: ['info', () => 'utm_source is not written in the link: Meta fills it ({{site_source_name}}) when the ad shows, or it is missing. Visits where Meta left it unfilled arrive as raw text.'],
  no_utm_medium: ['error', () => 'No utm_medium in the tag (paid_social, cpc): visits from this ad cannot be told from free traffic.'],
  no_utm_campaign: ['error', () => 'No utm_campaign in the tag: visits from this ad cannot be tied to its campaign.'],
  no_utm_content: ['warning', () => 'No ad name in the tag (utm_content): visits from this ad cannot be told apart.'],
  no_utm_content_dynamic: ['info', () => 'utm_content is a value the platform fills when the ad shows, not the ad name: visits from this ad may not be told apart.'],
  campaign_mismatch: ['warning', (x) => `The tag says utm_campaign ${x.utm}, not the campaign name ${x.campaign}: its visits are counted under ${x.utm}.`],
  section_mismatch: ['warning', (x) => x.text],
  raw_value: ['warning', (x) => `utm_${x.field} holds ${x.value}, which Google Ads never fills: visits arrive with that text instead of a value.`],
  tracking_template: ['info', () => 'A tracking template is set: the click goes through it first, so check that it keeps the tags.'],
};
function issue(code, x = {}, as = code) {
  const [level, text] = TEXT[as];
  return { code, level, text: text(x) };
}

// The checks of one ad's link. url: the URL the ad opens (null when it has none or it cannot be read).
function linkIssues({ platform, campaign, link, url, utm, contentFrom, trackingTemplate }) {
  const out = [];
  if (!url) {
    out.push(issue('no_url', { unreadable: !!str(link) }));
  } else {
    if (!OUR_HOST.test(url.hostname)) out.push(issue('not_our_site', { host: url.hostname }));
    const dynamicSource = platform === 'meta' && !utm.source && !!(utm.medium || utm.campaign);
    if (!utm.source) out.push(issue('no_utm_source', {}, dynamicSource ? 'no_utm_source_dynamic' : 'no_utm_source'));
    if (!utm.medium) out.push(issue('no_utm_medium'));
    if (!utm.campaign) out.push(issue('no_utm_campaign'));
    else if (campaign && norm(utm.campaign) !== norm(campaign)) out.push(issue('campaign_mismatch', { utm: utm.campaign, campaign }));
    if (!utm.content) out.push(issue('no_utm_content', {}, contentFrom === 'dynamic' ? 'no_utm_content_dynamic' : 'no_utm_content'));
    // The section rule of lib/campaignMap.js: the tag and the page must read in the campaign's own tab.
    const section = channels.campaignKey(campaign);
    if (campaign && utm.campaign && channels.campaignKey(utm.campaign) !== section) {
      out.push(issue('section_mismatch', { text: `The tag's utm_campaign ${utm.campaign} counts in the ${sectionName(channels.campaignKey(utm.campaign))} tab, not in ${sectionName(section)} where the campaign is.` }));
    } else if (campaign && OUR_HOST.test(url.hostname)) {
      const page = channels.landingKey(url.pathname, utm.campaign || campaign);
      if (page !== section) out.push(issue('section_mismatch', { text: `The page ${url.pathname} belongs to the ${sectionName(page)} tab, not to ${sectionName(section)} where the campaign is.` }));
    }
    if (platform === 'google_ads') {
      for (const f of [...UTM, 'term']) if (/\{\{|%7b%7b/i.test(utm[f] || '')) out.push(issue('raw_value', { field: f, value: utm[f] }));
    }
  }
  if (trackingTemplate) out.push(issue('tracking_template'));
  return out;
}
const utmFromUrl = (url) => {
  const q = (k) => (url && url.searchParams.get(`utm_${k}`)) || '';
  return { source: q('source').trim(), medium: q('medium').trim(), campaign: q('campaign').trim(), content: q('content').trim(), term: q('term').trim() };
};

// Google Ads: the ad's final URL plus the nearest final URL suffix (ad, ad group, campaign, account), as Google opens it.
function googleRows(snapshots) {
  const config = latestSnapshot(snapshots, 'google_ads', 'ads_config');
  const adsSnap = latestSnapshot(snapshots, 'google_ads', 'ads_config_ads');
  const account = rowsOf(latestSnapshot(snapshots, 'google_ads', 'ads_config_account'))[0] || {};
  const day = str((adsSnap && (adsSnap.pulled_at || adsSnap.to)) || '').slice(0, 10);
  const camps = new Map(rowsOf(config).filter((c) => c && c.campaign).map((c) => [String(c.campaign_id || c.campaign), c]));
  const out = [];
  for (const a of rowsOf(adsSnap)) {
    if (!a || !a.campaign || a.status === 'REMOVED' || (!a.ad_id && !a.ad_name)) continue;
    const c = camps.get(String(a.campaign_id || a.campaign)) || {};
    const suffix = str(a.final_url_suffix || a.ad_group_final_url_suffix || c.final_url_suffix || account.final_url_suffix);
    const final = str((a.final_urls || [])[0] || (a.final_mobile_urls || [])[0]);
    const link = final ? final + (suffix ? (final.includes('?') ? '&' : '?') + suffix : '') : '';
    const url = parseUrl(link);
    const utm = utmFromUrl(url);
    const live = a.status === 'ENABLED' && (!a.ad_group_status || a.ad_group_status === 'ENABLED') && c.status === 'ENABLED' && !(c.end && day && c.end < day);
    out.push({
      platform: 'google_ads', campaign: a.campaign, ad_id: a.ad_id ? String(a.ad_id) : null,
      ad: str(a.ad_name || (a.headlines || [])[0]) || `Ad ${a.ad_id}`,
      status: words(a.status) || null, campaign_status: words(c.status) || null, live,
      url: link || null, landing: landingOf(url), utm,
      issues: linkIssues({ platform: 'google_ads', campaign: a.campaign, link, url, utm, trackingTemplate: a.tracking_template || c.tracking_template || account.tracking_template }),
    });
  }
  return out;
}

// Meta, Reddit Ads, LinkedIn Ads: the stored ads_register (lib/adRegister.js shape). Its utm_* fields were read by the
// connector from every piece of the link (Meta's URL parameters included); the URL fills a field they leave empty.
const ON = /^(active|enabled|serving|runnable|eligible)$/i;
function registerRows(snapshots, platform) {
  let ads = rowsOf(latestSnapshot(snapshots, platform, 'ads_register')).filter((r) => r && r.id != null && r.ok !== false && r.available !== false);
  // Reddit before the register (2026-12-13): the ads_urls snapshot lib/campaignMap.js reads.
  if (!ads.length && platform === 'reddit_ads') {
    ads = rowsOf(latestSnapshot(snapshots, 'reddit_ads', 'ads_urls')).filter((r) => r && r.campaign && r.available !== false)
      .map((r) => ({ id: r.id || null, ad: r.ad, campaign: r.campaign, status: r.status, url: r.url }));
  }
  const camps = rowsOf(latestSnapshot(snapshots, platform, 'campaign_register')).filter((c) => c && c.campaign);
  const byId = new Map(camps.filter((c) => c.id != null).map((c) => [String(c.id), c]));
  const byName = new Map(camps.map((c) => [norm(c.campaign), c]));
  return ads.map((a) => {
    const c = (a.campaign_id != null && byId.get(String(a.campaign_id))) || byName.get(norm(a.campaign)) || null;
    const link = str(a.url);
    const url = parseUrl(link);
    const fromUrl = utmFromUrl(url);
    const utm = {};
    for (const f of UTM) utm[f] = str(a[`utm_${f}`]) || fromUrl[f];
    utm.term = str(a.utm_term) || fromUrl.term;
    const live = ON.test(str(a.status)) && (a.delivery == null || ON.test(str(a.delivery)))
      && (!c || (ON.test(str(c.status)) && (c.delivery == null || ON.test(str(c.delivery)))));
    return {
      platform, campaign: a.campaign || (c && c.campaign) || null, ad_id: a.id != null ? String(a.id) : null, ad: str(a.ad) || `Ad ${a.id}`,
      status: words(a.status) || null, campaign_status: c ? words(c.status) || null : null, live,
      url: link || null, landing: landingOf(url), utm,
      issues: linkIssues({ platform, campaign: a.campaign, link, url, utm, contentFrom: a.content_from }),
    };
  });
}

const worst = (issues) => Math.min(3, ...issues.map((i) => LEVELS[i.level]));
function adLinks({ snapshots = [] } = {}) {
  const rows = [...googleRows(snapshots), ...['meta', 'reddit_ads', 'tiktok_ads', 'linkedin_ads'].flatMap((p) => registerRows(snapshots, p))];
  rows.sort((a, b) => (b.live - a.live) || worst(a.issues) - worst(b.issues) || a.platform.localeCompare(b.platform)
    || String(a.campaign || '').localeCompare(String(b.campaign || '')) || String(a.ad).localeCompare(String(b.ad)));
  // The summary counts the live ads only: a paused ad keeps its issues in rows, but sends no one today.
  const live = rows.filter((r) => r.live);
  const by_code = {};
  for (const r of live) for (const i of r.issues) by_code[i.code] = (by_code[i.code] || 0) + 1;
  return { rows, summary: { ads: rows.length, live: live.length, with_issues: live.filter((r) => r.issues.some((i) => i.level !== 'info')).length, by_code } };
}

// ---------- GA4 visits
// The newest utm_attribution and its parts utm_attribution_2..N of the same dates (lib/records.js parts()).
function ga4Visits(snapshots) {
  const all = (snapshots || []).filter((s) => s && s.source === 'ga4' && Array.isArray(s.rows) && /^utm_attribution(_\d+)?$/.test(String(s.key || '')));
  const newest = (list) => list.sort((a, b) => String(b.pulled_at || b._at || '').localeCompare(String(a.pulled_at || a._at || '')))[0];
  const main = newest(all.filter((s) => s.key === 'utm_attribution'));
  if (!main) return [];
  const parts = new Map();
  for (const s of all) if (s.key !== 'utm_attribution' && s.from === main.from && s.to === main.to) (parts.get(s.key) || parts.set(s.key, []).get(s.key)).push(s);
  return [main, ...[...parts.values()].map(newest)].flatMap((s) => s.rows).filter((r) => r && r.date);
}
const inDates = (r, from, to) => (!from || r.date >= from) && (!to || r.date <= to);
// A campaign landing (lib/campaignMap.js, visits with no utm_campaign): a product landing, a /start page, /latam or the
// Developer Network page.
const isCampaignLanding = (page) => channels.landingKey(page) !== 'latam' || !!channels.startPageRegion(page) || /^\/(es\/)?(latam|developer-network)/i.test(page);
const topOf = (m, n = 3) => [...m].sort((a, b) => b[1] - a[1]).slice(0, n).map(([k, v]) => ({ source_medium: k, sessions: v }));

function arrivedTags({ snapshots = [], from, to } = {}) {
  const raw = [], untagged = new Map(), noContent = new Map();
  let raw_sessions = 0;
  for (const r of ga4Visits(snapshots)) {
    if (!inDates(r, from, to)) continue;
    const n = Number(r.sessions) || 0;
    const fields = UTM.filter((f) => isRaw(r[f]));
    if (fields.length) {
      raw.push({ date: r.date, source: r.source, medium: r.medium, campaign: r.campaign, content: r.content, landing_page: r.landing_page, sessions: n, fields });
      raw_sessions += n;
      continue;
    }
    if (!n || channels.isTest({ source: r.source, medium: r.medium, campaign: r.campaign })) continue;
    const sm = `${str(r.source) || '(not set)'} / ${str(r.medium) || '(not set)'}`;
    if (blank(r.campaign)) {
      const page = pathOf(r.landing_page) || '(not set)';
      if (!isCampaignLanding(page)) continue;
      const e = untagged.get(page) || untagged.set(page, { landing_page: page, sessions: 0, days: new Set(), by: new Map() }).get(page);
      e.sessions += n; e.days.add(r.date); e.by.set(sm, (e.by.get(sm) || 0) + n);
    } else if (blank(r.content)) {
      // A campaign whose visits carry no ad name (utm_content): the arriving side of no_utm_content.
      const k = `${r.campaign}|${sm}`;
      const e = noContent.get(k) || noContent.set(k, { campaign: r.campaign, source: str(r.source), medium: str(r.medium), sessions: 0, days: new Set(), pages: new Map() }).get(k);
      e.sessions += n; e.days.add(r.date);
      const page = pathOf(r.landing_page) || '(not set)';
      e.pages.set(page, (e.pages.get(page) || 0) + n);
    }
  }
  raw.sort((a, b) => b.date.localeCompare(a.date) || b.sessions - a.sessions);
  const list = [...untagged.values()].map((e) => ({ landing_page: e.landing_page, sessions: e.sessions, days: e.days.size, by: topOf(e.by) })).sort((a, b) => b.sessions - a.sessions);
  const nc = [...noContent.values()].map((e) => ({ campaign: e.campaign, source: e.source, medium: e.medium, sessions: e.sessions, days: e.days.size,
    pages: [...e.pages].sort((a, b) => b[1] - a[1]).slice(0, 3).map(([p]) => p) })).sort((a, b) => b.sessions - a.sessions);
  return {
    raw, raw_sessions,
    untagged: list, untagged_sessions: list.reduce((t, e) => t + e.sessions, 0),
    no_content: nc, no_content_sessions: nc.reduce((t, e) => t + e.sessions, 0),
  };
}

// ---------- Ad clicks next to the GA4 visits with the campaign's name
function clicksVsVisits({ metrics = [], snapshots = [], from, to } = {}) {
  const visits = ga4Visits(snapshots);
  const dates = visits.map((r) => r.date).sort();
  // Only the days GA4 rows are stored for, so a missing GA4 day never reads as lost visits.
  const lo = [from, dates[0]].filter(Boolean).sort().pop() || null;
  const hi = [to, dates[dates.length - 1]].filter(Boolean).sort()[0] || null;
  const clicks = new Map();
  for (const r of metrics || []) {
    if (!r || r.metric !== 'ad_clicks' || r.dim !== 'campaign' || !r.dim_value || !inDates(r, lo, hi)) continue;
    const platform = platformOf(r.source);
    if (!platform) continue;
    const k = `${platform}|${norm(r.dim_value)}`;
    const e = clicks.get(k) || clicks.set(k, { platform, campaign: str(r.dim_value), clicks: 0 }).get(k);
    e.clicks += Number(r.value) || 0;
  }
  const sessions = new Map();
  for (const r of visits) {
    if (!inDates(r, lo, hi) || blank(r.campaign) || channels.isTest({ source: r.source, medium: r.medium, campaign: r.campaign })) continue;
    sessions.set(norm(r.campaign), (sessions.get(norm(r.campaign)) || 0) + (Number(r.sessions) || 0));
  }
  // What the ads of each campaign put in utm_campaign, and which campaigns the platform optimizes for its own lead forms
  // (Meta's "Leads" objective with "Offsite conversions" is a website conversion, not a lead form).
  const links = adLinks({ snapshots }).rows;
  const leadCampaigns = new Set();
  for (const p of ['meta', 'linkedin_ads', 'reddit_ads', 'tiktok_ads']) {
    for (const c of rowsOf(latestSnapshot(snapshots, p, 'campaign_register'))) {
      if (c && c.campaign && /lead.?gen|quality lead|instant form|lead form/i.test(`${str(c.optimization)} ${str(c.objective)}`)) leadCampaigns.add(`${p}|${norm(c.campaign)}`);
    }
  }
  const visitsText = (n) => (n === 1 ? '1 visit' : `${n} visits`);
  const rows = [...clicks.values()].filter((e) => e.clicks > 0).map((e) => {
    const s = sessions.get(norm(e.campaign)) || 0;
    const ratio = Math.round((s / e.clicks) * 1000) / 1000;
    const pct = `${Math.round(ratio * 100)}%`;
    const row = { platform: e.platform, section: channels.campaignKey(e.campaign), campaign: e.campaign, clicks: Math.round(e.clicks), sessions: Math.round(s), ratio };
    if (!visits.length) return { ...row, sessions: null, ratio: null, level: 'info', text: `${row.clicks} clicks; the GA4 visits are not stored yet, so they cannot be compared.` };
    if (!(e.clicks >= 30 && ratio < 0.25)) {
      return { ...row, level: 'info', text: `${row.clicks} clicks and ${visitsText(row.sessions)} with this campaign name in GA4 (${pct}).` };
    }
    const tags = [...new Set(links.filter((l) => l.platform === e.platform && norm(l.campaign) === norm(e.campaign) && l.utm.campaign && norm(l.utm.campaign) !== norm(e.campaign)).map((l) => l.utm.campaign))];
    const lead = leadCampaigns.has(`${e.platform}|${norm(e.campaign)}`);
    const parts = [row.sessions ? `${row.clicks} clicks but only ${visitsText(row.sessions)} with this campaign name in GA4 (${pct}).` : `${row.clicks} clicks but no visit with this campaign name in GA4.`];
    if (tags.length) parts.push(`Its ads tag their visits as ${tags.join(', ')}, so they are counted there.`);
    parts.push(lead
      ? `It is a lead-form campaign: people fill the form inside ${NAME[e.platform]} and lead-form ads send no visits.`
      : 'Lead-form ads send no visits; otherwise check the link\'s tags and that the page loads before people leave.');
    return { ...row, level: 'warning', text: parts.join(' ') };
  });
  rows.sort((a, b) => LEVELS[a.level] - LEVELS[b.level] || b.clicks - a.clicks);
  return { from: lo, to: hi, rows };
}

// ---------- Pages to scan: the live ads' landings, then the GA4 entry pages with most visits in the last 7 days of data.
function pagesToScan({ snapshots = [], limit = 25 } = {}) {
  const out = [], seen = new Set();
  const add = (u) => {
    const url = parseUrl(u);
    if (!url || !SCAN_HOSTS.has(url.hostname.toLowerCase())) return;
    const path = url.pathname.length > 1 ? url.pathname.replace(/\/+$/, '') : '/';
    const page = `https://${url.hostname.toLowerCase()}${path}`;
    if (seen.has(page.toLowerCase())) return;
    seen.add(page.toLowerCase());
    out.push(page);
  };
  for (const r of adLinks({ snapshots }).rows) if (r.live && r.landing) add(`https://${r.landing}`);
  const visits = ga4Visits(snapshots);
  const last = visits.map((r) => r.date).sort().pop();
  if (last) {
    const since = addDays(last, -6), pages = new Map();
    for (const r of visits) {
      const page = pathOf(r.landing_page);
      if (r.date < since || !page.startsWith('/') || /^\/(qa|test|prueba)[-_]/i.test(page)) continue;
      pages.set(page, (pages.get(page) || 0) + (Number(r.sessions) || 0));
    }
    for (const [page] of [...pages].sort((a, b) => b[1] - a[1])) add(`https://${GA4_HOST}${page}`);
  }
  return out.slice(0, Math.max(0, Number(limit) || 0));
}

// ---------- Page scan
// Each tag: what shows it is installed, and where its id is. The text is unescaped first, so the code of a GTM custom
// HTML tag ("\x3cscript\x3e…rdt(\"init\",\"a2_…\")") reads like the page's own.
const TAGS = {
  gtm: { found: [/googletagmanager\.com\/(gtm\.js|ns\.html)/i, /\bGTM-[A-Z0-9]{4,10}\b/], ids: [/\b(GTM-[A-Z0-9]{4,10})\b/g] },
  ga4: { found: [/\bG-[A-Z0-9]{6,12}\b/], ids: [/\b(G-[A-Z0-9]{6,12})\b/g] },
  google_ads: { found: [/\bAW-\d{6,12}\b/, /googleadservices\.com\/pagead\/conversion/i],
    ids: [/\b(AW-\d{6,12})\b/g, /"vtp_conversionId"\s*:\s*"(\d{6,12})"/g], idPrefix: { 1: 'AW-' } },
  meta_pixel: { found: [/connect\.facebook\.net\/[^"'\s]*fbevents\.js/i, /fbq\(\s*["']init["']/, /facebook\.com\/tr\?id=\d/i],
    ids: [/fbq\(\s*["']init["']\s*,\s*["'](\d{6,20})["']/g, /facebook\.com\/tr\?id=(\d{6,20})/gi, /"vtp_pixelIds?"\s*:\s*"(\d{6,20})"/g] },
  reddit_pixel: { found: [/redditstatic\.com\/ads\/pixel\.js/i, /rdt\(\s*["']init["']/, /alb\.reddit\.com\/rp\.gif/i],
    ids: [/rdt\(\s*["']init["']\s*,\s*["']([a-z0-9_]{4,40})["']/gi] },
  linkedin_insight: { found: [/snap\.licdn\.com\/li\.lms-analytics\/insight(\.min)?\.js/i, /_linkedin_partner_id/, /px\.ads\.linkedin\.com\/collect/i],
    ids: [/_linkedin_partner_id\s*=\s*["']?(\d{4,12})/g, /px\.ads\.linkedin\.com\/collect\/?\?pid=(\d{4,12})/gi] },
  posthog: { found: [/posthog\.init\s*\(/, /[a-z0-9-]+\.i\.posthog\.com/i, /\b(app|us|eu)\.posthog\.com/i, /\bphc_[A-Za-z0-9]{20,}/],
    ids: [/\b(phc_[A-Za-z0-9]{20,64})\b/g], shorten: 12 },
  clarity: { found: [/clarity\.ms\/tag\//i, /["']clarity["']\s*,\s*["']script["']/],
    ids: [/clarity\.ms\/tag\/([a-z0-9]{6,14})/gi, /["']clarity["']\s*,\s*["']script["']\s*,\s*["']([a-z0-9]{6,14})["']/gi] },
  hubspot: { found: [/js(-[a-z0-9]+)?\.hs-scripts\.com\/\d+\.js/i, /js(-[a-z0-9]+)?\.hs-analytics\.net\/analytics\//i, /\/hs\/scriptloader\/\d+\.js/i, /\b_hsq\b/],
    ids: [/hs-scripts\.com\/(\d{4,12})\.js/gi, /hs-analytics\.net\/analytics\/\d+\/(\d{4,12})\.js/gi, /\/hs\/scriptloader\/(\d{4,12})\.js/gi] },
};
const TAG_NAMES = Object.keys(TAGS);
// The hosts a GTM template may load (its inject_script permission): how a community template (__cvt_…) is recognised.
const VENDOR_HOSTS = { meta_pixel: /connect\.facebook\.net/i, reddit_pixel: /redditstatic\.com/i, linkedin_insight: /snap\.licdn\.com|px\.ads\.linkedin\.com/i,
  posthog: /posthog\.com/i, clarity: /clarity\.ms/i, hubspot: /hs-scripts\.com|hs-analytics\.net/i };
// The calls a GTM custom HTML tag makes to a pixel already loaded (fbq("track","Lead"), rdt("track","SignUp")): the
// conversion tags of each pixel. Read only inside GTM tags, where such a call can only be that pixel's.
const GTM_CALLS = { meta_pixel: /\bfbq\(/, reddit_pixel: /\brdt\(/, linkedin_insight: /\blintrk\(/, posthog: /\bposthog\.(capture|init)\(/, clarity: /\bclarity\(/, hubspot: /\b_hsq\.push\(/ };
const unescapeText = (s) => String(s || '')
  .replace(/\\x([0-9a-f]{2})/gi, (m, h) => String.fromCharCode(parseInt(h, 16)))
  .replace(/\\u([0-9a-f]{4})/gi, (m, h) => String.fromCharCode(parseInt(h, 16)))
  .replace(/\\(["'/])/g, '$1');
function detect(text, names = TAG_NAMES) {
  const t = unescapeText(text), out = {};
  for (const name of names) {
    const def = TAGS[name];
    if (!def.found.some((re) => re.test(t))) { out[name] = { found: false, ids: [] }; continue; }
    const ids = new Set();
    def.ids.forEach((re, i) => {
      for (const m of t.matchAll(re)) {
        let id = `${(def.idPrefix && def.idPrefix[i]) || ''}${m[1]}`;
        if (def.shorten && id.length > def.shorten) id = `${id.slice(0, def.shorten)}…`;
        ids.add(id);
      }
    });
    out[name] = { found: true, ids: [...ids].slice(0, 10) };
  }
  return out;
}

// The container's own description (gtm.js "var data = {resource: {macros, tags, predicates, rules}, permissions…}"),
// read as JSON text and never run. null when the layout is not the expected one.
function gtmData(text) {
  const at = String(text || '').indexOf('var data');
  const start = at < 0 ? -1 : text.indexOf('{', at);
  if (start < 0) return null;
  let depth = 0, inStr = false, esc = false;
  for (let k = start; k < text.length; k++) {
    const c = text[k];
    if (inStr) { if (esc) esc = false; else if (c === '\\') esc = true; else if (c === '"') inStr = false; continue; }
    if (c === '"') inStr = true;
    else if (c === '{') depth += 1;
    else if (c === '}' && --depth === 0) {
      try { const d = JSON.parse(text.slice(start, k + 1)); return d && d.resource && Array.isArray(d.resource.tags) ? d : null; } catch (e) { return null; }
    }
  }
  return null;
}
const OPS = { _eq: 'is', _re: 'matches', _cn: 'contains', _sw: 'starts with', _ew: 'ends with', _css: 'matches CSS', _lt: '<', _le: '<=', _gt: '>', _ge: '>=' };
const GTM_EVENTS = { 'gtm.js': 'page view (gtm.js)', 'gtm.dom': 'page ready (gtm.dom)', 'gtm.load': 'page fully loaded (gtm.load)', 'gtm.init': 'container start (gtm.init)', 'gtm.init_consent': 'consent start (gtm.init_consent)' };
function macroLabel(m) {
  if (!m) return 'a variable';
  if (m.function === '__e') return 'event';
  if (m.function === '__u') return `page ${str(m.vtp_component || 'URL').toLowerCase()}`;
  if (m.function === '__v') return `dataLayer ${m.vtp_name}`;
  if (m.function === '__c') return `"${m.vtp_value}"`;
  return str(m.function).replace(/^__/, '');
}
function predicateText(p, macros) {
  const m = Array.isArray(p.arg0) && p.arg0[0] === 'macro' ? macros[p.arg0[1]] : null;
  const value = typeof p.arg1 === 'string' ? p.arg1 : JSON.stringify(p.arg1);
  if (m && m.function === '__e' && p.function === '_eq' && !p.negate) return GTM_EVENTS[value] || `event ${value}`;
  return `${macroLabel(m)} ${p.negate ? 'not ' : ''}${OPS[p.function] || str(p.function).replace(/^_/, '')} ${value}`;
}
// Per tag type found in the container: what fires it (its triggers, in words), the consent it waits for and its ids.
function gtmTags(data) {
  const { macros = [], tags = [], predicates = [], rules = [] } = data.resource;
  const firesOn = tags.map(() => []);
  for (const rule of rules) {
    const part = (kind) => (rule.find((x) => Array.isArray(x) && x[0] === kind) || []).slice(1);
    const when = part('if').map((i) => predicates[i] && predicateText(predicates[i], macros)).filter(Boolean).join(' and ');
    const unless = part('unless').map((i) => predicates[i] && predicateText(predicates[i], macros)).filter(Boolean);
    for (const i of part('add')) if (firesOn[i]) firesOn[i].push(`${when || 'always'}${unless.length ? ` unless ${unless.join(' or ')}` : ''}`);
  }
  const out = {};
  tags.forEach((tag, i) => {
    const fn = str(tag.function), json = unescapeText(JSON.stringify(tag));
    const names = new Set();
    if (/^__(googtag|rep)$/.test(fn)) {
      const id = str(tag.vtp_tagId || tag.vtp_containerId);
      if (/^G-/.test(id)) names.add('ga4');
      if (/^AW-/.test(id)) names.add('google_ads');
    }
    if (/^__(gaawe|gaawc)$/.test(fn)) names.add('ga4');
    if (/^__(awct|sp|gclidw|ccd_ads_first|ccd_ads_last|dest_aw|awcc|awud)$/.test(fn)) names.add('google_ads');
    if (fn === '__bzi') names.add('linkedin_insight');
    const code = /^__cvt_/.test(fn) ? `${json} ${unescapeText(JSON.stringify((data.permissions || {})[fn] || {}))}` : json;
    for (const name of TAG_NAMES) {
      if (name === 'gtm' || names.has(name)) continue;
      if (TAGS[name].found.some((re) => re.test(code)) || (/^__(cvt_|html$)/.test(fn) && VENDOR_HOSTS[name] && VENDOR_HOSTS[name].test(code))
        || (fn === '__html' && GTM_CALLS[name] && GTM_CALLS[name].test(code))) names.add(name);
    }
    if (!names.size) return;
    // Ids: in the tag's code, in its own *Id settings, and in the constants it reads (Meta's pixel id in a {{Constant}}).
    const consts = (json.match(/\["macro",\s*(\d+)\]/g) || []).map((x) => macros[Number(x.replace(/\D+/g, ' ').trim())]).filter((m) => m && m.function === '__c').map((m) => str(m.vtp_value));
    const own = Object.entries(tag).filter(([k, v]) => /^vtp_[a-z]*(id|ids)$/i.test(k) && typeof v === 'string').map(([, v]) => v);
    const found = detect(code);
    for (const name of names) {
      const e = out[name] || (out[name] = { tag: name, ids: new Set(), fires_on: new Set(), consent: new Set() });
      for (const id of found[name] ? found[name].ids : []) e.ids.add(id);
      if (name === 'meta_pixel') for (const v of consts) if (/^\d{10,20}$/.test(v)) e.ids.add(v);
      if (name === 'linkedin_insight' && fn === '__bzi' && tag.vtp_id) e.ids.add(str(tag.vtp_id));
      if (/^__cvt_/.test(fn) || name === 'ga4' || name === 'google_ads') for (const v of own) if (name !== 'ga4' || /^G-/.test(v)) if (name !== 'google_ads' || /^AW-/.test(v)) e.ids.add(v);
      for (const f of firesOn[i]) e.fires_on.add(f);
      if (!firesOn[i].length) e.fires_on.add('only when another tag runs it');
      for (const c of Array.isArray(tag.consent) ? tag.consent.slice(1) : []) e.consent.add(str(c));
    }
  });
  return Object.values(out).map((e) => ({ tag: e.tag, ids: [...e.ids].slice(0, 10), fires_on: [...e.fires_on].slice(0, 8), consent: [...e.consent] }));
}
// What the page's HTML says about consent: Google consent mode defaults and whether GTM waits for HubSpot's cookie banner.
function pageConsent(html) {
  const t = unescapeText(html);
  const def = /gtag\(\s*["']consent["']\s*,\s*["']default["']\s*,\s*\{([^}]*)\}/.exec(t);
  const denied = def ? [...def[1].matchAll(/["']?([a-z_]+)["']?\s*:\s*["']denied["']/g)].map((m) => m[1]) : [];
  return { default_denied: denied, gtm_waits_for_cookie_consent: /addPrivacyConsentListener[\s\S]{0,600}?(hsLoadGtm|gtm\.js)/.test(t) };
}

async function pool(items, size, fn) {
  const out = new Array(items.length);
  let next = 0;
  const worker = async () => { while (next < items.length) { const i = next++; out[i] = await fn(items[i], i); } };
  await Promise.all(Array.from({ length: Math.min(size, items.length) }, worker));
  return out;
}
async function getText(fetchText, url) {
  try {
    const r = (await fetchText(url)) || {};
    const status = Number(r.status) || 0, text = typeof r.text === 'string' ? r.text : '';
    const ok = status >= 200 && status < 400 && !!text;
    // fetchText may also give the URL it ended on after redirects (r.url): a redirect can drop the UTM tags.
    const final = str(r.url);
    return { ok, status, text, final_url: final && final.replace(/\/$/, '') !== url.replace(/\/$/, '') ? final : null,
      error: ok ? null : status >= 200 && status < 400 ? 'Empty answer' : `HTTP ${status || 'error'}` };
  } catch (e) {
    return { ok: false, status: 0, text: '', error: String((e && e.message) || e).slice(0, 200) };
  }
}
const SCAN_NOTE = 'A static check of the HTML each page serves and of the Google Tag Manager containers it loads: found means the tag\'s code is installed there, not that it fires. For a tag in GTM, fires_on and consent say what has to happen first (a GTM trigger, the visitor accepting cookies); ad blockers can still stop it, and a tag loaded by another script file is not seen.';

// pages: URLs (only Think4Ever pages are fetched). fetchText: async (url) => { status, text, url? }; its timeout is the
// caller's. At most 4 requests at a time.
async function pageScan({ pages = [], fetchText, now } = {}) {
  if (typeof fetchText !== 'function') throw new Error('pageScan needs fetchText(url)');
  const t = typeof now === 'function' ? now() : now;
  const checked_at = new Date(t == null ? Date.now() : t).toISOString();
  const list = [...new Set((pages || []).map(str).filter(Boolean))];
  const fetched = await pool(list, 4, async (page) => {
    const url = parseUrl(page);
    if (!url || !/^https?:$/.test(url.protocol) || !OUR_HOST.test(url.hostname)) return { url: page, ok: false, status: 0, error: 'Not a Think4Ever page: not scanned', text: '' };
    const r = await getText(fetchText, url.href);
    return { url: page, ...r };
  });
  const found = fetched.map((p) => (p.ok ? detect(p.text) : null));
  const containerIds = [...new Set(found.flatMap((f) => (f ? f.gtm.ids : [])))].filter((id) => /^GTM-[A-Z0-9]{4,10}$/.test(id));
  const containers = await pool(containerIds, 4, async (id) => {
    const r = await getText(fetchText, `https://www.googletagmanager.com/gtm.js?id=${encodeURIComponent(id)}`);
    const data = r.ok ? gtmData(r.text) : null;
    let tags = [];
    if (data) tags = gtmTags(data);
    else if (r.ok) {
      const d = detect(r.text, TAG_NAMES.filter((n) => n !== 'gtm'));
      tags = Object.keys(d).filter((n) => d[n].found).map((n) => ({ tag: n, ids: d[n].ids, fires_on: [], consent: [] }));
    }
    return { id, ok: r.ok, status: r.status, error: r.error, read: data ? 'tags and triggers' : r.ok ? 'text only' : null, tags_found: tags.map((x) => x.tag), tags };
  });
  const byId = new Map(containers.map((c) => [c.id, c]));
  const out = fetched.map((p, i) => {
    const html = found[i];
    const tags = {};
    for (const name of TAG_NAMES) {
      if (html && html[name].found) { tags[name] = { found: true, where: 'html', ids: html[name].ids }; continue; }
      const inGtm = name === 'gtm' || !html ? [] : html.gtm.ids.map((id) => byId.get(id)).filter((c) => c && c.ok).flatMap((c) => c.tags.filter((x) => x.tag === name));
      tags[name] = inGtm.length
        ? { found: true, where: 'gtm', ids: [...new Set(inGtm.flatMap((x) => x.ids))].slice(0, 10), fires_on: [...new Set(inGtm.flatMap((x) => x.fires_on))], consent: [...new Set(inGtm.flatMap((x) => x.consent))] }
        : { found: false, where: null, ids: [] };
    }
    return { url: p.url, ok: p.ok, status: p.status, error: p.error, ...(p.final_url ? { final_url: p.final_url } : {}), ...(p.ok ? { consent: pageConsent(p.text) } : {}), tags };
  });
  return { checked_at, note: SCAN_NOTE, pages: out, containers };
}

module.exports = { adLinks, arrivedTags, clicksVsVisits, pagesToScan, pageScan, detect, isRaw, PLATFORMS };
