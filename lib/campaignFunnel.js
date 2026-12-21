'use strict';
// Consolidated campaign funnel for the Executive view:
//   1 ad + page impressions → 2 outbound clicks → 3 landing sessions → 4 form submissions
//   → 5 accounts created → 6 logins (PostHog signed_in) → 7 projects created.
// The Overview draws the same 7 steps in the browser (public/js/views/overview.js) with the
// same definitions; see docs/executive-campaign-funnel.md.
// Reads only stored rows (gd_items). Rules that keep the attribution honest:
// - Impressions are added as reported by each platform; they are never deduplicated as people.
// - Clicks are outbound clicks that can create a landing visit.
// - Click → session conversion uses one date window and only campaigns whose ad campaign
//   name equals the utm_campaign recorded by GA4, or that a person linked to it on the Campaign links page
//   (lib/campaignLinks.js, 2026-12-16).
// - HubSpot ↔ PostHog are linked by an HMAC of the email (the email is never stored).
// - A network that has not reported is shown as pending and the total is Under review.

const clickSplit = require('../public/js/clickSplit');
const campaignLinks = require('./campaignLinks');

const DAY = /^\d{4}-\d{2}-\d{2}$/;
const NOT_SET = '(not set)';
const num = (v) => (Number.isFinite(Number(v)) ? Number(v) : 0);
const ratio = (a, b) => (a != null && b != null && b > 0 ? a / b : null);
const norm = (s) => String(s == null ? '' : s).trim().toLowerCase();
const review = (reason) => (reason ? { label: 'Under review', reason } : null);
const col = (t, k, kind) => (kind ? { t, k, kind } : { t, k });

function addDays(iso, n) {
  const d = new Date(`${iso}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}
function dayCount(from, to) {
  return Math.round((Date.parse(`${to}T12:00:00Z`) - Date.parse(`${from}T12:00:00Z`)) / 864e5) + 1;
}
function monthLastDay(iso) {
  const [y, m] = iso.split('-').map(Number);
  return new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10);
}

const NOTES = [
  'Impressions are added as each platform reports them. They are not people and are not deduplicated across platforms; unique reach would need a shared identity source.',
  'Video plays are not counted as impressions.',
  'Clicks are outbound clicks that can create a landing visit: Meta outbound clicks, Google Ads clicks and LinkedIn Ads landing page clicks. Meta all-clicks, Meta link clicks and LinkedIn Ads all-clicks are not used.',
  'Click-to-session conversion uses the same date window and only campaigns whose ad campaign name equals the utm_campaign recorded by GA4, or that a person linked to that utm_campaign on the Campaign links page.',
  'Clicks that open the page: Meta outbound clicks and Google Ads image-ad clicks. Clicks that never request the page (Meta clicks that stay on Instagram or Facebook, Gmail video ad clicks) are shown apart and are not a loss. Lost after the click = clicks that open the page minus the landing sessions with the network UTM.',
  'HubSpot forms and PostHog accounts are linked by an HMAC of the email. The email is not stored in the dashboard.',
  'Accounts created = first account_created or $identify per External person, all hosts; internal accounts excluded. It is the same number as the Overview.',
  'Logins counts PostHog signed_in events (entries to the platform). They are events, not people: returning accounts are included and internal accounts are not separated, so Logins ÷ accounts can exceed 100%.',
  'Projects created counts PostHog project_created events. Day-0 and 14-day builder figures need the identity cohort.',
  'Projects created is compared with accounts created, not with logins. Logins is shown for reference and is not part of the weakest step.',
  'Weakest step = the lowest % versus the previous stage among stages with data.',
];

// Groups rows by a label (case-insensitive) and adds the given numeric fields.
function groupBy(list, keyFn, fields) {
  const out = new Map();
  for (const item of list) {
    const label = String(keyFn(item) || '').trim() || NOT_SET;
    const key = norm(label);
    const row = out.get(key) || { name: label, ...Object.fromEntries(Object.keys(fields).map((f) => [f, 0])) };
    for (const [f, fn] of Object.entries(fields)) row[f] += fn(item);
    out.set(key, row);
  }
  return out;
}
const sortedRows = (map, field, limit = 50) => [...map.values()].sort((a, b) => b[field] - a[field]).slice(0, limit);

// Month-to-date progress and pace (#113): green ≥100%, yellow 90–<100%, red <90% of the
// target prorated to the days elapsed in the month.
function targetProgress(key, target, value, elapsedShare, basis) {
  const t = Number(target);
  if (!key || target == null || !Number.isFinite(t) || t <= 0) return null;
  if (value == null) return { key, value: t, progress: null, paceRatio: null, status: null, basis };
  const expected = elapsedShare > 0 ? t * elapsedShare : null;
  const paceRatio = expected ? value / expected : null;
  const status = paceRatio == null ? null : paceRatio >= 1 ? 'green' : paceRatio >= 0.9 ? 'yellow' : 'red';
  return { key, value: t, progress: value / t, paceRatio, status, basis };
}

function buildCampaignFunnel(input = {}) {
  const { metricRows = [], eventRows = [], snapshots = [], sources = [], from, to, monthTarget = {} } = input;
  if (!DAY.test(from || '') || !DAY.test(to || '') || to < from) {
    return { status: 'pending', reason: 'No complete day in this period yet.', from: from || null, to: to || null, stages: [], notes: NOTES };
  }
  const monthStart = `${to.slice(0, 7)}-01`;
  const monthEnd = DAY.test(input.monthEnd || '') ? input.monthEnd : monthLastDay(to);
  const elapsedShare = Math.min(1, dayCount(monthStart, to) / dayCount(monthStart, monthEnd));
  const inWindow = (d) => DAY.test(d || '') && d >= from && d <= to;

  const latest = (source, key) => snapshots
    .filter((s) => s.source === source && s.key === key)
    .sort((a, b) => String(b.pulled_at || b._at || '').localeCompare(String(a.pulled_at || a._at || '')))[0] || null;
  const coverage = (source, key) => { const s = latest(source, key); return (s && (s.rows || [])[0]) || null; };
  const chunkRows = (source, key) => {
    const head = latest(source, key);
    if (!head) return [];
    const prefix = `${key}_`;
    const index = (s) => Number(String(s.key).slice(prefix.length));
    return snapshots
      .filter((s) => s.source === source && String(s.key || '').startsWith(prefix) && /^\d+$/.test(String(s.key).slice(prefix.length)) && s.from === head.from && s.to === head.to)
      .sort((a, b) => index(a) - index(b))
      .flatMap((s) => s.rows || []);
  };
  const rows = (source, metric, filter) => metricRows.filter((r) => r.source === source && r.metric === metric && inWindow(r.date) && (!filter || filter(r)));
  const sum = (list) => list.reduce((total, r) => total + num(r.value), 0);
  const covered = (source) => {
    const s = sources.find((x) => x._k === source);
    const m = s && /^(\d{4}-\d{2}-\d{2}) to (\d{4}-\d{2}-\d{2})$/.exec(String(s.window || ''));
    if (m && m[1] <= from && m[2] >= to) return true;
    return metricRows.some((r) => r.source === source) || eventRows.some((e) => e.source === source);
  };
  // An ad network or page counts as reported only with at least one row inside the window. A window that
  // only holds days the platform has not reported yet (for example today) is Pending, never 0.
  const reportedIn = (source) => covered(source) && metricRows.some((r) => r.source === source && inWindow(r.date));

  const notYet = (name) => `${name}: Pending · daily sync limit reached`;
  const campaignMap = (source, metric) => {
    const out = new Map();
    for (const r of rows(source, metric)) {
      const k = r.dim_value || 'Campaign';
      out.set(k, (out.get(k) || 0) + num(r.value));
    }
    return out;
  };

  // ---------- networks
  const outboundCov = coverage('meta', 'outbound_coverage');
  const outboundReady = !!(outboundCov && outboundCov.available === true);
  const paid = [];
  if (reportedIn('meta')) {
    paid.push({
      key: 'meta', name: 'Meta Ads', status: 'loaded',
      impressions: sum(rows('meta', 'ad_impressions')), spend: sum(rows('meta', 'ad_spend')),
      clicks: outboundReady ? sum(rows('meta', 'ad_outbound_clicks')) : null, clickBasis: 'Outbound clicks',
      clickReason: outboundReady ? null : 'Meta outbound clicks are not synced yet.',
      campaigns: { impressions: campaignMap('meta', 'ad_impressions'), spend: campaignMap('meta', 'ad_spend'), clicks: outboundReady ? campaignMap('meta', 'ad_outbound_clicks') : new Map() },
    });
  } else paid.push({ key: 'meta', name: 'Meta Ads', status: 'pending', reason: notYet('Meta Ads', 'meta') });
  if (reportedIn('google_ads')) {
    paid.push({
      key: 'google_ads', name: 'Google Ads', status: 'loaded',
      impressions: sum(rows('google_ads', 'ad_impressions')), spend: sum(rows('google_ads', 'ad_spend')),
      clicks: sum(rows('google_ads', 'ad_clicks')), clickBasis: 'Clicks to the ad final URL', clickReason: null,
      campaigns: { impressions: campaignMap('google_ads', 'ad_impressions'), spend: campaignMap('google_ads', 'ad_spend'), clicks: campaignMap('google_ads', 'ad_clicks') },
    });
  } else paid.push({ key: 'google_ads', name: 'Google Ads', status: 'pending', reason: notYet('Google Ads', 'google_ads') });
  // LinkedIn Ads (Advertising API or CSV, source linkedin_ads). Optional: without its connector it is left out and is never
  // a pending paid network. Connected with no rows in a window its sync covers means no campaigns ran (0), not Pending.
  // ad_clicks are landing page clicks, the same sense as Meta outbound clicks. LinkedIn organic stays below.
  const linkedinAds = sources.find((x) => x._k === 'linkedin_ads');
  if (linkedinAds && linkedinAds.state === 'connected') {
    const span = /^(\d{4}-\d{2}-\d{2}) to (\d{4}-\d{2}-\d{2})$/.exec(String(linkedinAds.window || ''));
    if (reportedIn('linkedin_ads') || (span && span[1] <= from && span[2] >= to)) {
      paid.push({
        key: 'linkedin_ads', name: 'LinkedIn Ads', status: 'loaded',
        impressions: sum(rows('linkedin_ads', 'ad_impressions')), spend: sum(rows('linkedin_ads', 'ad_spend')),
        clicks: sum(rows('linkedin_ads', 'ad_clicks')), clickBasis: 'Landing page clicks', clickReason: null,
        campaigns: { impressions: campaignMap('linkedin_ads', 'ad_impressions'), spend: campaignMap('linkedin_ads', 'ad_spend'), clicks: campaignMap('linkedin_ads', 'ad_clicks') },
      });
    } else paid.push({ key: 'linkedin_ads', name: 'LinkedIn Ads', status: 'pending', reason: notYet('LinkedIn Ads', 'linkedin_ads') });
  }

  const organicCov = coverage('meta', 'organic_coverage') || {};
  const organic = [];
  for (const [platform, label] of [['Facebook', 'Facebook page'], ['Instagram', 'Instagram account']]) {
    const c = organicCov[platform.toLowerCase()] || {};
    organic.push(c.available === true
      ? { key: platform.toLowerCase(), name: label, status: 'loaded', impressions: sum(rows('meta', 'organic_views', (r) => r.dim_value === platform)) }
      : { key: platform.toLowerCase(), name: label, status: 'pending', reason: c.reason || 'Organic page views are not synced yet.' });
  }
  organic.push(reportedIn('linkedin')
    ? { key: 'linkedin_page', name: 'LinkedIn page', status: 'loaded', impressions: sum(rows('linkedin', 'post_impressions')) }
    : { key: 'linkedin_page', name: 'LinkedIn page', status: 'pending', reason: notYet('LinkedIn page analytics', 'linkedin') });

  const paidLoaded = paid.filter((n) => n.status === 'loaded');
  const organicLoaded = organic.filter((n) => n.status === 'loaded');
  const knownSpend = paidLoaded.length ? paidLoaded.reduce((s, n) => s + n.spend, 0) : null;
  const spendPending = paid.filter((n) => n.status !== 'loaded').map((n) => n.name);
  const spendNote = spendPending.length ? `Known spend only: ${spendPending.join(', ')} not reported.` : null;
  const cost = (volume, label, basis, spend, partialReason) => {
    if (spend == null) return { value: null, label, basis, reason: 'No paid spend reported for this period.' };
    if (volume == null || !(volume > 0)) return { value: null, label, basis, reason: 'No results yet.' };
    return { value: spend / volume, label, basis, partial: !!partialReason, reason: partialReason || null };
  };
  const stages = [];

  // ---------- 1. impressions
  const paidImpressions = paidLoaded.length ? paidLoaded.reduce((s, n) => s + n.impressions, 0) : null;
  const organicImpressions = organicLoaded.length ? organicLoaded.reduce((s, n) => s + n.impressions, 0) : null;
  const impressionsValue = paidImpressions == null && organicImpressions == null ? null : (paidImpressions || 0) + (organicImpressions || 0);
  const impressionsPending = [...paid, ...organic].filter((n) => n.status !== 'loaded').map((n) => n.name);
  const campaignRows = [];
  for (const n of paidLoaded) {
    const names = new Set([...n.campaigns.impressions.keys(), ...n.campaigns.spend.keys(), ...n.campaigns.clicks.keys()]);
    for (const c of names) {
      campaignRows.push({
        network: n.name, campaign: c, impressions: n.campaigns.impressions.get(c) || 0,
        clicks: n.clicks == null ? null : n.campaigns.clicks.get(c) || 0, spend: n.campaigns.spend.get(c) || 0,
      });
    }
  }
  campaignRows.sort((a, b) => b.impressions - a.impressions);
  const networkRow = (group) => (n) => ({ group, network: n.name, status: n.status, value: n.status === 'loaded' ? n.impressions : null, note: n.reason || '' });
  stages.push({
    id: 'impressions', name: 'Ad and page impressions', source: 'Meta · Google Ads · LinkedIn (reported impressions)',
    status: impressionsValue == null ? 'pending' : 'loaded',
    reason: impressionsValue == null ? 'No network has reported impressions for this period.' : null,
    value: impressionsValue, split: { paid: paidImpressions, organic: organicImpressions },
    underReview: review(impressionsPending.length ? `Not reported yet: ${impressionsPending.join(', ')}. The total includes only reported networks.` : null),
    conversion: null,
    target: targetProgress('total_impressions', monthTarget.total_impressions, paidImpressions, elapsedShare, 'Paid impressions vs monthly target'),
    cost: cost(paidImpressions == null ? null : paidImpressions / 1000, 'CPM (paid)', 'Known paid spend ÷ paid impressions × 1,000', knownSpend, spendNote),
    extras: [
      { label: 'Paid impressions', value: paidImpressions, kind: 'count' },
      { label: 'Organic page impressions', value: organicImpressions, kind: 'count' },
    ],
    breakdowns: [
      { title: 'By network and platform', columns: [col('Type', 'group'), col('Network / platform', 'network'), col('Status', 'status', 'status'), col('Impressions', 'value', 'count'), col('Note', 'note')], rows: [...paid.map(networkRow('Paid')), ...organic.map(networkRow('Organic'))] },
      { title: 'By campaign (paid)', columns: [col('Network', 'network'), col('Campaign', 'campaign'), col('Impressions', 'impressions', 'count'), col('Outbound clicks', 'clicks', 'count'), col('Spend', 'spend', 'money')], rows: campaignRows.slice(0, 50), empty: 'No paid campaigns in this period.' },
    ],
    definition: 'Total = paid + organic impressions as reported by each platform. Not unique people.',
  });

  // ---------- 2. outbound clicks
  const clickNets = paidLoaded.filter((n) => n.clicks != null);
  const clicksValue = clickNets.length ? clickNets.reduce((s, n) => s + n.clicks, 0) : null;
  const clickNetImpressions = clickNets.length ? clickNets.reduce((s, n) => s + n.impressions, 0) : null;
  const clickNetSpend = clickNets.length ? clickNets.reduce((s, n) => s + n.spend, 0) : null;
  const clickPending = paid.filter((n) => n.status !== 'loaded' || n.clicks == null).map((n) => n.name);
  stages.push({
    id: 'clicks', name: 'Clicks to the landing', source: ['Meta outbound clicks', 'Google Ads clicks', ...(paid.some((n) => n.key === 'linkedin_ads') ? ['LinkedIn Ads landing page clicks'] : [])].join(' · '),
    status: clicksValue == null ? 'pending' : 'loaded',
    reason: clicksValue == null ? 'No network has reported outbound clicks for this period.' : null,
    value: clicksValue,
    underReview: review(clickPending.length ? `Not reported yet: ${clickPending.join(', ')}. The total includes only reported networks.` : null),
    conversion: { value: ratio(clicksValue, clickNetImpressions), basis: 'Outbound clicks ÷ paid impressions of the same networks' },
    target: targetProgress('clicks', monthTarget.clicks, clicksValue, elapsedShare, 'Clicks vs monthly target'),
    cost: cost(clicksValue, 'Cost per outbound click', 'Spend of the same networks ÷ their clicks', clickNetSpend, spendNote),
    extras: [],
    breakdowns: [
      { title: 'By network', columns: [col('Network', 'network'), col('Status', 'status', 'status'), col('Counted as', 'basis'), col('Clicks', 'clicks', 'count'), col('Note', 'note')], rows: paid.map((n) => ({ network: n.name, status: n.status === 'loaded' && n.clicks != null ? 'loaded' : 'pending', basis: n.clickBasis || '', clicks: n.clicks == null ? null : n.clicks, note: n.reason || n.clickReason || '' })) },
      { title: 'By campaign', columns: [col('Network', 'network'), col('Campaign', 'campaign'), col('Clicks', 'clicks', 'count'), col('Spend', 'spend', 'money')], rows: campaignRows.filter((r) => r.clicks != null).sort((a, b) => b.clicks - a.clicks).slice(0, 50), empty: 'No campaign reported outbound clicks.' },
    ],
    definition: 'Only clicks that leave the ad toward a destination that can create a landing visit.',
  });

  // ---------- 3. landing sessions
  const landingCov = coverage('ga4', 'executive_landing');
  const landingReady = !!(landingCov && landingCov.available === true);
  const sessionsValue = landingReady ? sum(rows('ga4', 'ga_exec_geo_sessions')) : null;
  const utmCov = coverage('ga4', 'executive_landing_utm');
  const utmReady = !!(utmCov && utmCov.available === true);
  const utmRows = utmReady ? chunkRows('ga4', 'executive_landing_utm').filter((r) => inWindow(r.date)) : [];
  const sessionsOf = (r) => num(r.sessions);
  const bySource = groupBy(utmRows, (r) => r.source, { sessions: sessionsOf });
  const byContent = groupBy(utmRows, (r) => r.content, { sessions: sessionsOf });
  const byCampaign = groupBy(utmRows, (r) => r.campaign, { sessions: sessionsOf });
  const adByCampaign = new Map();
  const joinOf = campaignLinks.joinKey(input.links);
  for (const n of clickNets) {
    for (const [c, v] of n.campaigns.clicks) {
      const k = joinOf(c);
      const a = adByCampaign.get(k) || { clicks: 0, spend: 0, networks: new Set() };
      a.clicks += v;
      a.spend += n.campaigns.spend.get(c) || 0;
      a.networks.add(n.name);
      adByCampaign.set(k, a);
    }
  }
  let matchedClicks = 0, matchedSessions = 0, matchedSpend = 0, matchedCount = 0;
  const campaignSessionRows = [...byCampaign.values()].map((row) => {
    const ad = row.name === NOT_SET ? null : adByCampaign.get(norm(row.name));
    if (ad && ad.clicks > 0) { matchedClicks += ad.clicks; matchedSessions += row.sessions; matchedSpend += ad.spend; matchedCount += 1; }
    return { campaign: row.name, sessions: row.sessions, networks: ad ? [...ad.networks].join(', ') : '', clicks: ad ? ad.clicks : null, rate: ad ? ratio(row.sessions, ad.clicks) : null };
  }).sort((a, b) => b.sessions - a.sessions);
  const notSetSessions = (byCampaign.get(norm(NOT_SET)) || { sessions: 0 }).sessions;
  const utmReason = utmReady ? null : (utmCov && utmCov.reason) || 'GA4 go-host UTM report not synced yet.';
  // Clicks that open the page vs clicks that never request it, each network with its own sessions (public/js/clickSplit.js).
  const split = clickSplit.build({ metrics: metricRows, snapshots, from, to });
  const splitRows = (split.networks || []).filter((n) => n.status === 'loaded').map((n) => ({
    network: n.name, all: n.all_clicks, noPage: n.no_page, open: n.open_page, sessions: n.sessions, lost: n.lost_after_click, rate: n.click_to_session, note: n.note || '',
  }));
  if (split.total && split.total.networks.length > 1) splitRows.push({ network: split.total.networks.join(' + '), all: null, noPage: null, open: split.total.open_page, sessions: split.total.sessions, lost: split.total.lost_after_click, rate: split.total.click_to_session, note: 'Networks where both sides are known' });
  const google = (split.networks || []).find((n) => n.key === 'google_ads' && n.devices && n.devices.length);
  stages.push({
    id: 'sessions', name: 'Landing sessions', source: 'GA4 · go.think4ever.com',
    status: sessionsValue == null ? 'pending' : 'loaded',
    reason: sessionsValue == null ? 'GA4 go-host coverage is unavailable for this period.' : null,
    value: sessionsValue,
    underReview: review(utmCov && utmCov.truncated ? 'The GA4 UTM table reached its row limit; the UTM detail is incomplete.' : null),
    conversion: matchedCount
      ? { value: matchedSessions / matchedClicks, basis: `Campaign-matched: ${matchedCount} campaign(s), same window` }
      : { value: null, basis: 'Campaign-matched', reason: utmReason || 'No ad campaign name matches a utm_campaign in this window.' },
    target: targetProgress('landing_sessions', monthTarget.landing_sessions, sessionsValue, elapsedShare, 'Sessions vs monthly target'),
    cost: matchedCount
      ? cost(matchedSessions, 'Cost per landing session', 'Spend of matched campaigns ÷ their sessions', matchedSpend, null)
      : { value: null, label: 'Cost per landing session', reason: 'Needs campaigns matched by utm_campaign.' },
    extras: utmReady ? [
      { label: 'Sessions with utm_campaign', value: Math.max(0, utmRows.reduce((s, r) => s + sessionsOf(r), 0) - notSetSessions), kind: 'count' },
      { label: 'Sessions without utm_campaign', value: notSetSessions, kind: 'count' },
    ] : [{ label: 'UTM detail', value: null, reason: utmReason }],
    breakdowns: [
      { title: 'By utm_source', columns: [col('utm_source', 'name'), col('Sessions', 'sessions', 'count')], rows: sortedRows(bySource, 'sessions', 25), empty: utmReason || 'No sessions in this period.' },
      { title: 'By utm_campaign (matched to ad campaigns)', columns: [col('utm_campaign', 'campaign'), col('Ad network', 'networks'), col('Sessions', 'sessions', 'count'), col('Ad clicks', 'clicks', 'count'), col('Click → session', 'rate', 'rate')], rows: campaignSessionRows.slice(0, 50), empty: utmReason || 'No sessions in this period.' },
      { title: 'By utm_content', columns: [col('utm_content', 'name'), col('Sessions', 'sessions', 'count')], rows: sortedRows(byContent, 'sessions', 25), empty: utmReason || 'No sessions in this period.' },
      { title: 'Clicks that open the page → landing sessions, by network', columns: [col('Network', 'network'), col('All clicks', 'all', 'count'), col('Do not open the page', 'noPage', 'count'), col('Open the page', 'open', 'count'), col('Landing sessions', 'sessions', 'count'), col('Lost after the click', 'lost', 'count'), col('Click → session', 'rate', 'rate'), col('Note', 'note')], rows: splitRows, empty: 'No ad network reported clicks in this period.' },
      ...(google ? [{ title: 'Google Ads by device · clicks that open the page → landing sessions', columns: [col('Device', 'device'), col('Open the page', 'open_page', 'count'), col('Landing sessions', 'sessions', 'count'), col('Lost after the click', 'lost_after_click', 'count'), col('Click → session', 'click_to_session', 'rate')], rows: google.devices }] : []),
    ],
    definition: 'All GA4 sessions on go.think4ever.com in the window, including non-paid traffic. Conversion uses only campaigns present in both the ad platform and utm_campaign.',
  });

  // ---------- 4. form submissions
  const hubspotReady = covered('hubspot');
  const isInternal = (e) => e.internal === true || e.internal === 'true';
  const formEvents = eventRows.filter((e) => e.kind === 'form_signup' && !isInternal(e));
  const formsIn = formEvents.filter((e) => inWindow(e.date));
  const formsValue = hubspotReady ? formsIn.length : null;
  const touch = (e, k) => e[`first_utm_${k}`] || e[`utm_${k}`] || NOT_SET;
  const gaSignupReady = metricRows.some((r) => r.source === 'ga4' && r.metric === 'ga_event');
  const one = () => 1;
  stages.push({
    id: 'forms', name: 'Form submissions', source: 'HubSpot · external contacts',
    status: formsValue == null ? 'pending' : 'loaded',
    reason: formsValue == null ? 'HubSpot has not reported for this period.' : null,
    value: formsValue, underReview: null,
    conversion: { value: ratio(formsValue, sessionsValue), basis: 'Forms ÷ all go-host sessions (same window)' },
    target: targetProgress('crm_contacts', monthTarget.crm_contacts, formsValue, elapsedShare, 'CRM contacts vs monthly target'),
    cost: cost(formsValue, 'Cost per form', 'Blended: known paid spend ÷ forms', knownSpend, spendNote),
    extras: [{ label: 'GA4 sign_up events (all site hosts)', value: gaSignupReady ? sum(rows('ga4', 'ga_event', (r) => r.dim_value === 'sign_up')) : null, kind: 'count', reason: gaSignupReady ? null : 'GA4 events not synced.' }],
    breakdowns: [
      { title: 'By utm_source (first touch)', columns: [col('utm_source', 'name'), col('Forms', 'forms', 'count')], rows: sortedRows(groupBy(formsIn, (e) => touch(e, 'source'), { forms: one }), 'forms', 25), empty: 'No forms in this period.' },
      { title: 'By utm_campaign (first touch)', columns: [col('utm_campaign', 'name'), col('Forms', 'forms', 'count')], rows: sortedRows(groupBy(formsIn, (e) => touch(e, 'campaign'), { forms: one }), 'forms', 50), empty: 'No forms in this period.' },
      { title: 'By HubSpot channel', columns: [col('Channel', 'name'), col('Forms', 'forms', 'count')], rows: sortedRows(groupBy(formsIn, (e) => e.channel, { forms: one }), 'forms', 25), empty: 'No forms in this period.' },
    ],
    definition: 'HubSpot contacts from the site forms; internal contacts removed. First-touch UTMs are preferred.',
  });

  // ---------- 5. accounts created (first account_created or $identify, all hosts, External only)
  const accountCov = coverage('posthog', 'account_coverage');
  const accountReady = !!(accountCov && accountCov.available === true);
  const createdValue = accountReady ? sum(rows('posthog', 'ph_accounts', (r) => norm(r.dim_value) !== 'internal')) : null;
  const cohortCov = coverage('posthog', 'identity_cohort');
  const cohortReady = !!(cohortCov && cohortCov.available === true);
  const cohortReason = cohortReady ? null : (cohortCov && cohortCov.reason) || 'PostHog identity cohort not synced yet.';
  const cohortIn = cohortReady ? chunkRows('posthog', 'identity_cohort').filter((r) => inWindow(r.created)) : [];
  const formHashes = new Set(formEvents.filter((e) => e.date <= to && e.email_hmac).map((e) => e.email_hmac));
  const matchedFromForm = (r) => !!(r.id_hash && formHashes.has(r.id_hash));
  const fromCampaignValue = cohortReady && formHashes.size ? cohortIn.filter(matchedFromForm).length : null;
  const matchReason = !cohortReady ? cohortReason : !formHashes.size ? 'HubSpot form events do not carry email_hmac yet (next HubSpot sync with IDENTITY_HMAC_KEY).' : null;
  const accountReviews = [];
  if (cohortCov && cohortCov.truncated) accountReviews.push('The identity cohort reached its row limit; form-matched counts are incomplete.');
  const cohortFields = { accounts: one, from_form: (r) => (matchedFromForm(r) ? 1 : 0) };
  const cohortCols = (label) => [col(label, 'name'), col('Accounts', 'accounts', 'count'), col('Matched to a form', 'from_form', 'count')];
  stages.push({
    id: 'accounts', name: 'Accounts created', source: 'PostHog · first account_created or $identify · all hosts · external',
    status: createdValue == null ? 'pending' : 'loaded',
    reason: createdValue == null ? 'PostHog account coverage is unavailable for this period.' : null,
    value: createdValue,
    underReview: review(accountReviews.join(' ') || null),
    conversion: { value: ratio(createdValue, formsValue), basis: 'Accounts ÷ forms (blended; not every account comes from a form)' },
    target: targetProgress('platform_signups', monthTarget.platform_signups, createdValue, elapsedShare, 'Accounts created vs monthly target'),
    cost: cost(createdValue, 'Cost per account', 'Blended: known paid spend ÷ accounts', knownSpend, spendNote),
    extras: [
      { label: 'Matched to a campaign form (HMAC)', value: fromCampaignValue, kind: 'count', reason: matchReason },
    ],
    breakdowns: [
      { title: 'By first-touch utm_source', columns: cohortCols('utm_source'), rows: sortedRows(groupBy(cohortIn, (r) => r.utm_source, cohortFields), 'accounts', 25), empty: cohortReason || 'No accounts in this period.' },
      { title: 'By first-touch utm_campaign', columns: cohortCols('utm_campaign'), rows: sortedRows(groupBy(cohortIn, (r) => r.utm_campaign, cohortFields), 'accounts', 50), empty: cohortReason || 'No accounts in this period.' },
    ],
    definition: 'Created = first account_created or $identify per External person, all hosts; internal accounts excluded. Matched = the account email HMAC equals a HubSpot form email HMAC.',
  });

  // ---------- 6. logins (PostHog signed_in; replaces Credits loaded, same rule as the Daily Landing Funnel Report)
  const loginsSynced = metricRows.some((r) => r.source === 'posthog' && r.metric === 'ph_event' && r.dim_value === 'signed_in');
  const loginsValue = loginsSynced ? sum(rows('posthog', 'ph_event', (r) => r.dim_value === 'signed_in')) : null;
  const loginsReason = 'No signed_in event is synced from PostHog yet.';
  stages.push({
    id: 'logins', name: 'Logins', source: 'PostHog · signed_in',
    status: loginsValue == null ? 'pending' : 'loaded',
    reason: loginsValue == null ? loginsReason : null,
    value: loginsValue,
    underReview: review(loginsValue != null ? 'Counts signed_in events, not people: one person can log in many times, older accounts are included and internal accounts are not separated. Logins ÷ accounts can exceed 100%.' : null),
    conversion: loginsValue == null
      ? { value: null, basis: 'Logins ÷ accounts created', reason: loginsReason }
      : { value: ratio(loginsValue, createdValue), basis: 'Login events ÷ accounts created (events, not people)' },
    target: null,
    cost: cost(loginsValue, 'Cost per login', 'Blended: known paid spend ÷ login events', knownSpend, spendNote),
    extras: [],
    breakdowns: [],
    definition: 'Logins = PostHog signed_in events in the window (entries to the platform). Events, not people; returning accounts are included.',
  });

  // ---------- 7. projects created (+ builder cohort detail when the identity cohort exists)
  const phEventReady = metricRows.some((r) => r.source === 'posthog' && r.metric === 'ph_event');
  const projectsValue = phEventReady ? sum(rows('posthog', 'ph_event', (r) => r.dim_value === 'project_created')) : null;
  const diff = (a, b) => dayCount(a, b) - 1;
  const built = cohortIn.filter((r) => r.project && r.project <= to);
  const day0 = built.filter((r) => r.project === r.created).length;
  const within14 = built.filter((r) => diff(r.created, r.project) <= 14).length;
  const mature = cohortIn.filter((r) => addDays(r.created, 14) <= to);
  const matureBuilt = mature.filter((r) => r.project && r.project <= to && diff(r.created, r.project) <= 14).length;
  const builderFields = { accounts: one, builders: (r) => (r.project && r.project <= to ? 1 : 0) };
  const published = { status: 'pending', label: 'No data yet', definition: 'Published content: URL and publication date per builder. The source is not integrated yet.' };
  stages.push({
    id: 'projects', name: 'Projects created', source: 'PostHog · project_created',
    status: projectsValue == null ? 'pending' : 'loaded',
    reason: projectsValue == null ? 'PostHog events have not reported for this period.' : null,
    value: projectsValue,
    underReview: review(projectsValue != null ? 'Counts project_created events; internal accounts are not separated in this event count.' : null),
    // Versus accounts created, not logins: login events include returning accounts, so they are not
    // a subset of accounts and would make this step look weaker than it is.
    conversion: { value: ratio(projectsValue, createdValue), basis: 'Projects ÷ accounts created (events vs people; not a linked cohort)', reason: createdValue == null ? 'Accounts created has no data yet.' : null },
    target: null,
    cost: cost(projectsValue, 'Cost per project', 'Blended: known paid spend ÷ projects created', knownSpend, spendNote),
    builders: cohortReady ? { day0, within14, mature: mature.length, rate14: ratio(matureBuilt, mature.length) } : null,
    published,
    extras: [
      { label: 'Projects ÷ login events', value: ratio(projectsValue, loginsValue), kind: 'rate', reason: loginsValue == null ? 'Logins has no data yet.' : 'Events vs events; returning accounts included.' },
      { label: 'Project on day 0', value: cohortReady ? day0 : null, kind: 'count', reason: cohortReason },
      { label: 'Project within 14 days', value: cohortReady ? within14 : null, kind: 'count' },
      { label: '14-day rate (cohorts 14+ days old)', value: cohortReady ? ratio(matureBuilt, mature.length) : null, kind: 'rate', reason: cohortReady && !mature.length ? 'No cohort is 14 days old yet.' : null },
      { label: 'Published content', value: null, kind: 'count', reason: published.definition },
    ],
    breakdowns: [
      { title: 'By first-touch utm_campaign (identity cohort)', columns: [col('utm_campaign', 'name'), col('Accounts', 'accounts', 'count'), col('With a project', 'builders', 'count')], rows: sortedRows(groupBy(cohortIn, (r) => r.utm_campaign, builderFields), 'builders', 50), empty: cohortReason || 'No accounts in this period.' },
    ],
    definition: 'Projects created = PostHog project_created events in the window. Day 0 = project on the account day; 14 days = project within 14 days of the account (identity cohort only).',
  });

  // ---------- weakest step: lowest % versus the previous stage among stages with data.
  // Logins is left out: it counts events, not people, so its % is not a drop between stages.
  let weakest = null;
  for (const s of stages) {
    if (s.id === 'logins') continue;
    const v = s.conversion && s.conversion.value;
    if (v != null && Number.isFinite(v) && (weakest == null || v < weakest.value)) weakest = { id: s.id, name: s.name, value: v };
  }

  return {
    status: 'loaded', from, to, stages, weakest,
    spend: { known: knownSpend, complete: !spendPending.length, pending: spendPending },
    notes: NOTES,
  };
}

module.exports = { buildCampaignFunnel };
