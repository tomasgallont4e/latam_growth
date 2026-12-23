'use strict';
// Server-side connectors. Each one runs only when its service variables exist, pulls the window
// LAUNCH_DATE..today and returns a load in the ingest format. Credentials live in the service
// variables (never in files or in the database). Emails are reduced to their domain.
const crypto = require('crypto');
const paid = require('../public/js/paid');
const clickSplit = require('../public/js/clickSplit');
const META_PIXEL_SINCE = clickSplit.PIXEL_SINCE;

const LAUNCH = process.env.LAUNCH_DATE || '2026-10-01';
// One internal/test rule for every source (think4ever, moadbus, t4e by default): lib/internal.js.
const internal = require('./internal');
const fx = require('./fx');
// Campaign × country rows (2026-12-08): one country name for every source, and the campaign key of each row.
const campaignGeo = require('./geo');
const productUsage = require('./productUsage');
// Early Builders (2026-12-08): the Developer Network program, ported from its own dashboard (think4ever project 290).
const earlyBuilders = require('./earlyBuilders');
const channels = require('../public/js/channels');
// The builder steps of the BuilderActivated event sent to Meta, so the dashboard counts the same people.
const { BUILDER_EVENTS } = require('./metaCapi');
// Global launch (2026-12-11): its names, languages and reads, and the PostHog report behind the Global view.
const launch = require('../public/js/launch');
const launchReport = require('./launchReport');
const changeLog = require('./changeLog');
// Ads and campaign settings of each ad platform, facts per ad and day (asked 2026-12-16).
const adPlatforms = require('./adPlatforms');
// Customer path and return of users (lib/customerPath.js) and the hourly tables (lib/hourly.js), asked 2026-12-16.
const customerPath = require('./customerPath');
const hourly = require('./hourly');
// Rocket.new campaigns are read apart from LATAM on every paid platform (lib/latamScope.js names their spend): GA4 paid
// sessions of a from-rocket campaign take the same name as that platform's Rocket spend. Meta and LinkedIn added 2026-12-05.
// Since 2026-12-08 every campaign other than LATAM (public/js/channels.js CAMPAIGNS: Rocket, Lovable, Anything.com, Global launch since 2026-12-11) works the same way:
// a paid session of a from-lovable campaign is google_ads_lovable, meta_lovable or linkedin_ads_lovable.
// Reddit Ads added 2026-12-08: a from-rocket-reddit session (reddit / paid_social) is reddit_ads_rocket.
const PAID_KEY = { google_ads: 'google_ads', meta: 'meta', linkedin: 'linkedin_ads', reddit: 'reddit_ads', tiktok: 'tiktok_ads' };
function campaignPlatform(base, campaign) {
  const c = base && channels.campaign(channels.campaignKey(campaign));
  return c && c.sources ? c.sources[PAID_KEY[base]] || base : base;
}

// Meta ad accounts read only for their Rocket.new campaigns (from-rocket...), added 2026-12-05 because the Rocket Meta
// campaign runs in another ad account than the LATAM boosts: META_ROCKET_AD_ACCOUNT_IDS, comma or space separated,
// act_ optional. The main account (META_AD_ACCOUNT_ID) is never read twice, and no other campaign of those accounts is
// kept, so another program's campaigns never reach the dashboard. Each account is converted to US dollars on its own
// (accounts can bill in different currencies). An account that fails is skipped with its reason, scrubbed of the token.
// Since 2026-12-08 those accounts also keep the LATAM launch campaigns (isLatamLaunchCampaign: launch_...). The LATAM
// wave 1 Meta campaigns (launch_meta_co_202612, launch_meta_mx_202612) run in the Rocket account because the boosts
// account cannot run ads without a verified phone. They stay LATAM Meta (campaignKey 'latam', so lib/latamScope.js
// leaves them under meta), with the country split (*_geo) and outbound clicks the main account also stores. Any other
// LATAM-looking campaign of those accounts is still dropped.
const isLatamLaunchCampaign = (name) => /^launch[-_]/i.test(String(name || '').trim());
function metaRocketAccountIds(env = process.env) {
  const id = (v) => String(v || '').trim().replace(/^act_/, '');
  const main = id(env.META_AD_ACCOUNT_ID);
  return [...new Set(String(env.META_ROCKET_AD_ACCOUNT_IDS || '').split(/[\s,;]+/).map(id).filter((v) => /^\d+$/.test(v) && v !== main))];
}
// Organic results of each brand account of the Social Media library (lib/socialAccounts.js, asked 2026-12-14): followers
// now, and views and reach by day for the last 60 days. Each account is read with META_TOKEN, then META_PAGE_TOKEN; an
// account neither token can read is kept with Meta's error, so the Social and Paid tab says which ones still need access.
// The caller wraps it: a failure here never affects the ad rows.
async function metaSocialAccounts({ to, base, accounts = require('./socialAccounts').SOCIAL_ACCOUNTS }) {
  const seen = new Set();
  const tokens = [['META_TOKEN', process.env.META_TOKEN], ['META_PAGE_TOKEN', process.env.META_PAGE_TOKEN]]
    .map(([name, value]) => [name, String(value || '').trim()])
    .filter(([, value]) => value && !seen.has(value) && seen.add(value));
  const day = (d, n) => { const x = new Date(`${d}T12:00:00Z`); x.setUTCDate(x.getUTCDate() + n); return x.toISOString().slice(0, 10); };
  const since = [LAUNCH, day(to, -59)].sort()[1];
  const windows = (days) => {
    const out = [];
    for (let s = since; s <= to;) { const e = [day(s, days - 1), to].sort()[0]; out.push([s, e]); s = day(e, 1); }
    return out;
  };
  // Meta's own words, without the token: "(#code) message".
  const reason = (e) => {
    const m = String((e && e.message) || e || '');
    // The error body can be cut before its closing quote or its code.
    const msg = (m.match(/"message":"((?:[^"\\]|\\.)*)/) || [])[1], code = (m.match(/"code":(\d+)/) || [])[1];
    let out = `${code && !/^\(#\d+\)/.test(msg || '') ? `(#${code}) ` : ''}${msg || m}`.replace(/access_token=[^&\s"]+/g, 'access_token=…');
    for (const [, value] of tokens) out = out.split(value).join('…');
    return out.slice(0, 160);
  };
  const series = async (id, token, metric, days) => {
    const byDate = new Map();
    for (const [s, e] of windows(days)) {
      const res = await http(`${base}/${encodeURIComponent(id)}/insights?metric=${metric}&period=day&since=${s}&until=${day(e, 1)}&access_token=${encodeURIComponent(token)}`);
      for (const ser of res.data || []) {
        for (const v of ser.values || []) {
          // Daily values end at midnight of the following day.
          const end = String(v.end_time || '').slice(0, 10);
          if (!/^\d{4}-\d{2}-\d{2}$/.test(end)) continue;
          const date = day(end, -1);
          if (date >= since && date <= to) byDate.set(date, Number(v.value || 0));
        }
      }
    }
    return byDate;
  };
  // Posts of an Instagram account published in the window, with their likes and comments, by publication day. The media
  // list needs only instagram_basic, the permission that already reads followers (2026-12-14: no token had the insights
  // permission yet, so these were the only organic numbers Meta gave). Newest first; stops at the first older post.
  const media = async (id, token) => {
    const byDate = new Map();
    let url = `${base}/${encodeURIComponent(id)}/media?fields=timestamp,like_count,comments_count&limit=100&access_token=${encodeURIComponent(token)}`;
    for (let page = 0; url && page < 10; page++) {
      const res = await http(url);
      let older = false;
      for (const m of (res && res.data) || []) {
        const date = String((m && m.timestamp) || '').slice(0, 10);
        if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || date > to) continue;
        if (date < since) { older = true; continue; }
        const e = byDate.get(date) || { posts: 0, likes: 0, comments: 0 };
        e.posts += 1; e.likes += Number(m.like_count || 0); e.comments += Number(m.comments_count || 0);
        byDate.set(date, e);
      }
      url = !older && res && res.paging && res.paging.next;
    }
    return byDate;
  };
  const one = async (a) => {
    const row = { platform: a.platform, id: a.id, name: a.name, language: a.language, campaign: a.campaign, read: false };
    const metrics = [];
    const ig = a.platform === 'Instagram';
    let info = null, lastError = tokens.length ? '' : 'No Meta token is configured.';
    const readers = [];
    for (const [name, value] of tokens) {
      try {
        const got = await http(`${base}/${encodeURIComponent(a.id)}?fields=${ig ? 'username,followers_count,media_count' : 'name,followers_count'}&access_token=${encodeURIComponent(value)}`);
        if (!info) { info = got; row.token = name; }
        readers.push([name, value]);
      } catch (e) { lastError = `${name}: ${reason(e)}`; }
    }
    if (!readers.length) { row.reason = lastError; return { row, metrics }; }
    row.read = true;
    row.username = String((info && (info.username || info.name)) || '');
    if (info && info.followers_count != null) row.followers = Number(info.followers_count);
    if (info && info.media_count != null) row.posts = Number(info.media_count);
    const missing = [];
    if (ig) {
      let err = '';
      for (const [name, value] of readers) {
        try {
          const posts = await media(a.id, value);
          for (const [date, v] of posts) {
            for (const k of ['posts', 'likes', 'comments']) metrics.push({ metric: `social_${k}`, date, dim: 'account', dim_value: a.id, value: v[k] });
          }
          const total = (k) => [...posts.values()].reduce((s, v) => s + v[k], 0);
          Object.assign(row, { recent_posts: total('posts'), likes: total('likes'), comments: total('comments'), media_token: name });
          err = '';
          break;
        } catch (e) { err = `${name}: ${reason(e)}`; }
      }
      if (err) missing.push(`posts: ${err}`);
    }
    // Insights are tried with every token that sees the account: one can see it without the insights permission.
    for (const [key, names] of ig ? [['views', ['views']], ['reach', ['reach']]] : [['views', ['page_media_view', 'page_impressions']]]) {
      let got = null, err = '';
      for (const [name, value] of readers) {
        for (const metric of names) {
          try { got = await series(a.id, value, metric, ig ? 30 : 90); row[`${key}_metric`] = metric; row[`${key}_token`] = name; break; } catch (e) { err = `${name}: ${reason(e)}`; }
        }
        if (got) break;
      }
      if (!got) { missing.push(`${key}: ${err}`); continue; }
      for (const [date, value] of got) metrics.push({ metric: `social_${key}`, date, dim: 'account', dim_value: a.id, value });
      row[key] = [...got.values()].reduce((s, v) => s + v, 0);
    }
    if (missing.length) row.reason = missing.join('; ');
    return { row, metrics };
  };
  const metrics = [], rows = [];
  // Four accounts at a time keeps the sync short.
  for (let i = 0; i < accounts.length; i += 4) {
    for (const r of await Promise.all(accounts.slice(i, i + 4).map(one))) { rows.push(r.row); metrics.push(...r.metrics); }
  }
  // What each token is allowed to read (2026-12-14), from Meta's debug_token read with the token itself: its type, app,
  // expiry and which of the organic permissions it lacks. Names only: no token value is kept or logged.
  const token_check = [];
  for (const [name, value] of tokens) {
    try {
      const d = ((await http(`${base}/debug_token?input_token=${encodeURIComponent(value)}&access_token=${encodeURIComponent(value)}`)) || {}).data;
      if (!d || !Array.isArray(d.scopes)) { token_check.push({ token: name, error: 'Meta did not describe the token' }); continue; }
      const scopes = d.scopes.map(String);
      const exp = Number(d.expires_at || 0);
      token_check.push({ token: name, type: String(d.type || ''), app_id: d.app_id ? String(d.app_id) : '', valid: d.is_valid !== false,
        expires: exp > 0 ? new Date(exp * 1000).toISOString().slice(0, 10) : 'never', missing: ORGANIC_SCOPES.filter((s) => !scopes.includes(s)) });
    } catch (e) { token_check.push({ token: name, error: reason(e) }); }
  }
  return { metrics, snapshot: { key: 'social_accounts', from: since, to, tokens: tokens.map(([name]) => name), token_check, rows } };
}
// The permissions a Meta token needs for the organic numbers of the brand accounts: followers and posts
// (instagram_basic), views and reach (instagram_manage_insights), and the Facebook page (pages_*, read_insights).
const ORGANIC_SCOPES = ['instagram_basic', 'instagram_manage_insights', 'pages_show_list', 'pages_read_engagement', 'read_insights'];

// One log line after each Meta sync: which brand accounts were read and why the others were not.
function socialAccountsLog(snap) {
  const rows = (snap && snap.rows) || [];
  const read = rows.filter((r) => r.read), not = rows.filter((r) => !r.read);
  const n = (v) => (v == null ? '-' : String(v));
  return `meta social accounts ${snap.from}..${snap.to} (tokens ${(snap.tokens || []).join(', ') || 'none'}): read ${read.length} of ${rows.length}`
    + ((snap.token_check || []).length ? ` | token check: ${snap.token_check.map((c) => (c.error ? `${c.token} not described (${c.error})` : `${c.token} ${c.type || '?'} app ${c.app_id || '?'}${c.valid ? '' : ' INVALID'} expires ${c.expires}, missing ${c.missing.join(', ') || 'none'}`)).join('; ')}` : '')
    + (read.length ? ` | ${read.map((r) => `${r.platform} ${r.name} (${r.token}) followers ${n(r.followers)}, posts ${n(r.recent_posts)}, likes ${n(r.likes)}, comments ${n(r.comments)}, views ${n(r.views)}, reach ${n(r.reach)}${r.reason ? ` [${r.reason}]` : ''}`).join('; ')}` : '')
    + (not.length ? ` || not read ${not.length}: ${not.map((r) => `${r.platform} ${r.name}: ${r.reason}`).join('; ')}` : '');
}

// Meta results (2026-12-14): one count per sign-up. Meta lists the same sign-up under several action types
// (complete_registration, offsite_conversion.fb_pixel_complete_registration, omni_complete_registration, the
// *_add_meta_leads types...), so the old sum of every type with "lead" or "complete_registration" in its name counted each
// sign-up several times (9,069 results for 1,104 accounts, Dec 8-14). Those types are views of the same events, so the
// result is the largest registration type; a campaign with no registration takes the largest lead type.
const META_REGISTRATION = /^(omni_complete_registration|complete_registration|offsite_conversion\.fb_pixel_complete_registration|onsite_web_complete_registration|onsite_web_app_complete_registration|app_custom_event\.fb_mobile_complete_registration)$/;
const META_LEAD = /^(lead|offsite_conversion\.fb_pixel_lead|onsite_web_lead|onsite_conversion\.lead_grouped|onsite_conversion\.lead|leadgen_grouped)$/;
function metaResults(actions) {
  const largest = (re) => (actions || []).filter((a) => re.test(a.action_type)).reduce((m, a) => Math.max(m, Number(a.value || 0)), 0);
  return largest(META_REGISTRATION) || largest(META_LEAD);
}
// Log check of that rule, per Meta sync (campaign rows only): the new count, the old sum and each matching action type.
const metaResultsAudit = {
  before: 0, after: 0, types: new Map(),
  reset() { this.before = 0; this.after = 0; this.types.clear(); },
  add(actions) {
    for (const a of actions || []) {
      if (!/lead|complete_registration/.test(a.action_type)) continue;
      this.before += Number(a.value || 0);
      this.types.set(a.action_type, (this.types.get(a.action_type) || 0) + Number(a.value || 0));
    }
    this.after += metaResults(actions);
  },
  line() { return `meta results: ${this.after} now (old sum ${this.before}); action types: ${[...this.types].sort((x, y) => y[1] - x[1]).map(([t, n]) => `${t} ${n}`).join(', ') || 'none'}`; },
};
// Where Meta showed each campaign's ads (2026-12-14): Facebook, Instagram, Audience Network (ads inside other apps),
// Messenger or Threads, from the same insights with breakdowns=publisher_platform. One row per day, metric and
// "<campaign key>|<placement>" (dim campaign_placement), so a campaign's Meta row can show impressions, clicks and
// spend per placement. keep(campaign name) picks the campaigns of the account. Spend is in the account currency and
// is converted to US dollars with the account's other rows (lib/fx.js SPEND_METRICS).
const META_PLACEMENT_DIM = 'campaign_placement';
const META_PLACEMENTS = { facebook: 'Facebook', instagram: 'Instagram', audience_network: 'Audience Network', messenger: 'Messenger', threads: 'Threads', whatsapp: 'WhatsApp' };
async function metaPlacementRows({ base, accountId, token, from, to, keep = () => true, httpFn = http }) {
  const rows = [];
  let url = `${base}/act_${accountId}/insights?level=campaign&breakdowns=publisher_platform&time_increment=1&fields=campaign_name,spend,impressions,inline_link_clicks&time_range=${encodeURIComponent(JSON.stringify({ since: from, until: to }))}&limit=500&access_token=${encodeURIComponent(token || '')}`;
  while (url) {
    const res = await httpFn(url);
    for (const r of (res && res.data) || []) {
      const name = r.campaign_name || 'Campaign';
      if (!keep(name)) continue;
      const raw = String(r.publisher_platform || 'unknown').toLowerCase();
      const dim_value = `${channels.campaignKey(name)}|${META_PLACEMENTS[raw] || raw}`.slice(0, 120);
      const add = (metric, value) => rows.push({ metric, date: r.date_start, dim: META_PLACEMENT_DIM, dim_value, value });
      add('ad_spend_campaign_placement', Number(r.spend || 0));
      add('ad_impressions_campaign_placement', Number(r.impressions || 0));
      add('ad_clicks_campaign_placement', Number(r.inline_link_clicks || 0));
    }
    url = res && res.paging && res.paging.next;
  }
  return campaignGeo.sumRows(rows);
}
// Log check of those rows: impressions and link clicks per campaign key and placement over the read window.
function metaPlacementLog(rows, label) {
  const t = new Map();
  for (const r of rows) {
    const k = r.dim_value;
    if (!t.has(k)) t.set(k, { impr: 0, clicks: 0 });
    if (r.metric === 'ad_impressions_campaign_placement') t.get(k).impr += r.value;
    if (r.metric === 'ad_clicks_campaign_placement') t.get(k).clicks += r.value;
  }
  const list = [...t].filter(([, v]) => v.impr || v.clicks).sort((a, b) => b[1].impr - a[1].impr).map(([k, v]) => `${k} ${v.impr} impr ${v.clicks} clicks`);
  return `meta placements ${label}: ${list.join('; ') || 'no rows'}`;
}
// Change log of the Meta ad accounts (lib/changeLog.js, asked 2026-12-16): the activities of the last 30 days of the main
// account and of the accounts in META_ROCKET_AD_ACCOUNT_IDS. Read only. An account that fails is listed with its reason,
// scrubbed of the token, and never affects the spend rows.
async function metaChangeLog({ base, now = Date.now(), days = 30 }) {
  const token = String(process.env.META_TOKEN || '');
  const clean = (text) => (token ? String(text || '').split(token).join('***') : String(text || '')).replace(/access_token=[^&\s"']+/g, 'access_token=***').slice(0, 200);
  const main = String(process.env.META_AD_ACCOUNT_ID || '').trim().replace(/^act_/, '');
  const ids = [...new Set([main, ...metaRocketAccountIds()])].filter((v) => /^\d+$/.test(v));
  const since = Math.floor((now - days * 864e5) / 1000), until = Math.floor(now / 1000);
  const changes = [], failed = [];
  // The time zone Meta counts the main account's days in (lib/freshness.js); without it the stored one stays.
  let tz;
  try { tz = (await http(`${base}/act_${main}?fields=timezone_name&access_token=${encodeURIComponent(token)}`)).timezone_name || undefined; } catch (e) { tz = undefined; }
  for (const id of ids) {
    try {
      let url = `${base}/act_${id}/activities?fields=${changeLog.META_FIELDS}&since=${since}&until=${until}&limit=500&access_token=${encodeURIComponent(token)}`;
      for (let page = 0; url && page < 20; page++) {
        const res = await http(url);
        changes.push(...changeLog.metaActivities(res.data || [], `act_${id}`));
        url = res.paging && res.paging.next;
      }
    } catch (e) { failed.push(`act_${id}: ${clean(e.message)}`); }
  }
  const from = new Date(since * 1000).toISOString().slice(0, 10), to = new Date(until * 1000).toISOString().slice(0, 10);
  const types = {};
  for (const c of changes) types[c.action] = (types[c.action] || 0) + 1;
  console.log(`meta change log ${from}..${to}: ${changes.length} changes in ${ids.length - failed.length} of ${ids.length} ad accounts${failed.length ? `; failed ${failed.join(' | ')}` : ''}; by type ${JSON.stringify(types).slice(0, 400)}`);
  return { changes, tz, coverage: { available: ids.length > failed.length, reason: ids.length ? failed.join(' | ') : 'No Meta ad account id set', from, to, read: changes.length, accounts: ids.length } };
}

async function metaRocketAccounts({ from, to, base, iso = {} }) {
  const ids = metaRocketAccountIds();
  if (!ids.length) return { metrics: [], snapshot: null };
  const token = String(process.env.META_TOKEN || '');
  const clean = (text) => (token ? String(text || '').split(token).join('***') : String(text || '')).replace(/access_token=[^&\s"']+/g, 'access_token=***').slice(0, 200);
  const metrics = [], rows = [];
  for (const id of ids) {
    try {
      const found = [], campaigns = new Set(), latam = new Set();
      let latamDetail = null;
      let url = `${base}/act_${id}/insights?level=campaign&time_increment=1&fields=campaign_name,spend,impressions,inline_link_clicks,clicks,actions&time_range=${encodeURIComponent(JSON.stringify({ since: from, until: to }))}&limit=500&access_token=${encodeURIComponent(token)}`;
      while (url) {
        const res = await http(url);
        for (const r of res.data || []) {
          const dv = r.campaign_name || 'Campaign';
          // Rocket and, since 2026-12-08, Lovable (same ad accounts): every campaign other than LATAM. Also since
          // 2026-12-08, the LATAM launch campaigns of these accounts (isLatamLaunchCampaign), read as LATAM Meta.
          const isLatam = !channels.isOtherCampaign(dv) && isLatamLaunchCampaign(dv);
          if (!isLatam && !channels.isOtherCampaign(dv)) continue;
          if (isLatam) latam.add(dv); else campaigns.add(dv);
          const push = (metric, value) => found.push({ metric, date: r.date_start, dim: 'campaign', dim_value: dv, value });
          const actions = (test) => (r.actions || []).filter((a) => test(a.action_type)).reduce((s, a) => s + Number(a.value || 0), 0);
          const clicks = Number(r.inline_link_clicks || 0), leads = metaResults(r.actions), pageViews = actions((t) => t === 'landing_page_view');
          push('ad_spend', Number(r.spend || 0));
          push('ad_impressions', Number(r.impressions || 0));
          push('ad_clicks', clicks);
          push('ad_link_clicks', clicks);
          push('ad_platform_clicks', Number(r.clicks || 0));
          metaResultsAudit.add(r.actions); if (leads) push('ad_results', leads);
          if (pageViews) push('ad_landing_page_views', pageViews);
        }
        url = res.paging && res.paging.next;
      }
      // Where each campaign is serving (2026-12-08): the same campaigns by country, as campaign × country rows. Guarded on
      // its own, so the campaign rows above never depend on it; its spend is converted with them below.
      try {
        const geoFound = [], latamGeo = new Map();
        let gurl = `${base}/act_${id}/insights?level=campaign&breakdowns=country&time_increment=1&fields=campaign_name,spend,impressions,inline_link_clicks,actions&time_range=${encodeURIComponent(JSON.stringify({ since: from, until: to }))}&limit=500&access_token=${encodeURIComponent(token)}`;
        while (gurl) {
          const res = await http(gurl);
          for (const r of res.data || []) {
            const isLatam = latam.has(r.campaign_name || 'Campaign');
            if (!isLatam && !channels.isOtherCampaign(r.campaign_name)) continue;
            const dim_value = campaignGeo.key(channels.campaignKey(r.campaign_name), campaignGeo.fromCode(r.country));
            // LATAM campaigns also count in the country split of the per-country goals (*_geo, dim country), with the
            // main account's country names (iso), one row per metric, day and country.
            if (isLatam) {
              const country = iso[r.country] || r.country || 'Unknown';
              const add = (metric, value) => { const k = `${metric}|${r.date_start}|${country}`; if (latamGeo.has(k)) latamGeo.get(k).value += value; else latamGeo.set(k, { metric, date: r.date_start, dim: 'country', dim_value: country, value }); };
              add('ad_spend_geo', Number(r.spend || 0));
              add('ad_impressions_geo', Number(r.impressions || 0));
              add('ad_clicks_geo', Number(r.inline_link_clicks || 0));
              const leads = metaResults(r.actions);
              if (leads) add('ad_results_geo', leads);
            }
            geoFound.push({ metric: 'ad_spend_campaign_geo', date: r.date_start, dim: campaignGeo.DIM, dim_value, value: Number(r.spend || 0) });
            geoFound.push({ metric: 'ad_impressions_campaign_geo', date: r.date_start, dim: campaignGeo.DIM, dim_value, value: Number(r.impressions || 0) });
            geoFound.push({ metric: 'ad_clicks_campaign_geo', date: r.date_start, dim: campaignGeo.DIM, dim_value, value: Number(r.inline_link_clicks || 0) });
          }
          gurl = res.paging && res.paging.next;
        }
        found.push(...campaignGeo.sumRows(geoFound), ...latamGeo.values());
      } catch (e) {
        console.warn(`meta Rocket ad account act_${id} country report skipped:`, clean(e.message));
        if (latam.size) latamDetail = clean(e.message);
      }
      // Impressions, clicks and spend by placement of the same campaigns (metaPlacementRows). Guarded on its own.
      try {
        const placed = await metaPlacementRows({ base, accountId: id, token, from, to, keep: (n) => latam.has(n) || campaigns.has(n) });
        found.push(...placed);
        console.log(metaPlacementLog(placed, `act_${id}`));
      } catch (e) { console.warn(`meta Rocket ad account act_${id} placement report skipped:`, clean(e.message)); }
      // Outbound clicks of the LATAM campaigns (campaign funnel), like the main account. Guarded on its own.
      if (latam.size) {
        try {
          const outbound = new Map();
          let ourl = `${base}/act_${id}/insights?level=campaign&time_increment=1&fields=campaign_name,outbound_clicks&time_range=${encodeURIComponent(JSON.stringify({ since: from, until: to }))}&limit=500&access_token=${encodeURIComponent(token)}`;
          while (ourl) {
            const res = await http(ourl);
            for (const r of res.data || []) {
              const dv = r.campaign_name || 'Campaign';
              if (!latam.has(dv)) continue;
              const value = (Array.isArray(r.outbound_clicks) ? r.outbound_clicks : []).filter((a) => a.action_type === 'outbound_click').reduce((n, a) => n + Number(a.value || 0), 0);
              const k = `${r.date_start}|${dv}`;
              if (outbound.has(k)) outbound.get(k).value += value;
              else outbound.set(k, { metric: 'ad_outbound_clicks', date: r.date_start, dim: 'campaign', dim_value: dv, value });
            }
            ourl = res.paging && res.paging.next;
          }
          found.push(...outbound.values());
        } catch (e) {
          latamDetail = clean(e.message);
          console.warn(`meta LATAM campaigns of ad account act_${id}: outbound clicks skipped:`, latamDetail);
        }
      }
      const acct = await http(`${base}/act_${id}?fields=currency&access_token=${encodeURIComponent(token)}`);
      const usd = await fx.convertSpendToUsd({ metrics: found, currency: acct && acct.currency, from, to, http });
      metrics.push(...usd.metrics);
      const row = { account: `act_${id}`, available: true, campaigns: [...campaigns], currency: (acct && acct.currency) || null };
      if (latam.size) row.latam_campaigns = [...latam];
      if (latamDetail) row.latam_detail_error = latamDetail;
      rows.push(row);
    } catch (e) {
      console.warn(`meta Rocket ad account act_${id} skipped:`, clean(e.message));
      rows.push({ account: `act_${id}`, available: false, reason: clean(e.message) });
    }
  }
  return { metrics, snapshot: { key: 'rocket_ad_accounts', from, to, rows, note: 'Meta ad accounts read only for their campaigns starting with from-rocket, from-lovable or from-anything, and the global launch_ ones (META_ROCKET_AD_ACCOUNT_IDS), in US dollars; lib/latamScope.js reads them as meta_rocket, meta_lovable or meta_global, outside LATAM. Since 2026-12-08 also their LATAM launch_ campaigns (latam_campaigns), as LATAM Meta with country split and outbound clicks.' } };
}
// Rows of one load with the same metric, day and dimension are one ingest key: add them up instead of overwriting.
function combineMetricRows(...lists) {
  const out = new Map();
  for (const row of lists.flat()) {
    const key = `${row.metric}|${row.date}|${row.dim || ''}|${row.dim_value || ''}`;
    if (out.has(key)) out.set(key, { ...out.get(key), value: Number(out.get(key).value || 0) + Number(row.value || 0) });
    else out.set(key, row);
  }
  return [...out.values()];
}
// Only these hosts are measured (landing, portal and main site). Editable through SITE_HOSTS
// without touching code. Values are reduced to bare host names and validated, so they are safe
// to embed in GA4 filters and HogQL.
const DEFAULT_SITE_HOSTS = ['think4ever.com', 'www.think4ever.com', 'go.think4ever.com', 'portal.think4ever.com'];
const parsedHosts = String(process.env.SITE_HOSTS || '').split(',')
  .map((h) => h.trim().toLowerCase().replace(/^https?:\/\//, '').replace(/[/:?#].*$/, ''))
  .filter((h) => /^[a-z0-9.-]{1,253}$/.test(h));
const SITE_HOSTS = parsedHosts.length ? [...new Set(parsedHosts)] : DEFAULT_SITE_HOSTS;
// Landing events of a person starting to sign up: the Google button, the email form sent, and the GTM sign_up_start
// that wraps both (live since 2026-11-20).
const LANDING_SIGNUP_START_EVENTS = ['sign_up_start', 'google_clicked', 'signup_submitted'];
// Executive PostHog account attribution follows the allowlist in the approved spec.
// Cell/preview hosts stay unclassified until Product confirms them explicitly.
const DEFAULT_POSTHOG_EXECUTIVE_HOSTS = ['portal.think4ever.com', 'think4ever.com', 'www.think4ever.com'];
const parsedExecutiveHosts = String(process.env.POSTHOG_EXECUTIVE_HOSTS || '').split(',')
  .map((h) => h.trim().toLowerCase())
  .filter((h) => /^[a-z0-9.-]{1,253}$/.test(h));
const POSTHOG_EXECUTIVE_HOSTS = [...new Set([...parsedExecutiveHosts, ...DEFAULT_POSTHOG_EXECUTIVE_HOSTS])];
// Host of a URL ('' when it is empty or not a URL). Accepts URLs without a scheme.
const hostOf = (u) => {
  const s = String(u || '').trim();
  if (!s) return '';
  try { return new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(s) ? s : `https://${s}`).hostname.toLowerCase(); } catch { return ''; }
};
const onSite = (u) => SITE_HOSTS.includes(hostOf(u));
// Page key for the Pages tab (2026-12-07): host + path without query, hash or trailing slash. Ids are folded to :id
// (numbers, UUIDs and long unhyphenated tokens with a digit), so /project/123 and /project/456 count as one page.
// Hyphenated slugs stay, even with a number in them (/blog/5-ways-to-...). Change PAGE_KEY_VERSION with this rule.
const PAGE_KEY_VERSION = 2;
const pageKey = (host, path) => {
  let p = String(path || '').split(/[?#]/)[0] || '/';
  p = p.replace(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi, ':id')
    .replace(/\/\d+(?=\/|$)/g, '/:id')
    .replace(/\/(?=[A-Za-z0-9_]*\d)[A-Za-z0-9_]{16,}(?=\/|$)/g, '/:id');
  if (p.length > 1) p = p.replace(/\/+$/, '') || '/';
  return `${String(host || '').toLowerCase()}${p.startsWith('/') ? p : `/${p}`}`.slice(0, 120);
};
const today = () => new Date().toISOString().slice(0, 10);
// The first day an ad platform connector reads: its own start date, or a later one for a delta load (lib/adsSync.js).
const startOn = (own, from) => (/^\d{4}-\d{2}-\d{2}$/.test(String(from || '')) && from > own ? from : own);
const compact = (d) => d.replace(/-/g, '');
// Pseudonymous identity key shared by HubSpot and PostHog: HMAC-SHA256 of the normalized
// email with IDENTITY_HMAC_KEY. Only the hash leaves memory; the email is never stored.
const identityHash = (email) => {
  const key = process.env.IDENTITY_HMAC_KEY;
  const value = String(email || '').trim().toLowerCase();
  if (!key || !value || !value.includes('@')) return '';
  return crypto.createHmac('sha256', key).update(value).digest('hex').slice(0, 32);
};
// The stored snapshots of one source whose key matches re (a failed read re-sends the last good table, marked stale).
async function storedSnapshots(source, re) {
  try { return (await require('./store').list('snapshot')).filter((s) => s && s.source === source && re.test(String(s.key || ''))); } catch { return []; }
}
// ingest keeps at most 1000 rows per snapshot, so long tables are split into numbered keys
// (key_1, key_2, ...). The un-numbered key carries the coverage row.
const SNAPSHOT_CHUNK = 1000, SNAPSHOT_MAX_CHUNKS = 20;
function chunkSnapshots(key, from, to, rows, note) {
  const out = [];
  for (let i = 0; i < rows.length && out.length < SNAPSHOT_MAX_CHUNKS; i += SNAPSHOT_CHUNK) {
    out.push({ key: `${key}_${out.length + 1}`, from, to, note, rows: rows.slice(i, i + SNAPSHOT_CHUNK) });
  }
  return out;
}
// GA4 UTM attribution (date x UTM x landing page x city). Part 1 stays under the un-numbered key
// 'utm_attribution', which Executive and Conversion read directly, and further parts go to
// utm_attribution_2..N. Rows arrive newest first, so a capped report drops the oldest detail.
// 'utm_attribution_coverage' records the row count and whether the report was cut.
// Every snapshot is sent to the browser by api/data on each page load, so this report is capped at 5,000
// rows (5 parts), five times the old single page, instead of the general 20-part limit.
const UTM_ATTRIBUTION_NOTE = 'GA4 sessions by day, UTM and entry page (query string left out). (not set) means the visit arrived without that value.';
const UTM_ATTRIBUTION_MAX_ROWS = 5 * SNAPSHOT_CHUNK;
// 2026-12-14: GA4 answers this report with one row per entry URL with its query string (every Meta and Google click adds
// its own fbclid or gclid) and per city, so about one row per session: the 5,000 rows kept held only the last 2 or 3 days,
// and a longer date range compared the sign-up steps of every day with the sessions of those last days (Rocket's Google
// row read 186.8%). GA4 is now read in full (up to UTM_ATTRIBUTION_FETCH_MAX rows) and, once the Meta review filter has
// used the city, the rows are added up by day, UTM and entry path before the 5,000-row cap.
const UTM_ATTRIBUTION_FETCH_MAX = 200000, UTM_ATTRIBUTION_PAGE = 50000;
const UTM_SUMS = ['sessions', 'engaged_sessions', 'key_events', 'duration_seconds', 'engagement_seconds'];
function utmAttributionRollup(rows) {
  const by = new Map();
  for (const r of rows) {
    const landing_page = String(r.landing_page || '').split('?')[0] || '(not set)';
    const k = JSON.stringify([r.date, r.source, r.medium, r.campaign, r.content, landing_page]);
    const e = by.get(k);
    if (e) { for (const f of UTM_SUMS) e[f] += Number(r[f]) || 0; continue; }
    const { city, ...rest } = r;
    by.set(k, { ...rest, landing_page });
  }
  return [...by.values()].sort((a, b) => String(b.date).localeCompare(String(a.date)) || (b.sessions - a.sessions));
}
// GA4 sign-up steps on the landing (views/landing.js A.signupAttempts). Until 2026-12-10 this was one snapshot, and
// ingest keeps 1000 rows per snapshot: with day x step x source x OS x entry page x campaign since October 1 only the
// last days fitted, so a longer date range showed far fewer attempts than visits. Now the OS (read by nothing) is
// left out, GA4 returns the newest days first, and the rows go in parts inapp_signup, inapp_signup_2..N (at most 5,000
// rows, like utm_attribution) with a coverage row saying from which day they are complete.
const INAPP_SIGNUP_MAX_ROWS = 5 * SNAPSHOT_CHUNK;
function inappSignupSnapshots(from, to, rows, truncated) {
  const sorted = rows.slice().sort((a, b) => String(b.date).localeCompare(String(a.date)));
  const kept = sorted.slice(0, INAPP_SIGNUP_MAX_ROWS);
  const cut = !!truncated || sorted.length > kept.length;
  // When rows were cut, the oldest kept day may be partial: complete from the next day.
  const oldest = kept.length ? kept[kept.length - 1].date : null;
  const completeFrom = cut && oldest ? new Date(Date.parse(`${oldest}T12:00:00Z`) + 864e5).toISOString().slice(0, 10) : from;
  const parts = chunkSnapshots('inapp_signup', from, to, kept, 'GA4 sign-up steps on the landing by day, step, source, entry page and campaign.');
  const out = parts.map((x, i) => (i === 0 ? { ...x, key: 'inapp_signup' } : x));
  if (!out.length) out.push({ key: 'inapp_signup', from, to, rows: [] });
  out.push({ key: 'inapp_signup_coverage', from, to, rows: [{ rows: kept.length, parts: Math.max(1, parts.length), truncated: cut, complete_from: completeFrom }] });
  return out;
}
// The GA4 property's day and hour (YYYYMMDDHH) of a Bogota time "YYYY-MM-DD HH:mm" (public/js/launch.js COUNT_FROM).
function launchCut(at, timeZone = 'America/Bogota') {
  const ms = Date.parse(`${String(at).replace(' ', 'T')}:00-05:00`);
  let parts;
  try { parts = new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', hourCycle: 'h23' }).formatToParts(new Date(ms)); }
  catch (e) { if (timeZone !== 'America/Bogota') return launchCut(at); throw e; }
  const g = (t) => (parts.find((p) => p.type === t) || {}).value;
  return { day: `${g('year')}-${g('month')}-${g('day')}`, hour: `${g('year')}${g('month')}${g('day')}${g('hour')}` };
}
// Meta visits with no Meta ad behind them (2026-12-13: Global had sessions from the United States with no impressions;
// asked "Yes, hide them"). Before an ad runs, Meta opens its page from its own servers (United States, Sweden, Ireland)
// to review it, and GA4 counts a session. A visit from a Meta ad (source fb, ig, an, msg, meta, facebook or instagram with
// a paid medium) or from a facebook.com link is left out when it comes from a city where Meta has a data center
// (META_DC_CITIES) and Meta showed no ad of the visit's campaign section in the visitor's country that day. metaRows: the
// stored ad_impressions_campaign_geo rows of the Meta sources (the last Meta sync, before this GA4 one). Kept: days Meta
// has not reported by country, visits of unknown country, and every other source (Instagram bio links are
// instagram/social, organic, and stay).
// The city condition since 2026-12-14: Meta reports today's countries hours late, so on launch morning the country rule
// alone left out real visitors (India 441 Global sessions, Mexico City on launch_meta_mx, Amman on the Arabic ad).
const META_DC_CITIES = new Set(['prineville', 'altoona', 'forest city', 'fort worth', 'los lunas', 'papillion', 'sarpy',
  'henrico', 'sandston', 'new albany', 'eagle mountain', 'huntsville', 'dekalb', 'gallatin', 'mesa', 'kansas city',
  'stanton springs', 'social circle', 'newton', 'lulea', 'dublin', 'clonee', 'odense']);
const metaDcCity = (city) => META_DC_CITIES.has(String(city || '').normalize('NFD').replace(/[̀-ͯ]/g, '').trim().toLowerCase());
function metaReviewFilter(metaRows) {
  const seen = new Map();
  for (const r of metaRows || []) {
    if (!r || r.metric !== 'ad_impressions_campaign_geo' || !/^meta(_|$)/.test(String(r.source || ''))) continue;
    const set = seen.get(r.date) || new Set();
    if (Number(r.value) > 0) set.add(String(r.dim_value));
    seen.set(r.date, set);
  }
  const dropped = new Map();
  const isMeta = (source, medium) => {
    const s = String(source || '').trim().toLowerCase(), m = String(medium || '').trim().toLowerCase();
    if (/^(fb|ig|an|msg|meta|facebook|instagram)$/.test(s) && /paid/.test(m)) return true;
    return m === 'referral' && /(^|\.)facebook\.com$/.test(s);
  };
  // check: whether the rule leaves the visit out, without counting it (the log check of the rule).
  const check = (day, source, medium, campaign, landing, country, city) => {
    if (!isMeta(source, medium) || !country || country === 'Unknown' || !metaDcCity(city)) return false;
    const set = seen.get(day);
    if (!set) return false;
    return !set.has(campaignGeo.key(channels.visitKey(campaign, landing || ''), country));
  };
  const unseen = (report, day, source, medium, campaign, landing, country, city, n) => {
    if (!check(day, source, medium, campaign, landing, country, city)) return false;
    const section = channels.visitKey(campaign, landing || '');
    const k = `${report}|${section}|${country}`;
    dropped.set(k, (dropped.get(k) || 0) + (Number(n) || 0));
    return true;
  };
  // "utm_attribution: global 53 (United States 34, Sweden 13…)": what each report left out, by section and country.
  const summary = () => {
    const by = new Map();
    for (const [k, n] of dropped) {
      const [report, section, country] = k.split('|');
      const e = by.get(`${report}|${section}`) || { report, section, n: 0, countries: new Map() };
      e.n += n; e.countries.set(country, (e.countries.get(country) || 0) + n);
      by.set(`${report}|${section}`, e);
    }
    return [...by.values()].sort((a, b) => a.report.localeCompare(b.report) || b.n - a.n)
      .map((e) => `${e.report}: ${e.section} ${e.n} (${[...e.countries].sort((a, b) => b[1] - a[1]).slice(0, 6).map(([c, n]) => `${c} ${n}`).join(', ')})`).join('; ');
  };
  return { unseen, check, isMeta, summary, days: seen.size };
}
// The check of the Meta review rule (2026-12-13, asked to confirm with the city, system and time on page): Meta visits
// of the last days, removed and kept, by city, operating system and engagement. rows: { date, source, medium,
// campaign, country (name), city, os, landing, sessions, engaged, seconds }. Two log lines: the comparison and the
// removed visits one by one (top 40). No browser: GA4 allows 9 dimensions and the host filter takes one.
function metaReviewCheck(filter, rows) {
  const group = () => ({ sessions: 0, engaged: 0, seconds: 0, os: new Map(), city: new Map(), country: new Map() });
  const g = { removed: group(), kept: group() };
  const detail = new Map();
  const bump = (m, k, n) => m.set(k, (m.get(k) || 0) + n);
  for (const r of rows || []) {
    if (!filter.isMeta(r.source, r.medium)) continue;
    const out = filter.check(r.date, r.source, r.medium, r.campaign, r.landing, r.country, r.city);
    const e = out ? g.removed : g.kept, n = Number(r.sessions) || 0;
    e.sessions += n; e.engaged += Number(r.engaged) || 0; e.seconds += Number(r.seconds) || 0;
    bump(e.os, r.os || '(not set)', n);
    bump(e.city, `${r.city || '(not set)'} (${r.country})`, n); bump(e.country, r.country, n);
    if (out) {
      const k = `${r.date} ${r.country}/${r.city} | ${r.os} | ${r.source}/${r.medium} ${r.campaign} ${String(r.landing || '').split('?')[0]}`;
      const d = detail.get(k) || { sessions: 0, engaged: 0, seconds: 0 };
      d.sessions += n; d.engaged += Number(r.engaged) || 0; d.seconds += Number(r.seconds) || 0;
      detail.set(k, d);
    }
  }
  const top = (m, k = 8) => [...m].sort((a, b) => b[1] - a[1]).slice(0, k).map(([x, n]) => `${x} ${n}`).join(', ') || 'none';
  const pct = (a, b) => (b ? `${Math.round((100 * a) / b)}%` : '-');
  const about = (e) => `${e.sessions} sessions, engaged ${pct(e.engaged, e.sessions)}, ${e.sessions ? Math.round(e.seconds / e.sessions) : 0} s on page per session | system ${top(e.os, 5)} | countries ${top(e.country, 6)} | cities ${top(e.city)}`;
  return [
    `REMOVED ${about(g.removed)} || KEPT ${about(g.kept)}`,
    [...detail].sort((a, b) => b[1].sessions - a[1].sessions).slice(0, 40).map(([k, d]) => `${k} = ${d.sessions} (engaged ${d.engaged}, ${d.seconds} s)`).join('; ') || 'none',
  ];
}
function utmAttributionSnapshots(from, to, rows, truncated, available = true) {
  const kept = rows.slice(0, UTM_ATTRIBUTION_MAX_ROWS);
  const parts = chunkSnapshots('utm_attribution', from, to, kept, UTM_ATTRIBUTION_NOTE);
  const out = parts.map((s, i) => (i === 0 ? { ...s, key: 'utm_attribution' } : s));
  if (!out.length) out.push({ key: 'utm_attribution', from, to, note: UTM_ATTRIBUTION_NOTE, rows: [] });
  out.push({ key: 'utm_attribution_coverage', from, to, rows: [{ available: !!available, rows: kept.length, parts: Math.max(1, parts.length), truncated: !!truncated || rows.length > kept.length }] });
  return out;
}

// Idea funnel check (asked 2026-12-14, log only): why so few idea_submitted reach analysis_ready. Runs inside the
// PostHog sync, writes nothing to the store and changes no metric. It logs lines starting "posthog idea funnel check"
// with counts, event names and property key names only: never idea text, emails, names, ids or URLs with ids.
// People with idea_submitted since IDEA_CHECK_FROM; internal (account type), tests (first-touch UTM) and qa_probe
// events left out like the builder reports. One complete pass per process (at most 3 tries), so the regular syncs
// do not repeat it.
const IDEA_CHECK_FROM = '2026-11-15';
const ideaCheckState = { tries: 0, done: false };
async function ideaFunnelCheck(q, { to, accountType, firstTouchUtm, notTestUtm }) {
  if (ideaCheckState.done || ideaCheckState.tries >= 3) return;
  ideaCheckState.tries += 1;
  let failed = 0;
  const log = (part, value) => console.log(`posthog idea funnel check ${IDEA_CHECK_FROM}..${to} ${part}: ${typeof value === 'string' ? value : JSON.stringify(value)}`);
  const skip = (part, e) => { failed += 1; console.warn(`posthog idea funnel check ${part} skipped:`, e && e.message); };
  const win = (t) => `${t} >= toDate('${IDEA_CHECK_FROM}') AND ${t} < addDays(toDate('${to}'), 1)`;
  const notQa = (p) => `coalesce(toString(${p}.qa_probe), '') NOT IN ('true', '1')`;
  const r1 = (x) => (x == null || !Number.isFinite(x) ? null : Math.round(x * 10) / 10);
  const quant = (xs, p) => {
    if (!xs.length) return null;
    const s = [...xs].sort((a, b) => a - b), i = (s.length - 1) * p, lo = Math.floor(i), hi = Math.ceil(i);
    return r1(s[lo] + (s[hi] - s[lo]) * (i - lo));
  };
  const pct = (a, b) => (b ? Math.round((1000 * a) / b) / 10 : null);
  const tally = (xs, k = 12) => {
    const m = new Map();
    for (const x of xs) m.set(x, (m.get(x) || 0) + 1);
    return Object.fromEntries([...m].sort((a, b) => b[1] - a[1]).slice(0, k));
  };
  const group = (source, medium) => {
    const s = String(source || '').toLowerCase(), m = String(medium || '').toLowerCase();
    return s === 'an' ? 'meta_an' : s === 'google' && m === 'cpc' ? 'google_cpc' : 'rest';
  };
  const GROUPS = ['all', 'meta_an', 'google_cpc', 'rest'];
  const minsBucket = (m) => (m < 1 ? '<1m' : m < 5 ? '1-5m' : m < 15 ? '5-15m' : m < 60 ? '15-60m' : m < 1440 ? '1-24h' : '>24h');
  const hostBucket = (h) => {
    const v = String(h || '').toLowerCase();
    return !v ? 'none' : SITE_HOSTS.includes(v) ? 'site' : v.endsWith('.portal.think4ever.com') ? 'portal-sub' : v.endsWith('think4ever.com') ? 'other-t4e' : 'other';
  };
  // A page as a pattern: known hosts only, segments with digits or longer than 24 characters masked, no query string.
  const pagePattern = (u) => {
    const s = String(u || '');
    if (!s) return '(none)';
    const m = s.match(/^https?:\/\/([^/?#]+)(.*)$/i);
    const host = m ? m[1].toLowerCase() : '', rest = m ? m[2] : s;
    const hb = hostBucket(host) === 'site' ? host : hostBucket(host);
    const clean = (p) => p.split('?')[0].split('/').map((seg) => (/\d/.test(seg) || seg.length > 24 ? ':x' : seg)).join('/').slice(0, 60);
    const [path, hash] = rest.split('#');
    return `${hb}${clean(path || '')}${hash != null ? `#${clean(hash)}` : ''}`;
  };
  // Patterns seen for fewer than 2 people are folded into (other), so a single person's page never shows.
  const tallyShared = (xs, k = 10) => {
    const t = tally(xs, 1000), out = {};
    let other = 0;
    for (const [x, n] of Object.entries(t)) { if (n >= 2 && Object.keys(out).length < k) out[x] = n; else other += n; }
    if (other) out['(other)'] = other;
    return out;
  };

  // A: the step events with their properties, one pass, analysed here (Q1, Q3, Q5).
  const people = new Map(), rawEvents = {};
  try {
    const steps = ['idea_submitted', 'analysis_ready', 'first_step_chosen', 'project_imported', 'ui_built', 'deploy_completed', 'credits_used'];
    const a = await q(`SELECT event, toUnixTimestamp(timestamp) AS ts, toString(person_id) AS pid, properties AS props, ${accountType} AS account_type,
        ${firstTouchUtm('utm_source')} AS source, ${firstTouchUtm('utm_medium')} AS medium, ${firstTouchUtm('utm_campaign')} AS campaign
      FROM events WHERE event IN (${steps.map((e) => `'${e}'`).join(', ')}) AND ${win('timestamp')} AND ${notQa('properties')}
      ORDER BY timestamp LIMIT 6000`);
    if (a.hasMore === true) console.warn('posthog idea funnel check A hit its row limit; the newest events are missing');
    for (const [event, ts, pid, props, type, source, medium, campaign] of a.results || []) {
      rawEvents[event] = (rawEvents[event] || 0) + 1;
      let p = props;
      if (typeof p === 'string') { try { p = JSON.parse(p); } catch (e) { p = {}; } }
      if (!people.has(pid)) people.set(pid, { type, source, medium, campaign, ev: [] });
      const o = people.get(pid);
      if (o.source === '(not set)' && source && source !== '(not set)') Object.assign(o, { source, medium, campaign });
      o.ev.push({ event, ts: Number(ts), p: p && typeof p === 'object' ? p : {} });
    }
  } catch (e) { skip('A', e); }

  // Q1 / Q5: people with idea_submitted, analysis_ready after their first idea, time between, ideas per person.
  const cohort = new Map();
  let internalPeople = 0, testPeople = 0, readyNoIdea = 0, readyPeople = 0;
  for (const [pid, o] of people) {
    if (o.type === 'Internal') { internalPeople += 1; continue; }
    if (channels.isTest({ source: o.source, medium: o.medium, campaign: o.campaign })) { testPeople += 1; continue; }
    o.ev.sort((x, y) => x.ts - y.ts);
    const ideas = o.ev.filter((x) => x.event === 'idea_submitted'), readies = o.ev.filter((x) => x.event === 'analysis_ready');
    if (readies.length) readyPeople += 1;
    if (!ideas.length) { if (readies.length) readyNoIdea += 1; continue; }
    const fi = ideas[0].ts, after = readies.filter((x) => x.ts >= fi);
    // Each idea is paired with the first analysis_ready after it and before the person's next idea.
    ideas.forEach((x, i) => {
      const next = i + 1 < ideas.length ? ideas[i + 1].ts : Infinity, r = readies.find((y) => y.ts >= x.ts && y.ts < next);
      x.conv = !!r; x.mins = r ? (r.ts - x.ts) / 60 : null; x.dup = i > 0 && x.ts - ideas[i - 1].ts < 60;
    });
    cohort.set(pid, { g: group(o.source, o.medium), fi, ideas, readies, ready: after.length > 0, mins: after.length ? (after[0].ts - fi) / 60 : null, o,
      builder: o.ev.some((x) => ['project_imported', 'ui_built', 'deploy_completed'].includes(x.event)) });
  }
  if (people.size) {
    const nowS = Date.now() / 1000, q1 = {}, perIdea = {};
    for (const g of GROUPS) {
      const cs = [...cohort.values()].filter((c) => g === 'all' || c.g === g), mins = cs.filter((c) => c.ready).map((c) => c.mins);
      const ideas = cs.flatMap((c) => c.ideas), conv = ideas.filter((x) => x.conv);
      q1[g] = { people: cs.length, ready_after: mins.length, pct: pct(mins.length, cs.length), median_min: quant(mins, 0.5), p90_min: quant(mins, 0.9),
        min_min: quant(mins, 0), max_min: quant(mins, 1), ready_mins: tally(mins.map(minsBucket)),
        ideas_2plus: cs.filter((c) => c.ideas.length >= 2).length, ideas_3plus: cs.filter((c) => c.ideas.length >= 3).length,
        ready_if_1_idea: `${cs.filter((c) => c.ideas.length === 1 && c.ready).length}/${cs.filter((c) => c.ideas.length === 1).length}`,
        ready_if_2plus: `${cs.filter((c) => c.ideas.length >= 2 && c.ready).length}/${cs.filter((c) => c.ideas.length >= 2).length}`,
        ready_only_before_idea: cs.filter((c) => !c.ready && c.readies.length).length, builder_step: cs.filter((c) => c.builder).length,
        first_idea_last_24h: cs.filter((c) => nowS - c.fi < 86400).length };
      perIdea[g] = { ideas: ideas.length, converted: conv.length, pct: pct(conv.length, ideas.length), median_min: quant(conv.map((x) => x.mins), 0.5),
        p90_min: quant(conv.map((x) => x.mins), 0.9), resubmits_within_60s: ideas.filter((x) => x.dup).length };
    }
    log('Q1 events read (all hosts, before exclusions)', rawEvents);
    log('Q1 people excluded', { internal: internalPeople, test: testPeople, analysis_ready_people: readyPeople, analysis_ready_without_idea_in_window: readyNoIdea });
    log('Q1+Q5 people with idea_submitted, by first-touch group (meta_an = utm_source an, google_cpc = google/cpc)', q1);
    log('Q1+Q5 per idea (paired with the next analysis_ready before the next idea)', perIdea);
  }

  // Q3: property keys on idea_submitted, analysis_ready and first_step_chosen. Values only for short, low-cardinality,
  // non-personal keys; numbers as quantiles; free text as length only.
  try {
    if (cohort.size || people.size) {
      const ANY_SEG = new Set(['email', 'mail', 'phone', 'ip', 'postal', 'latitude', 'longitude', 'address', 'city', 'url', 'referrer', 'referer', 'token', 'password', 'secret', 'agent', 'fbclid', 'gclid', 'fbc', 'fbp', 'cookie']);
      const LAST_SEG = new Set(['name', 'text', 'idea', 'prompt', 'description', 'desc', 'content', 'message', 'body', 'query', 'search', 'title', 'path', 'pathname', 'id', 'ids', 'uuid', 'username', 'company', 'href', 'input', 'value', 'answer', 'note', 'notes', 'comment', 'summary', 'term']);
      const SAFE_DOLLAR = new Set(['$lib', '$lib_version', '$browser', '$os', '$device_type', '$geoip_country_code', '$browser_language', '$browser_language_prefix', '$timezone']);
      const personal = (k) => { const segs = String(k).replace(/^\$+/, '').toLowerCase().split(/[_.\-$]+/).filter(Boolean); return segs.some((s) => ANY_SEG.has(s)) || LAST_SEG.has(segs[segs.length - 1]); };
      const isNum = (v) => typeof v === 'number' || (typeof v === 'string' && v.trim() !== '' && v.length < 16 && Number.isFinite(Number(v)));
      const lenBucket = (n) => (n < 20 ? '<20' : n < 40 ? '20-39' : n < 100 ? '40-99' : n < 300 ? '100-299' : '300+');
      const kept = [...people].filter(([pid]) => cohort.has(pid) || (people.get(pid).type !== 'Internal' && !channels.isTest(people.get(pid))));
      const byEvent = (name) => kept.flatMap(([pid, o]) => o.ev.filter((x) => x.event === name).map((x) => ({ ...x, pid })));
      const describe = (name, evs) => {
        const keys = new Map();
        for (const x of evs) for (const [k, v] of Object.entries(x.p)) { if (!keys.has(k)) keys.set(k, []); keys.get(k).push({ v, x }); }
        const lines = [], dollarNames = [], conv = {}, low = [], num = [], shownBy = {};
        for (const [k, vs] of [...keys].sort((a, b) => b[1].length - a[1].length)) {
          const n = vs.length, vals = vs.map((y) => y.v).filter((v) => v != null && v !== '');
          if (k.startsWith('$') && !SAFE_DOLLAR.has(k)) {
            if (k === '$host') { lines.push(`$host n=${n} ${JSON.stringify(tally(vs.map((y) => hostBucket(y.v))))}`); continue; }
            if ((k === '$set' || k === '$set_once') && vals[0] && typeof vals[0] === 'object') {
              lines.push(`${k} n=${n} keys ${[...new Set(vals.flatMap((v) => (v && typeof v === 'object' ? Object.keys(v) : [])))].slice(0, 40).join(',')}`);
              continue;
            }
            dollarNames.push(k); continue;
          }
          if (!vals.length) { lines.push(`${k} n=${n} empty`); continue; }
          if (vals.every((v) => typeof v === 'object')) { lines.push(`${k} n=${n} ${Array.isArray(vals[0]) ? 'array' : 'object'}`); continue; }
          if (vals.every((v) => typeof v === 'boolean' || v === 'true' || v === 'false')) {
            const t = tally(vals.map(String)); lines.push(`${k} n=${n} bool ${JSON.stringify(t)}`);
            if (name === 'idea_submitted') conv[k] = convBy(vs, (v) => String(v));
            continue;
          }
          if (!personal(k) && vals.every(isNum)) {
            const nums = vals.map(Number);
            num.push(k);
            lines.push(`${k} n=${n} number p0 ${quant(nums, 0)} p25 ${quant(nums, 0.25)} p50 ${quant(nums, 0.5)} p75 ${quant(nums, 0.75)} p90 ${quant(nums, 0.9)} max ${quant(nums, 1)}`);
            if (name === 'idea_submitted') {
              const cut = [quant(nums, 0.25), quant(nums, 0.5), quant(nums, 0.75)];
              conv[k] = convBy(vs, (v) => (!isNum(v) ? '(none)' : Number(v) <= cut[0] ? `<=${cut[0]}` : Number(v) <= cut[1] ? `<=${cut[1]}` : Number(v) <= cut[2] ? `<=${cut[2]}` : `>${cut[2]}`));
            }
            continue;
          }
          const strs = vals.map(String), distinct = new Set(strs).size, maxLen = Math.max(...strs.map((s) => s.length));
          const lowCard = !personal(k) && distinct <= 15 && maxLen <= 40 && !strs.some((s) => s.includes('@')) && (distinct <= 3 || distinct * 2 <= n);
          if (lowCard) {
            const t = tally(strs, 15), shown = {};
            for (const [v, c] of Object.entries(t)) { if (c >= 2 || /^[\w.:-]{1,32}$/.test(v)) shown[v] = c; else shown['(other)'] = (shown['(other)'] || 0) + c; }
            lines.push(`${k} n=${n} values ${JSON.stringify(shown)}`);
            low.push(k); shownBy[k] = new Set(Object.keys(shown));
            if (name === 'idea_submitted') conv[k] = convBy(vs, (v) => (Object.prototype.hasOwnProperty.call(shown, String(v)) ? String(v) : '(other)'));
          } else {
            lines.push(`${k} n=${n} text distinct ${distinct} length p50 ${quant(strs.map((s) => s.length), 0.5)} p90 ${quant(strs.map((s) => s.length), 0.9)} max ${maxLen}${personal(k) ? ' (personal or free text: no values)' : ''}`);
            if (name === 'idea_submitted' && !isNum(vals[0]) && maxLen > 40 && !/(^|_)(id|uuid)$/i.test(k)) conv[`${k} length`] = convBy(vs, (v) => (v == null ? '(none)' : lenBucket(String(v).length)));
          }
        }
        log(`Q3 ${name} keys (${evs.length} events)`, lines.join(' | ') + (dollarNames.length ? ` | other $ keys (names only): ${dollarNames.join(',')}` : ''));
        if (Object.keys(conv).length) log(`Q3 ${name} ideas converted to analysis_ready by key value (converted/ideas)`, conv);
        return { low, num, shown: shownBy };
      };
      // Ideas by a key's value: converted/ideas, each idea paired as in Q1.
      function convBy(vs, keyOf) {
        const out = {};
        for (const { v, x } of vs) {
          if (x.conv == null) continue;
          const b = keyOf(v), o = out[b] || (out[b] = [0, 0]);
          o[1] += 1; if (x.conv) o[0] += 1;
        }
        return Object.fromEntries(Object.entries(out).map(([b, [c, n]]) => [b, `${c}/${n}`]));
      }
      // Idea events carry conv (paired in Q1), so conversion is read per idea.
      const ideaEvs = byEvent('idea_submitted');
      describe('idea_submitted', ideaEvs);
      const readyEvs = byEvent('analysis_ready');
      describe('analysis_ready', readyEvs);
      const stepEvs = byEvent('first_step_chosen');
      describe('first_step_chosen', stepEvs);
      // credits_used after the first idea: its low-cardinality values and numbers, people with and without analysis_ready.
      const creditEvs = byEvent('credits_used');
      const creditKeys = describe('credits_used', creditEvs);
      const credit = {};
      for (const label of ['not_ready', 'ready']) {
        const evs = creditEvs.filter((x) => { const c = cohort.get(x.pid); return c && c.ready === (label === 'ready') && x.ts > c.fi; });
        const o = { events: evs.length, people: new Set(evs.map((x) => x.pid)).size };
        for (const k of creditKeys.low) o[k] = tally(evs.map((x) => (creditKeys.shown[k].has(String(x.p[k])) ? String(x.p[k]) : '(other)')));
        for (const k of creditKeys.num) { const nums = evs.map((x) => x.p[k]).filter(isNum).map(Number); o[k] = { sum: r1(nums.reduce((a, b) => a + b, 0)), p50: quant(nums, 0.5), p90: quant(nums, 0.9) }; }
        credit[label] = o;
      }
      log('Q2 credits_used after the first idea, by analysis_ready after it', credit);
      // Shared id-like keys between ideas and analyses: how many analyses carry the id of one of the same person's ideas.
      const idKeys = [...new Set(readyEvs.flatMap((x) => Object.keys(x.p)))].filter((k) => (/(^|_)(id|uuid)$/i.test(k) && !/user|distinct|insert|device|window|pageview/i.test(k)) || k === '$session_id');
      const links = {};
      for (const k of idKeys) {
        const withKey = readyEvs.filter((x) => x.p[k] != null && x.p[k] !== '');
        const matched = withKey.filter((x) => ideaEvs.some((y) => y.pid === x.pid && y.p[k] != null && String(y.p[k]) === String(x.p[k]))).length;
        const ideasWithKey = ideaEvs.filter((y) => y.p[k] != null && y.p[k] !== '').length;
        links[k] = { analyses_with_key: withKey.length, matching_an_idea_of_same_person: matched, ideas_with_key: ideasWithKey };
      }
      log('Q3 id keys shared by analysis_ready and idea_submitted', Object.keys(links).length ? links : 'none');
      // first_step_chosen: the person's first choice, then idea and analysis later (people).
      const choiceKeys = [...new Set(stepEvs.flatMap((x) => Object.keys(x.p)))].filter((k) => !k.startsWith('$') && !personal(k));
      const choices = {};
      for (const k of choiceKeys) {
        const firstBy = new Map();
        for (const x of stepEvs) if (!firstBy.has(x.pid)) firstBy.set(x.pid, x);
        const vals = [...firstBy.values()].map((x) => x.p[k]).filter((v) => v != null && v !== '').map(String);
        const distinct = new Set(vals).size;
        if (!vals.length || distinct > 15 || vals.some((v) => v.length > 40 || v.includes('@'))) continue;
        const out = {};
        for (const [pid, x] of firstBy) {
          const v = x.p[k] == null || x.p[k] === '' ? '(none)' : String(x.p[k]), o = out[v] || (out[v] = { people: 0, idea_after: 0, analysis_ready_after: 0 });
          const c = cohort.get(pid);
          o.people += 1;
          if (c && c.ideas.some((y) => y.ts >= x.ts)) o.idea_after += 1;
          if (c && c.readies.some((y) => y.ts >= x.ts)) o.analysis_ready_after += 1;
        }
        choices[k] = Object.fromEntries(Object.entries(out).filter(([v, o]) => o.people >= 2 || /^[\w.:-]{1,32}$/.test(v)));
      }
      log('Q3 first_step_chosen first choice per person -> idea / analysis later (people)', Object.keys(choices).length ? choices : 'no low-cardinality key');
    }
  } catch (e) { skip('Q3', e); }

  // Q5 cross-check in SQL (no JS pairing): the same people by first-touch group.
  try {
    const e5 = await q(`SELECT src, count() AS people, countIf(n_ideas >= 2) AS ideas_2plus, sum(n_ideas) AS ideas, countIf(n_ready > 0 AND lr >= fi) AS ready_after, countIf(n_ready > 0) AS ready_any FROM (
        SELECT multiIf(lower(source) = 'an', 'meta_an', lower(source) = 'google' AND lower(medium) = 'cpc', 'google_cpc', 'rest') AS src, n_ideas, n_ready, fi, lr FROM (
          SELECT person_id, countIf(event = 'idea_submitted') AS n_ideas, countIf(event = 'analysis_ready') AS n_ready,
            minIf(timestamp, event = 'idea_submitted') AS fi, maxIf(timestamp, event = 'analysis_ready') AS lr,
            argMin(${accountType}, tuple(timestamp, uuid)) AS account_type,
            any(${firstTouchUtm('utm_source')}) AS source, any(${firstTouchUtm('utm_medium')}) AS medium, any(${firstTouchUtm('utm_campaign')}) AS campaign
          FROM events WHERE event IN ('idea_submitted', 'analysis_ready') AND ${win('timestamp')} AND ${notQa('properties')} GROUP BY person_id)
        WHERE n_ideas > 0 AND account_type != 'Internal' AND ${notTestUtm})
      GROUP BY src ORDER BY src LIMIT 10`);
    log('Q5 SQL cross-check [src, people, ideas_2plus, ideas, ready_after, ready_any]', e5.results || []);
  } catch (e) { skip('Q5 SQL', e); }

  // Q4: event names with analysis / blueprint / concept / idea / credit / error / fail (and kin), every host, plus every
  // custom event name, with events, people and internal events.
  try {
    const KW = ['analy', 'blueprint', 'concept', 'idea', 'credit', 'error', 'fail', 'exception', 'timeout', 'abort', 'cancel', 'retry', 'generat', 'workspace', 'quota', 'limit', 'paywall', 'upgrade', 'insufficient', 'stuck'];
    const like = KW.map((k) => `lower(event) LIKE '%${k}%'`).join(' OR ');
    const c4 = await q(`SELECT event, count() AS n, count(DISTINCT person_id) AS people, countIf(${accountType} = 'Internal') AS internal_events
      FROM events WHERE ${win('timestamp')} AND (event NOT LIKE '$%' OR event IN ('$exception', '$rageclick', '$dead_click') OR ${like})
      GROUP BY event ORDER BY n DESC LIMIT 300`);
    const rows = c4.results || [], hit = (ev) => KW.some((k) => String(ev).toLowerCase().includes(k));
    log('Q4 keyword events [event, events, people, internal events]', rows.filter(([ev]) => hit(ev) || String(ev).startsWith('$')));
    log('Q4 every custom event, all hosts [event, events, people, internal events]', rows.filter(([ev]) => !String(ev).startsWith('$') && !hit(ev)));
  } catch (e) { skip('Q4', e); }
  try {
    const hostExpr = `lower(coalesce(toString(properties.$host), ''))`;
    const d4 = await q(`SELECT coalesce(nullIf(toString(properties.$exception_type), ''), nullIf(substring(toString(properties.$exception_types), 1, 60), ''), '(none)') AS t,
        multiIf(${hostExpr} = '', 'none', ${hostExpr} IN (${SITE_HOSTS.map((h) => `'${h}'`).join(', ')}), 'site', endsWith(${hostExpr}, '.portal.think4ever.com'), 'portal-sub', 'other') AS h,
        count() AS n, count(DISTINCT person_id) AS people
      FROM events WHERE event = '$exception' AND ${win('timestamp')} GROUP BY t, h ORDER BY n DESC LIMIT 20`);
    log('Q4 $exception by type and host [type, host, events, people]', d4.results || []);
  } catch (e) { skip('Q4 exceptions', e); }

  // Q2: what the people do after their first idea. One row per person (never logged), summed here by ready / not ready.
  const cohortSql = `SELECT person_id AS pid, min(timestamp) AS fi FROM events WHERE event = 'idea_submitted' AND ${win('timestamp')} AND ${notQa('properties')} GROUP BY person_id`;
  const inCohort = (pid) => (cohort.size ? cohort.has(pid) : true);
  const sumUp = (rows, isReady) => {
    const out = {};
    for (const label of ['not_ready', 'ready']) {
      const rs = rows.filter((r) => (label === 'ready') === isReady(r));
      const n = rs.length, has = (f) => rs.filter(f).length;
      out[label] = { people: n, any_event_after: has((r) => r.n_after > 0), next_event: tally(rs.map((r) => r.nxt || '(none)'), 10),
        next_custom_event: tally(rs.map((r) => r.nxt_custom || '(none)'), 10), credits_used_after: has((r) => r.credits_after > 0),
        credits_used_before_only: has((r) => r.credits_after === 0 && r.credits_before > 0), workspace_load_slow_any: has((r) => r.slow_any > 0),
        workspace_load_slow_after: has((r) => r.slow_after > 0), workspace_load_failed_any: has((r) => r.failed_any > 0),
        workspace_load_failed_after: has((r) => r.failed_after > 0), exception_after: has((r) => r.exc_after > 0), project_created_after: has((r) => r.proj_after > 0),
        back_on_later_day_any_event: has((r) => r.later_any > 0), back_on_later_day_pageview_or_sign_in: has((r) => r.later_visit > 0),
        same_day_minutes_after_idea: { p50: quant(rs.filter((r) => r.secs_same_day != null).map((r) => r.secs_same_day / 60), 0.5), p90: quant(rs.filter((r) => r.secs_same_day != null).map((r) => r.secs_same_day / 60), 0.9) },
        left_within_2_min: has((r) => r.secs_same_day != null && r.secs_same_day < 120),
        idea_page: tallyShared(rs.map((r) => pagePattern(r.idea_url))), last_page: tallyShared(rs.map((r) => pagePattern(r.last_url))) };
    }
    return out;
  };
  let q2done = false;
  try {
    const b1 = await q(`SELECT toString(c.pid) AS pid, argMinIf(e.event, e.timestamp, e.timestamp > c.fi) AS nxt,
        argMinIf(e.event, e.timestamp, e.timestamp > c.fi AND NOT startsWith(e.event, '$')) AS nxt_custom,
        countIf(e.timestamp > c.fi) AS n_after,
        countIf(e.event = 'credits_used' AND e.timestamp > c.fi) AS credits_after, countIf(e.event = 'credits_used' AND e.timestamp <= c.fi) AS credits_before,
        countIf(e.event = 'workspace_load_slow') AS slow_any, countIf(e.event = 'workspace_load_slow' AND e.timestamp > c.fi) AS slow_after,
        countIf(e.event = 'workspace_load_failed') AS failed_any, countIf(e.event = 'workspace_load_failed' AND e.timestamp > c.fi) AS failed_after,
        countIf(e.event = '$exception' AND e.timestamp > c.fi) AS exc_after, countIf(e.event = 'project_created' AND e.timestamp > c.fi) AS proj_after,
        countIf(toDate(e.timestamp) > toDate(c.fi)) AS later_any, countIf(toDate(e.timestamp) > toDate(c.fi) AND e.event IN ('$pageview', 'signed_in')) AS later_visit,
        dateDiff('second', c.fi, maxIf(e.timestamp, toDate(e.timestamp) = toDate(c.fi))) AS secs_same_day,
        argMaxIf(toString(e.properties.$current_url), e.timestamp, e.event = '$pageview' AND e.timestamp <= c.fi) AS idea_url,
        argMaxIf(toString(e.properties.$current_url), e.timestamp, e.event = '$pageview') AS last_url,
        countIf(e.event = 'analysis_ready' AND e.timestamp >= c.fi) AS ready_b
      FROM events AS e INNER JOIN (${cohortSql}) AS c ON e.person_id = c.pid
      WHERE ${win('e.timestamp')}
      GROUP BY c.pid, c.fi LIMIT 5000`);
    const cols = b1.columns || [];
    const rows = (b1.results || []).map((r) => Object.fromEntries(cols.map((c, i) => [c, r[i]]))).filter((r) => inCohort(r.pid));
    for (const r of rows) for (const k of Object.keys(r)) if (!['pid', 'nxt', 'nxt_custom', 'idea_url', 'last_url'].includes(k)) r[k] = r[k] == null ? null : Number(r[k]);
    log(`Q2 after the first idea, by analysis_ready after it (people; ${cohort.size ? 'internal and tests left out' : 'A failed: NOT filtered'})`, sumUp(rows, (r) => (cohort.size ? cohort.get(r.pid).ready : r.ready_b > 0)));
    q2done = true;
  } catch (e) { skip('Q2 join', e); }
  // Fallback without a join: per person and event, first and last time; "after" means the last one is after the idea.
  if (!q2done && cohort.size) {
    try {
      const ids = [...cohort.keys()].filter((id) => /^[0-9a-f-]{36}$/i.test(id)).map((id) => `'${id}'`).join(', ');
      const b3 = await q(`SELECT toString(person_id) AS pid, event, count() AS n, toUnixTimestamp(min(timestamp)) AS t0, toUnixTimestamp(max(timestamp)) AS t1
        FROM events WHERE ${win('timestamp')} AND toString(person_id) IN (${ids}) GROUP BY person_id, event LIMIT 30000`);
      const day = (t) => new Date((Number(t) - 5 * 3600) * 1000).toISOString().slice(0, 10);
      const per = new Map();
      for (const [pid, event, n, t0, t1] of b3.results || []) { if (!per.has(pid)) per.set(pid, []); per.get(pid).push({ event, n: Number(n), t0: Number(t0), t1: Number(t1) }); }
      const rows = [...per].filter(([pid]) => cohort.has(pid)).map(([pid, evs]) => {
        const fi = cohort.get(pid).fi, after = evs.filter((x) => x.t1 > fi), ev = (name) => evs.find((x) => x.event === name);
        const firstAfter = after.filter((x) => x.t0 > fi).sort((a, b) => a.t0 - b.t0);
        return { pid, n_after: after.length, nxt: firstAfter[0] ? firstAfter[0].event : null, nxt_custom: (firstAfter.find((x) => !x.event.startsWith('$')) || {}).event || null,
          credits_after: ev('credits_used') && ev('credits_used').t1 > fi ? 1 : 0, credits_before: ev('credits_used') && ev('credits_used').t0 <= fi ? 1 : 0,
          slow_any: ev('workspace_load_slow') ? 1 : 0, slow_after: ev('workspace_load_slow') && ev('workspace_load_slow').t1 > fi ? 1 : 0,
          failed_any: ev('workspace_load_failed') ? 1 : 0, failed_after: ev('workspace_load_failed') && ev('workspace_load_failed').t1 > fi ? 1 : 0,
          exc_after: ev('$exception') && ev('$exception').t1 > fi ? 1 : 0, proj_after: ev('project_created') && ev('project_created').t1 > fi ? 1 : 0,
          later_any: evs.some((x) => day(x.t1) > day(fi)) ? 1 : 0, later_visit: evs.some((x) => ['$pageview', 'signed_in'].includes(x.event) && day(x.t1) > day(fi)) ? 1 : 0,
          secs_same_day: null, idea_url: '', last_url: '' };
      });
      log('Q2 fallback (no join; next event approximate; days in Bogota time)', sumUp(rows, (r) => cohort.get(r.pid).ready));
    } catch (e) { skip('Q2 fallback', e); }
  }
  // Q2: the event names after the first idea of people without analysis_ready (events and people).
  try {
    const ids = [...cohort].filter(([, c]) => !c.ready).map(([id]) => id).filter((id) => /^[0-9a-f-]{36}$/i.test(id)).map((id) => `'${id}'`).join(', ');
    if (ids) {
      const b2 = await q(`SELECT e.event AS event, count() AS n, count(DISTINCT e.person_id) AS people
        FROM events AS e INNER JOIN (SELECT person_id AS pid, min(timestamp) AS fi FROM events WHERE event = 'idea_submitted' AND ${win('timestamp')} AND ${notQa('properties')}
          AND toString(person_id) IN (${ids}) GROUP BY person_id) AS c ON e.person_id = c.pid
        WHERE ${win('e.timestamp')} AND e.timestamp > c.fi
        GROUP BY event ORDER BY people DESC, n DESC LIMIT 40`);
      log('Q2 events after the first idea, people without analysis_ready [event, events, people]', b2.results || []);
    }
  } catch (e) { skip('Q2 events after', e); }
  if (!failed) ideaCheckState.done = true;
}

async function http(url, opts = {}) {
  const r = await fetch(url, opts);
  const text = await r.text();
  if (!r.ok) throw new Error(`${r.status} ${text.slice(0, 200)}`);
  return text ? JSON.parse(text) : {};
}

// Last good Clarity export, used to stay under Clarity's daily API limit. at is the time of that request,
// pausedAt the time of the last 429; warm says the last stored pull was already read after a restart.
const clarityCache = { at: 0, data: null, pausedAt: 0, warm: false };
const CLARITY_URL = 'https://www.clarity.ms/export-data/api/v1/project-live-insights';
// Each call returns every metric. The two breakdowns are what the Landing and Rocket tabs need beyond the totals:
// errors per app, and channel / campaign / app. by_acquisition asked for the URL as its third dimension until
// 2026-12-07: Meta adds a different fbclid to every visit, so each session was a row of its own and the snapshot
// (1000 rows at most, see chunkSnapshots) filled up with DeadClickCount rows only. The app (Browser) took its place,
// so the Rocket tab and the LATAM Landing tab each show time, scroll and errors by app for their own campaigns.
const CLARITY_CALLS = [
  { key: 'live_insights', query: 'numOfDays=3' },
  { key: 'by_browser', query: 'numOfDays=3&dimension1=Browser' },
  { key: 'by_acquisition', query: 'numOfDays=3&dimension1=Channel&dimension2=Campaign&dimension3=Browser' },
];
// The metrics kept per breakdown, stored in this order: if a breakdown ever passes 1000 rows, the rows cut are the
// last metric's (dead clicks), never the sessions.
const CLARITY_KEEP = {
  by_browser: new Set(['Traffic', 'ScrollDepth', 'ScriptErrorCount', 'DeadClickCount', 'EngagementTime', 'RageClickCount']),
  by_acquisition: new Set(['Traffic', 'ScriptErrorCount', 'EngagementTime', 'ScrollDepth', 'DeadClickCount']),
};
// Three requests per refresh, and sync runs every few hours, so the floor is 20 hours
// (10 requests per project per day). A higher CLARITY_CACHE_HOURS still waits longer.
function clarityTtlMs() {
  const hours = Number(process.env.CLARITY_CACHE_HOURS);
  const configured = Number.isFinite(hours) && hours >= 0 ? hours : 3;
  return Math.max(configured, 20) * 36e5;
}
function flattenClarity(res, key) {
  const keep = CLARITY_KEEP[key];
  const list = Array.isArray(res) ? res : [];
  // With a keep list the metrics go in its order (CLARITY_KEEP); without one, in Clarity's order.
  const metrics = keep ? [...keep].flatMap((name) => list.filter((m) => m.metricName === name)) : list;
  const rows = [];
  for (const m of metrics) for (const info of m.information || []) rows.push({ metric: m.metricName, ...info });
  return rows;
}
// A failed call keeps the previous snapshot for that key, so a later ingest
// does not delete the last good breakdown.
function assembleClarity(from, to, results, previous) {
  const snapshots = [];
  for (const call of CLARITY_CALLS) {
    const got = (results || []).find((r) => r.key === call.key && Array.isArray(r.rows));
    if (got) snapshots.push({ key: call.key, from, to, rows: got.rows });
    else {
      const kept = (previous || []).find((s) => s.key === call.key);
      if (kept) snapshots.push({ key: call.key, from: kept.from, to: kept.to, rows: kept.rows || [] });
    }
  }
  return snapshots;
}
// After a restart the memory is empty, so the last stored pull fills it once and a restart inside the window spends
// no request. Until 2026-12-09 each restart spent three: the restarts of 12-08 and 12-09 used up the daily limit,
// and every sync after them got a 429.
async function clarityWarmStart() {
  clarityCache.warm = true;
  try {
    const store = require('./store');
    const saved = (await store.list('snapshot')).filter((s) => s.source === 'clarity');
    const newest = (key) => saved.filter((s) => s.key === key)
      .sort((a, b) => String(b.pulled_at || '').localeCompare(String(a.pulled_at || '')))[0];
    const snapshots = CLARITY_CALLS.map((c) => newest(c.key)).filter(Boolean);
    const base = snapshots.find((s) => s.key === 'live_insights');
    const at = base ? Date.parse(base.pulled_at || '') : NaN;
    if (!Number.isFinite(at)) return;
    clarityCache.at = at;
    clarityCache.data = {
      source: 'clarity', from: base.from, to: base.to, pulled_at: new Date(at).toISOString(), metrics: [],
      snapshots: snapshots.map((s) => ({ key: s.key, from: s.from, to: s.to, rows: s.rows || [] })),
    };
  } catch (e) { console.warn('clarity could not read the last stored pull:', e.message); }
}

// Plan and credit properties the platform writes on each HubSpot contact.
const T4E_PROPS = ['t4e_credits_used', 't4e_credits_remaining', 't4e_last_credit_used_at', 't4e_plan_name', 't4e_subscription_status', 't4e_subscription_started_at', 't4e_subscription_cancelled_at'];
const bogotaDay = (v) => {
  if (v == null || v === '') return null;
  const ms = /^\d+$/.test(String(v)) ? Number(v) : Date.parse(v);
  return Number.isFinite(ms) ? new Date(ms - 5 * 3600e3).toISOString().slice(0, 10) : null;
};
// HubSpot's CRM search allows a few requests per second per account, shared with every other app
// on the portal, so each page waits a moment and a 429 is retried with a longer wait.
const pause = (ms) => new Promise((r) => setTimeout(r, ms));
async function searchPaced(H, body, waits = [1100, 2500, 5000]) {
  for (let i = 0; ; i++) {
    await pause(waits[i]);
    try {
      return await http('https://api.hubapi.com/crm/v3/objects/contacts/search', { method: 'POST', headers: H, body: JSON.stringify(body) });
    } catch (e) {
      if (!/^429 /.test(e.message) || i >= waits.length - 1) throw e;
    }
  }
}
// Every contact that carries a plan, a status or a credit count, on any site and of any age.
// summary = the aggregate, with no identifier. users = the accounts that used credits (productUsage.creditUsers,
// 2026-12-13): portal user id, email (asked the same day), plan, credits, dates and utm_campaign; no name or contact id.
async function hubspotPlanCredits(H, today) {
  const has = (p) => ({ filters: [{ propertyName: p, operator: 'HAS_PROPERTY' }] });
  const contacts = [];
  let after;
  try {
    do {
      const body = { filterGroups: ['t4e_plan_name', 't4e_subscription_status', 't4e_credits_used', 't4e_credits_remaining'].map(has), properties: ['email', 'company', 'firstname', 'lastname', 'utm_source', 'utm_medium', 'utm_campaign', 't4e_user_id', 't4e_plan', 't4e_signup_at', 't4e_tags', 't4e_program', 't4e_dn_origin', ...T4E_PROPS], limit: 100, after };
      const res = await searchPaced(H, body);
      for (const c of res.results || []) {
        const p = c.properties || {};
        contacts.push({
          plan: p.t4e_plan_name, status: p.t4e_subscription_status,
          used: p.t4e_credits_used, remaining: p.t4e_credits_remaining,
          last_used: bogotaDay(p.t4e_last_credit_used_at), started: bogotaDay(p.t4e_subscription_started_at), cancelled: bogotaDay(p.t4e_subscription_cancelled_at),
          user_id: p.t4e_user_id, email: p.email, code: p.t4e_plan, signed_up: bogotaDay(p.t4e_signup_at), campaign: p.utm_campaign,
          tags: p.t4e_tags, program: p.t4e_program, dn_origin: p.t4e_dn_origin,
          // Test sign-ups (channels.isTest) are left out with the internal contacts, like in every PostHog step.
          internal: internal.isInternal({ email: p.email, company: p.company, name: [p.firstname, p.lastname].filter(Boolean).join(' ') })
            || channels.isTest({ source: p.utm_source, medium: p.utm_medium, campaign: p.utm_campaign }),
        });
      }
      after = res.paging && res.paging.next && res.paging.next.after;
    } while (after && contacts.length < 10000);
  } catch (e) {
    console.warn('hubspot: plan and credits search failed:', e.message);
    return { summary: { available: false, reason: `HubSpot plan and credits search failed: ${String(e.message).slice(0, 160)}` }, users: null };
  }
  return { summary: { available: true, as_of: today, truncated: !!after, ...productUsage.planCredits(contacts, today) }, users: productUsage.creditUsers(contacts, today), truncated: !!after };
}
// The credit_users snapshots: a head with the count and the number of parts (the view reads parts 1..N only, so a part
// left from a longer earlier list is never shown), then the rows in parts of SNAPSHOT_CHUNK.
function creditUserSnapshots(from, to, read) {
  if (!read.users) return [{ key: 'credit_users', from, to, rows: [{ available: false, reason: read.summary.reason }] }];
  const parts = chunkSnapshots('credit_users', from, to, read.users, 'Accounts that used credits: portal user id, email, plan, credits, dates, utm_campaign and the Early Builders mark. No name.');
  return [{ key: 'credit_users', from, to, rows: [{ available: true, accounts: read.users.length, parts: parts.length, truncated: read.truncated || read.users.length > parts.length * SNAPSHOT_CHUNK }],
    note: 'Who is using credits: the head of credit_users_1..N.' }, ...parts];
}
// The language the portal saved for each account of the launch days (t4e_locale), by email, for lib/launchReport.js
// (2026-12-11). Newest contacts first, at most LOCALE_PAGES pages. It stays in memory: the report stores only counts.
const LOCALE_PAGES = 60;
async function hubspotLocales() {
  if (!process.env.HUBSPOT_TOKEN) return null;
  const H = { Authorization: `Bearer ${process.env.HUBSPOT_TOKEN}`, 'Content-Type': 'application/json' };
  const created = (operator, ms) => ({ propertyName: 'createdate', operator, value: String(ms) }), saved = { propertyName: 't4e_locale', operator: 'HAS_PROPERTY' };
  const day = (d) => Date.parse(`${d}T05:00:00Z`), { KEEP, KEEP_LAST } = launch;
  const filterGroups = [{ filters: [saved, created('GTE', day(KEEP.from) - 864e5), created('LTE', day(KEEP.to) + 2 * 864e5)] }, { filters: [saved, created('GTE', Date.now() - (KEEP_LAST + 1) * 864e5)] }];
  const out = new Map();
  let after;
  for (let page = 0; page < LOCALE_PAGES; page++) {
    const res = await searchPaced(H, { filterGroups, properties: ['email', 't4e_locale'], sorts: [{ propertyName: 'createdate', direction: 'DESCENDING' }], limit: 100, after });
    for (const c of res.results || []) {
      const p = c.properties || {}, email = String(p.email || '').trim().toLowerCase();
      if (email && p.t4e_locale) out.set(email, p.t4e_locale);
    }
    after = res.paging && res.paging.next && res.paging.next.after;
    if (!after) break;
  }
  return out;
}

// Channel of an account from its first-touch UTMs (utm_*_first on the PostHog person): public/js/channels.js,
// the same rule as the Early Builders dashboard. One group per account, so the channels add up to Accounts created.
const accountOrigin = (utm) => channels.classify(utm);
// dim_value of ph_accounts_utm and ph_builders_utm: "source|medium|campaign|content", each part trimmed to
// 29 characters so the whole fits ingest's 120. A '|' inside a value is replaced, so the dashboard can split
// the key back into its four parts.
const accountUtmKey = (source, medium, campaign, content) => [source, medium, campaign, content]
  .map((v) => String(v == null || v === '' ? '(not set)' : v).replace(/\|/g, '/').slice(0, 29)).join('|');

const SRC_LABEL = { direct: 'Direct', email: 'Email', other: 'Other campaigns', paid: 'Paid search', 'paid-social': 'Paid social', referrals: 'Referrals', social: 'Organic social', organic: 'Organic search', offline: 'Offline' };

const connectors = {
  async hubspot() {
    const H = { Authorization: `Bearer ${process.env.HUBSPOT_TOKEN}`, 'Content-Type': 'application/json' };
    const from = LAUNCH, to = today();
    // These custom contact properties are optional. Configure the list only
    // after the fields have been created in HubSpot; requesting a property that
    // does not exist makes the CRM search fail.
    const utmProperties = String(process.env.HUBSPOT_UTM_PROPERTIES || '')
      .split(',').map((v) => v.trim()).filter((v) => /^[a-zA-Z0-9_]{1,100}$/.test(v));
    const daily = await http(`https://api.hubapi.com/analytics/v2/reports/sources/daily?start=${compact(from)}&end=${compact(to)}`, { headers: H });
    const metrics = [];
    for (const [date, rows] of Object.entries(daily)) {
      for (const x of Array.isArray(rows) ? rows : []) {
        if (!x.breakdown) continue;
        const dim_value = SRC_LABEL[x.breakdown] || x.breakdown;
        for (const [metric, key] of [['sessions', 'visits'], ['new_visitors', 'visitors'], ['pageviews', 'rawViews'], ['bounces', 'bounces'], ['contacts', 'contacts']]) {
          if (x[key]) metrics.push({ metric, date, dim: 'source', dim_value, value: x[key] });
        }
      }
    }
    const baseProps = [
      'email', 'createdate', 'hs_analytics_source', 'hs_analytics_source_data_1', 'hs_analytics_source_data_2',
      'hs_latest_source', 'hs_latest_source_data_1', 'hs_latest_source_data_2',
      'ip_country', 'country', 'recent_conversion_event_name',
      'company', 'firstname', 'lastname',
      'hs_analytics_first_url', 'hs_analytics_last_url',
    ];
    // Email -> internal of each form submission, in memory only: Early Builders crosses forms with invitations and
    // verified accounts by person (lib/earlyBuilders.js). It is never stored.
    const formEmails = new Map();
    const search = async (props) => {
    const events = [];
    let after;
    do {
      const body = {
        filterGroups: [{ filters: [{ propertyName: 'createdate', operator: 'GTE', value: String(Date.parse(from + 'T05:00:00Z')) }] }],
        properties: [...new Set(props)],
        limit: 100, after,
      };
      const res = await searchPaced(H, body);
      for (const c of res.results || []) {
        const p = c.properties || {};
        // Sign-ups count only when the contact's first visit, last visit or landing_page
        // was on one of SITE_HOSTS (landing or portal).
        const siteUrl = [p.hs_analytics_first_url, p.hs_analytics_last_url, p.landing_page].find(onSite);
        if (!siteUrl) continue;
        const domain = String(p.email || '').split('@')[1] || '';
        const isInternal = internal.isInternal({ email: p.email, company: p.company, name: [p.firstname, p.lastname].filter(Boolean).join(' ') });
        if (String(p.email || '').includes('@')) formEmails.set(String(p.email).trim().toLowerCase(), isInternal);
        events.push({
          id: String(c.id || ''),
          site_host: hostOf(siteUrl),
          kind: 'form_signup',
          date: String(p.createdate || '').slice(0, 10),
          form: String(p.recent_conversion_event_name || '').split(': ').pop(),
          channel: SRC_LABEL[String(p.hs_analytics_source || '').toLowerCase().replace('_', '-')] || p.hs_analytics_source || '',
          country: p.country || p.ip_country || '',
          internal: isInternal,
          domain_type: isInternal ? 'internal' : domain ? 'external' : 'unknown',
          // These values are present when the landing writes the documented
          // hidden HubSpot fields and their names are set in HUBSPOT_UTM_PROPERTIES.
          utm_source: p.utm_source || '', utm_medium: p.utm_medium || '', utm_campaign: p.utm_campaign || '',
          utm_content: p.utm_content || '', utm_term: p.utm_term || '', landing_page: p.landing_page || '',
          // First-touch values (hidden fields first_utm_*): the dashboard prefers them for attribution.
          first_utm_source: p.first_utm_source || '', first_utm_medium: p.first_utm_medium || '',
          first_utm_campaign: p.first_utm_campaign || '', first_utm_content: p.first_utm_content || '',
          original_source: p.hs_analytics_source || '', original_source_detail: p.hs_analytics_source_data_1 || '',
          latest_source: p.hs_latest_source || '', latest_source_detail: p.hs_latest_source_data_1 || '',
          // Campaign funnel join key with PostHog (only when IDENTITY_HMAC_KEY exists).
          ...(identityHash(p.email) ? { email_hmac: identityHash(p.email) } : {}),
        });
      }
      after = res.paging && res.paging.next && res.paging.next.after;
    } while (after);
    return events;
    };
    // A property listed in HUBSPOT_UTM_PROPERTIES that does not exist in HubSpot makes the search
    // fail. Retry once without the custom properties so the sign-up count keeps flowing.
    let events;
    let utmRead = utmProperties.includes('utm_source') && utmProperties.includes('utm_medium');
    try {
      events = await search([...baseProps, ...utmProperties]);
    } catch (e) {
      if (!utmProperties.length) throw e;
      console.warn('hubspot: contact search failed with HUBSPOT_UTM_PROPERTIES; retrying without them. Check that every listed property exists in HubSpot:', e.message);
      events = await search(baseProps);
      utmRead = false;
    }
    const planRead = await hubspotPlanCredits(H, to);
    const planCredits = planRead.summary;
    // Early Builders snapshots (eb_summary, eb_builders). A failure there never blocks the rest of this sync.
    let ebSnapshots;
    try {
      ebSnapshots = await earlyBuilders.collect({ H, http, searchPaced, pause, metrics, events, formEmails, from, to });
    } catch (e) {
      console.warn('early builders skipped:', String((e && e.message) || e).slice(0, 200));
      ebSnapshots = [{ key: 'eb_summary', from, to, rows: [{ available: false, reason: 'The Developer Program read failed. The service log has the error.' }] }];
    }
    // The traffic report above has no domain filter in HubSpot's API: it covers the whole site.
    return { source: 'hubspot', from, to, metrics, events, snapshots: [{ key: 'utm_capture', from, to, rows: [{ available: utmRead }] }, { key: 'plan_credits', from, to, rows: [planCredits] }, ...creditUserSnapshots(from, to, planRead), ...ebSnapshots], status: { state: 'connected', note: 'Tráfico: todo el sitio (sin filtro de dominio)' } };
  },

  async ga4() {
    const sa = JSON.parse(process.env.GA4_SERVICE_ACCOUNT);
    const now = Math.floor(Date.now() / 1000);
    const b64 = (o) => Buffer.from(JSON.stringify(o)).toString('base64url');
    const unsigned = `${b64({ alg: 'RS256', typ: 'JWT' })}.${b64({ iss: sa.client_email, scope: 'https://www.googleapis.com/auth/analytics.readonly', aud: 'https://oauth2.googleapis.com/token', iat: now, exp: now + 3600 })}`;
    const sig = crypto.createSign('RSA-SHA256').update(unsigned).sign(sa.private_key, 'base64url');
    const tok = await http('https://oauth2.googleapis.com/token', {
      method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: `grant_type=urn%3Aietf%3Aparams%3Aoauth%3Agrant-type%3Ajwt-bearer&assertion=${unsigned}.${sig}`,
    });
    const from = LAUNCH, to = today();
    // Every report is limited to SITE_HOSTS (landing, portal and main site).
    const hostFilter = { filter: { fieldName: 'hostName', inListFilter: { values: SITE_HOSTS, caseSensitive: false } } };
    const run = (body) => http(`https://analyticsdata.googleapis.com/v1beta/properties/${process.env.GA4_PROPERTY_ID}:runReport`, {
      method: 'POST', headers: { Authorization: `Bearer ${tok.access_token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ dateRanges: [{ startDate: from, endDate: to }], limit: 10000, dimensionFilter: hostFilter, ...body }),
    });
    const iso = (d) => `${d.slice(0, 4)}-${d.slice(4, 6)}-${d.slice(6, 8)}`;
    const addDays = (isoDate, n) => { const d = new Date(`${isoDate}T12:00:00Z`); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
    const metrics = [];
    const executiveSnapshots = [];
    // Sessions are additive across channels. totalUsers and newUsers are not: a person
    // in two channels is counted twice, and newUsers with a session channel can exceed sessions.
    const ch = await run({ dimensions: [{ name: 'date' }, { name: 'sessionDefaultChannelGroup' }], metrics: [{ name: 'sessions' }, { name: 'engagedSessions' }] });
    // Global launch tests (asked 2026-12-13, 5:50 pm): the visits to the Global launch before launch.COUNT_FROM were the
    // team testing its pages. Its GA4 rows (landing sessions, sessions by country, sign-up steps and starts) are left out
    // up to that day, and on that day the same report by dateHour adds back the hours from COUNT_FROM on. The hour is
    // read in the property's time zone. If the hourly report fails, the Global rows of that day stay out (an undercount).
    const cut = launchCut(launch.COUNT_FROM, (ch.metadata && ch.metadata.timeZone) || 'America/Bogota');
    const beforeLaunch = (day, isGlobal) => !!isGlobal && day <= cut.day;
    const afterCut = async (body, what) => {
      if (cut.day < from || cut.day > to) return [];
      try {
        const out = [];
        let offset = 0, rep;
        do {
          rep = await run({ ...body, dateRanges: [{ startDate: cut.day, endDate: cut.day }], dimensions: [{ name: 'dateHour' }, ...body.dimensions.slice(1)], limit: 10000, offset, orderBys: undefined });
          const rows = rep.rows || [];
          for (const r of rows) {
            const hour = String((r.dimensionValues[0] || {}).value || '');
            if (hour >= cut.hour) out.push({ ...r, dimensionValues: [{ value: hour.slice(0, 8) }, ...r.dimensionValues.slice(1)] });
          }
          if (!rows.length) break;
          offset += rows.length;
        } while (offset < Number(rep.rowCount || 0));
        return out;
      } catch (e) { console.warn(`ga4 ${what} after the Global launch hour skipped:`, e.message); return []; }
    };
    const globalVisit = (campaign, landing) => channels.visitKey(campaign, landing || '') === 'global';
    // Meta's review visits (metaReviewFilter): landing sessions, paid sessions and the country map leave them out.
    let metaReview = metaReviewFilter([]);
    try {
      const store = require('./store');
      metaReview = metaReviewFilter((await store.list('metric')).filter((r) => r && r.metric === 'ad_impressions_campaign_geo'));
    } catch (e) { console.warn('ga4 Meta review filter skipped:', e.message); }
    for (const r of ch.rows || []) {
      const [date, channel] = r.dimensionValues.map((v) => v.value);
      ['ga_sessions', 'ga_engaged_sessions'].forEach((m, i) => metrics.push({ metric: m, date: iso(date), dim: 'channel', dim_value: channel, value: Number(r.metricValues[i].value) }));
    }
    // Site-wide daily users. newUsers is one person on the day of their first visit, so a
    // later sum across days is the period total. totalUsers is only a per-day figure.
    try {
      const dailyUsers = await run({ dimensions: [{ name: 'date' }], metrics: [{ name: 'totalUsers' }, { name: 'newUsers' }] });
      for (const r of dailyUsers.rows || []) {
        const date = iso(r.dimensionValues[0].value);
        const [users, newUsers] = r.metricValues.map((v) => Number(v.value || 0));
        metrics.push({ metric: 'ga_users', date, value: users }, { metric: 'ga_new_users', date, value: newUsers });
      }
    } catch (e) {
      console.warn('ga4 daily users report skipped:', e.message);
    }
    const ev = await run({ dimensions: [{ name: 'date' }, { name: 'eventName' }], metrics: [{ name: 'eventCount' }, { name: 'totalUsers' }] });
    for (const r of ev.rows || []) {
      const [date, name] = r.dimensionValues.map((v) => v.value);
      metrics.push({ metric: 'ga_event', date: iso(date), dim: 'event', dim_value: name, value: Number(r.metricValues[0].value) });
    }
    // Sign-up steps by origin, entry page and campaign. The entry page and the campaign (added 2026-12-07) tell
    // the Rocket landing from the LATAM ones, so the Rocket and Landing tabs each show their own Google clicks and
    // emails by origin (views/landing.js A.signupAttempts). If GA4 ever refuses those two dimensions, the report runs
    // without them and the rows keep landing and campaign null.
    // 2026-12-03: in_app_browser is not registered as a custom dimension in GA4 (only in_app is), so it is not asked
    // for (it failed with a 400 on every sync); add customEvent:in_app_browser once someone with GA4 edit access
    // registers that event-scoped dimension.
    // Only the three steps the card shows (2026-12-10): the form and code-screen views and sign_up doubled the rows.
    const inappEvents = ['google_clicked', 'signup_submitted', 'auth_completed'];
    const inappRows = [];
    let inappTruncated = false;
    for (const withPage of [true, false]) {
      try {
        const dims = [{ name: 'date' }, { name: 'eventName' }, { name: 'sessionSource' }];
        if (withPage) dims.push({ name: 'landingPage' }, { name: 'sessionCampaignName' });
        const inappBody = { dimensions: dims, metrics: [{ name: 'eventCount' }, { name: 'totalUsers' }],
          dimensionFilter: { andGroup: { expressions: [hostFilter, { filter: { fieldName: 'eventName', inListFilter: { values: inappEvents } } }] } } };
        const rep = await run({ ...inappBody, orderBys: [{ dimension: { dimensionName: 'date' }, desc: true }] });
        const inappRow = (r) => {
          const v = r.dimensionValues.map((x) => x.value);
          return { date: iso(v[0]), event: v[1], source: v[2], landing: withPage ? v[3] : null, campaign: withPage ? v[4] : null,
            events: +r.metricValues[0].value, users: +r.metricValues[1].value };
        };
        // Users of the Global launch hours add up hour by hour on its day (a person in two hours counts twice).
        const late = withPage ? (await afterCut(inappBody, 'sign-up steps')).map(inappRow).filter((x) => globalVisit(x.campaign, x.landing)) : [];
        inappRows.push(...late);
        for (const r of rep.rows || []) {
          const x = inappRow(r);
          if (!beforeLaunch(x.date, withPage && globalVisit(x.campaign, x.landing))) inappRows.push(x);
        }
        inappTruncated = Number(rep.rowCount || 0) > (rep.rows || []).length;
        break;
      } catch (e) { console.warn(`ga4 in-app sign-up report${withPage ? ' with entry page and campaign' : ''} skipped:`, e.message); }
    }
    executiveSnapshots.push(...inappSignupSnapshots(from, to, inappRows, inappTruncated));
    const co = await run({ dimensions: [{ name: 'country' }], metrics: [{ name: 'totalUsers' }, { name: 'engagedSessions' }, { name: 'keyEvents' }] });
    // The executive dashboard needs daily country rows, not only the aggregate
    // country snapshot above. Keep this separate from the global daily report so
    // a country selector never has to infer a user's country from a global total.
    let geo = { rows: [] };
    try {
      geo = await run({
        dimensions: [{ name: 'date' }, { name: 'country' }],
        metrics: [{ name: 'totalUsers' }, { name: 'sessions' }, { name: 'engagedSessions' }, { name: 'keyEvents' }],
      });
    } catch (e) {
      console.warn('ga4 daily country report skipped:', e.message);
    }
    for (const r of geo.rows || []) {
      const [date, country] = r.dimensionValues.map((v) => v.value);
      const [users, sessions, engaged, keyEvents] = r.metricValues.map((v) => Number(v.value || 0));
      metrics.push(
        { metric: 'ga_geo_users', date: iso(date), dim: 'country', dim_value: country, value: users },
        { metric: 'ga_geo_sessions', date: iso(date), dim: 'country', dim_value: country, value: sessions },
        { metric: 'ga_geo_engaged_sessions', date: iso(date), dim: 'country', dim_value: country, value: engaged },
        { metric: 'ga_geo_key_events', date: iso(date), dim: 'country', dim_value: country, value: keyEvents },
      );
    }
    // Executive v1 uses only the confirmed LATAM landing host. Keep this separate
    // from shared GA4 rows, whose hostName filter intentionally covers SITE_HOSTS.
    try {
      const goGeo = await run({
        dimensionFilter: { filter: { fieldName: 'hostName', stringFilter: { matchType: 'EXACT', value: 'go.think4ever.com', caseSensitive: false } } },
        dimensions: [{ name: 'date' }, { name: 'country' }],
        metrics: [{ name: 'sessions' }],
      });
      const goRows = goGeo.rows || [];
      for (const r of goRows) {
        const [date, country] = r.dimensionValues.map((v) => v.value);
        metrics.push({ metric: 'ga_exec_geo_sessions', date: iso(date), dim: 'country', dim_value: country || '(not set)', value: Number(r.metricValues[0].value || 0) });
      }
      // Form starts stay on their own go-host report. A failure here must not
      // blank the landing-session coverage or the shared ga_event series.
      let formStartAvailable = false;
      let formStartReason = '';
      try {
        const goForm = await run({
          dimensionFilter: { andGroup: { expressions: [
            { filter: { fieldName: 'hostName', stringFilter: { matchType: 'EXACT', value: 'go.think4ever.com', caseSensitive: false } } },
            { filter: { fieldName: 'eventName', stringFilter: { matchType: 'EXACT', value: 'form_start' } } },
          ] } },
          dimensions: [{ name: 'date' }],
          metrics: [{ name: 'eventCount' }],
        });
        formStartAvailable = true;
        for (const r of goForm.rows || []) {
          const date = r.dimensionValues[0] && r.dimensionValues[0].value;
          if (!date) continue;
          metrics.push({ metric: 'ga_exec_form_starts', date: iso(date), value: Number(r.metricValues[0].value || 0) });
        }
      } catch (e) {
        console.warn('ga4 executive go-host form_start report skipped:', e.message);
        formStartReason = 'Sign-up form starts are not available for go.think4ever.com.';
      }
      executiveSnapshots.push({ key: 'executive_landing', from, to, rows: [{
        available: true, host: 'go.think4ever.com',
        country_available: goRows.some((r) => { const country = r.dimensionValues[1] && r.dimensionValues[1].value; return country && country !== '(not set)'; }),
        form_start_available: formStartAvailable,
        ...(formStartReason ? { form_start_reason: formStartReason } : {}),
      }] });
    } catch (e) {
      console.warn('ga4 executive go-host report skipped:', e.message);
      executiveSnapshots.push({ key: 'executive_landing', from, to, rows: [{ available: false, host: 'go.think4ever.com', country_available: false, form_start_available: false }] });
    }
    // Landing sign-up starts (Overview step 4): people who chose "Continue with Google" or sent the email form on
    // go.think4ever.com. The landing signs up on its own page, so PostHog registration_started (the portal's register
    // page) never sees them. One row per day and session UTM, so test visits can be left out; with no eventName
    // dimension GA4 counts a person once per row whichever of the events fired. since = first day with a start.
    try {
      const startsBody = {
        dimensionFilter: { andGroup: { expressions: [
          { filter: { fieldName: 'hostName', stringFilter: { matchType: 'EXACT', value: 'go.think4ever.com', caseSensitive: false } } },
          { filter: { fieldName: 'eventName', inListFilter: { values: LANDING_SIGNUP_START_EVENTS } } },
        ] } },
        dimensions: [{ name: 'date' }, { name: 'sessionSource' }, { name: 'sessionMedium' }, { name: 'sessionCampaignName' }],
        metrics: [{ name: 'totalUsers' }],
      };
      const starts = await run(startsBody);
      let since = null;
      const startRows = new Map();
      const addStart = (r, late) => {
        const [date, source, medium, campaign] = r.dimensionValues.map((v) => v.value);
        const day = iso(date), global = channels.campaignKey(campaign) === 'global';
        if (late ? !global : beforeLaunch(day, global)) return;
        if (!since || day < since) since = day;
        const k = `${day}|${[source, medium, campaign].join('|')}`;
        const row = startRows.get(k) || { metric: 'ga_signup_start_users', date: day, dim: 'utm', dim_value: [source, medium, campaign].join('|'), value: 0 };
        row.value += Number(r.metricValues[0].value || 0);
        startRows.set(k, row);
      };
      for (const r of starts.rows || []) addStart(r, false);
      for (const r of await afterCut(startsBody, 'landing sign-up starts')) addStart(r, true);
      metrics.push(...startRows.values());
      executiveSnapshots.push({ key: 'landing_signup_start', from, to, note: 'People per day who started signing up on go.think4ever.com (Continue with Google or the email form), by session UTM.', rows: [{ available: true, events: LANDING_SIGNUP_START_EVENTS, since }] });
    } catch (e) {
      console.warn('ga4 landing sign-up start report skipped:', e.message);
    }
    // Campaign funnel: go-host sessions by UTM source, medium, campaign and content.
    // Separate and guarded: a failure only marks this table unavailable.
    const utmLandingSnapshots = [];
    try {
      const goHostFilter = { filter: { fieldName: 'hostName', stringFilter: { matchType: 'EXACT', value: 'go.think4ever.com', caseSensitive: false } } };
      const utmDims = ['date', 'sessionManualSource', 'sessionManualMedium', 'sessionManualCampaignName', 'sessionManualAdContent'];
      const utmRows = [];
      const maxRows = SNAPSHOT_CHUNK * SNAPSHOT_MAX_CHUNKS;
      let offset = 0;
      let report;
      do {
        report = await run({
          dimensionFilter: goHostFilter,
          dimensions: utmDims.map((name) => ({ name })),
          metrics: [{ name: 'sessions' }], limit: 10000, offset,
          orderBys: utmDims.map((dimensionName) => ({ dimension: { dimensionName } })),
        });
        for (const r of report.rows || []) {
          const [date, source, medium, campaign, content] = r.dimensionValues.map((v) => v.value || '(not set)');
          utmRows.push({ date: iso(date), source, medium, campaign, content, sessions: Number(r.metricValues[0].value || 0) });
        }
        const length = (report.rows || []).length;
        if (!length && offset < Number(report.rowCount || 0)) throw new Error('Incomplete go-host UTM report');
        offset += length;
      } while (offset < Number(report.rowCount || 0) && offset < maxRows);
      const chunks = chunkSnapshots('executive_landing_utm', from, to, utmRows, 'go.think4ever.com sessions by UTM source, medium, campaign and content.');
      utmLandingSnapshots.push({ key: 'executive_landing_utm', from, to, rows: [{
        available: true, host: 'go.think4ever.com', rows: utmRows.length, chunks: chunks.length,
        truncated: offset < Number(report.rowCount || 0) || utmRows.length > maxRows,
      }] }, ...chunks);
    } catch (e) {
      console.warn('ga4 executive go-host UTM report skipped:', e.message);
      utmLandingSnapshots.push({ key: 'executive_landing_utm', from, to, rows: [{ available: false, host: 'go.think4ever.com', reason: 'GA4 go-host UTM report failed.' }] });
    }
    // Clicks that open the page (public/js/clickSplit.js): go-host sessions by UTM and device, kept only for
    // the networks with clicks in the funnel (Meta, Google Ads, LinkedIn). Separate and guarded.
    const deviceSnapshots = [];
    try {
      const goOnly = { filter: { fieldName: 'hostName', stringFilter: { matchType: 'EXACT', value: 'go.think4ever.com', caseSensitive: false } } };
      const dims = ['date', 'sessionManualSource', 'sessionManualMedium', 'sessionManualCampaignName', 'deviceCategory'];
      const deviceRows = [];
      let offset = 0;
      let report;
      do {
        report = await run({
          dimensionFilter: goOnly, dimensions: dims.map((name) => ({ name })),
          metrics: [{ name: 'sessions' }], limit: 10000, offset,
          orderBys: dims.map((dimensionName) => ({ dimension: { dimensionName } })),
        });
        for (const r of report.rows || []) {
          const [date, source, medium, campaign, device] = r.dimensionValues.map((v) => v.value || '(not set)');
          if (!clickSplit.networkOf(source, medium)) continue;
          deviceRows.push({ date: iso(date), source, medium, campaign, device, sessions: Number(r.metricValues[0].value || 0) });
        }
        const length = (report.rows || []).length;
        if (!length && offset < Number(report.rowCount || 0)) throw new Error('Incomplete go-host device report');
        offset += length;
      } while (offset < Number(report.rowCount || 0) && offset < 100000);
      const chunks = chunkSnapshots('landing_device', from, to, deviceRows, 'go.think4ever.com sessions by UTM and device, Meta, Google Ads and LinkedIn only.');
      deviceSnapshots.push({ key: 'landing_device', from, to, rows: [{ available: true, host: 'go.think4ever.com', rows: deviceRows.length, chunks: chunks.length, truncated: deviceRows.length > SNAPSHOT_CHUNK * SNAPSHOT_MAX_CHUNKS }] }, ...chunks);
    } catch (e) {
      console.warn('ga4 go-host device report skipped:', e.message);
      deviceSnapshots.push({ key: 'landing_device', from, to, rows: [{ available: false, host: 'go.think4ever.com', reason: 'GA4 go-host device report failed.' }] });
    }
    // Pages tab (2026-12-07): views and engagement seconds per page and day on every SITE_HOSTS host (pageKey folds
    // ids). Pages with fewer than 3 views since launch are summed into "<host> (other pages)" to keep api/data small.
    // Separate and guarded: a failure only marks the report unavailable.
    const pageSnapshots = [];
    try {
      const dims = ['date', 'hostName', 'pagePath'];
      const rows = [];
      let offset = 0;
      let report;
      do {
        report = await run({
          dimensions: dims.map((name) => ({ name })),
          metrics: [{ name: 'screenPageViews' }, { name: 'userEngagementDuration' }], limit: 10000, offset,
          orderBys: dims.map((dimensionName) => ({ dimension: { dimensionName } })),
        });
        for (const r of report.rows || []) {
          const [date, host, path] = r.dimensionValues.map((v) => v.value || '');
          rows.push({ date: iso(date), host: host.toLowerCase(), page: pageKey(host, path), views: Number(r.metricValues[0].value || 0), seconds: Number(r.metricValues[1].value || 0) });
        }
        const length = (report.rows || []).length;
        if (!length && offset < Number(report.rowCount || 0)) throw new Error('Incomplete page report');
        offset += length;
      } while (offset < Number(report.rowCount || 0) && offset < 100000);
      const total = new Map();
      for (const r of rows) total.set(r.page, (total.get(r.page) || 0) + r.views);
      const sums = new Map();
      for (const r of rows) {
        const page = total.get(r.page) >= 3 ? r.page : `${r.host} (other pages)`;
        const k = `${r.date}|${page}`;
        const o = sums.get(k) || { date: r.date, page, views: 0, seconds: 0 };
        o.views += r.views; o.seconds += r.seconds;
        sums.set(k, o);
      }
      for (const o of sums.values()) {
        if (o.views) metrics.push({ metric: 'ga_page_views', date: o.date, dim: 'page', dim_value: o.page, value: o.views });
        if (o.seconds) metrics.push({ metric: 'ga_page_seconds', date: o.date, dim: 'page', dim_value: o.page, value: Math.round(o.seconds) });
      }
      pageSnapshots.push({ key: 'pages_coverage', from, to, rows: [{ available: true, hosts: SITE_HOSTS, pages: total.size, rows: sums.size }], note: 'GA4 views (screenPageViews) and engagement seconds per page and day; ids in paths folded; pages under 3 views summed per host.' });
    } catch (e) {
      console.warn('ga4 page report skipped:', e.message);
      pageSnapshots.push({ key: 'pages_coverage', from, to, rows: [{ available: false, reason: 'GA4 page report failed.' }] });
    }
    // Deduped user totals cannot be rebuilt by adding days. Store one snapshot for
    // launch through today, plus the fixed windows below. The dashboard groups
    // launch through today in the browser, so those windows are only a fallback.
    const totalNames = ['totalUsers', 'newUsers', 'sessions', 'engagedSessions', 'engagementRate', 'screenPageViews', 'eventCount', 'keyEvents'];
    const totalsSnapshot = async (start, end) => {
      const tot = await run({ dateRanges: [{ startDate: start, endDate: end }], metrics: totalNames.map((name) => ({ name })) });
      const t = (tot.rows && tot.rows[0] && tot.rows[0].metricValues.map((v) => Number(v.value))) || [];
      return { key: 'totals', from: start, to: end, rows: [{ users: t[0] || 0, new_users: t[1] || 0, sessions: t[2] || 0, engaged_sessions: t[3] || 0, engagement_rate: t[4] || 0, pageviews: t[5] || 0, events: t[6] || 0, key_events: t[7] || 0, subject_to_thresholding: !!(tot.metadata && tot.metadata.subjectToThresholding), user_counts_inconsistent: (t[1] || 0) > (t[0] || 0) }] };
    };
    const windows = new Map([[`${from}|${to}`, [from, to]]]);
    for (const n of [7, 14, 28, 30]) {
      const start = addDays(to, -(n - 1));
      const prevEnd = addDays(start, -1);
      windows.set(`${start}|${to}`, [start, to]);
      windows.set(`${addDays(prevEnd, -(n - 1))}|${prevEnd}`, [addDays(prevEnd, -(n - 1)), prevEnd]);
    }
    const totalSnaps = [];
    for (const [start, end] of windows.values()) {
      if (start === from && end === to) {
        totalSnaps.push(await totalsSnapshot(start, end));
        continue;
      }
      try { totalSnaps.push(await totalsSnapshot(start, end)); }
      catch (e) { console.warn(`ga4 totals ${start}..${end} skipped:`, e.message); }
    }
    // Landing people: deduplicated GA4 users on go.think4ever.com. totalUsers is not additive,
    // so each window (launch to date, last/previous 7 and 28 days) is its own query.
    const landingPeople = [];
    const goOnly = { filter: { fieldName: 'hostName', stringFilter: { matchType: 'EXACT', value: 'go.think4ever.com', caseSensitive: false } } };
    const peopleWindows = new Map([[`${from}|${to}`, [from, to]]]);
    for (const n of [7, 28]) {
      const start = addDays(to, -(n - 1)), prevEnd = addDays(start, -1);
      peopleWindows.set(`${start}|${to}`, [start, to]);
      peopleWindows.set(`${addDays(prevEnd, -(n - 1))}|${prevEnd}`, [addDays(prevEnd, -(n - 1)), prevEnd]);
    }
    for (const [start, end] of peopleWindows.values()) {
      try {
        const r = await run({ dateRanges: [{ startDate: start, endDate: end }], dimensionFilter: goOnly, metrics: [{ name: 'totalUsers' }, { name: 'newUsers' }] });
        const v = (r.rows && r.rows[0] && r.rows[0].metricValues.map((m) => Number(m.value || 0))) || [0, 0];
        landingPeople.push({ key: 'landing_people', from: start, to: end, rows: [{ available: true, host: 'go.think4ever.com', users: v[0], new_users: v[1], subject_to_thresholding: !!(r.metadata && r.metadata.subjectToThresholding) }] });
      } catch (e) {
        console.warn(`ga4 landing people ${start}..${end} skipped:`, e.message);
        landingPeople.push({ key: 'landing_people', from: start, to: end, rows: [{ available: false, host: 'go.think4ever.com', reason: 'GA4 go-host users query failed.' }] });
      }
    }
    // UTM attribution is deliberately a separate report: detailed dimensions
    // can have more rows than the headline reports, and a compatibility issue
    // must never prevent the normal GA4 sync from completing.
    // Paged like the go-host UTM report above: one GA4 page used to cap this table at 1,000 rows.
    let attributionSnapshots = utmAttributionSnapshots(from, to, [], false, false);
    try {
      const attributionRows = [];
      const maxRows = UTM_ATTRIBUTION_FETCH_MAX;
      let offset = 0;
      let report;
      const utmBody = {
        dimensions: [
          { name: 'date' }, { name: 'sessionManualSource' }, { name: 'sessionManualMedium' },
          { name: 'sessionManualCampaignName' }, { name: 'sessionManualAdContent' },
          { name: 'landingPagePlusQueryString' }, { name: 'city' }, { name: 'countryId' },
        ],
        // averageSessionDuration and userEngagementDuration added 2026-12-07 for the average time on site (AToS).
        metrics: [{ name: 'sessions' }, { name: 'engagedSessions' }, { name: 'keyEvents' }, { name: 'averageSessionDuration' }, { name: 'userEngagementDuration' }],
      };
      const utmRow = (r) => {
        const [date, source, medium, campaign, content, landing_page, city, countryCode] = r.dimensionValues.map((v) => v.value || '(not set)');
        const [sessions, engaged_sessions, key_events, avg_duration, engagement] = r.metricValues.map((v) => Number(v.value || 0));
        // Totals in seconds, so rows add up: AToS = duration_seconds ÷ sessions; engagement_seconds ÷ sessions is
        // GA4's average engagement time per session (time with the page in the foreground).
        const duration_seconds = Math.round((avg_duration || 0) * sessions), engagement_seconds = Math.round(engagement || 0);
        const row = { date: iso(date), source, medium, campaign, content, landing_page, city, sessions, engaged_sessions, key_events, duration_seconds, engagement_seconds };
        // The Global launch: its landing (any campaign) or a Global launch campaign (any page).
        row.global = channels.isCampaignLanding('global', landing_page, campaign) || channels.campaignKey(campaign) === 'global';
        row._country = campaignGeo.fromCode(countryCode);
        return row;
      };
      do {
        report = await run({ ...utmBody, limit: Math.min(UTM_ATTRIBUTION_PAGE, maxRows - offset), offset,
          orderBys: [{ dimension: { dimensionName: 'date' }, desc: true }, { metric: { metricName: 'sessions' }, desc: true }],
        });
        for (const r of report.rows || []) {
          const { global, _country, ...row } = utmRow(r);
          if (!beforeLaunch(row.date, global) && !metaReview.unseen('landing sessions', row.date, row.source, row.medium, row.campaign, String(row.landing_page).split('?')[0], _country, row.city, row.sessions)) attributionRows.push(row);
        }
        const length = (report.rows || []).length;
        if (!length && offset < Number(report.rowCount || 0)) throw new Error('Incomplete UTM attribution report');
        offset += length;
      } while (offset < Number(report.rowCount || 0) && offset < maxRows);
      // Newest first, like the report: the Global launch hours from COUNT_FROM on its day.
      attributionRows.unshift(...(await afterCut(utmBody, 'UTM attribution')).map(utmRow)
        .filter((r) => r.global && !metaReview.unseen('landing sessions', r.date, r.source, r.medium, r.campaign, String(r.landing_page).split('?')[0], r._country, r.city, r.sessions))
        .map(({ global, _country, ...row }) => row));
      const rolled = utmAttributionRollup(attributionRows), cut = offset < Number(report.rowCount || 0);
      attributionSnapshots = utmAttributionSnapshots(from, to, rolled, cut);
      const kept = rolled.slice(0, UTM_ATTRIBUTION_MAX_ROWS);
      console.log(`ga4 UTM attribution ${from}..${to}: ${offset} GA4 rows of ${Number(report.rowCount || 0)} -> ${rolled.length} rows by day, UTM and entry page; stored ${kept.length}, oldest day ${kept.length ? kept[kept.length - 1].date : '-'}${cut || rolled.length > kept.length ? ' (cut: older days missing)' : ', complete'}`);
    } catch (e) {
      console.warn('ga4 UTM attribution report skipped:', e.message);
    }
    // Acquisition costs need an additive daily source/medium report, not the
    // capped city/page detail snapshot. Never mark a failed report as zero.
    const paidSnapshots = [];
    try {
      const paidMetrics = [];
      let offset = 0;
      let report;
      do {
        report = await run({
          // The campaign separates the Rocket.new Google Search campaigns (from-rocket…, run worldwide) from LATAM Google Ads.
          // countryId and city (2026-12-13, 2026-12-14): Meta's review visits are left out (metaReviewFilter).
          dimensions: ['date', 'sessionManualSource', 'sessionManualMedium', 'sessionManualCampaignName', 'countryId', 'city'].map((name) => ({ name })),
          metrics: [{ name: 'sessions' }], limit: 10000, offset,
          orderBys: ['date', 'sessionManualSource', 'sessionManualMedium', 'sessionManualCampaignName', 'countryId', 'city'].map((dimensionName) => ({ dimension: { dimensionName } })),
        });
        for (const row of report.rows || []) {
          const [date, source, medium, campaign, country, city] = row.dimensionValues.map((v) => v.value);
          if (metaReview.unseen('paid sessions', iso(date), source, medium, campaign, '', campaignGeo.fromCode(country), city, row.metricValues[0].value)) continue;
          // Rocket.new sessions are their own platform (google_ads_rocket, meta_rocket, linkedin_ads_rocket, as
          // lib/latamScope.js names their spend), so each LATAM platform row keeps only LATAM sessions next to LATAM
          // spend. Added 2026-12-03 for Google Search, 2026-12-05 for Meta and LinkedIn (ROCKET_PLATFORM).
          const base = paid.platform(source, medium);
          const platform = campaignPlatform(base, campaign);
          if (platform) paidMetrics.push({ metric: 'ga_paid_sessions', date: iso(date), dim: 'platform', dim_value: platform, value: Number(row.metricValues[0].value || 0) });
        }
        const length = (report.rows || []).length;
        if (!length && offset < Number(report.rowCount || 0)) throw new Error('Incomplete paid session report');
        offset += length;
      } while (offset < Number(report.rowCount || 0));
      // More than one source alias/medium can map to a platform. Combine rows
      // before ingest's per-day/platform upsert, otherwise the last wins.
      const totals = new Map();
      for (const row of paidMetrics) {
        const key = `${row.date}|${row.dim_value}`;
        if (totals.has(key)) totals.get(key).value += row.value;
        else totals.set(key, row);
      }
      metrics.push(...totals.values());
      paidSnapshots.push({ key: 'paid_sessions', from, to, rows: [{ available: true }], note: 'Daily paid UTM sessions by platform; excludes qa and organic media.' });
    } catch (e) { console.warn('ga4 paid session report skipped:', e.message); }
    // Where each campaign is serving (2026-12-08): sessions by the campaign of the session's UTM (public/js/channels.js
    // campaignKey: LATAM = every campaign no other one claims, untagged included) and country (countryId, read to its
    // name by lib/geo.js), tests left out. Guarded: a failure only leaves the campaign country table without GA4.
    // Since 2026-12-13 (global launch day) the entry page decides too, like the campaign tabs (channels.visitKey): a visit
    // with no UTM on /start, /fr/start or /ru/start is Global launch, and one on /rocket is Rocket, instead of LATAM.
    let globalQualitySnapshot = null;
    try {
      const geoRows = [];
      // Global sessions by country, source / medium, campaign and page (2026-12-13, asked why there are sessions from the
      // United States but no impressions): logged after the sync, nothing stored.
      const globalDetail = new Map();
      // Global visit quality by country (2026-12-14, India looked too high): sessions, engaged sessions and engagement
      // seconds, also for Meta Audience Network alone. Stored as the global_country_quality snapshot; lib/campaignMap.js
      // logs it next to the PostHog accounts and ad clicks of each country.
      const globalQuality = new Map();
      const noteGlobal = (country, source, medium, campaign, landing, n, engaged = 0, seconds = 0) => {
        const name = campaignGeo.fromCode(country);
        const k = `${name}|${source || '(none)'}/${medium || '(none)'}|${campaign || '(not set)'}|${String(landing || '').split('?')[0]}`;
        globalDetail.set(k, (globalDetail.get(k) || 0) + n);
        const q = globalQuality.get(name) || { country: name, sessions: 0, engaged: 0, seconds: 0, an_sessions: 0, an_engaged: 0, an_seconds: 0 };
        q.sessions += n; q.engaged += engaged; q.seconds += seconds;
        if (String(source || '').toLowerCase() === 'an') { q.an_sessions += n; q.an_engaged += engaged; q.an_seconds += seconds; }
        globalQuality.set(name, q);
      };
      const quality = [{ name: 'sessions' }, { name: 'engagedSessions' }, { name: 'userEngagementDuration' }];
      const values = (row) => row.metricValues.map((v) => Number(v.value || 0));
      // city (2026-12-14): only for the Meta review filter; rows add up by section and country.
      const dims = ['date', 'sessionManualSource', 'sessionManualMedium', 'sessionManualCampaignName', 'countryId', 'landingPage', 'city'];
      let offset = 0;
      let report;
      do {
        report = await run({
          dimensions: dims.map((name) => ({ name })), metrics: quality, limit: 10000, offset,
          orderBys: dims.map((dimensionName) => ({ dimension: { dimensionName } })),
        });
        for (const row of report.rows || []) {
          const [date, source, medium, campaign, country, landing, city] = row.dimensionValues.map((v) => v.value);
          const [n, engaged, seconds] = values(row);
          // A row with engagement but no session started that day (sessions alone never returned one): nothing to count.
          if (!n) continue;
          if (channels.isTest({ source, medium, campaign }) || beforeLaunch(iso(date), globalVisit(campaign, landing))) continue;
          if (metaReview.unseen('country map', iso(date), source, medium, campaign, landing, campaignGeo.fromCode(country), city, n)) continue;
          if (globalVisit(campaign, landing)) noteGlobal(country, source, medium, campaign, landing, n, engaged, seconds);
          geoRows.push({ metric: 'ga_campaign_geo_sessions', date: iso(date), dim: campaignGeo.DIM, dim_value: campaignGeo.key(channels.visitKey(campaign, landing), campaignGeo.fromCode(country)), value: n });
        }
        const length = (report.rows || []).length;
        if (!length && offset < Number(report.rowCount || 0)) throw new Error('Incomplete campaign country report');
        offset += length;
      } while (offset < Number(report.rowCount || 0));
      for (const row of await afterCut({ dimensions: dims.map((name) => ({ name })), metrics: quality }, 'campaign country report')) {
        const [date, source, medium, campaign, country, landing, city] = row.dimensionValues.map((v) => v.value);
        const [n, engaged, seconds] = values(row);
        if (!n || channels.isTest({ source, medium, campaign }) || !globalVisit(campaign, landing)) continue;
        if (metaReview.unseen('country map', iso(date), source, medium, campaign, landing, campaignGeo.fromCode(country), city, n)) continue;
        noteGlobal(country, source, medium, campaign, landing, n, engaged, seconds);
        geoRows.push({ metric: 'ga_campaign_geo_sessions', date: iso(date), dim: campaignGeo.DIM, dim_value: campaignGeo.key('global', campaignGeo.fromCode(country)), value: n });
      }
      metrics.push(...campaignGeo.sumRows(geoRows));
      globalQualitySnapshot = { key: 'global_country_quality', from, to, note: 'Global launch GA4 sessions by country since launch.COUNT_FROM, Meta review visits out: sessions, engaged sessions, engagement seconds, and the same for Meta Audience Network (source an).',
        rows: [...globalQuality.values()].sort((a, b) => b.sessions - a.sessions).slice(0, 120).map((q) => ({ ...q, seconds: Math.round(q.seconds), an_seconds: Math.round(q.an_seconds) })) };
      const gd = [...globalDetail].sort((a, b) => b[1] - a[1]);
      console.log(`ga4 Global sessions since launch by country | source/medium | campaign | page (${gd.reduce((s, [, n]) => s + n, 0)} sessions, Meta review visits out): ${gd.slice(0, 60).map(([k, n]) => `${k} ${n}`).join('; ') || 'none'}`);
      console.log(`ga4 Meta review visits left out (Meta data-center city and no Meta ad of the section in that country that day; Meta days by country: ${metaReview.days}): ${metaReview.summary() || 'none'}`);
      // The check of the rule over the last 3 days (metaReviewCheck): one more report, guarded and only logged.
      try {
        const since = addDays(to, -2), rows = [];
        // 8 dimensions: GA4 allows 9 and the host filter is the ninth.
        const dDims = ['date', 'sessionManualSource', 'sessionManualMedium', 'sessionManualCampaignName', 'countryId', 'city', 'operatingSystem', 'landingPage'];
        let off = 0, rep;
        do {
          rep = await run({ dateRanges: [{ startDate: since, endDate: to }], dimensions: dDims.map((name) => ({ name })),
            metrics: [{ name: 'sessions' }, { name: 'engagedSessions' }, { name: 'userEngagementDuration' }], limit: 10000, offset: off });
          for (const r of rep.rows || []) {
            const [date, source, medium, campaign, country, city, os, landing] = r.dimensionValues.map((v) => v.value || '(not set)');
            if (channels.isTest({ source, medium, campaign })) continue;
            const [sessions, engaged, seconds] = r.metricValues.map((v) => Number(v.value || 0));
            rows.push({ date: iso(date), source, medium, campaign, country: campaignGeo.fromCode(country), city, os, landing, sessions, engaged, seconds: Math.round(seconds) });
          }
          if (!(rep.rows || []).length) break;
          off += rep.rows.length;
        } while (off < Number(rep.rowCount || 0));
        const [about, detail] = metaReviewCheck(metaReview, rows);
        console.log(`ga4 Meta review check ${since}..${to} (Meta ad or facebook.com visits; launch-day team tests included): ${about}`);
        console.log(`ga4 Meta review check, removed visits (day country/city | system | source/medium campaign page = sessions): ${detail}`);
      } catch (e) { console.warn('ga4 Meta review check skipped:', e.message); }
    } catch (e) { console.warn('ga4 campaign country report skipped:', e.message); }
    // Sessions by hour and utm_campaign, last 7 days (lib/hourly.js). A failure keeps the last stored table.
    let hourlySnapshot = null;
    try {
      const w = hourly.windowOf(to);
      const hr = await hourly.ga4({ run, from: w.from, to: w.to });
      hourlySnapshot = hourly.pack({ rows: hr.rows, fields: ['sessions'], from: w.from, to: w.to, time_zone: hr.time_zone || (ch && ch.metadata && ch.metadata.timeZone) || null,
        note: 'GA4 sessions by hour (property time zone) and utm_campaign, last 7 days, site hosts only.' });
    } catch (e) {
      console.warn('ga4 sessions by hour skipped:', e.message);
      hourlySnapshot = hourly.keepStored(await storedSnapshots('ga4', /^hourly$/), 'ga4', e.message);
    }
    return {
      source: 'ga4', from, to, metrics, tz: (ch && ch.metadata && ch.metadata.timeZone) || undefined, // the property's time zone (lib/freshness.js)
      snapshots: [
        { key: 'countries', from, to, rows: (co.rows || []).map((r) => ({ country: r.dimensionValues[0].value, users: +r.metricValues[0].value, engaged_sessions: +r.metricValues[1].value, key_events: +r.metricValues[2].value })) },
        ...executiveSnapshots,
        ...utmLandingSnapshots,
        ...deviceSnapshots,
        ...pageSnapshots,
        ...totalSnaps,
        ...landingPeople,
        ...paidSnapshots,
        ...attributionSnapshots,
        ...(globalQualitySnapshot ? [globalQualitySnapshot] : []),
        ...(hourlySnapshot ? [hourlySnapshot] : []),
      ],
    };
  },

  async posthog() {
    const host = process.env.POSTHOG_HOST.replace(/\/$/, '');
    const q = (sql, filters) => http(`${host}/api/projects/${process.env.POSTHOG_PROJECT_ID}/query/`, {
      method: 'POST', headers: { Authorization: `Bearer ${process.env.POSTHOG_API_KEY}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ query: { kind: 'HogQLQuery', query: sql, ...(filters ? { filters } : {}) } }),
    });
    const from = LAUNCH, to = today();
    const metrics = [];
    // This is the authoritative product event Product must emit from the
    // backend. Unlike the Action below, it confirms a project was created.
    const configuredEvent = String(process.env.POSTHOG_PROJECT_CREATED_EVENT || 'project_created');
    // Product outcome queries must remain gated until identity, project unit and history coverage are verified.
    const projectEvent = /^[A-Za-z0-9_.$:-]{1,120}$/.test(configuredEvent) ? configuredEvent : 'project_created';
    // Domain filter: events on SITE_HOSTS. Backend events carry no $host (they come from the
    // portal), so an empty host is kept. People count only with a real visit on SITE_HOSTS.
    const hostList = SITE_HOSTS.map((h) => `'${h}'`).join(', ');
    const hostExpr = `lower(coalesce(toString(properties.$host), ''))`;
    const onSiteSql = `(${hostExpr} IN (${hostList}) OR ${hostExpr} = '')`;
    // New people are read from their events on SITE_HOSTS (person.* fields, one count per person).
    // PostHog rejects a persons query with an events subquery, so this avoids that join.
    const siteEvents = `timestamp >= toDate('${from}') AND ${hostExpr} IN (${hostList}) AND person.created_at >= toDate('${from}')`;
    const emailExpr = `lower(coalesce(toString(person.properties.email), ''))`;
    const companyExpr = `lower(coalesce(toString(person.properties.company), ''))`;
    const nameExpr = `lower(coalesce(toString(person.properties.name), ''))`;
    const internalSql = internal.hogql({ email: emailExpr, company: companyExpr, name: nameExpr });
    const accountType = `CASE WHEN ${internalSql} THEN 'Internal' WHEN ${emailExpr} != '' OR ${companyExpr} != '' THEN 'External' ELSE 'Unknown' END`;
    const notInternal = `NOT ${internalSql}`;
    // First-touch UTM of a person. The portal server writes utm_*_first with $set_once on
    // account_created (the only place the landing UTMs survive: the one-click sign-up never loads
    // the web SDK with the UTMs in the URL). utm_* from posthog.identify and the web SDK's
    // $initial_utm_* are the fallbacks.
    const firstTouchUtm = (k) => `coalesce(nullIf(toString(person.properties.${k}_first), ''), nullIf(toString(person.properties.${k}), ''), nullIf(toString(person.properties.$initial_${k}), ''), '(not set)')`;
    // Test people (public/js/channels.js isTest, one rule for every tab): every query that feeds a funnel step reads the
    // person's first-touch source / medium / campaign and leaves tests out, so all steps count the same people.
    const touchCols = `any(${firstTouchUtm('utm_source')}) AS t_source, any(${firstTouchUtm('utm_medium')}) AS t_medium, any(${firstTouchUtm('utm_campaign')}) AS t_campaign`;
    const testTouch = channels.testSql('t_source', 't_medium', 't_campaign');
    const notTestTouch = `NOT ${testTouch}`;
    // One project = one portal user + project_id (project_id alone repeats across users).
    const projectKey = `concat(coalesce(nullIf(toString(properties.portal_user_id), ''), toString(person_id)), '|', coalesce(nullIf(toString(properties.project_id), ''), toString(uuid)))`;
    const notTestUtm = `NOT ${channels.testSql('source', 'medium', 'campaign')}`;
    // registration_started is the funnel step before account creation; it is not the dashboard's sign-up total.
    // Count the first registration start per person since launch and aggregate country separately.
    let registrationReady = false;
    let registrationStale = null;
    try {
      const reg = await q(`SELECT toString(toDate(first_at)) AS d, account_type, country, count() AS n FROM (SELECT person_id, min(timestamp) AS first_at, argMin(${accountType}, tuple(timestamp, uuid)) AS account_type, argMin(coalesce(nullIf(toString(person.properties.country), ''), nullIf(toString(person.properties.$geoip_country), ''), ''), tuple(timestamp, uuid)) AS country, ${touchCols} FROM events WHERE event = 'registration_started' AND timestamp >= toDate('${from}') AND timestamp < addDays(toDate('${to}'), 1) AND (${onSiteSql} OR endsWith(${hostExpr}, '.portal.think4ever.com')) AND coalesce(toString(properties.qa_probe), '') NOT IN ('true', '1') AND {filters} GROUP BY person_id) WHERE ${notTestTouch} GROUP BY d, account_type, country ORDER BY d LIMIT 10000`,
        { filterTestAccounts: true, dateRange: { date_from: from, date_to: to } });
      const daily = new Map(), geo = new Map();
      for (const [d, type, country, n] of reg.results || []) {
        const dailyKey = `${d}|${type}`;
        daily.set(dailyKey, { metric: 'ph_signups', date: d, dim: 'account_type', dim_value: type, value: (daily.get(dailyKey)?.value || 0) + Number(n) });
        if (country) {
          const metric = type === 'Internal' ? 'ph_signups_geo_internal' : 'ph_signups_geo', key = `${metric}|${d}|${country}`;
          geo.set(key, { metric, date: d, dim: 'country', dim_value: country, value: (geo.get(key)?.value || 0) + Number(n) });
        }
      }
      metrics.push(...daily.values(), ...geo.values()); registrationReady = true;
    } catch (e) {
      console.warn('posthog registration report skipped:', e.message);
      // A PostHog timeout must not erase the last good result on ingest: re-emit the stored
      // registration rows and mark the coverage stale. Without a previous good pull, nothing is invented.
      try {
        const store = require('./store');
        const prev = (await store.list('snapshot'))
          .filter((s) => s && s.source === 'posthog' && s.key === 'registration_coverage' && s.rows && s.rows[0] && s.rows[0].available === true)
          .sort((a, b) => String(b.pulled_at || b._at || '').localeCompare(String(a.pulled_at || a._at || '')))[0];
        if (prev) {
          const keep = new Set(['ph_signups', 'ph_signups_geo', 'ph_signups_geo_internal']);
          const rows = (await store.list('metric'))
            .filter((r) => r && r.source === 'posthog' && keep.has(r.metric))
            .map((r) => ({ metric: r.metric, date: r.date, dim: r.dim, dim_value: r.dim_value, value: Number(r.value) || 0 }));
          metrics.push(...rows);
          registrationReady = true;
          registrationStale = {
            stale: true,
            last_good_pulled_at: prev.rows[0].last_good_pulled_at || prev.pulled_at || prev._at || null,
            stale_reason: `PostHog registration query failed (${String(e.message || '').slice(0, 120)}); showing the last good result.`,
          };
        }
      } catch (fallbackError) { console.warn('posthog registration last-good fallback skipped:', fallbackError.message); }
    }
    // Account creation = the person's FIRST account_created or $identify, whichever comes first, one count
    // per person. account_created is the backend event (sent since 2026-10-29); the one-click sign-up creates
    // accounts that never send $identify, so counting identify alone missed them (12 of 22 accounts on
    // Nov 10-13). People created before launch are excluded, so a returning user is never counted twice.
    // Country comes from the person's first $identify only: account_created is sent by the server, whose
    // GeoIP is the server's location, so an account without identify has no country (never a wrong one).
    // registration_started stays above as the funnel step before the account.
    let accountsReady = false;
    let accountGeo = new Map();
    try {
      const acc = await q(`SELECT toString(toDate(first_at)) AS d, account_type, country, count() AS n, source, medium, campaign, content FROM (SELECT person_id,
          min(timestamp) AS first_at,
          argMin(${accountType}, tuple(timestamp, uuid)) AS account_type,
          argMinIf(coalesce(nullIf(toString(properties.$geoip_country_name), ''), nullIf(toString(properties.$geoip_country), ''), nullIf(toString(person.properties.country), ''), nullIf(toString(person.properties.$geoip_country), ''), ''), tuple(timestamp, uuid), event = '$identify') AS country,
          any(${firstTouchUtm('utm_source')}) AS source, any(${firstTouchUtm('utm_medium')}) AS medium, any(${firstTouchUtm('utm_campaign')}) AS campaign, any(${firstTouchUtm('utm_content')}) AS content
        FROM events WHERE event IN ('$identify', 'account_created') AND timestamp >= toDate('${from}') AND timestamp < addDays(toDate('${to}'), 1)
          AND person.created_at >= toDate('${from}') AND coalesce(toString(properties.qa_probe), '') NOT IN ('true', '1')
        GROUP BY person_id) WHERE ${notTestUtm} GROUP BY d, account_type, country, source, medium, campaign, content ORDER BY d LIMIT 10000`);
      // PostHog returns 100 rows when a HogQL query has no LIMIT. This report passed 100 groups on 2026-12-07 and, ordered
      // by date, lost its newest day (Dec 7 read 0 accounts while 9 people created one), so every query here sets one.
      if (acc.hasMore === true) console.warn('posthog accounts report hit its row limit; the newest days may be missing');
      const accDaily = new Map(); accountGeo = new Map();
      // Origin comes from the same rows, so the groups add up to ph_accounts for every day and account type.
      const byOrigin = new Map();
      // Same people by first-touch source / medium / campaign / content, for the Acquisition tab. A separate
      // metric so ph_accounts_origin (Overview's channel split) is unchanged. utm_content carries the persona
      // code (p01-p13) and the piece, which Acquisition reads by persona.
      const byUtm = new Map();
      // Where each campaign is serving (2026-12-08): the same External people by first-touch campaign and country
      // (lib/geo.js; no $identify = Unknown), as campaign × country rows.
      const byCampaignGeo = new Map();
      for (const [d, type, country, n, source, medium, campaign, content] of acc.results || []) {
        // Tests are left out in the query (notTestUtm); the same rule guards the rows here.
        if (channels.isTest({ source, medium, campaign })) continue;
        if (type !== 'Internal') {
          const origin = accountOrigin({ source, medium, campaign, content }), key = `${d}|${origin}`;
          byOrigin.set(key, { metric: 'ph_accounts_origin', date: d, dim: 'origin', dim_value: origin, value: (byOrigin.get(key)?.value || 0) + Number(n) });
          const utm = accountUtmKey(source, medium, campaign, content), utmKey = `${d}|${utm}`;
          byUtm.set(utmKey, { metric: 'ph_accounts_utm', date: d, dim: 'utm', dim_value: utm, value: (byUtm.get(utmKey)?.value || 0) + Number(n) });
          const where = campaignGeo.key(channels.campaignKey(campaign), campaignGeo.fromName(country)), whereKey = `${d}|${where}`;
          byCampaignGeo.set(whereKey, { metric: 'ph_accounts_campaign_geo', date: d, dim: campaignGeo.DIM, dim_value: where, value: (byCampaignGeo.get(whereKey)?.value || 0) + Number(n) });
        }
        const dailyKey = `${d}|${type}`;
        accDaily.set(dailyKey, { metric: 'ph_accounts', date: d, dim: 'account_type', dim_value: type, value: (accDaily.get(dailyKey)?.value || 0) + Number(n) });
        if (country) {
          const metric = type === 'Internal' ? 'ph_accounts_geo_internal' : 'ph_accounts_geo', key = `${metric}|${d}|${country}`;
          accountGeo.set(key, { metric, date: d, dim: 'country', dim_value: country, value: (accountGeo.get(key)?.value || 0) + Number(n) });
        }
      }
      metrics.push(...accDaily.values(), ...accountGeo.values(), ...byOrigin.values(), ...byUtm.values(), ...byCampaignGeo.values()); accountsReady = true;
    } catch (e) { console.warn('posthog accounts (first account_created or identify) report skipped:', e.message); }
    // Started sign-up: the first registration_started, account_created or $identify per person, with the same
    // person filters as ph_accounts. Every account created has started, so this step always holds step 5.
    // registration_started fires only on the portal sign-up page (/#/register); the landing's own sign-up (Google
    // button or email code) creates the account without it, so the union is the only count that contains them.
    // registration_started from other sites sharing the project key (seen in Oct 2026) is left out by host.
    // Builders: the first account_verified per person, the Early Builders dashboard's definition (its 200 target).
    // By channel from the person's first-touch UTMs, internal excluded. Same window as the rest of the sync.
    let buildersReady = false;
    try {
      const vb = await q(`SELECT toString(toDate(first_at)) AS d, account_type, count() AS n, source, medium, campaign, content FROM (SELECT person_id,
          min(timestamp) AS first_at, argMin(${accountType}, tuple(timestamp, uuid)) AS account_type,
          any(${firstTouchUtm('utm_source')}) AS source, any(${firstTouchUtm('utm_medium')}) AS medium, any(${firstTouchUtm('utm_campaign')}) AS campaign, any(${firstTouchUtm('utm_content')}) AS content
        FROM events WHERE event = 'account_verified' AND timestamp >= toDate('${from}') AND timestamp < addDays(toDate('${to}'), 1)
          AND coalesce(toString(properties.qa_probe), '') NOT IN ('true', '1')
        GROUP BY person_id) WHERE ${notTestUtm} GROUP BY d, account_type, source, medium, campaign, content ORDER BY d LIMIT 10000`);
      const byChannel = new Map(), internalByDay = new Map(), byUtm = new Map();
      for (const [d, type, n, source, medium, campaign, content] of vb.results || []) {
        // Tests are left out in the query (notTestUtm); the same rule guards the rows here.
        if (channels.isTest({ source, medium, campaign })) continue;
        // Internal builders are counted apart, so the gap with a dashboard using another internal rule is visible.
        if (type === 'Internal') { internalByDay.set(d, (internalByDay.get(d) || 0) + Number(n)); continue; }
        const key = `${d}|${accountOrigin({ source, medium, campaign, content })}`;
        byChannel.set(key, { metric: 'ph_builders_origin', date: d, dim: 'origin', dim_value: key.split('|')[1], value: (byChannel.get(key)?.value || 0) + Number(n) });
        // Verified people by first-touch UTM, the same key as ph_accounts_utm, for Acquisition's quality columns.
        const utm = accountUtmKey(source, medium, campaign, content), utmKey = `${d}|${utm}`;
        byUtm.set(utmKey, { metric: 'ph_builders_utm', date: d, dim: 'utm', dim_value: utm, value: (byUtm.get(utmKey)?.value || 0) + Number(n) });
      }
      metrics.push(...byChannel.values(), ...byUtm.values(), ...[...internalByDay].map(([d, v]) => ({ metric: 'ph_builders_internal', date: d, dim: 'account_type', dim_value: 'Internal', value: v })));
      buildersReady = true;
    } catch (e) { console.warn('posthog builders (first account_verified) report skipped:', e.message); }
    // Activated builders (asked 2026-12-14, the result of the ads plan): the first builder step per person, the steps of
    // the BuilderActivated event sent to Meta (lib/metaCapi.js BUILDER_EVENTS: analysis_ready, project_imported, ui_built,
    // deploy_completed). Dated by that first step, by first-touch UTM (the ph_accounts_utm key), for people created in
    // the window, so an older account that works again is not counted as new. Internal and tests left out.
    let activatedReady = false;
    try {
      const steps = BUILDER_EVENTS.map((e) => `'${e}'`).join(', ');
      const ab = await q(`SELECT toString(toDate(first_at)) AS d, account_type, count() AS n, source, medium, campaign, content FROM (SELECT person_id,
          min(timestamp) AS first_at, argMin(${accountType}, tuple(timestamp, uuid)) AS account_type,
          any(${firstTouchUtm('utm_source')}) AS source, any(${firstTouchUtm('utm_medium')}) AS medium, any(${firstTouchUtm('utm_campaign')}) AS campaign, any(${firstTouchUtm('utm_content')}) AS content
        FROM events WHERE event IN (${steps}) AND timestamp >= toDate('${from}') AND timestamp < addDays(toDate('${to}'), 1)
          AND person.created_at >= toDate('${from}') AND coalesce(toString(properties.qa_probe), '') NOT IN ('true', '1')
        GROUP BY person_id) WHERE ${notTestUtm} GROUP BY d, account_type, source, medium, campaign, content ORDER BY d LIMIT 10000`);
      const byUtm = new Map(), internalByDay = new Map(), bySection = {};
      for (const [d, type, n, source, medium, campaign, content] of ab.results || []) {
        if (channels.isTest({ source, medium, campaign })) continue;
        if (type === 'Internal') { internalByDay.set(d, (internalByDay.get(d) || 0) + Number(n)); continue; }
        const utm = accountUtmKey(source, medium, campaign, content), utmKey = `${d}|${utm}`;
        byUtm.set(utmKey, { metric: 'ph_activated_utm', date: d, dim: 'utm', dim_value: utm, value: (byUtm.get(utmKey)?.value || 0) + Number(n) });
        const section = channels.campaignKey(campaign === '(not set)' ? '' : campaign);
        bySection[section] = (bySection[section] || 0) + Number(n);
      }
      metrics.push(...byUtm.values(), ...[...internalByDay].map(([d, v]) => ({ metric: 'ph_activated_internal', date: d, dim: 'account_type', dim_value: 'Internal', value: v })));
      activatedReady = true;
      const total = Object.values(bySection).reduce((s, v) => s + v, 0);
      console.log(`posthog builders (first ${BUILDER_EVENTS.join(', ')}) ${from}..${to}: ${total} people, by section ${JSON.stringify(bySection)}, internal ${[...internalByDay.values()].reduce((s, v) => s + v, 0)}`);
    } catch (e) { console.warn('posthog builders (first builder step) report skipped:', e.message); }
    // Idea funnel check (2026-12-14): log only, see ideaFunnelCheck. Writes nothing and changes no metric.
    try { await ideaFunnelCheck(q, { to, accountType, firstTouchUtm, notTestUtm }); } catch (e) { console.warn('posthog idea funnel check skipped:', e.message); }
    let startsReady = false;
    try {
      const st = await q(`SELECT toString(toDate(first_at)) AS d, account_type, count() AS n, countIf(has_reg) AS with_reg FROM (SELECT person_id,
          min(timestamp) AS first_at, argMin(${accountType}, tuple(timestamp, uuid)) AS account_type, countIf(event = 'registration_started') > 0 AS has_reg, ${touchCols}
        FROM events WHERE event IN ('registration_started', '$identify', 'account_created') AND timestamp >= toDate('${from}') AND timestamp < addDays(toDate('${to}'), 1)
          AND (event != 'registration_started' OR ${onSiteSql})
          AND person.created_at >= toDate('${from}') AND coalesce(toString(properties.qa_probe), '') NOT IN ('true', '1')
        GROUP BY person_id) WHERE ${notTestTouch} GROUP BY d, account_type ORDER BY d LIMIT 10000`);
      for (const [d, type, n, withReg] of st.results || []) {
        metrics.push({ metric: 'ph_signup_starts', date: d, dim: 'account_type', dim_value: type, value: Number(n) });
        if (Number(withReg)) metrics.push({ metric: 'ph_signup_starts_reg', date: d, dim: 'account_type', dim_value: type, value: Number(withReg) });
      }
      startsReady = true;
    } catch (e) { console.warn('posthog started sign-up report skipped:', e.message); }
    // Started sign-up and projects created by the person's first-touch source|medium|campaign|content (accountUtmKey),
    // for the campaign tabs (public/js/views/campaign.js), which read Overview's 7 steps for the people of one campaign.
    // Starts: the same people and rules as ph_signup_starts above, non-Internal only. Projects: unique projects (one portal
    // user + project_id) by the first-touch UTM of the person who created them, non-Internal only (Internal per day goes
    // to ph_projects_internal). Overview's step 7 and the Rocket tab both read ph_projects_utm. Tests left out by the
    // shared rule. Separate and guarded: a failure only marks these two unavailable. Added 2026-12-03 (Research).
    let startsUtmReady = false, projectsUtmReady = false;
    try {
      const su = await q(`SELECT toString(toDate(first_at)) AS d, count() AS n, t_source, t_medium, t_campaign, t_content FROM (SELECT person_id,
          min(timestamp) AS first_at, argMin(${accountType}, tuple(timestamp, uuid)) AS account_type, ${touchCols}, any(${firstTouchUtm('utm_content')}) AS t_content
        FROM events WHERE event IN ('registration_started', '$identify', 'account_created') AND timestamp >= toDate('${from}') AND timestamp < addDays(toDate('${to}'), 1)
          AND (event != 'registration_started' OR ${onSiteSql})
          AND person.created_at >= toDate('${from}') AND coalesce(toString(properties.qa_probe), '') NOT IN ('true', '1')
        GROUP BY person_id) WHERE ${notTestTouch} AND account_type != 'Internal' GROUP BY d, t_source, t_medium, t_campaign, t_content ORDER BY d LIMIT 10000`);
      const byUtm = new Map();
      for (const [d, n, source, medium, campaign, content] of su.results || []) {
        if (channels.isTest({ source, medium, campaign })) continue;
        const utm = accountUtmKey(source, medium, campaign, content), key = `${d}|${utm}`;
        byUtm.set(key, { metric: 'ph_signup_starts_utm', date: d, dim: 'utm', dim_value: utm, value: (byUtm.get(key)?.value || 0) + Number(n) });
      }
      metrics.push(...byUtm.values());
      startsUtmReady = su.hasMore !== true;
    } catch (e) { console.warn('posthog started sign-up by UTM report skipped:', e.message); }
    try {
      // One project = one portal user + project_id, on the day of its first project_created. The same project is sometimes
      // sent twice, and project_id alone repeats across users (PostHog, 2026-10-01 to 2026-12-03: 182 events, 167 user +
      // project pairs, 102 project ids), so neither events nor project ids count projects. Internal people are counted
      // apart, like in steps 4 to 6 (until 2026-12-04 the team's projects were in step 7: 16 of 26 on Dec 1 to 3).
      // QA probes and test UTMs are left out. Not the Executive projects_created outcome, which stays pending.
      const pu = await q(`SELECT toString(toDate(first_at)) AS d, countIf(account_type != 'Internal') AS n, countIf(account_type = 'Internal') AS internal_n,
          t_source, t_medium, t_campaign, t_content FROM (
          SELECT ${projectKey} AS project_key,
            min(timestamp) AS first_at, argMin(${accountType}, tuple(timestamp, uuid)) AS account_type, ${touchCols}, any(${firstTouchUtm('utm_content')}) AS t_content
          FROM events WHERE event = '${projectEvent}' AND timestamp >= toDate('${from}') AND timestamp < addDays(toDate('${to}'), 1)
            AND coalesce(toString(properties.qa_probe), '') NOT IN ('true', '1')
          GROUP BY project_key) WHERE ${notTestTouch} GROUP BY d, t_source, t_medium, t_campaign, t_content ORDER BY d LIMIT 10000`);
      const byUtm = new Map(), internalByDay = new Map();
      for (const [d, n, internalN, source, medium, campaign, content] of pu.results || []) {
        if (channels.isTest({ source, medium, campaign })) continue;
        if (Number(internalN)) internalByDay.set(d, (internalByDay.get(d) || 0) + Number(internalN));
        if (!Number(n)) continue;
        const utm = accountUtmKey(source, medium, campaign, content), key = `${d}|${utm}`;
        byUtm.set(key, { metric: 'ph_projects_utm', date: d, dim: 'utm', dim_value: utm, value: (byUtm.get(key)?.value || 0) + Number(n) });
      }
      metrics.push(...byUtm.values(), ...[...internalByDay].map(([d, v]) => ({ metric: 'ph_projects_internal', date: d, dim: 'account_type', dim_value: 'Internal', value: v })));
      projectsUtmReady = pu.hasMore !== true;
    } catch (e) { console.warn('posthog projects by UTM report skipped:', e.message); }
    // Global launch (2026-12-11, lib/launchReport.js): projects by campaign and country, the hourly launch sign-ups behind the
    // two reads, and the test sign-ups. Guarded: a failure keeps the last good report, marked stale, and nothing else changes.
    const launchSnapshots = [];
    try {
      const report = await launchReport.collect({ q, from, to, projectEvent, accountType, emailExpr, touchCols, chunkSnapshots, locales: hubspotLocales });
      metrics.push(...report.metrics); launchSnapshots.push(...report.snapshots);
    } catch (e) {
      console.warn('posthog launch report skipped:', e.message);
      try {
        const kept = await launchReport.lastGood(require('./store'), e.message);
        if (kept) { metrics.push(...kept.metrics); launchSnapshots.push(...kept.snapshots); }
        else launchSnapshots.push({ key: 'launch_accounts', from, to, rows: [{ available: false, reason: String(e.message || '').slice(0, 160) }] });
      } catch (fallbackError) { console.warn('posthog launch report last-good fallback skipped:', fallbackError.message); }
    }
    // Canonical product outcomes. $identify remains a separate identity signal.
    const accountEvent = 'account_created';
    // Event identity, unit semantics and start date are not verified by Product yet.
    // Keep these outcomes unavailable until the event contract and dedupe key are certified.
    const outcomeSnapshots = [
      { key: 'accounts_created_coverage', from, to, rows: [{ available: false, event: accountEvent, unit: 'account', reason: 'Waiting for verified account_created identity, uniqueness and coverage contract.' }] },
      { key: 'projects_created_coverage', from, to, rows: [{ available: false, event: projectEvent, unit: 'project', reason: 'Waiting for verified project_created event unit and coverage contract.' }] },
      { key: 'executive_outcomes', from, to, rows: [{ available: false, accountOutcome: true, projectOutcome: true }] },
    ];
    // Executive accounts use the same population as ph_accounts (first account_created or
    // $identify per person) so the Executive tab and the Overview tell one number. Country and
    // host come from the person's first $identify; account_created is sent by the portal's
    // backend (no $host, server GeoIP), so an account with no identify counts on the portal
    // host and without a country. Only hosts in the PDF allowlist are certified. Cell/hostless accounts are surfaced as excluded
    // aggregates until Product classifies them; no IDs or profile data are stored.
    let executiveAccountsReady = false;
    let executiveAccountsReason = '';
    let executivePlanReady = false;
    let executivePlanReason = '';
    let executivePlanAttempted = false;
    const executivePlanCounts = { free: 0, paid: 0, other: 0, unknown: 0 };
    let executiveExternalAccounts = 0;
    const executiveTotalByDate = new Map(), executiveGeoByDate = new Map(), excludedExecutiveHosts = new Map();
    try {
      const executiveAcc = await q(`SELECT toString(toDate(first_at)) AS d, account_type, country, first_host, count() AS n FROM (
        SELECT person_id, min(timestamp) AS first_at,
          argMin(${accountType}, tuple(timestamp, uuid)) AS account_type,
          argMinIf(coalesce(nullIf(toString(properties.$geoip_country_name), ''), ''), tuple(timestamp, uuid), event = '$identify') AS country,
          if(countIf(event = '$identify') > 0, argMinIf(${hostExpr}, tuple(timestamp, uuid), event = '$identify'), 'portal.think4ever.com') AS first_host,
          ${touchCols}
        FROM events
        WHERE event IN ('$identify', 'account_created') AND timestamp >= toDate('${from}') AND timestamp < addDays(toDate('${to}'), 1)
          AND person.created_at >= toDate('${from}')
          AND coalesce(toString(properties.qa_probe), '') NOT IN ('true', '1') AND {filters}
        GROUP BY person_id
      ) WHERE ${notTestTouch} GROUP BY d, account_type, country, first_host ORDER BY d LIMIT 5001`,
      { filterTestAccounts: true, dateRange: { date_from: from, date_to: to } });
      const executiveRows = Array.isArray(executiveAcc.results) ? executiveAcc.results : [];
      if (executiveAcc.hasMore === true || executiveRows.length >= 5000) {
        executiveAccountsReason = 'Executive accounts query reached its result safety limit; the report is incomplete.';
      } else {
        for (const [d, type, countryValue, hostValue, rawCount] of executiveRows) {
          if (String(type || '').toLowerCase() !== 'external') continue;
          const count = Number(rawCount);
          if (!Number.isFinite(count) || count <= 0) continue;
          const hostName = String(hostValue || '').toLowerCase();
          if (!POSTHOG_EXECUTIVE_HOSTS.includes(hostName)) {
            const key = hostName || '(not set)';
            excludedExecutiveHosts.set(key, (excludedExecutiveHosts.get(key) || 0) + count);
            continue;
          }
          executiveTotalByDate.set(d, (executiveTotalByDate.get(d) || 0) + count);
          const country = String(countryValue || '').trim();
          if (!country || country.toLowerCase() === '(not set)') continue;
          const key = `${d}|${country}`;
          executiveGeoByDate.set(key, (executiveGeoByDate.get(key) || 0) + count);
        }
        executiveExternalAccounts = [...executiveTotalByDate.values()].reduce((sum, value) => sum + value, 0);
        for (const [date, value] of executiveTotalByDate) metrics.push({ metric: 'ph_exec_accounts', date, dim: 'account_type', dim_value: 'External', value });
        for (const [key, value] of executiveGeoByDate) {
          const [date, country] = key.split('|');
          metrics.push({ metric: 'ph_exec_accounts_geo', date, dim: 'country', dim_value: country, value });
        }
        executiveAccountsReady = true;
      }
    } catch (e) {
      executiveAccountsReason = 'Executive accounts query failed; the report is unavailable.';
      console.warn('posthog Executive account report skipped:', e.message);
    }
    // Plan events show the last plan reported by the portal, not authoritative billing status.
    // Keep the plan field configurable; don't assume that event payloads carry a current plan.
    const planProperty = String(process.env.POSTHOG_PLAN_PROPERTY || '').trim();
    if (planProperty && /^[A-Za-z0-9_]{1,80}$/.test(planProperty) && executiveAccountsReady) try {
      executivePlanAttempted = true;
      const executiveHostList = POSTHOG_EXECUTIVE_HOSTS.map((name) => `'${name}'`).join(', ');
      const planSql = `SELECT plan, count() AS n FROM (
        SELECT person_id, argMaxIf(nullIf(lower(toString(properties.${planProperty})), ''), tuple(timestamp, uuid), nullIf(toString(properties.${planProperty}), '') IS NOT NULL) AS plan
        FROM events WHERE event IN ('signed_in','plan_changed')
          AND timestamp >= toDate('${from}') AND timestamp < addDays(toDate('${to}'), 1)
          AND coalesce(toString(properties.qa_probe), '') NOT IN ('true', '1')
          AND person.created_at >= toDate('${from}') AND {filters}
          AND lower(${accountType}) = 'external'
          AND person_id IN (SELECT person_id FROM events
            WHERE event = '$identify' AND timestamp >= toDate('${from}') AND timestamp < addDays(toDate('${to}'), 1)
              AND person.created_at >= toDate('${from}') AND ${hostExpr} IN (${executiveHostList})
              AND coalesce(toString(properties.qa_probe), '') NOT IN ('true', '1') AND {filters}
            GROUP BY person_id)
        GROUP BY person_id
      ) GROUP BY plan ORDER BY plan`;
      const report = await q(planSql, { filterTestAccounts: true, dateRange: { date_from: from, date_to: to } });
      const values = { free: 0, paid: 0, other: 0, unknown: 0 };
      for (const [rawPlan, rawCount] of report.results || []) {
        const plan = String(rawPlan || '').trim().toLowerCase();
        const count = Number(rawCount);
        if (!Number.isFinite(count) || count < 0) continue;
        if (plan === 'free' || plan === 'paid') values[plan] += count;
        else if (!plan || plan === '(not set)') values.unknown += count;
        else values.other += count;
      }
      const reportedPlanAccounts = Object.values(values).reduce((sum, count) => sum + count, 0);
      if (reportedPlanAccounts > executiveExternalAccounts) {
        throw new Error('Plan-event cohort exceeds approved-host account coverage.');
      }
      executivePlanCounts.free = values.free;
      executivePlanCounts.paid = values.paid;
      executivePlanCounts.other = values.other;
      // Accounts without signed_in/plan_changed events have no current observation;
      // count them as unknown, never as free.
      executivePlanCounts.unknown = executiveExternalAccounts - values.free - values.paid - values.other;
      executivePlanReady = true;
    } catch (e) {
      executivePlanReason = 'Could not read the last reported plan for approved-host accounts.';
      console.warn('posthog plan report skipped:', e.message);
    }
    const named = (query) => (e) => { e.message = `${query}: ${e.message}`; throw e; };
    const ev = await q(`SELECT toString(toDate(timestamp)) AS d, event, count() AS n FROM events WHERE timestamp >= toDate('${from}') AND event NOT LIKE '$%' AND (${onSiteSql} OR event = '${projectEvent}') GROUP BY d, event ORDER BY d LIMIT 5000`).catch(named('ev'));
    for (const [d, event, n] of ev.results || []) metrics.push({ metric: 'ph_event', date: d, dim: 'event', dim_value: event, value: n });
    // Active users (pv) and new people (np). Since 2026-12-07 they carry a LIMIT and return every day (before, PostHog's
    // 100-row default cut them: pv had no December day). pv then hit PostHog's time limit and, thrown, dropped the whole
    // PostHog sync, accounts included. A failure of either now keeps the stored rows of its metric and the sync goes on.
    const keepStored = async (metric) => {
      try {
        const store = require('./store');
        return (await store.list('metric')).filter((r) => r && r.source === 'posthog' && r.metric === metric)
          .map((r) => ({ metric: r.metric, date: r.date, dim: r.dim, dim_value: r.dim_value, value: Number(r.value) || 0 }));
      } catch (e) { return []; }
    };
    // Active users are read in 7-day windows (2026-12-07): the whole window since launch in one query passes PostHog's
    // time limit. Every sync re-reads the windows of the last 14 days and fills older weeks that miss a day, newest first,
    // at most PV_WINDOWS queries; a past day does not change, so its stored rows are kept. A failed window keeps its
    // stored days, and after two failures the rest wait for the next sync.
    {
      const PV_WINDOWS = 8;
      const plusDays = (d, n) => new Date(Date.parse(`${d}T00:00:00Z`) + n * 864e5).toISOString().slice(0, 10);
      const stored = await keepStored('ph_active_users');
      const storedDays = new Set(stored.map((r) => r.date));
      const recentFrom = plusDays(to, -13);
      const windows = [];
      for (let a = from; a <= to; a = plusDays(a, 7)) windows.push([a, plusDays(a, 6) < to ? plusDays(a, 6) : to]);
      const gap = ([a, b]) => { for (let d = a; d <= b; d = plusDays(d, 1)) if (!storedDays.has(d)) return true; return false; };
      const todo = windows.filter(([a, b]) => b >= recentFrom || gap([a, b])).reverse().slice(0, PV_WINDOWS);
      const fresh = [], read = new Set();
      let failures = 0;
      for (const [a, b] of todo) {
        if (failures >= 2) break;
        try {
          const pv = await q(`SELECT toString(toDate(timestamp)) AS d, ${accountType} AS account_type, count(DISTINCT person_id) AS n FROM events WHERE timestamp >= toDate('${a}') AND timestamp < addDays(toDate('${b}'), 1) AND ${onSiteSql} GROUP BY d, account_type ORDER BY d LIMIT 1000`);
          for (const [d, type, n] of pv.results || []) fresh.push({ metric: 'ph_active_users', date: d, dim: 'account_type', dim_value: type, value: Number(n) });
          for (let d = a; d <= b; d = plusDays(d, 1)) read.add(d);
        } catch (e) { failures++; console.warn(`posthog active users (pv) ${a} to ${b} skipped, stored days kept:`, e.message); }
      }
      metrics.push(...stored.filter((r) => !read.has(r.date)), ...fresh);
    }
    // Pages tab (2026-12-07): $pageview per page and day on the SITE_HOSTS hosts, Internal people apart
    // (ph_page_views_internal), pages keyed by pageKey. Read like pv in 7-day windows: the last 14 days every sync
    // plus older weeks with no stored day, newest first, at most PAGE_WINDOWS queries. A failed window keeps its
    // stored days and the sync goes on; after two failures the rest wait for the next sync.
    {
      const PAGE_WINDOWS = 6;
      const plusDays = (d, n) => new Date(Date.parse(`${d}T00:00:00Z`) + n * 864e5).toISOString().slice(0, 10);
      // Stored days keyed by an older pageKey rule are dropped and read again, newest first.
      let keyVersion = PAGE_KEY_VERSION;
      try {
        const prev = (await require('./store').list('snapshot')).find((s) => s && s.source === 'posthog' && s.key === 'page_views_coverage');
        keyVersion = Number(prev && prev.rows && prev.rows[0] && prev.rows[0].key_version) || 1;
      } catch (e) { /* no stored coverage: nothing to compare */ }
      const stored = keyVersion === PAGE_KEY_VERSION ? [...await keepStored('ph_page_views'), ...await keepStored('ph_page_views_internal')] : [];
      const storedDays = new Set(stored.map((r) => r.date));
      const recentFrom = plusDays(to, -13);
      const windows = [];
      for (let a = from; a <= to; a = plusDays(a, 7)) windows.push([a, plusDays(a, 6) < to ? plusDays(a, 6) : to]);
      const noneStored = ([a, b]) => { for (let d = a; d <= b; d = plusDays(d, 1)) if (storedDays.has(d)) return false; return true; };
      const todo = windows.filter((w) => w[1] >= recentFrom || noneStored(w)).reverse().slice(0, PAGE_WINDOWS);
      const sums = new Map(), read = new Set();
      let failures = 0;
      for (const [a, b] of todo) {
        if (failures >= 2) break;
        try {
          const res = await q(`SELECT toString(toDate(timestamp)) AS d, ${hostExpr} AS host, toString(properties.$pathname) AS path, if(${internalSql}, 1, 0) AS internal, count() AS n FROM events WHERE event = '$pageview' AND timestamp >= toDate('${a}') AND timestamp < addDays(toDate('${b}'), 1) AND ${hostExpr} IN (${hostList}) GROUP BY d, host, path, internal ORDER BY d LIMIT 20000`);
          for (const [d, host, path, internal, n] of res.results || []) {
            const metric = Number(internal) ? 'ph_page_views_internal' : 'ph_page_views';
            const page = pageKey(host, path);
            const k = `${metric}|${d}|${page}`;
            sums.set(k, { metric, date: d, dim: 'page', dim_value: page, value: (sums.has(k) ? sums.get(k).value : 0) + Number(n) });
          }
          for (let d = a; d <= b; d = plusDays(d, 1)) read.add(d);
        } catch (e) { failures++; console.warn(`posthog page views ${a} to ${b} skipped, stored days kept:`, e.message); }
      }
      metrics.push(...stored.filter((r) => !read.has(r.date)), ...sums.values());
      const covered = [...new Set([...storedDays, ...read])].sort();
      outcomeSnapshots.push({ key: 'page_views_coverage', from: covered[0] || to, to, rows: [{ available: covered.length > 0, first_day: covered[0] || null, days: covered.length, event: '$pageview', key_version: PAGE_KEY_VERSION }], note: 'PostHog $pageview per page and day (ph_page_views; Internal people in ph_page_views_internal); ids in paths folded.' });
    }
    try {
      const np = await q(`SELECT toString(toDate(person.created_at)) AS d, ${accountType} AS account_type, count(DISTINCT person_id) AS n FROM events WHERE ${siteEvents} GROUP BY d, account_type ORDER BY d LIMIT 10000`);
      for (const [d, type, n] of np.results || []) metrics.push({ metric: 'ph_new_persons', date: d, dim: 'account_type', dim_value: type, value: n });
    } catch (e) { console.warn('posthog new people (np) report skipped, stored rows kept:', e.message); metrics.push(...await keepStored('ph_new_persons')); }
    let geoReady = false;
    // Per-country sign-ups, ready for when the PostHog GeoIP enrichment (or a country property
    // sent by the product) exists. Wrapped: without the enrichment the property is null and the
    // query returns no rows, so the sync is unaffected.
    // The product's own 'country' person property wins; PostHog GeoIP is the fallback.
    try {
      const geo = await q(`SELECT coalesce(nullIf(toString(person.properties.country), ''), nullIf(toString(person.properties.$geoip_country), '')) AS c, toString(toDate(person.created_at)) AS d, ${accountType} AS account_type, count(DISTINCT person_id) AS n FROM events WHERE ${siteEvents} GROUP BY c, d, account_type HAVING c IS NOT NULL ORDER BY d LIMIT 2000`);
      const totals = new Map();
      for (const [c, d, type, n] of geo.results || []) if (c) {
        const metric = type === 'Internal' ? 'ph_new_persons_geo_internal' : 'ph_new_persons_geo';
        const key = `${metric}|${c}|${d}`;
        if (totals.has(key)) totals.get(key).value += Number(n);
        else totals.set(key, { metric, date: d, dim: 'country', dim_value: c, value: Number(n) });
      }
      metrics.push(...totals.values()); geoReady = true;
    } catch (e) { console.warn('posthog country report skipped:', e.message); }
    // New people by first-touch UTM (sent by the portal in posthog.identify; the web SDK's
    // $initial_utm_* is the fallback). Optional: a failure leaves the rest of the sync intact.
    let signupAttribution = null;
    try {
      const u = firstTouchUtm;
      const sa = await q(`SELECT toString(toDate(person.created_at)) AS d, ${u('utm_source')} AS source, ${u('utm_medium')} AS medium, ${u('utm_campaign')} AS campaign, ${u('utm_content')} AS content, ${accountType} AS account_type, count(DISTINCT person_id) AS n FROM events WHERE ${siteEvents} GROUP BY d, source, medium, campaign, content, account_type ORDER BY d LIMIT 2000`);
      signupAttribution = (sa.results || []).map(([date, source, medium, campaign, content, type, n]) => ({ date, source, medium, campaign, content, account_type: type, people: Number(n) }));
    } catch (e) { console.warn('posthog sign-up attribution report skipped:', e.message); }

    // Temporary activation proxy: the PostHog Action owns the UI matching
    // rules (currently "Proyecto creado (clic)"). Count each person on their
    // first matching action within the dashboard period. The Action remains a
    // click does not confirm that a project was created server-side.
    const actionId = Number(process.env.POSTHOG_ACTIVATION_ACTION_ID || 407660);
    let activationReady = false;
    if (Number.isInteger(actionId) && actionId > 0) try {
      // This dashboard is a launch-period readout. Searching every event since
      // 2020 merely to find a person's lifetime first click can time out on a
      // large PostHog project. Restrict the Action scan to LAUNCH_DATE..today.
      const activated = await q(
        `SELECT toString(toDate(first_at)) AS d, count() AS n FROM (SELECT person_id, min(timestamp) AS first_at FROM events WHERE timestamp >= toDate('${from}') AND timestamp < addDays(toDate('${to}'), 1) AND matchesAction(${actionId}) AND ${onSiteSql} AND ${notInternal} AND {filters} GROUP BY person_id) GROUP BY d ORDER BY d LIMIT 10000`,
        { filterTestAccounts: true, dateRange: { date_from: from, date_to: to } },
      );
      for (const [d, n] of activated.results || []) metrics.push({ metric: 'ph_activated_users', date: d, dim: 'action', dim_value: String(actionId), value: n });
      activationReady = true;
    } catch (e) {
      // Do not discard all PostHog metrics if this optional click proxy is slow.
      console.warn('posthog activation Action report skipped:', e.message);
    }
    // project_created (projectEvent, defined above) is never domain-filtered.
    let projectAttribution = [];
    // Property-level aggregation is expensive in HogQL. Do not run it against
    // a project that has not yet deployed the real backend event.
    if (process.env.POSTHOG_PROJECT_CREATED_ENABLED === '1') try {
      const projects = await q(`SELECT
          toString(toDate(timestamp)) AS d,
          coalesce(nullIf(toString(properties.utm_source), ''), '(not set)') AS source,
          coalesce(nullIf(toString(properties.utm_medium), ''), '(not set)') AS medium,
          coalesce(nullIf(toString(properties.utm_campaign), ''), '(not set)') AS campaign,
          coalesce(nullIf(toString(properties.utm_content), ''), '(not set)') AS content,
          coalesce(nullIf(toString(properties.landing_page), ''), '(not set)') AS landing_page,
          count() AS projects_created,
          count(DISTINCT person_id) AS people
        FROM events
        WHERE event = '${projectEvent}' AND timestamp >= toDate('${from}') AND timestamp < addDays(toDate('${to}'), 1)
        GROUP BY d, source, medium, campaign, content, landing_page
        ORDER BY d LIMIT 1000`);
      projectAttribution = (projects.results || []).map(([date, source, medium, campaign, content, landing_page, projects_created, people]) => ({
        date, source, medium, campaign, content, landing_page, projects_created: Number(projects_created), people: Number(people),
      }));
      for (const r of projectAttribution) metrics.push({ metric: 'ph_projects_created', date: r.date, dim: 'campaign', dim_value: r.campaign, value: r.projects_created });
    } catch (e) {
      console.warn('posthog project attribution report skipped:', e.message);
    }
    // Campaign funnel identity cohort (needs IDENTITY_HMAC_KEY): one compact row per external
    // person whose account started since launch (first account_created or $identify), with the
    // first account_verified and project event dates plus first-touch UTMs. A person with a web
    // $identify must have identified on an approved host; an account that only has the server's
    // account_created (one-click sign-up, no $host) is kept. Emails are hashed in memory;
    // neither emails nor person ids are stored.
    const cohortSnapshots = [];
    if (process.env.IDENTITY_HMAC_KEY) {
      try {
        const u = firstTouchUtm;
        const cohort = await q(`SELECT
            toString(toDate(minIf(timestamp, event IN ('$identify', 'account_created')))) AS created,
            toString(toDate(minIf(timestamp, event = 'account_verified'))) AS verified,
            toString(toDate(minIf(timestamp, event = '${projectEvent}'))) AS project,
            countIf(event = '$identify') AS identifies,
            argMinIf(${hostExpr}, tuple(timestamp, uuid), event = '$identify') AS first_host,
            any(${accountType}) AS account_type,
            any(${emailExpr}) AS email,
            any(${u('utm_source')}) AS source,
            any(${u('utm_campaign')}) AS campaign,
            any(${u('utm_content')}) AS content,
            any(${u('utm_medium')}) AS medium,
            countIf(event = 'account_created') AS accounts
          FROM events
          WHERE event IN ('$identify', 'account_created', 'account_verified', '${projectEvent}')
            AND timestamp >= toDate('${from}') AND timestamp < addDays(toDate('${to}'), 1)
            AND person.created_at >= toDate('${from}')
            AND coalesce(toString(properties.qa_probe), '') NOT IN ('true', '1') AND {filters}
          GROUP BY person_id
          HAVING identifies > 0 OR accounts > 0
          LIMIT 20001`, { filterTestAccounts: true, dateRange: { date_from: from, date_to: to } });
        const results = Array.isArray(cohort.results) ? cohort.results : [];
        const truncated = cohort.hasMore === true || results.length > 20000;
        const validDay = (v) => (/^\d{4}-\d{2}-\d{2}$/.test(String(v || '')) && String(v) >= from ? String(v) : null);
        const rows = [];
        for (const [created, verified, project, identifies, firstHost, type, email, source, campaign, content, medium] of results.slice(0, 20000)) {
          if (String(type || '').toLowerCase() !== 'external') continue;
          if (Number(identifies) > 0 && !POSTHOG_EXECUTIVE_HOSTS.includes(String(firstHost || '').toLowerCase())) continue;
          const createdDay = validDay(created);
          if (!createdDay) continue;
          rows.push({
            created: createdDay, verified: validDay(verified), project: validDay(project),
            id_hash: identityHash(email) || null,
            utm_source: source || '(not set)', utm_medium: medium || '(not set)', utm_campaign: campaign || '(not set)', utm_content: content || '(not set)',
          });
        }
        const chunks = chunkSnapshots('identity_cohort', from, to, rows, 'External approved-host people: account, verification and first project dates. id_hash = HMAC of the email.');
        cohortSnapshots.push({ key: 'identity_cohort', from, to, rows: [{
          available: true, people: rows.length, hashed: rows.filter((r) => r.id_hash).length, chunks: chunks.length,
          truncated, verified_event: 'account_verified', project_event: projectEvent,
        }] }, ...chunks);
      } catch (e) {
        console.warn('posthog identity cohort report skipped:', e.message);
        cohortSnapshots.push({ key: 'identity_cohort', from, to, rows: [{ available: false, reason: 'PostHog identity cohort query failed.' }] });
      }
    } else {
      cohortSnapshots.push({ key: 'identity_cohort', from, to, rows: [{ available: false, reason: 'IDENTITY_HMAC_KEY is not configured.' }] });
    }
    // Product usage (handoff 6.4.20): one row per portal account, keyed inside PostHog by the
    // backend's portal_user_id. Only dates and an internal flag leave PostHog; no identifiers.
    // Days are America/Bogota calendar days; lib/productUsage.js derives every metric.
    const productSnapshots = [];
    const bogotaDay = `toString(toDate(toTimeZone(timestamp, 'America/Bogota')))`;
    const notQa = `coalesce(toString(properties.qa_probe), '') NOT IN ('true', '1')`;
    try {
      // paid_*: the first subscription_started (day and plan) and the last subscription_cancelled
      // per account. HAVING keeps accounts that only have subscription events out of the rows.
      // Test sign-ups (first-touch UTM) are flagged with the internal accounts, so no product metric counts them.
      const usage = await q(`SELECT created, first_project, signin_days, if(internal = 1 OR ${testTouch}, 1, 0) AS left_out, paid_started, paid_plan, paid_cancelled, t_campaign FROM (
          SELECT toString(properties.portal_user_id) AS uid,
            if(countIf(event = 'account_created') > 0, minIf(${bogotaDay}, event = 'account_created'), '') AS created,
            if(countIf(event = '${projectEvent}') > 0, minIf(${bogotaDay}, event = '${projectEvent}'), '') AS first_project,
            arraySort(groupUniqArrayIf(${bogotaDay}, event = 'signed_in')) AS signin_days,
            max(if(${internalSql}, 1, 0)) AS internal,
            if(countIf(event = 'subscription_started') > 0, minIf(${bogotaDay}, event = 'subscription_started'), '') AS paid_started,
            argMinIf(toString(properties.plan_name), timestamp, event = 'subscription_started') AS paid_plan,
            if(countIf(event = 'subscription_cancelled') > 0, maxIf(${bogotaDay}, event = 'subscription_cancelled'), '') AS paid_cancelled,
            ${touchCols}
          FROM events
          WHERE event IN ('account_created', '${projectEvent}', 'signed_in', 'subscription_started', 'subscription_cancelled')
            AND timestamp >= toDate('${from}') AND ${notQa}
            AND toString(properties.portal_user_id) != ''
          GROUP BY uid
          HAVING created != '' OR first_project != '' OR length(signin_days) > 0
        ) LIMIT 20001`);
      const results = Array.isArray(usage.results) ? usage.results : [];
      const day = (v) => (/^\d{4}-\d{2}-\d{2}$/.test(String(v || '')) && String(v) >= from ? String(v) : null);
      // campaign: the account's first-touch utm_campaign (the Rocket tab's Logins step), left out when not set.
      const rows = results.slice(0, 20000).map(([created, firstProject, days, isInternal, paidStarted, paidPlan, paidCancelled, campaign]) => ({
        created: day(created), first_project: day(firstProject),
        signin_days: (Array.isArray(days) ? days : []).map(day).filter(Boolean),
        internal: Number(isInternal) === 1,
        paid_started: day(paidStarted), paid_plan: day(paidStarted) ? String(paidPlan || '').trim() || null : null, paid_cancelled: day(paidCancelled),
        ...(campaign && campaign !== '(not set)' ? { campaign: String(campaign).slice(0, 120) } : {}),
      }));
      // Live = not from the Nov 12 history load (properties.source 'backfill').
      const paidLive = await q(`SELECT count() FROM events WHERE event = 'subscription_started' AND timestamp >= toDate('${from}')
          AND coalesce(toString(properties.source), '') != 'backfill'`).then((r) => Number(r.results?.[0]?.[0]) || 0).catch(() => null);
      // Projects on the Bogota day of their first project_created, with the campaign of their account: the same projects as
      // ph_projects_utm (step 7 of the funnels). Until 2026-12-11 this counted project_id alone, so it came out low.
      const projects = await q(`SELECT d, if(internal = 1 OR ${testTouch}, 1, 0) AS left_out, t_campaign, count() AS n FROM (
          SELECT ${projectKey} AS project_key, min(${bogotaDay}) AS d, max(if(${internalSql}, 1, 0)) AS internal, ${touchCols}
          FROM events WHERE event = '${projectEvent}' AND timestamp >= toDate('${from}') AND ${notQa}
          GROUP BY project_key
        ) GROUP BY d, left_out, t_campaign ORDER BY d DESC LIMIT 10000`);
      const projectRows = new Map();
      for (const [d, leftOut, campaign, n] of projects.results || []) {
        const row = { date: String(d), internal: Number(leftOut) === 1, campaign_key: channels.campaignKey(campaign), projects: 0 };
        const key = `${row.date}|${row.internal}|${row.campaign_key}`;
        if (!projectRows.has(key)) projectRows.set(key, row);
        projectRows.get(key).projects += Number(n) || 0;
      }
      productSnapshots.push(
        { key: 'product_usage', from, to, rows: [{
          available: true, accounts: rows.length, truncated: usage.hasMore === true || results.length > 20000,
          account_key: 'portal_user_id', timezone: 'America/Bogota', internal_patterns: internal.PATTERNS,
          paid_event: 'subscription_started', paid_live_events: paidLive, first_touch_campaign: true, projects_by_campaign: true,
        }], note: 'One row per portal account: account_created day, first project day, signed_in days, first paid subscription day and plan (America/Bogota), and first-touch utm_campaign. No identifiers stored.' },
        ...chunkSnapshots('product_usage', from, to, rows, 'Portal accounts: dates, internal flag and first-touch campaign only.'),
        { key: 'product_projects', from, to, rows: [...projectRows.values()], note: 'Projects (portal account + project_id) by the America/Bogota day of their first project_created and the campaign of the account.' },
      );
    } catch (e) {
      console.warn('posthog product usage report skipped:', e.message);
      // Like the registration report: a failed query keeps the last good reading, marked stale, instead of an empty tab.
      let stored = [], good = null;
      try {
        stored = (await require('./store').list('snapshot')).filter((s) => s && s.source === 'posthog' && /^product_(usage(_\d+)?|projects)$/.test(s.key));
        good = stored.filter((s) => s.key === 'product_usage' && s.rows && s.rows[0] && s.rows[0].available === true)
          .sort((a, b) => String(b.pulled_at || '').localeCompare(String(a.pulled_at || '')))[0] || null;
      } catch (fallbackError) { console.warn('posthog product usage last-good fallback skipped:', fallbackError.message); }
      if (good) {
        const head = { ...good.rows[0], stale: true, last_good_pulled_at: good.rows[0].last_good_pulled_at || good.pulled_at || null };
        productSnapshots.push(...stored.filter((s) => s.from === good.from && s.to === good.to)
          .map((s) => ({ key: s.key, from: s.from, to: s.to, note: s.note, rows: s === good ? [head] : s.rows })));
      } else productSnapshots.push({ key: 'product_usage', from, to, rows: [{ available: false, reason: 'PostHog product usage query failed.' }] });
    }
    const executiveCountryAssigned = [...executiveGeoByDate.values()].reduce((sum, value) => sum + value, 0);
    const excludedHostRows = [...excludedExecutiveHosts].map(([host, external_accounts]) => ({ host, external_accounts })).sort((a, b) => b.external_accounts - a.external_accounts);
    const executiveExcludedHostAccounts = excludedHostRows.reduce((sum, row) => sum + row.external_accounts, 0);
    const snapshots = [
      { key: 'account_coverage', from, to, rows: [{ available: accountsReady, event: 'account_created or $identify', unit: 'person', country_available: accountsReady && [...accountGeo.values()].some((row) => row.metric === 'ph_accounts_geo' && row.value > 0) }], note: 'Account created = first $identify per person since launch (person created on or after launch). Internal accounts are split by email domain and company.' },
      { key: 'executive_accounts', from, to, rows: [{
        available: executiveAccountsReady, event: 'account_created or $identify', unit: 'external_person',
        country_available: executiveAccountsReady && executiveCountryAssigned > 0,
        external_accounts: executiveExternalAccounts, country_assigned: executiveCountryAssigned,
        country_missing: Math.max(0, executiveExternalAccounts - executiveCountryAssigned),
        allowed_hosts: POSTHOG_EXECUTIVE_HOSTS, excluded_host_accounts: executiveExcludedHostAccounts,
        excluded_hosts: excludedHostRows,
        ...(executiveAccountsReason ? { reason: executiveAccountsReason } : {}),
        ...(executiveExcludedHostAccounts ? { reason: 'Unclassified first-identify hosts are excluded from the certified Executive total.' } : {}),
        ...(!executiveAccountsReady && !executiveAccountsReason ? { reason: 'Executive accounts query unavailable.' } : {}),
      }] },
      { key: 'executive_plan_accounts', from, to, rows: [{
        available: executivePlanReady,
        last_reported_plan: executivePlanCounts,
        semantics: 'last_observed_plan_from_signed_in_or_plan_changed_not_verified_billing_status',
        ...(executivePlanReason ? { reason: executivePlanReason } : {}),
        ...(!planProperty ? { reason: 'POSTHOG_PLAN_PROPERTY is not configured.' } : {}),
        ...(planProperty && !executivePlanAttempted && !executiveAccountsReady ? { reason: 'Approved-host account coverage is unavailable.' } : {}),
      }] },
      { key: 'registration_coverage', from, to, rows: [{ available: registrationReady, event: 'registration_started', unit: 'person', country_available: registrationReady, ...(registrationStale || {}) }], note: 'Sign-up = first registration_started per person since launch. qa_probe and project test accounts excluded; account_created is a separate downstream step.' },
      { key: 'people_coverage', from, to, rows: [{ available: true, classified: true, country_available: geoReady }], note: 'New observed people, not verified registrations. Unknown means no email/company classification.' },
      { key: 'activation_action', from, to, rows: [{ available: activationReady, action_id: actionId, internal_excluded: true }], note: 'First create-project click since launch, not confirmed creation or seven-day activation.' },
      {
      key: 'project_attribution', from, to,
      note: `Confirmed ${projectEvent} events by UTM. Rows appear after Product sends the event with these properties.`,
      rows: projectAttribution,
    }];
    // Customer path and return of users by first-touch UTM (lib/customerPath.js): the people of ph_accounts_utm and the
    // later steps they reached. A failed query re-sends the last good table, marked stale.
    try {
      const pr = await q(customerPath.pathSql({ from, to, accountType, firstTouchUtm, notTestUtm, projectEvent }));
      const rows = customerPath.rowsFrom(pr.results, accountUtmKey);
      const parts = chunkSnapshots(customerPath.KEY, from, to, rows, 'Customer path rows: account day (UTC) and first-touch UTM, people at each step, return after 1 and 7 days.');
      snapshots.push({ key: customerPath.KEY, from, to, note: 'Customer path by first-touch UTM: coverage of customer_path_1..N (lib/customerPath.js).',
        rows: [{ available: true, rows: rows.length, parts: parts.length, truncated: pr.hasMore === true || rows.length > parts.length * SNAPSHOT_CHUNK, day: 'UTC', project_event: projectEvent }] }, ...parts);
    } catch (e) {
      console.warn('posthog customer path skipped:', e.message);
      const old = await storedSnapshots('posthog', /^customer_path(_\d+)?$/);
      const head = old.filter((s) => s.key === customerPath.KEY && s.rows && s.rows[0] && s.rows[0].available).sort((a, b) => String(b.pulled_at || '').localeCompare(String(a.pulled_at || '')))[0];
      if (head) {
        snapshots.push({ key: head.key, from: head.from, to: head.to, note: head.note, rows: [{ ...head.rows[0], stale: true, stale_reason: `PostHog customer path query failed (${String(e.message || '').slice(0, 120)}); showing the last good result.` }] },
          ...old.filter((s) => s.key !== customerPath.KEY && s.from === head.from && s.to === head.to).map((s) => ({ key: s.key, from: s.from, to: s.to, note: s.note, rows: s.rows })));
      }
    }
    // Accounts by hour (America/Bogota) and first-touch utm_campaign, last 7 days (lib/hourly.js).
    try {
      const w = hourly.windowOf(to);
      const hr = await q(hourly.posthogSql({ launch: from, from: w.from, to: w.to, accountType, firstTouchUtm, notTestUtm }));
      snapshots.push(hourly.pack({ rows: hourly.posthogRows(hr.results), fields: ['accounts'], from: w.from, to: w.to, time_zone: hourly.VIEW_TZ,
        note: 'Accounts created by hour (America/Bogota) and first-touch utm_campaign, last 7 days. External and Unknown people, tests left out.' }));
    } catch (e) {
      console.warn('posthog accounts by hour skipped:', e.message);
      const kept = hourly.keepStored(await storedSnapshots('posthog', /^hourly$/), 'posthog', e.message);
      if (kept) snapshots.push(kept);
    }
    snapshots.push(...cohortSnapshots);
    snapshots.push(...productSnapshots);
    snapshots.push(...launchSnapshots);
    if (signupAttribution) snapshots.push({ key: 'signup_attribution', from, to, note: 'New people by first-touch UTM and Internal/External/Unknown class; not verified sign-ups.', rows: signupAttribution });
    outcomeSnapshots.push({ key: 'builders_coverage', from, to, rows: [{ available: buildersReady, unit: 'person', event: 'account_verified' }], note: 'Builders = first account_verified per person (the Early Builders definition), by channel from first-touch UTMs, internal excluded.' });
    outcomeSnapshots.push({ key: 'signup_start_coverage', from, to, rows: [{ available: startsReady, unit: 'person' }], note: 'People whose first registration_started, account_created or $identify falls on the day; ph_signup_starts_reg = of them, people with a registration_started.' });
    outcomeSnapshots.push({ key: 'signup_start_utm_coverage', from, to, rows: [{ available: startsUtmReady, unit: 'person', basis: 'first-touch utm_*_first' }], note: 'Started sign-up per day by first-touch source|medium|campaign|content (ph_signup_starts_utm). Same people as ph_signup_starts (non-Internal).' });
    outcomeSnapshots.push({ key: 'projects_utm_coverage', from, to, rows: [{ available: projectsUtmReady, unit: 'project', key: 'portal_user_id + project_id', internal: 'excluded (ph_projects_internal)', basis: 'first-touch utm_*_first of the person' }], note: 'Unique projects (one portal user + project_id, day of the first project_created) per day by the first-touch source|medium|campaign|content of the person (ph_projects_utm). Internal people, QA probes and test UTMs left out.' });
    outcomeSnapshots.push({ key: 'account_origin_coverage', from, to, rows: [{ available: accountsReady, unit: 'person', basis: 'first-touch utm_*_first' }], note: 'Accounts created per day by channel (public/js/channels.js keys) from the person first-touch UTMs. Same people as ph_accounts (non-Internal).' });
    outcomeSnapshots.push({ key: 'account_utm_coverage', from, to, rows: [{ available: accountsReady, unit: 'person', basis: 'first-touch utm_*_first' }], note: 'Accounts created per day by first-touch source|medium|campaign|content (ph_accounts_utm). Same people as ph_accounts (non-Internal).' });
    outcomeSnapshots.push({ key: 'activated_utm_coverage', from, to, rows: [{ available: activatedReady, unit: 'person', events: BUILDER_EVENTS, basis: 'first-touch utm_*_first' }], note: 'Builders: first analysis_ready, project_imported, ui_built or deploy_completed per person created in the window, per day of that step, by first-touch source|medium|campaign|content (ph_activated_utm), internal excluded. Same steps as the BuilderActivated event sent to Meta.' });
    outcomeSnapshots.push({ key: 'builders_utm_coverage', from, to, rows: [{ available: buildersReady, unit: 'person', event: 'account_verified', basis: 'first-touch utm_*_first' }], note: 'Verified people (first account_verified) per day by first-touch source|medium|campaign|content (ph_builders_utm), internal excluded. Same people as ph_builders_origin.' });
    return { source: 'posthog', from, to, metrics, snapshots: [...snapshots, ...outcomeSnapshots] };
  },

  async meta({ from: since } = {}) {
    metaResultsAudit.reset();
    const from = startOn(LAUNCH, since), to = today();
    const metrics = [];
    let url = `https://graph.facebook.com/${process.env.META_API_VERSION || 'v23.0'}/act_${process.env.META_AD_ACCOUNT_ID.replace(/^act_/, '')}/insights?level=campaign&time_increment=1&fields=campaign_name,spend,impressions,inline_link_clicks,clicks,actions&time_range=${encodeURIComponent(JSON.stringify({ since: from, until: to }))}&limit=500&access_token=${encodeURIComponent(process.env.META_TOKEN)}`;
    while (url) {
      const res = await http(url);
      for (const r of res.data || []) {
        const dv = r.campaign_name || 'Campaign';
        metrics.push({ metric: 'ad_spend', date: r.date_start, dim: 'campaign', dim_value: dv, value: Number(r.spend || 0) });
        metrics.push({ metric: 'ad_impressions', date: r.date_start, dim: 'campaign', dim_value: dv, value: Number(r.impressions || 0) });
        // Link clicks may lead to destinations on or off Meta; only GA4 proves
        // an actual site session. Never substitute all-clicks for link clicks.
        const clicks = Number(r.inline_link_clicks || 0);
        metrics.push({ metric: 'ad_clicks', date: r.date_start, dim: 'campaign', dim_value: dv, value: clicks });
        metrics.push({ metric: 'ad_link_clicks', date: r.date_start, dim: 'campaign', dim_value: dv, value: clicks });
        metrics.push({ metric: 'ad_platform_clicks', date: r.date_start, dim: 'campaign', dim_value: dv, value: Number(r.clicks || 0) });
        const leads = metaResults(r.actions);
        metaResultsAudit.add(r.actions); if (leads) metrics.push({ metric: 'ad_results', date: r.date_start, dim: 'campaign', dim_value: dv, value: leads });
        // Landing page views: Meta counts one when the pixel fires on the page after a link click, so it is
        // Meta's own proof that the page loaded. Same actions field, no extra call. The pixel is on
        // go.think4ever.com since 2026-11-18 (GTM v7): earlier days read 0 by construction.
        const pageViews = (r.actions || []).filter((a) => a.action_type === 'landing_page_view').reduce((s, a) => s + Number(a.value || 0), 0);
        if (pageViews) metrics.push({ metric: 'ad_landing_page_views', date: r.date_start, dim: 'campaign', dim_value: dv, value: pageViews });
      }
      url = res.paging && res.paging.next;
    }
    // Country split for the per-country goals: the same insights with breakdowns=country, kept
    // under *_geo metric names (dim 'country') so the campaign totals above are never double counted.
    const geoMetrics = [];
    // Since 2026-12-08 the same rows also give where each campaign is serving: campaign × country (lib/geo.js), every
    // country by its full name, kept apart from the *_geo rows of the country goals.
    const geoByCampaign = [];
    const ISO = { BR: 'Brazil', MX: 'Mexico', CO: 'Colombia', AR: 'Argentina', PE: 'Peru', CL: 'Chile', EC: 'Ecuador', DO: 'Dominican Republic', BO: 'Bolivia', PY: 'Paraguay', UY: 'Uruguay', US: 'United States', CA: 'Canada' };
    let gurl = `https://graph.facebook.com/${process.env.META_API_VERSION || 'v23.0'}/act_${process.env.META_AD_ACCOUNT_ID.replace(/^act_/, '')}/insights?level=campaign&breakdowns=country&time_increment=1&fields=campaign_name,spend,impressions,inline_link_clicks,actions&time_range=${encodeURIComponent(JSON.stringify({ since: from, until: to }))}&limit=500&access_token=${encodeURIComponent(process.env.META_TOKEN)}`;
    while (gurl) {
      const res = await http(gurl);
      for (const r of res.data || []) {
        const code = r.country || (r.breakdowns && r.breakdowns[0]) || '';
        // Every country by its English name (lib/geo.js), so the 'otros' group (Venezuela, Costa Rica, Panama…) meets GA4's names.
        const dv = campaignGeo.fromCode(code);
        geoMetrics.push({ metric: 'ad_spend_geo', date: r.date_start, dim: 'country', dim_value: dv, value: Number(r.spend || 0) });
        geoMetrics.push({ metric: 'ad_impressions_geo', date: r.date_start, dim: 'country', dim_value: dv, value: Number(r.impressions || 0) });
        geoMetrics.push({ metric: 'ad_clicks_geo', date: r.date_start, dim: 'country', dim_value: dv, value: Number(r.inline_link_clicks || 0) });
        const leads = metaResults(r.actions);
        if (leads) geoMetrics.push({ metric: 'ad_results_geo', date: r.date_start, dim: 'country', dim_value: dv, value: leads });
        const where = campaignGeo.key(channels.campaignKey(r.campaign_name), campaignGeo.fromCode(code));
        geoByCampaign.push({ metric: 'ad_spend_campaign_geo', date: r.date_start, dim: campaignGeo.DIM, dim_value: where, value: Number(r.spend || 0) });
        geoByCampaign.push({ metric: 'ad_impressions_campaign_geo', date: r.date_start, dim: campaignGeo.DIM, dim_value: where, value: Number(r.impressions || 0) });
        geoByCampaign.push({ metric: 'ad_clicks_campaign_geo', date: r.date_start, dim: campaignGeo.DIM, dim_value: where, value: Number(r.inline_link_clicks || 0) });
      }
      gurl = res.paging && res.paging.next;
    }
    metrics.push(...campaignGeo.sumRows(geoByCampaign));
    // Country/date is an ingest key: combine all campaigns and pages first.
    const geoTotals = new Map();
    for (const row of geoMetrics) {
      const key = `${row.metric}|${row.date}|${row.dim_value}`;
      if (geoTotals.has(key)) geoTotals.get(key).value += row.value;
      else geoTotals.set(key, row);
    }
    metrics.push(...geoTotals.values());
    // Impressions, clicks and spend by placement (metaPlacementRows). Guarded: the campaign rows never depend on it.
    try {
      const placed = await metaPlacementRows({ base: `https://graph.facebook.com/${process.env.META_API_VERSION || 'v23.0'}`, accountId: process.env.META_AD_ACCOUNT_ID.replace(/^act_/, ''), token: process.env.META_TOKEN, from, to });
      metrics.push(...placed);
      console.log(metaPlacementLog(placed, 'main account'));
    } catch (e) { console.warn('meta placement report skipped:', String((e && e.message) || e).replace(/access_token=[^&\s"]+/g, 'access_token=…').slice(0, 160)); }
    const base = `https://graph.facebook.com/${process.env.META_API_VERSION || 'v23.0'}`;
    const snapshots = [{ key: 'landing_view_coverage', from, to, rows: [{ available: true, pixel_since: META_PIXEL_SINCE }], note: 'Meta landing page views (actions.landing_page_view). Counted only on days with the Meta Pixel on go.think4ever.com.' }];
    // Outbound clicks (clicks that leave Meta toward the landing) for the campaign funnel.
    // Separate and guarded: the campaign rows above never depend on this call.
    try {
      const outbound = new Map();
      let ourl = `${base}/act_${process.env.META_AD_ACCOUNT_ID.replace(/^act_/, '')}/insights?level=campaign&time_increment=1&fields=campaign_name,outbound_clicks&time_range=${encodeURIComponent(JSON.stringify({ since: from, until: to }))}&limit=500&access_token=${encodeURIComponent(process.env.META_TOKEN)}`;
      while (ourl) {
        const res = await http(ourl);
        for (const r of res.data || []) {
          const dv = r.campaign_name || 'Campaign';
          const value = (Array.isArray(r.outbound_clicks) ? r.outbound_clicks : [])
            .filter((a) => a.action_type === 'outbound_click')
            .reduce((s, a) => s + Number(a.value || 0), 0);
          const key = `${r.date_start}|${dv}`;
          if (outbound.has(key)) outbound.get(key).value += value;
          else outbound.set(key, { metric: 'ad_outbound_clicks', date: r.date_start, dim: 'campaign', dim_value: dv, value });
        }
        ourl = res.paging && res.paging.next;
      }
      metrics.push(...outbound.values());
      snapshots.push({ key: 'outbound_coverage', from, to, rows: [{ available: true }] });
    } catch (e) {
      console.warn('meta outbound clicks report skipped:', e.message);
      snapshots.push({ key: 'outbound_coverage', from, to, rows: [{ available: false, reason: 'Meta outbound clicks report failed.' }] });
    }
    // Organic views of the brand's Facebook page and Instagram account (campaign funnel).
    // Optional: runs only with META_PAGE_ID / META_IG_USER_ID; a failure never affects the
    // ad rows above. Page views reported by Meta can include views of promoted posts.
    const pageToken = process.env.META_PAGE_TOKEN || process.env.META_TOKEN;
    const shiftDay = (d, n) => { const x = new Date(`${d}T12:00:00Z`); x.setUTCDate(x.getUTCDate() + n); return x.toISOString().slice(0, 10); };
    const insightWindows = (days) => {
      const out = [];
      let start = from;
      while (start <= to) {
        const candidate = shiftDay(start, days - 1);
        const end = candidate < to ? candidate : to;
        out.push([start, end]);
        start = shiftDay(end, 1);
      }
      return out;
    };
    const organicSeries = async (id, metric, days, platform) => {
      const byDate = new Map();
      for (const [since, until] of insightWindows(days)) {
        const res = await http(`${base}/${encodeURIComponent(id)}/insights?metric=${metric}&period=day&since=${since}&until=${shiftDay(until, 1)}&access_token=${encodeURIComponent(pageToken)}`);
        for (const series of res.data || []) {
          for (const v of series.values || []) {
            // Daily values end at midnight of the following day.
            const end = String(v.end_time || '').slice(0, 10);
            if (!/^\d{4}-\d{2}-\d{2}$/.test(end)) continue;
            const date = shiftDay(end, -1);
            if (date < from || date > to) continue;
            byDate.set(date, Number(v.value || 0));
          }
        }
      }
      return [...byDate].map(([date, value]) => ({ metric: 'organic_views', date, dim: 'platform', dim_value: platform, value }));
    };
    const organicCoverage = {};
    const pageId = String(process.env.META_PAGE_ID || '').trim();
    const igId = String(process.env.META_IG_USER_ID || '').trim();
    if (!pageId) {
      organicCoverage.facebook = { available: false, reason: 'META_PAGE_ID is not configured.' };
    } else {
      let pageRows = null;
      let lastError = '';
      for (const metric of ['page_media_view', 'page_impressions']) {
        try {
          pageRows = await organicSeries(pageId, metric, 90, 'Facebook');
          organicCoverage.facebook = { available: true, metric };
          break;
        } catch (e) { lastError = e.message; }
      }
      if (pageRows) metrics.push(...pageRows);
      else {
        console.warn('meta Facebook page views skipped:', lastError);
        organicCoverage.facebook = { available: false, reason: 'Facebook page insights request failed.' };
      }
    }
    if (!igId) {
      organicCoverage.instagram = { available: false, reason: 'META_IG_USER_ID is not configured.' };
    } else {
      try {
        metrics.push(...await organicSeries(igId, 'views', 30, 'Instagram'));
        organicCoverage.instagram = { available: true, metric: 'views' };
      } catch (e) {
        console.warn('meta Instagram views skipped:', e.message);
        organicCoverage.instagram = { available: false, reason: 'Instagram insights request failed.' };
      }
    }
    snapshots.push({ key: 'organic_coverage', from, to, rows: [organicCoverage] });
    // Every brand account of the Social Media library (metaSocialAccounts). A failure never affects the rows above.
    try {
      const social = await metaSocialAccounts({ to, base });
      metrics.push(...social.metrics);
      snapshots.push(social.snapshot);
      console.log(socialAccountsLog(social.snapshot));
    } catch (e) { console.warn('meta social accounts skipped:', String((e && e.message) || e).replace(/access_token=[^&\s"]+/g, 'access_token=…').slice(0, 160)); }
    // Insights spend comes in the ad account currency; store US dollars.
    const acct = await http(`${base}/act_${process.env.META_AD_ACCOUNT_ID.replace(/^act_/, '')}?fields=currency&access_token=${encodeURIComponent(process.env.META_TOKEN)}`);
    const usd = await fx.convertSpendToUsd({ metrics, currency: acct && acct.currency, from, to, http });
    snapshots.push(usd.snapshot);
    // The Rocket campaigns of other Meta ad accounts (metaRocketAccounts): a failure there never affects the rows above.
    const rocket = await metaRocketAccounts({ from, to, base, iso: ISO });
    if (rocket.snapshot) snapshots.push(rocket.snapshot);
    if (rocket.metrics.length) usd.metrics = combineMetricRows(usd.metrics, rocket.metrics);
    console.log(metaResultsAudit.line());
    // Campaigns, ad sets and ads of every Meta ad account: settings (campaign_register, ads_register) and facts per ad
    // and day (lib/adPlatforms.js). The other accounts keep only the campaigns the rows above keep. Guarded.
    let adDays;
    try {
      const main = process.env.META_AD_ACCOUNT_ID.replace(/^act_/, '');
      const ids = [...new Set([main, ...metaRocketAccountIds()])].filter((v) => /^\d+$/.test(v));
      const token = String(process.env.META_TOKEN || '');
      const clean = (text) => (token ? String(text || '').split(token).join('***') : String(text || '')).replace(/access_token=[^&\s"']+/g, 'access_token=***').slice(0, 200);
      const keep = (id, name) => id === main || channels.isOtherCampaign(name) || isLatamLaunchCampaign(name);
      const r = await adPlatforms.meta({ base, token, ids, keep, from, to, http, clean });
      adDays = r.days;
      snapshots.push(...r.snapshots);
    } catch (e) { console.warn('meta ads and settings skipped:', String(e.message || e).replace(/access_token=[^&\s"]+/g, 'access_token=…').slice(0, 200)); }
    // Spend, link clicks and impressions by hour and campaign, last 7 days, every ad account above with the same campaign
    // filter (lib/hourly.js). A failure keeps the last stored table.
    try {
      const main = process.env.META_AD_ACCOUNT_ID.replace(/^act_/, '');
      const ids = [...new Set([main, ...metaRocketAccountIds()])].filter((v) => /^\d+$/.test(v));
      const token = String(process.env.META_TOKEN || '');
      const clean = (text) => (token ? String(text || '').split(token).join('***') : String(text || '')).replace(/access_token=[^&\s"']+/g, 'access_token=***').slice(0, 200);
      const keep = (id, name) => id === main || channels.isOtherCampaign(name) || isLatamLaunchCampaign(name);
      const w = hourly.windowOf(to);
      const hr = await hourly.meta({ base, token, ids, keep, from: w.from, to: w.to, http, fx, clean });
      for (const err of hr.errors) console.warn('meta by hour, one ad account skipped:', err);
      snapshots.push(hourly.pack({ rows: hr.rows, fields: ['spend', 'clicks', 'impressions'], from: w.from, to: w.to, time_zone: hr.time_zone,
        note: 'Meta spend (US dollars), link clicks and impressions by hour (ad account time zone) and campaign, last 7 days.' }));
    } catch (e) {
      console.warn('meta by hour skipped:', String(e.message || e).replace(/access_token=[^&\s"]+/g, 'access_token=…').slice(0, 200));
      const kept = hourly.keepStored(await storedSnapshots('meta', /^hourly$/), 'meta', String(e.message || e).replace(/access_token=[^&\s"]+/g, 'access_token=…'));
      if (kept) snapshots.push(kept);
    }
    // Change log (metaChangeLog): who changed what in the ad accounts. A failure never affects the rows above.
    const log = await metaChangeLog({ base });
    return { source: 'meta', from, to, metrics: usd.metrics, snapshots, tz: log.tz, changes: log.changes, change_log: log.coverage, ad_days: adDays };
  },

  // LinkedIn page analytics (Community Management API). It clears only the facts it owns inside the 'linkedin'
  // source, so anything else stored there (for example a CSV load) stays.
  async linkedin() {
    const r = await linkedinPage();
    return { source: 'linkedin', from: LAUNCH, to: today(), metrics: r.metrics, snapshots: r.snapshots, owns: r.owns };
  },

  // LinkedIn Ads reporting (Advertising API). Its own source, 'linkedin_ads', the same one the CSV import of
  // Campaign Manager exports uses: a successful sync replaces those rows with the API window.
  async linkedin_ads({ from } = {}) {
    const r = await linkedinAds({ from });
    return { source: 'linkedin_ads', from: r.from, to: r.to, metrics: r.metrics, snapshots: r.snapshots, ad_days: r.ad_days, changes: r.changes, change_log: r.change_log };
  },

  // Reddit Ads reporting (Ads API v3), source 'reddit_ads': impressions, clicks and spend by day and campaign, in US
  // dollars. Its from-rocket and from-lovable campaigns are read apart from LATAM (lib/latamScope.js).
  async reddit_ads({ from } = {}) {
    const r = await redditAds({ from });
    // The time zone of the report's days (redditAds coverage row), for lib/freshness.js.
    const cov = (r.snapshots || []).map((s) => s && Array.isArray(s.rows) && s.rows[0]).find((x) => x && x.time_zone);
    return { source: 'reddit_ads', from: r.from, to: r.to, metrics: r.metrics, snapshots: r.snapshots, tz: (cov && cov.time_zone) || undefined, ad_days: r.ad_days, changes: r.changes, change_log: r.change_log };
  },

  // TikTok Ads reporting (Marketing API v1.3), source 'tiktok_ads': impressions, clicks and spend by day and campaign, in
  // US dollars. launch_tiktok_glb_... is read in Global launch, apart from LATAM (lib/latamScope.js).
  async tiktok_ads({ from } = {}) {
    const r = await tiktokAds({ from });
    return { source: 'tiktok_ads', from: r.from, to: r.to, metrics: r.metrics, snapshots: r.snapshots, tz: r.tz || undefined, ad_days: r.ad_days, changes: r.changes, change_log: r.change_log };
  },

  // Google Ads campaign results. Needs a developer token (from the manager account's API Center), an OAuth client and
  // a refresh token of a user with access to the ad account.
  async google_ads(opts = {}) {
    const tok = await http('https://oauth2.googleapis.com/token', {
      method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ grant_type: 'refresh_token', refresh_token: process.env.GOOGLE_ADS_REFRESH_TOKEN, client_id: process.env.GOOGLE_ADS_CLIENT_ID, client_secret: process.env.GOOGLE_ADS_CLIENT_SECRET }).toString(),
    });
    const cid = process.env.GOOGLE_ADS_CUSTOMER_ID.replace(/-/g, '');
    const H = { Authorization: `Bearer ${tok.access_token}`, 'developer-token': process.env.GOOGLE_ADS_DEVELOPER_TOKEN, 'Content-Type': 'application/json' };
    if (process.env.GOOGLE_ADS_LOGIN_CUSTOMER_ID) H['login-customer-id'] = process.env.GOOGLE_ADS_LOGIN_CUSTOMER_ID.replace(/-/g, '');
    const from = startOn(LAUNCH, opts.from), to = today();
    const query = `SELECT segments.date, campaign.name, metrics.cost_micros, metrics.impressions, metrics.clicks, metrics.conversions FROM campaign WHERE segments.date BETWEEN '${from}' AND '${to}'`;
    const batches = await http(`https://googleads.googleapis.com/${process.env.GOOGLE_ADS_API_VERSION || 'v21'}/customers/${cid}/googleAds:searchStream`, { method: 'POST', headers: H, body: JSON.stringify({ query }) });
    const metrics = [];
    for (const b of Array.isArray(batches) ? batches : [batches]) {
      for (const r of b.results || []) {
        const date = r.segments.date, dv = (r.campaign && r.campaign.name) || 'Campaign', m = r.metrics || {};
        metrics.push({ metric: 'ad_spend', date, dim: 'campaign', dim_value: dv, value: Number(m.costMicros || 0) / 1e6 });
        metrics.push({ metric: 'ad_impressions', date, dim: 'campaign', dim_value: dv, value: Number(m.impressions || 0) });
        metrics.push({ metric: 'ad_clicks', date, dim: 'campaign', dim_value: dv, value: Number(m.clicks || 0) });
        if (Number(m.conversions)) metrics.push({ metric: 'ad_results', date, dim: 'campaign', dim_value: dv, value: Number(m.conversions) });
      }
    }
    // Country split by the user's physical location (user_location_view), for the per-country
    // goals. Everything is wrapped: if the report fails, the sync keeps its campaign totals.
    // Rows go under *_geo names (dim 'country') to avoid double counting.
    try {
      const v = process.env.GOOGLE_ADS_API_VERSION || 'v21';
      const geoQuery = `SELECT segments.date, user_location_view.country_criterion_id, metrics.cost_micros, metrics.impressions, metrics.clicks, metrics.conversions FROM user_location_view WHERE segments.date BETWEEN '${from}' AND '${to}'`;
      const geoBatches = await http(`https://googleads.googleapis.com/${v}/customers/${cid}/googleAds:searchStream`, { method: 'POST', headers: H, body: JSON.stringify({ query: geoQuery }) });
      // Google Ads country criterion ids (fixed by Google), so no name lookup calls are needed.
      const names = {
        2076: 'Brazil', 2484: 'Mexico', 2170: 'Colombia', 2032: 'Argentina', 2604: 'Peru', 2152: 'Chile', 2218: 'Ecuador',
        2214: 'Dominican Republic', 2068: 'Bolivia', 2600: 'Paraguay', 2858: 'Uruguay', 2840: 'United States', 2124: 'Canada',
      };
      // user_location_view can return several rows for the same country and day (one per campaign
      // and targeting flag), so they are summed before being emitted as one row per date+country.
      const agg = new Map();
      for (const b of Array.isArray(geoBatches) ? geoBatches : [geoBatches]) {
        for (const r of b.results || []) {
          const date = r.segments && r.segments.date, m2 = r.metrics || {};
          if (!date) continue;
          const raw = String((r.userLocationView && r.userLocationView.countryCriterionId) || '');
          const dv = names[raw] || raw || 'Unknown';
          const k = `${date}|${dv}`;
          const a = agg.get(k) || { date, dv, spend: 0, impressions: 0, clicks: 0, conversions: 0 };
          a.spend += Number(m2.costMicros || 0) / 1e6;
          a.impressions += Number(m2.impressions || 0);
          a.clicks += Number(m2.clicks || 0);
          a.conversions += Number(m2.conversions || 0);
          agg.set(k, a);
        }
      }
      for (const a of agg.values()) {
        metrics.push({ metric: 'ad_spend_geo', date: a.date, dim: 'country', dim_value: a.dv, value: a.spend });
        metrics.push({ metric: 'ad_impressions_geo', date: a.date, dim: 'country', dim_value: a.dv, value: a.impressions });
        metrics.push({ metric: 'ad_clicks_geo', date: a.date, dim: 'country', dim_value: a.dv, value: a.clicks });
        if (a.conversions) metrics.push({ metric: 'ad_results_geo', date: a.date, dim: 'country', dim_value: a.dv, value: a.conversions });
      }
    } catch (e) { console.warn('google ads country report skipped:', e.message); }
    // Where each campaign is serving (2026-12-08): the same user locations (where the people who saw the ad were) by
    // campaign, as campaign × country rows (lib/geo.js). The location ids are read to country codes with one
    // geo_target_constant query. Guarded on its own, so the country goals above never depend on it; spend is converted
    // with the campaign rows below.
    try {
      const v = process.env.GOOGLE_ADS_API_VERSION || 'v21';
      const gaql = async (q) => {
        const res = await http(`https://googleads.googleapis.com/${v}/customers/${cid}/googleAds:searchStream`, { method: 'POST', headers: H, body: JSON.stringify({ query: q }) });
        return (Array.isArray(res) ? res : [res]).flatMap((b) => b.results || []);
      };
      const rows = await gaql(`SELECT segments.date, campaign.name, user_location_view.country_criterion_id, metrics.cost_micros, metrics.impressions, metrics.clicks FROM user_location_view WHERE segments.date BETWEEN '${from}' AND '${to}'`);
      const idOf = (r) => String((r.userLocationView && r.userLocationView.countryCriterionId) || '');
      const ids = [...new Set(rows.map(idOf).filter((x) => /^\d+$/.test(x)))];
      const codes = {};
      if (ids.length) {
        try {
          const list = ids.map((x) => `'geoTargetConstants/${x}'`).join(', ');
          for (const r of await gaql(`SELECT geo_target_constant.id, geo_target_constant.country_code FROM geo_target_constant WHERE geo_target_constant.resource_name IN (${list})`)) {
            const g = r.geoTargetConstant || {};
            if (g.id) codes[String(g.id)] = g.countryCode;
          }
        } catch (e) { console.warn('google ads location names skipped:', e.message); }
      }
      const out = [];
      for (const r of rows) {
        const date = r.segments && r.segments.date, m = r.metrics || {};
        if (!date) continue;
        const dim_value = campaignGeo.key(channels.campaignKey((r.campaign && r.campaign.name) || ''), campaignGeo.fromCode(codes[idOf(r)]));
        out.push({ metric: 'ad_spend_campaign_geo', date, dim: campaignGeo.DIM, dim_value, value: Number(m.costMicros || 0) / 1e6 });
        out.push({ metric: 'ad_impressions_campaign_geo', date, dim: campaignGeo.DIM, dim_value, value: Number(m.impressions || 0) });
        out.push({ metric: 'ad_clicks_campaign_geo', date, dim: campaignGeo.DIM, dim_value, value: Number(m.clicks || 0) });
      }
      metrics.push(...campaignGeo.sumRows(out));
    } catch (e) { console.warn('google ads campaign country report skipped:', e.message); }
    // Clicks by device, network and ad type, for "clicks that open the page" (public/js/clickSplit.js).
    // In Demand Gen a click on a Gmail image ad opens the landing; a click on a Gmail video ad opens the
    // video teaser, not the page. Device splits the real loss on phones from computers. Guarded: a failure
    // only marks this table unavailable and never touches the campaign totals above. No spend here.
    const detailSnapshots = [];
    try {
      const v = process.env.GOOGLE_ADS_API_VERSION || 'v21';
      const detailQuery = `SELECT segments.date, segments.device, segments.ad_network_type, campaign.name, ad_group_ad.ad.type, metrics.impressions, metrics.clicks FROM ad_group_ad WHERE segments.date BETWEEN '${from}' AND '${to}' AND metrics.impressions > 0`;
      const detailBatches = await http(`https://googleads.googleapis.com/${v}/customers/${cid}/googleAds:searchStream`, { method: 'POST', headers: H, body: JSON.stringify({ query: detailQuery }) });
      const agg = new Map();
      for (const b of Array.isArray(detailBatches) ? detailBatches : [detailBatches]) {
        for (const r of b.results || []) {
          const date = r.segments && r.segments.date, m3 = r.metrics || {};
          if (!date) continue;
          const campaign = (r.campaign && r.campaign.name) || 'Campaign';
          const device = String((r.segments && r.segments.device) || 'UNKNOWN');
          const network = String((r.segments && r.segments.adNetworkType) || 'UNKNOWN');
          const kind = /VIDEO/.test(String((r.adGroupAd && r.adGroupAd.ad && r.adGroupAd.ad.type) || '')) ? 'video' : 'image';
          const k = `${date}|${campaign}|${device}|${network}|${kind}`;
          const a = agg.get(k) || { date, campaign, device, network, kind, impressions: 0, clicks: 0 };
          a.impressions += Number(m3.impressions || 0);
          a.clicks += Number(m3.clicks || 0);
          agg.set(k, a);
        }
      }
      const detailRows = [...agg.values()];
      const chunks = chunkSnapshots('ad_click_detail', from, to, detailRows, 'Google Ads clicks by date, campaign, device, network and ad type (video or image).');
      detailSnapshots.push({ key: 'ad_click_detail', from, to, rows: [{ available: true, rows: detailRows.length, chunks: chunks.length, truncated: detailRows.length > SNAPSHOT_CHUNK * SNAPSHOT_MAX_CHUNKS }] }, ...chunks);
    } catch (e) {
      console.warn('google ads click detail report skipped:', e.message);
      detailSnapshots.push({ key: 'ad_click_detail', from, to, rows: [{ available: false, reason: 'Google Ads click detail report failed.' }] });
    }
    // Configuration of every campaign and ad that is not removed (paused and not started included), so a campaign can
    // be checked before it spends: status and policy review, final URL and URL suffix, budget, dates, countries, texts
    // and images. Read only, nothing is written to Google Ads. Guarded like the click detail: a failure only marks it
    // unavailable. Added 2026-12-03 (Research) to check the Gmail (Demand Gen) and Rocket (Search) ads before paid delivery.
    const configSnapshots = [];
    let configCampaigns = [];
    try {
      const v = process.env.GOOGLE_ADS_API_VERSION || 'v21';
      const gaql = async (q) => {
        const res = await http(`https://googleads.googleapis.com/${v}/customers/${cid}/googleAds:searchStream`, { method: 'POST', headers: H, body: JSON.stringify({ query: q }) });
        return (Array.isArray(res) ? res : [res]).flatMap((b) => b.results || []);
      };
      // A field this API version does not know fails the whole query, so each query falls back to fewer fields.
      const gaqlFirst = async (queries, label) => {
        let last;
        for (const q of queries) {
          try { return await gaql(q); } catch (e) { last = e; console.warn(`google ads config ${label}: query failed, trying fewer fields:`, e.message); }
        }
        throw last;
      };
      const micros = (x) => (x == null || x === '' ? null : Math.round(Number(x) / 1e4) / 100);
      const texts = (list) => (list || []).map((a) => a && a.text).filter(Boolean);
      const assetRefs = (list) => (list || []).map((a) => a && a.asset).filter(Boolean);
      const quoted = (list) => list.map((x) => `'${String(x).replace(/'/g, '')}'`).join(', ');

      const acctRows = await gaqlFirst([
        'SELECT customer.id, customer.descriptive_name, customer.currency_code, customer.time_zone, customer.auto_tagging_enabled, customer.final_url_suffix, customer.tracking_url_template FROM customer LIMIT 1',
        'SELECT customer.id, customer.currency_code, customer.auto_tagging_enabled FROM customer LIMIT 1',
      ], 'account');
      const c0 = (acctRows[0] && acctRows[0].customer) || {};
      const account = { customer_id: c0.id || null, name: c0.descriptiveName || null, currency: c0.currencyCode || null, time_zone: c0.timeZone || null, auto_tagging: c0.autoTaggingEnabled === true, final_url_suffix: c0.finalUrlSuffix || null, tracking_template: c0.trackingUrlTemplate || null };

      const campBase = 'campaign.id, campaign.name, campaign.status, campaign.advertising_channel_type, campaign.final_url_suffix, campaign_budget.amount_micros';
      const campMore = 'campaign.serving_status, campaign.primary_status, campaign.primary_status_reasons, campaign.advertising_channel_sub_type, campaign.tracking_url_template, campaign.bidding_strategy_type, campaign_budget.total_amount_micros, campaign_budget.period';
      // Recent API versions (v21 included) know only start_date_time / end_date_time; start_date / end_date stay as the
      // fallback for older versions, so the usual sync makes one query and logs no warning.
      const camps = await gaqlFirst([
        `SELECT ${campBase}, ${campMore}, campaign.start_date_time, campaign.end_date_time FROM campaign WHERE campaign.status != 'REMOVED'`,
        `SELECT ${campBase}, ${campMore}, campaign.start_date, campaign.end_date FROM campaign WHERE campaign.status != 'REMOVED'`,
        `SELECT ${campBase} FROM campaign WHERE campaign.status != 'REMOVED'`,
      ], 'campaigns');

      // Countries targeted (and excluded) and languages per campaign, with their names. Search sets them on the campaign,
      // Demand Gen (Gmail) on each ad group, so both levels are read. No location at either level = all countries.
      const crit = async (q, label) => { try { return await gaql(q); } catch (e) { console.warn(`google ads config ${label} skipped:`, e.message); return []; } };
      const critRow = (r, field) => {
        const cc = r.campaignCriterion || r.adGroupCriterion || {};
        return { id: r.campaign && r.campaign.id, negative: cc.negative === true, ref: field === 'location' ? cc.location && cc.location.geoTargetConstant : cc.language && cc.language.languageConstant };
      };
      const live = "AND campaign.status != 'REMOVED'";
      const locs = (await crit(`SELECT campaign.id, campaign_criterion.location.geo_target_constant, campaign_criterion.negative FROM campaign_criterion WHERE campaign_criterion.type = 'LOCATION' ${live}`, 'locations'))
        .concat(await crit(`SELECT campaign.id, ad_group_criterion.location.geo_target_constant, ad_group_criterion.negative FROM ad_group_criterion WHERE ad_group_criterion.type = 'LOCATION' AND ad_group_criterion.status != 'REMOVED' ${live}`, 'ad group locations'))
        .map((r) => critRow(r, 'location')).filter((r) => r.id && r.ref);
      const langs = (await crit(`SELECT campaign.id, campaign_criterion.language.language_constant, campaign_criterion.negative FROM campaign_criterion WHERE campaign_criterion.type = 'LANGUAGE' ${live}`, 'languages'))
        .concat(await crit(`SELECT campaign.id, ad_group_criterion.language.language_constant, ad_group_criterion.negative FROM ad_group_criterion WHERE ad_group_criterion.type = 'LANGUAGE' AND ad_group_criterion.status != 'REMOVED' ${live}`, 'ad group languages'))
        .map((r) => critRow(r, 'language')).filter((r) => r.id && r.ref && !r.negative);
      const names = {};
      const geoRefs = [...new Set(locs.map((r) => r.ref))], langRefs = [...new Set(langs.map((r) => r.ref))];
      if (geoRefs.length) {
        for (const r of await crit(`SELECT geo_target_constant.resource_name, geo_target_constant.name FROM geo_target_constant WHERE geo_target_constant.resource_name IN (${quoted(geoRefs.slice(0, 500))})`, 'location names')) {
          if (r.geoTargetConstant) names[r.geoTargetConstant.resourceName] = r.geoTargetConstant.name;
        }
      }
      if (langRefs.length) {
        for (const r of await crit(`SELECT language_constant.resource_name, language_constant.name FROM language_constant WHERE language_constant.resource_name IN (${quoted(langRefs.slice(0, 100))})`, 'language names')) {
          if (r.languageConstant) names[r.languageConstant.resourceName] = r.languageConstant.name;
        }
      }
      const locByCampaign = new Map();
      const addTo = (id, list, ref) => {
        const e = locByCampaign.get(id) || { targeted: new Set(), excluded: new Set(), languages: new Set() };
        e[list].add(names[ref] || ref);
        locByCampaign.set(id, e);
      };
      for (const r of locs) addTo(r.id, r.negative ? 'excluded' : 'targeted', r.ref);
      for (const r of langs) addTo(r.id, 'languages', r.ref);

      const adBase = 'campaign.id, campaign.name, ad_group.name, ad_group_ad.status, ad_group_ad.ad.id, ad_group_ad.ad.type, ad_group_ad.ad.final_urls, ad_group_ad.policy_summary.approval_status, ad_group_ad.policy_summary.review_status';
      const adText = 'ad_group.status, ad_group.final_url_suffix, ad_group_ad.ad.name, ad_group_ad.ad.final_mobile_urls, ad_group_ad.ad.final_url_suffix, ad_group_ad.ad.tracking_url_template, ad_group_ad.ad.demand_gen_multi_asset_ad.headlines, ad_group_ad.ad.demand_gen_multi_asset_ad.descriptions, ad_group_ad.ad.demand_gen_multi_asset_ad.business_name, ad_group_ad.ad.demand_gen_multi_asset_ad.call_to_action_text, ad_group_ad.ad.responsive_search_ad.headlines, ad_group_ad.ad.responsive_search_ad.descriptions, ad_group_ad.ad.responsive_search_ad.path1, ad_group_ad.ad.responsive_search_ad.path2';
      const adMedia = 'ad_group_ad.policy_summary.policy_topic_entries, ad_group_ad.ad.demand_gen_multi_asset_ad.marketing_images, ad_group_ad.ad.demand_gen_multi_asset_ad.square_marketing_images, ad_group_ad.ad.demand_gen_multi_asset_ad.portrait_marketing_images, ad_group_ad.ad.demand_gen_multi_asset_ad.logo_images';
      const adWhere = "FROM ad_group_ad WHERE ad_group_ad.status != 'REMOVED' AND campaign.status != 'REMOVED'";
      const ads = await gaqlFirst([`SELECT ${adBase}, ${adText}, ${adMedia} ${adWhere}`, `SELECT ${adBase}, ${adText} ${adWhere}`, `SELECT ${adBase} ${adWhere}`], 'ads');

      // Image URLs for the Demand Gen (Gmail) image assets.
      const adAssets = (ad) => { const d = (ad && ad.demandGenMultiAssetAd) || {}; return { images: assetRefs(d.marketingImages), square_images: assetRefs(d.squareMarketingImages), portrait_images: assetRefs(d.portraitMarketingImages), logos: assetRefs(d.logoImages) }; };
      const refs = [...new Set(ads.flatMap((r) => Object.values(adAssets(r.adGroupAd && r.adGroupAd.ad)).flat()))];
      const assetInfo = {};
      if (refs.length) {
        try {
          for (const r of await gaql(`SELECT asset.resource_name, asset.name, asset.image_asset.full_size.url, asset.image_asset.full_size.width_pixels, asset.image_asset.full_size.height_pixels FROM asset WHERE asset.resource_name IN (${quoted(refs.slice(0, 500))})`)) {
            const a = r.asset || {}, f = (a.imageAsset && a.imageAsset.fullSize) || {};
            assetInfo[a.resourceName] = { name: a.name || null, url: f.url || null, width: f.widthPixels ? Number(f.widthPixels) : null, height: f.heightPixels ? Number(f.heightPixels) : null };
          }
        } catch (e) { console.warn('google ads config image assets skipped:', e.message); }
      }
      const media = (list) => list.map((ref) => assetInfo[ref] || { name: null, url: null, asset: ref });

      const adRows = ads.map((r) => {
        const g = r.adGroup || {}, aa = r.adGroupAd || {}, ad = aa.ad || {}, ps = aa.policySummary || {};
        const dg = ad.demandGenMultiAssetAd || {}, rsa = ad.responsiveSearchAd || {}, m = adAssets(ad);
        return {
          campaign_id: (r.campaign && r.campaign.id) || null, campaign: (r.campaign && r.campaign.name) || null,
          ad_group: g.name || null, ad_group_status: g.status || null, ad_group_final_url_suffix: g.finalUrlSuffix || null,
          ad_id: ad.id || null, ad_name: ad.name || null, type: ad.type || null, status: aa.status || null,
          approval: ps.approvalStatus || null, review: ps.reviewStatus || null,
          policy: (ps.policyTopicEntries || []).map((p) => [p.type, p.topic].filter(Boolean).join(': ')),
          final_urls: ad.finalUrls || [], final_mobile_urls: ad.finalMobileUrls || [], final_url_suffix: ad.finalUrlSuffix || null, tracking_template: ad.trackingUrlTemplate || null,
          headlines: texts(dg.headlines).concat(texts(rsa.headlines)), descriptions: texts(dg.descriptions).concat(texts(rsa.descriptions)),
          business_name: dg.businessName || null, call_to_action: dg.callToActionText || null, paths: [rsa.path1, rsa.path2].filter(Boolean),
          images: media(m.images), square_images: media(m.square_images), portrait_images: media(m.portrait_images), logos: media(m.logos),
        };
      });
      const adsByCampaign = new Map();
      for (const a of adRows) adsByCampaign.set(a.campaign_id, (adsByCampaign.get(a.campaign_id) || 0) + 1);

      configCampaigns = camps.map((r) => {
        const c = r.campaign || {}, b = r.campaignBudget || {}, loc = locByCampaign.get(c.id) || { targeted: new Set(), excluded: new Set(), languages: new Set() };
        return {
          campaign_id: c.id || null, campaign: c.name || null, status: c.status || null, serving_status: c.servingStatus || null,
          primary_status: c.primaryStatus || null, primary_status_reasons: c.primaryStatusReasons || [],
          channel: c.advertisingChannelType || null, channel_sub_type: c.advertisingChannelSubType || null,
          start: c.startDate || (c.startDateTime ? String(c.startDateTime).slice(0, 10) : null), end: c.endDate || (c.endDateTime ? String(c.endDateTime).slice(0, 10) : null),
          final_url_suffix: c.finalUrlSuffix || null, tracking_template: c.trackingUrlTemplate || null, bidding: c.biddingStrategyType || null,
          budget: micros(b.amountMicros), budget_total: micros(b.totalAmountMicros), budget_period: b.period || null, currency: account.currency,
          countries: [...loc.targeted], excluded_countries: [...loc.excluded], languages: [...loc.languages], ads: adsByCampaign.get(c.id) || 0,
        };
      });
      configSnapshots.push(
        { key: 'ads_config', from, to, note: 'Google Ads campaigns not removed (paused included): status, review, budget in the account currency, dates, countries, URL suffix. Read only.', rows: configCampaigns },
        { key: 'ads_config_ads', from, to, note: 'Google Ads ads not removed: status, policy review, final URLs and suffix, texts, image URLs. Read only.', rows: adRows },
        { key: 'ads_config_account', from, to, note: 'Google Ads account: currency, time zone, auto-tagging, account-level URL suffix.', rows: [account] },
      );
    } catch (e) {
      console.warn('google ads config report skipped:', e.message);
      configSnapshots.push({ key: 'ads_config', from, to, rows: [{ available: false, reason: 'Google Ads configuration report failed.' }] });
    }
    // Change log (lib/changeLog.js, asked 2026-12-16): every change of the last 29 days (the API keeps 30), with the
    // email of who made it. Read only. A failure only marks it unavailable; the rows above stay.
    let acctTz = null, changes = [], changeCoverage = null;
    try {
      const v = process.env.GOOGLE_ADS_API_VERSION || 'v21';
      const gq = async (query) => {
        const res = await http(`https://googleads.googleapis.com/${v}/customers/${cid}/googleAds:searchStream`, { method: 'POST', headers: H, body: JSON.stringify({ query }) });
        return (Array.isArray(res) ? res : [res]).flatMap((b) => b.results || []);
      };
      const cu = ((await gq('SELECT customer.time_zone, customer.currency_code FROM customer LIMIT 1'))[0] || {}).customer || {};
      acctTz = cu.timeZone || null;
      const names = {};
      for (const r of await gq('SELECT campaign.resource_name, campaign.name FROM campaign')) if (r.campaign) names[r.campaign.resourceName] = r.campaign.name;
      for (const r of await gq('SELECT ad_group.resource_name, ad_group.name FROM ad_group')) if (r.adGroup) names[r.adGroup.resourceName] = r.adGroup.name;
      const now = Date.now();
      const rows = await gq(changeLog.googleAdsQuery(now));
      changes = changeLog.googleAdsChanges(rows, { names, timeZone: acctTz || 'UTC', currency: cu.currencyCode || null, customer: cid });
      changeCoverage = { available: true, from: new Date(now - 29 * 864e5).toISOString().slice(0, 10), to: new Date(now).toISOString().slice(0, 10), read: changes.length, limit_reached: rows.length >= 10000 };
      console.log(`google ads change log ${changeCoverage.from}..${changeCoverage.to}: ${changes.length} changes${changeCoverage.limit_reached ? ' (10,000 limit reached: older ones not read)' : ''}`);
    } catch (e) {
      console.warn('google ads change log skipped:', e.message);
      changeCoverage = { available: false, reason: String(e.message || '').slice(0, 200) };
    }
    // cost_micros comes in the account currency (CAD for the Think4Ever account); store US dollars.
    const curRes = await http(`https://googleads.googleapis.com/${process.env.GOOGLE_ADS_API_VERSION || 'v21'}/customers/${cid}/googleAds:searchStream`, { method: 'POST', headers: H, body: JSON.stringify({ query: 'SELECT customer.currency_code FROM customer LIMIT 1' }) });
    const curRow = (Array.isArray(curRes) ? curRes : [curRes]).flatMap((b) => b.results || [])[0];
    const usd = await fx.convertSpendToUsd({ metrics, currency: curRow && curRow.customer && curRow.customer.currencyCode, from, to, http });
    // Budgets also in US dollars, at the conversion used for spend (average of the period's daily rates).
    const fxRow = usd.snapshot && Array.isArray(usd.snapshot.rows) ? usd.snapshot.rows[0] : null;
    const acctCurrency = curRow && curRow.customer && curRow.customer.currencyCode;
    const fxRate = acctCurrency === 'USD' ? 1 : (fxRow && fxRow.rate_min && fxRow.rate_max ? (Number(fxRow.rate_min) + Number(fxRow.rate_max)) / 2 : null);
    // Spend, impressions and clicks per ad and day (lib/adPlatforms.js, lib/adResults.js; the ad settings are the
    // ads_config_ads rows above). Guarded: a failure leaves ad_days out of the load, so the stored ones stay.
    let adDays;
    try {
      const v = process.env.GOOGLE_ADS_API_VERSION || 'v21';
      const gaql = async (q) => {
        const res = await http(`https://googleads.googleapis.com/${v}/customers/${cid}/googleAds:searchStream`, { method: 'POST', headers: H, body: JSON.stringify({ query: q }) });
        return (Array.isArray(res) ? res : [res]).flatMap((b) => b.results || []);
      };
      adDays = await adPlatforms.googleDays({ gaql, from, to, currency: acctCurrency, http });
      console.log(`google ads ads by day ${from}..${to}: ${adDays.length} ad days`);
    } catch (e) { adDays = undefined; console.warn('google ads ads by day skipped:', String(e.message || e).slice(0, 200)); }
    // Spend, clicks and impressions by hour and campaign, last 7 days (lib/hourly.js). A failure keeps the last stored table.
    let hourlySnapshot = null;
    try {
      const v = process.env.GOOGLE_ADS_API_VERSION || 'v21';
      const gaql = async (q) => {
        const res = await http(`https://googleads.googleapis.com/${v}/customers/${cid}/googleAds:searchStream`, { method: 'POST', headers: H, body: JSON.stringify({ query: q }) });
        return (Array.isArray(res) ? res : [res]).flatMap((b) => b.results || []);
      };
      const w = hourly.windowOf(to);
      const rows = await hourly.google({ gaql, from: w.from, to: w.to, currency: acctCurrency, http, fx });
      hourlySnapshot = hourly.pack({ rows, fields: ['spend', 'clicks', 'impressions'], from: w.from, to: w.to, time_zone: acctTz || null,
        note: 'Google Ads spend (US dollars), clicks and impressions by hour (account time zone) and campaign, last 7 days.' });
    } catch (e) {
      console.warn('google ads by hour skipped:', String(e.message || e).slice(0, 200));
      hourlySnapshot = hourly.keepStored(await storedSnapshots('google_ads', /^hourly$/), 'google_ads', String(e.message || e));
    }
    for (const c of configCampaigns) {
      c.budget_usd = fxRate && c.budget != null ? Math.round(c.budget * fxRate * 100) / 100 : null;
      c.budget_total_usd = fxRate && c.budget_total != null ? Math.round(c.budget_total * fxRate * 100) / 100 : null;
    }
    return { source: 'google_ads', from, to, metrics: usd.metrics, snapshots: [usd.snapshot, ...detailSnapshots, ...configSnapshots, ...(hourlySnapshot ? [hourlySnapshot] : [])], tz: acctTz || undefined, changes, change_log: changeCoverage, ad_days: adDays };
  },

  async clarity() {
    // The export allows 10 requests a day and ignores the dashboard date picker.
    if (!clarityCache.warm) await clarityWarmStart();
    const ttl = clarityTtlMs();
    const paused = clarityCache.pausedAt > 0 && Date.now() - clarityCache.pausedAt < ttl;
    if (clarityCache.data && (paused || Date.now() - clarityCache.at < ttl)) return clarityCache.data;
    if (paused) throw new Error(`429 Exceeded daily limit (next Clarity request after ${new Date(clarityCache.pausedAt + ttl).toISOString()})`);
    const to = today();
    const from = new Date(Date.now() - 2 * 864e5).toISOString().slice(0, 10);
    const headers = { Authorization: `Bearer ${process.env.CLARITY_TOKEN}` };
    const results = [];
    for (const call of CLARITY_CALLS) {
      try {
        const res = await http(`${CLARITY_URL}?${call.query}`, { headers });
        if (!Array.isArray(res)) throw new Error('clarity response was not a list');
        results.push({ key: call.key, rows: flattenClarity(res, call.key) });
      } catch (e) {
        console.warn(`clarity ${call.key} skipped:`, e.message);
        results.push({ key: call.key, error: e });
        // A 429 still spends a request, and the next calls of this run would get the same answer.
        if (/^429\b/.test(String(e.message))) { clarityCache.pausedAt = Date.now(); break; }
      }
    }
    let previous = (clarityCache.data && clarityCache.data.snapshots) || [];
    let snapshots = assembleClarity(from, to, results, previous);
    if (snapshots.length < CLARITY_CALLS.length) {
      try {
        const store = require('./store');
        const saved = await store.list('snapshot');
        const prior = [];
        for (const call of CLARITY_CALLS) {
          const hit = saved.filter((s) => s.source === 'clarity' && s.key === call.key)
            .sort((a, b) => String(b.pulled_at || '').localeCompare(String(a.pulled_at || '')))[0];
          if (hit) prior.push({ key: hit.key, from: hit.from, to: hit.to, rows: hit.rows || [] });
        }
        previous = previous.concat(prior);
        snapshots = assembleClarity(from, to, results, previous);
      } catch (e) { console.warn('clarity could not keep prior snapshots:', e.message); }
    }
    const baseline = results.find((r) => r.key === 'live_insights');
    if (!baseline || !baseline.rows) {
      if (clarityCache.data) {
        console.warn('clarity baseline unavailable; using the pull from', clarityCache.data.pulled_at);
        return clarityCache.data;
      }
      throw (baseline && baseline.error) || new Error('clarity live insights unavailable');
    }
    // pulled_at is the time of this request: a later sync that reuses the result stores the same time.
    const data = { source: 'clarity', from, to, pulled_at: new Date().toISOString(), metrics: [], snapshots };
    clarityCache.data = data;
    clarityCache.at = Date.parse(data.pulled_at);
    return data;
  },
};

// Metric and snapshot key prefixes page analytics owns inside the 'linkedin' source (see lib/ingest.js).
const LINKEDIN_PAGE_OWNS = { metrics: ['followers', 'new_followers', 'post_', 'page_views'], snapshots: ['posts'] };
// Versions are monthly (YYYYMM) and each is supported for about a year: three months back is always valid.
const linkedinVersion = () => {
  const d = new Date(); d.setUTCMonth(d.getUTCMonth() - 3);
  return process.env.LINKEDIN_API_VERSION || `${d.getUTCFullYear()}${String(d.getUTCMonth() + 1).padStart(2, '0')}`;
};

// Where a page post sends people (asked in the 2026-12-04 meeting: Rocket posts go to the Rocket tab, LATAM posts stay
// in Social and Paid). The link is the article or landing page the post carries, else a URL in its text. The text
// comes in LinkedIn's little-text format, where _ ( ) and other reserved characters are escaped with \, so it is
// unescaped first. A lnkd.in short link is followed once (its redirect, or a think4ever / UTM link on LinkedIn's
// "leaving LinkedIn" page). Only the address without its query string and its utm_* values are kept, never the rest of
// the text. A link that cannot be read leaves link_unread, so the dashboard can say so.
const LINKEDIN_HOST = /(^|\.)(linkedin\.com|licdn\.com|lnkd\.in)$/i;
const POST_URL_RE = /https?:\/\/[^\s<>"'\]]+/g;
async function resolveShortLink(href) {
  try {
    const r = await fetch(href, { redirect: 'manual', signal: AbortSignal.timeout(8000) });
    const loc = r.headers.get('location');
    if (loc) { const u = new URL(loc, href); if (!LINKEDIN_HOST.test(u.hostname)) return u.href; }
    if (!r.ok) return null;
    const html = await r.text();
    const out = [...html.matchAll(/href="(https?:\/\/[^"]+)"/g)].map((m) => m[1].replace(/&amp;/g, '&'))
      .filter((v) => { try { return !LINKEDIN_HOST.test(new URL(v).hostname); } catch (e) { return false; } });
    return out.find((v) => /[?&]utm_/.test(v) || /think4ever\.com/i.test(v)) || null;
  } catch (e) { return null; }
}
async function postLink(p) {
  const c = p.content || {};
  const text = String(p.commentary || '').replace(/\\([\\|{}@[\]()<>#*_~])/g, '$1');
  const found = [c.article && c.article.source, p.contentLandingPage, ...(text.match(POST_URL_RE) || [])].filter(Boolean);
  const urls = [];
  for (const raw of found.slice(0, 5)) {
    let url;
    try { url = new URL(String(raw).replace(/[.,;:!?)]+$/, '')); } catch (e) { continue; }
    if (/^lnkd\.in$/i.test(url.hostname)) {
      const real = await resolveShortLink(url.href);
      try { url = real ? new URL(real) : null; } catch (e) { url = null; }
      if (!url) { urls.push({ short: true }); continue; }
    }
    urls.push({ url });
  }
  const ok = urls.filter((x) => x.url);
  const pick = ok.find((x) => x.url.searchParams.has('utm_campaign')) || ok.find((x) => /(^|\.)think4ever\.com$/i.test(x.url.hostname)) || ok.find((x) => !LINKEDIN_HOST.test(x.url.hostname));
  if (!pick) return urls.length ? { link_unread: true } : {};
  const q = (k) => String(pick.url.searchParams.get(k) || '').trim().slice(0, 120);
  return { link: `${pick.url.origin}${pick.url.pathname}`.slice(0, 300), utm_source: q('utm_source'), utm_medium: q('utm_medium'), utm_campaign: q('utm_campaign'), utm_content: q('utm_content') };
}
// What the post shows, for the preview label: an image, a video, a document, several images, an article link or text.
function postMedia(p) {
  const c = p.content || {}, id = String((c.media && c.media.id) || '');
  if (id) return /:video:/.test(id) ? 'video' : /:document:/.test(id) ? 'document' : 'image';
  if (c.multiImage) return 'images';
  if (c.article) return 'article';
  if (c.poll) return 'poll';
  return p.reshareContext ? 'repost' : 'text';
}

// LinkedIn page analytics through the Community Management API. Needs an app with that product approved by
// LinkedIn and a token from a page admin (r_organization_social, rw_organization_admin). Tokens last 60 days, so the
// refresh token is used when it exists.
async function linkedinPage() {
  let token = process.env.LINKEDIN_TOKEN;
  if (process.env.LINKEDIN_REFRESH_TOKEN) {
    const t = await http('https://www.linkedin.com/oauth/v2/accessToken', {
      method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ grant_type: 'refresh_token', refresh_token: process.env.LINKEDIN_REFRESH_TOKEN, client_id: process.env.LINKEDIN_CLIENT_ID || '', client_secret: process.env.LINKEDIN_CLIENT_SECRET || '' }).toString(),
    });
    token = t.access_token;
  }
  const H = { Authorization: `Bearer ${token}`, 'LinkedIn-Version': linkedinVersion(), 'X-Restli-Protocol-Version': '2.0.0' };
  const org = `urn:li:organization:${process.env.LINKEDIN_ORG_ID || '129864039'}`;
  const enc = encodeURIComponent(org);
  const from = LAUNCH, to = today();
  const range = `timeIntervals=(timeRange:(start:${Date.parse(from + 'T00:00:00Z')},end:${Date.parse(to + 'T23:59:59Z')}),timeGranularityType:DAY)`;
  const day = (ms) => new Date(ms).toISOString().slice(0, 10);
  const metrics = [];
  const size = await http(`https://api.linkedin.com/rest/networkSizes/${enc}?edgeType=COMPANY_FOLLOWED_BY_MEMBER`, { headers: H });
  if (size.firstDegreeSize != null) metrics.push({ metric: 'followers', date: to, value: size.firstDegreeSize });
  const fol = await http(`https://api.linkedin.com/rest/organizationalEntityFollowerStatistics?q=organizationalEntity&organizationalEntity=${enc}&${range}`, { headers: H });
  for (const e of fol.elements || []) {
    const g = e.followerGains || {};
    metrics.push({ metric: 'new_followers', date: day(e.timeRange.start), value: (g.organicFollowerGain || 0) + (g.paidFollowerGain || 0) });
  }
  const sh = await http(`https://api.linkedin.com/rest/organizationalEntityShareStatistics?q=organizationalEntity&organizationalEntity=${enc}&${range}`, { headers: H });
  for (const e of sh.elements || []) {
    const s = e.totalShareStatistics || {}, date = day(e.timeRange.start);
    for (const [metric, v] of [['post_impressions', s.impressionCount], ['post_clicks', s.clickCount], ['post_reactions', s.likeCount], ['post_comments', s.commentCount], ['post_reposts', s.shareCount]]) if (v) metrics.push({ metric, date, value: v });
  }
  const pv = await http(`https://api.linkedin.com/rest/organizationPageStatistics?q=organization&organization=${enc}&${range}`, { headers: H });
  for (const e of pv.elements || []) {
    const v = (((e.totalPageStatistics || {}).views || {}).allPageViews || {}).pageViews;
    if (v) metrics.push({ metric: 'page_views', date: day(e.timeRange.start), value: v });
  }
  // Recent posts with their own statistics (first line of the post only; no names of people who interacted), what they
  // show and where their link goes (postLink, postMedia above).
  const posts = await http(`https://api.linkedin.com/rest/posts?q=author&author=${enc}&count=30&sortBy=LAST_MODIFIED`, { headers: { ...H, 'X-RestLi-Method': 'FINDER' } });
  const raw = (posts.elements || []).filter((p) => p.publishedAt && day(p.publishedAt) >= from);
  const rows = raw.map((p) => ({ id: p.id, date: day(p.publishedAt), title: Array.from(String(p.commentary || '').split('\n')[0]).slice(0, 90).join('').replace(/[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/g, ''), media: postMedia(p) }));
  await Promise.all(raw.map(async (p, i) => Object.assign(rows[i], await postLink(p))));
  for (const kind of ['shares', 'ugcPosts']) {
    const ids = rows.filter((r) => (r.id.startsWith('urn:li:share') ? 'shares' : 'ugcPosts') === kind).map((r) => encodeURIComponent(r.id));
    if (!ids.length) continue;
    const st = await http(`https://api.linkedin.com/rest/organizationalEntityShareStatistics?q=organizationalEntity&organizationalEntity=${enc}&${kind}=List(${ids.join(',')})`, { headers: H });
    for (const e of st.elements || []) {
      const r = rows.find((x) => x.id === (e.share || e.ugcPost)); const s = e.totalShareStatistics || {};
      if (r) Object.assign(r, { impressions: s.impressionCount, clicks: s.clickCount, ctr: s.impressionCount ? (s.clickCount || 0) / s.impressionCount : 0, reactions: s.likeCount, comments: s.commentCount, reposts: s.shareCount, engagement_rate: s.engagement });
    }
  }
  return { owns: LINKEDIN_PAGE_OWNS, metrics, snapshots: rows.length ? [{ key: 'posts', from, to, note: 'Posts on the Think4Ever Global page since the LATAM launch', rows: rows.map(({ id, ...r }) => ({ ...r, urn: id })) }] : [] };
}

// LinkedIn Ads reporting through the Advertising API (adAnalytics). Needs an app with that product, a token with
// r_ads_reporting (r_ads adds the campaign names) from a user with access to the ad account, and the ad account
// id. The Community Management API cannot share an app with other products, so this connector has its own token.
// Daily rows by campaign: impressions, clicks, all clicks and spend. ad_clicks is clicks to the landing page
// (landingPageClicks), the same meaning ad_clicks has for every network (Meta writes link clicks) and the column
// the Campaign Manager CSV import loads. ad_clicks_all is every click as Campaign Manager's "Clicks" column counts
// it (likes, profile and "see more" included), kept for reconciliation only. costInUsd is already in US dollars.
async function linkedinAds({ from: since } = {}) {
  let token = process.env.LINKEDIN_ADS_TOKEN;
  if (process.env.LINKEDIN_ADS_REFRESH_TOKEN) {
    const t = await http('https://www.linkedin.com/oauth/v2/accessToken', {
      method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ grant_type: 'refresh_token', refresh_token: process.env.LINKEDIN_ADS_REFRESH_TOKEN, client_id: process.env.LINKEDIN_ADS_CLIENT_ID || '', client_secret: process.env.LINKEDIN_ADS_CLIENT_SECRET || '' }).toString(),
    });
    token = t.access_token;
  }
  const H = { Authorization: `Bearer ${token}`, 'LinkedIn-Version': linkedinVersion(), 'X-Restli-Protocol-Version': '2.0.0' };
  const account = String(process.env.LINKEDIN_AD_ACCOUNT_ID).replace(/\D/g, '');
  if (!account) throw new Error('LINKEDIN_AD_ACCOUNT_ID is not a numeric ad account id');
  const from = startOn(LAUNCH, since), to = today();

  // Campaign names. Without r_ads (or if the call fails) rows are labelled with the campaign id.
  const names = new Map();
  // The whole campaign objects too, for the campaign register (lib/adPlatforms.js).
  const campObjs = [];
  let campaignsRead = false;
  try {
    let pageToken = '';
    for (let i = 0; i < 20; i++) {
      const r = await http(`https://api.linkedin.com/rest/adAccounts/${account}/adCampaigns?q=search&pageSize=100${pageToken ? `&pageToken=${encodeURIComponent(pageToken)}` : ''}`, { headers: H });
      for (const c of r.elements || []) { if (c.id != null && c.name) names.set(String(c.id), String(c.name)); if (c && c.id != null) campObjs.push(c); }
      pageToken = (r.metadata && r.metadata.nextPageToken) || '';
      if (!pageToken) break;
    }
    campaignsRead = true;
  } catch (e) { console.warn('linkedin ads campaign names skipped:', e.message); }

  // Boosted Rocket posts (added 2026-12-07). A page post boosted from LinkedIn becomes a campaign named "Boost Post …",
  // which the from-rocket name rule cannot see, so the Dec 6 boost of the Rocket post counted as LATAM spend. When a
  // campaign's creatives boost a Rocket post of the page (last stored 'linkedin' posts snapshot; Rocket = a from-rocket
  // utm_campaign or a link to the go.think4ever.com/rocket landing, the rule of views/social.js A.isRocketPost), its
  // rows are named "from-rocket-boost · <campaign name>": lib/latamScope.js then reads them as linkedin_ads_rocket,
  // in the Rocket view and out of LATAM. A failure here leaves every campaign name as it was.
  // Since 2026-12-08 the same holds for every campaign other than LATAM (Lovable: "from-lovable-boost · <name>").
  const rocketBoosts = new Map(); // campaign id -> urn of the campaign post it boosts
  const boostKey = new Map(); // campaign id -> campaign key ('rocket', 'lovable')
  try {
    const store = require('./store');
    const snap = (await store.list('snapshot'))
      .filter((s) => s && s.source === 'linkedin' && s.key === 'posts' && Array.isArray(s.rows))
      .sort((x, y) => String(y.pulled_at || y._at || '').localeCompare(String(x.pulled_at || x._at || '')))[0];
    const postKey = (p) => {
      // With a go.think4ever.com link the page counts too (visitKey: a launch_ campaign with no code follows the page).
      const page = /^https?:\/\/go\.think4ever\.com\//i.test(String(p.link || '')) ? String(p.link).replace(/^https?:\/\/[^/]+/, '') : '';
      return page ? channels.visitKey(p.utm_campaign, page) : channels.campaignKey(p.utm_campaign);
    };
    const urnKey = new Map(((snap && snap.rows) || []).filter((p) => p && p.urn).map((p) => [String(p.urn), postKey(p)]).filter(([, k]) => k !== 'latam'));
    const rocketUrns = new Set(urnKey.keys());
    if (rocketUrns.size) {
      let pageToken = '';
      for (let i = 0; i < 20; i++) {
        const r = await http(`https://api.linkedin.com/rest/adAccounts/${account}/creatives?q=criteria&pageSize=100${pageToken ? `&pageToken=${encodeURIComponent(pageToken)}` : ''}`, { headers: H });
        for (const c of r.elements || []) {
          const ref = c && c.content && c.content.reference;
          if (ref && c.campaign && rocketUrns.has(String(ref))) { const cid = String(c.campaign).split(':').pop(); rocketBoosts.set(cid, String(ref)); boostKey.set(cid, urnKey.get(String(ref))); }
        }
        pageToken = (r.metadata && r.metadata.nextPageToken) || '';
        if (!pageToken) break;
      }
    }
  } catch (e) { console.warn('linkedin ads boosted Rocket posts skipped:', e.message); }

  // A boost of a campaign post keeps its own name when it already starts with a campaign prefix, otherwise it is named
  // "<prefix>-boost · <name>" (from-rocket-boost, from-lovable-boost), which the campaign rule then reads.
  const boostName = (id, name) => {
    const c = boostKey.has(id) ? channels.campaign(boostKey.get(id)) : null;
    return c && channels.campaignKey(name) !== c.key ? `${c.prefix}-boost · ${name}` : name;
  };
  // adAnalytics is not paginated and returns at most 15,000 rows per call, so the window is read in 30-day slices.
  const ymd = (d) => { const [y, m, dd] = d.split('-').map(Number); return `(year:${y},month:${m},day:${dd})`; };
  const iso = (o) => `${o.year}-${String(o.month).padStart(2, '0')}-${String(o.day).padStart(2, '0')}`;
  const addDays = (d, n) => new Date(Date.parse(d + 'T00:00:00Z') + n * 864e5).toISOString().slice(0, 10);
  const acct = encodeURIComponent(`urn:li:sponsoredAccount:${account}`);
  const metrics = [];
  const campaigns = new Set();
  const activeBySlice = new Map(); // first day of each 30-day slice -> campaign ids with rows in it (country split below)
  let rows = 0;
  for (let a = from; a <= to; a = addDays(a, 30)) {
    const b = addDays(a, 29) < to ? addDays(a, 29) : to;
    const r = await http(`https://api.linkedin.com/rest/adAnalytics?q=analytics&pivot=CAMPAIGN&timeGranularity=DAILY&dateRange=(start:${ymd(a)},end:${ymd(b)})&accounts=List(${acct})&fields=dateRange,pivotValues,impressions,clicks,landingPageClicks,costInUsd`, { headers: H });
    for (const e of r.elements || []) {
      if (!e.dateRange || !e.dateRange.start) continue;
      const date = iso(e.dateRange.start);
      const id = String((e.pivotValues || [])[0] || '').split(':').pop();
      const name = names.get(id) || (id ? `Campaign ${id}` : 'Campaign');
      const dv = boostName(id, name);
      campaigns.add(id);
      if (id) (activeBySlice.get(a) || activeBySlice.set(a, new Set()).get(a)).add(id);
      rows++;
      metrics.push({ metric: 'ad_impressions', date, dim: 'campaign', dim_value: dv, value: Number(e.impressions || 0) });
      metrics.push({ metric: 'ad_clicks', date, dim: 'campaign', dim_value: dv, value: Number(e.landingPageClicks || 0) });
      metrics.push({ metric: 'ad_clicks_all', date, dim: 'campaign', dim_value: dv, value: Number(e.clicks || 0) });
      metrics.push({ metric: 'ad_spend', date, dim: 'campaign', dim_value: dv, value: Number(e.costInUsd || 0) });
    }
  }
  // An empty answer usually means the token cannot see the account. Fail, so ingest never runs and what is
  // stored (the CSV load, or the last good sync) stays.
  // A delta (the last days, lib/adsSync.js) can be empty when no campaign served: only a full load fails on it.
  if (!rows && from === LAUNCH) throw new Error(`LinkedIn Ads returned no rows for ad account ${account} (${from} to ${to}); check the token scopes and the account access`);
  // Where each campaign served (2026-12-08): the same report split by the member's country (MEMBER_COUNTRY_V2), stored
  // as campaign × country rows (lib/geo.js) for views/campaignGeo.js. LinkedIn takes a MEMBER_ pivot only on its own
  // (combined with CAMPAIGN it answers 400), so each campaign with rows in a 30-day slice is read alone. Demographic
  // counts are approximate and very small ones are left out, so these rows can add up to a little less than the
  // campaign rows. A field LinkedIn refuses with this pivot is dropped and the call repeated. A failure leaves the
  // campaign rows as they are.
  let geoRows = 0;
  try {
    // LinkedIn's 400 answers carry the reason in errorDetails.inputErrors, past what http() keeps of the body.
    const liGet = async (url) => {
      const r = await fetch(url, { headers: H });
      const text = await r.text();
      if (r.ok) return text ? JSON.parse(text) : {};
      let why = text;
      try {
        const j = JSON.parse(text);
        const inputs = ((j.errorDetails && j.errorDetails.inputErrors) || []).map((x) => x.description || x.code).filter(Boolean);
        why = inputs.length ? inputs.join('; ') : j.message || text;
      } catch (e) { /* not JSON */ }
      throw Object.assign(new Error(`${r.status} ${String(why).slice(0, 400)}`), { status: r.status });
    };
    const FIELDS = ['dateRange,pivotValues,impressions,landingPageClicks,costInUsd', 'dateRange,pivotValues,impressions,landingPageClicks', 'dateRange,pivotValues,impressions'];
    let fieldAt = 0;
    const geoFound = [], geoIds = new Set();
    for (const [a, ids] of activeBySlice) {
      const b = addDays(a, 29) < to ? addDays(a, 29) : to;
      for (const cid of ids) {
        let r = null;
        while (!r) {
          try {
            r = await liGet(`https://api.linkedin.com/rest/adAnalytics?q=analytics&pivot=MEMBER_COUNTRY_V2&timeGranularity=DAILY&dateRange=(start:${ymd(a)},end:${ymd(b)})&campaigns=List(${encodeURIComponent(`urn:li:sponsoredCampaign:${cid}`)})&fields=${FIELDS[fieldAt]}`);
          } catch (e) {
            if (e.status !== 400 || fieldAt === FIELDS.length - 1) throw e;
            console.warn(`linkedin ads country split: fields ${FIELDS[fieldAt]} refused, trying fewer:`, e.message);
            fieldAt++;
          }
        }
        for (const e of r.elements || []) {
          if (!e.dateRange || !e.dateRange.start) continue;
          const gid = String((e.pivotValues || []).find((v) => /:geo:/.test(String(v))) || '').split(':').pop();
          if (gid) geoIds.add(gid);
          geoFound.push({ date: iso(e.dateRange.start), cid, gid, impressions: Number(e.impressions || 0), clicks: Number(e.landingPageClicks || 0), spend: Number(e.costInUsd || 0) });
        }
      }
    }
    // English names of the geo ids (urn:li:geo:103644278 is United States). An id with no name is Unknown.
    const geoName = new Map(), ids = [...geoIds];
    for (let i = 0; i < ids.length; i += 50) {
      try {
        const g = await liGet(`https://api.linkedin.com/rest/geo?ids=List(${ids.slice(i, i + 50).join(',')})`);
        for (const [id, v] of Object.entries(g.results || {})) {
          const n = v && v.defaultLocalizedName && v.defaultLocalizedName.value;
          if (n) geoName.set(String(id), campaignGeo.fromName(n));
        }
      } catch (e) { console.warn('linkedin ads country names skipped:', e.message); }
    }
    // Only the measures LinkedIn sent with this pivot are stored; a dropped field reads as not reported, not as zero.
    const has = FIELDS[fieldAt].split(',');
    const out = [];
    for (const x of geoFound) {
      const name = names.get(x.cid) || `Campaign ${x.cid}`;
      const dv = campaignGeo.key(channels.campaignKey(boostName(x.cid, name)), geoName.get(x.gid) || campaignGeo.UNKNOWN);
      out.push({ metric: 'ad_impressions_campaign_geo', date: x.date, dim: campaignGeo.DIM, dim_value: dv, value: x.impressions });
      if (has.includes('landingPageClicks')) out.push({ metric: 'ad_clicks_campaign_geo', date: x.date, dim: campaignGeo.DIM, dim_value: dv, value: x.clicks });
      if (has.includes('costInUsd')) out.push({ metric: 'ad_spend_campaign_geo', date: x.date, dim: campaignGeo.DIM, dim_value: dv, value: x.spend });
    }
    const summed = campaignGeo.sumRows(out);
    geoRows = summed.length;
    metrics.push(...summed);
  } catch (e) { console.warn('linkedin ads country report skipped:', e.message); }
  const snapshots = [{ key: 'ads_coverage', from, to, note: 'LinkedIn Ads reporting (Advertising API, adAnalytics by campaign and day)', rows: [{ available: true, account, campaigns: campaigns.size, named: names.size > 0, rocket_boosts: rocketBoosts.size, rows, geo_rows: geoRows, currency: 'USD', clicks: 'ad_clicks = clicks to the landing page (as the CSV import and other networks); ad_clicks_all = every click, as Campaign Manager\'s Clicks column' }] }];
  // Which Rocket post each boosted campaign promotes (views/campaign.js joins it with the 'linkedin' posts snapshot).
  // Always sent, also empty, so a boost that stops matching does not linger.
  // One snapshot per campaign (rocket_boosts, lovable_boosts), read by views/campaign.js.
  for (const c of channels.CAMPAIGNS.filter((x) => x.prefix)) {
    snapshots.push({ key: `${c.key}_boosts`, from, to, note: `LinkedIn Ads campaigns that boost a ${c.name} post of the page (${c.prefix}-boost · campaign name)`,
      rows: [...rocketBoosts].filter(([campaign_id]) => boostKey.get(campaign_id) === c.key).map(([campaign_id, post_urn]) => {
        const name = names.get(campaign_id) || `Campaign ${campaign_id}`;
        return { campaign_id, post_urn, campaign: boostName(campaign_id, name) };
      }) });
  }
  // Campaign settings and creatives (campaign_register, ads_register), facts per creative and day, and what changed
  // since the previous sync (lib/adPlatforms.js). Guarded: the rows above never depend on it.
  let adDays, changes, changeCoverage;
  try {
    const r = await adPlatforms.linkedin({ H, account, campaigns: campObjs, campaignsRead, nameOf: boostName, from, to, http });
    adDays = r.days; changes = r.changes; changeCoverage = r.change_log;
    snapshots.push(...r.snapshots);
  } catch (e) { console.warn('linkedin ads creatives and settings skipped:', String(e.message || e).slice(0, 200)); }
  return { from, to, metrics, snapshots, ad_days: adDays, changes, change_log: changeCoverage };
}

// Reddit Ads reporting (Ads API v3), added 2026-12-08 for the first Reddit campaign (from-rocket-reddit). Its own
// source, 'reddit_ads'. Auth is OAuth 2.0 (business.reddithelp.com, "Create a Reddit Application" and "Authenticate
// Your Developer Application"): a business admin creates a developer app in Reddit Ads (Business > Developer Portal),
// a member with access to the ad account authorizes it with the adsread scope and duration=permanent, and the refresh
// token, the app id and its secret are service variables. Each sync trades the refresh token for an access token at
// www.reddit.com/api/v1/access_token (Basic auth with the app id and secret), then reads the ad account (currency and
// time zone), the campaign names and one report by day and campaign: impressions, clicks and spend. Spend comes in
// micros of the account currency (1,000,000 = 1 unit) and is converted to US dollars with lib/fx.js. ad_clicks are
// Reddit's clicks, which on a Traffic campaign are clicks to the landing. Campaigns starting from-rocket or
// from-lovable are read apart from LATAM by lib/latamScope.js (reddit_ads_rocket, reddit_ads_lovable), like the
// other platforms. The report's request and response follow ads-api.reddit.com/docs/v3; the parser accepts the
// spellings below, and a report it cannot read, or a campaign list it cannot read, fails the sync instead of storing
// zeros or unnamed campaigns (a campaign without its name could not be told apart from LATAM).
const REDDIT_ADS_API = 'https://ads-api.reddit.com/api/v3';
const REDDIT_TOKEN_URL = 'https://www.reddit.com/api/v1/access_token';
// The ad account's first campaign started on 2026-12-08. A sync replaces the whole source, so the window starts
// before it; REDDIT_ADS_SINCE moves it.
const REDDIT_ADS_SINCE = '2026-12-01';
// The id in the Ads Manager URL (k5j5ji4bipnt) or with its a2_ prefix (a2_k5j5ji4bipnt, as the pixel shows it).
// The API is asked with the a2_ form first and, if it does not know it, with the bare one.
function redditAdsAccountIds(value) {
  const bare = String(value || '').trim().replace(/^a2_/i, '');
  return /^[a-z0-9]+$/i.test(bare) ? [`a2_${bare}`, bare] : [];
}
// Rows of a v3 answer: { data: { metrics: [...] } } for reports, { data: [...] } for lists. null when neither.
function redditRows(res) {
  const d = res && res.data;
  if (Array.isArray(d)) return d;
  if (d && Array.isArray(d.metrics)) return d.metrics;
  if (res && Array.isArray(res.metrics)) return res.metrics;
  return null;
}
const redditNext = (res) => (res && res.pagination && (res.pagination.next_url || res.pagination.nextUrl)) || null;
// Spend of a report row in units of the account currency: SPEND comes in micros (spend_micro or spend).
function redditSpend(r) {
  const micros = r.spend_micro != null ? r.spend_micro : r.spend_micros != null ? r.spend_micros : r.spend;
  const n = Number(micros);
  return Number.isFinite(n) ? n / 1e6 : 0;
}
async function redditAds({ env = process.env, now = today, from: since } = {}) {
  const ua = String(env.REDDIT_ADS_USER_AGENT || 'think4ever-growth-dashboard/1.0');
  const basic = Buffer.from(`${env.REDDIT_ADS_CLIENT_ID || ''}:${env.REDDIT_ADS_CLIENT_SECRET || ''}`).toString('base64');
  const tok = await http(REDDIT_TOKEN_URL, {
    method: 'POST',
    headers: { Authorization: `Basic ${basic}`, 'Content-Type': 'application/x-www-form-urlencoded', 'User-Agent': ua },
    body: new URLSearchParams({ grant_type: 'refresh_token', refresh_token: env.REDDIT_ADS_REFRESH_TOKEN || '' }).toString(),
  });
  // Reddit answers a refused refresh with 200 and { error: 'invalid_grant' }.
  if (!tok || !tok.access_token) throw new Error(`Reddit Ads token refresh failed (${(tok && tok.error) || 'no access_token'}); authorize the developer app again and save the new REDDIT_ADS_REFRESH_TOKEN`);
  const H = { Authorization: `Bearer ${tok.access_token}`, 'User-Agent': ua, Accept: 'application/json' };

  const ids = redditAdsAccountIds(env.REDDIT_ADS_ACCOUNT_ID);
  if (!ids.length) throw new Error('REDDIT_ADS_ACCOUNT_ID is not a Reddit ad account id (the id in the Ads Manager URL, with or without a2_)');
  let account = null, info = null, lastError = null;
  for (const id of ids) {
    try { info = await http(`${REDDIT_ADS_API}/ad_accounts/${encodeURIComponent(id)}`, { headers: H }); account = id; break; }
    catch (e) { lastError = e; if (!/^(400|404)\b/.test(e.message)) throw e; }
  }
  if (!account) throw lastError;
  const a = (info && info.data && !Array.isArray(info.data) ? info.data : info) || {};
  const currency = a.currency || a.currency_code || env.REDDIT_ADS_CURRENCY || null;
  const timeZone = a.time_zone_id || a.timezone_id || a.time_zone || a.timezone || env.REDDIT_ADS_TIME_ZONE || null;

  // Campaign names: the report rows carry only the campaign id.
  const names = new Map();
  const campObjs = []; // the whole campaign objects, for the campaign register (lib/adPlatforms.js)
  let url = `${REDDIT_ADS_API}/ad_accounts/${encodeURIComponent(account)}/campaigns`;
  for (let i = 0; url && i < 20; i++) {
    const res = await http(url, { headers: H });
    const list = redditRows(res);
    if (!list) throw new Error('Reddit Ads campaign list not recognized; sync stopped so no campaign is stored without its name');
    for (const c of list) { if (c && c.id != null && c.name) names.set(String(c.id), String(c.name)); if (c && c.id != null) campObjs.push(c); }
    url = redditNext(res);
  }

  // The URL each ad sends people to (2026-12-13: from-rocket-reddit-us-es had 35 clicks and no GA4 session with its
  // name), for lib/campaignMap.js to check its UTMs like the Google ads. Guarded: an answer it cannot read only leaves
  // this check out, and an ad with no URL field lists its field names (never their values) so the log shows what came.
  const adUrls = await redditAdUrls(account, H, names).catch((e) => ({ error: String(e.message || e).slice(0, 200) }));

  // One report per 30 days, by day and campaign, in the account's time zone (starts_at and ends_at on the hour, UTC;
  // ends_at is the day after the last one, and any row outside the window is left out).
  const from = startOn(env.REDDIT_ADS_SINCE && /^\d{4}-\d{2}-\d{2}$/.test(env.REDDIT_ADS_SINCE) ? env.REDDIT_ADS_SINCE : REDDIT_ADS_SINCE, since);
  const to = now();
  const addDays = (d, n) => new Date(Date.parse(d + 'T00:00:00Z') + n * 864e5).toISOString().slice(0, 10);
  const found = [], campaigns = new Set(), unnamed = new Set();
  let rows = 0;
  for (let s = from; s <= to; s = addDays(s, 30)) {
    const e = addDays(s, 29) < to ? addDays(s, 29) : to;
    const body = JSON.stringify({ data: {
      breakdowns: ['DATE', 'CAMPAIGN_ID'], fields: ['IMPRESSIONS', 'CLICKS', 'SPEND'],
      starts_at: `${s}T00:00:00Z`, ends_at: `${addDays(e, 1)}T00:00:00Z`, ...(timeZone ? { time_zone_id: timeZone } : {}),
    } });
    let next = `${REDDIT_ADS_API}/ad_accounts/${encodeURIComponent(account)}/reports`;
    for (let i = 0; next && i < 50; i++) {
      const res = await http(next, { method: 'POST', headers: { ...H, 'Content-Type': 'application/json' }, body });
      const list = redditRows(res);
      if (!list) throw new Error(`Reddit Ads report not recognized (keys: ${Object.keys((res && res.data) || res || {}).join(', ').slice(0, 80)}); nothing stored`);
      for (const r of list) {
        const date = String(r.date || r.day || '').slice(0, 10);
        if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) throw new Error('Reddit Ads report row without a date; nothing stored');
        if (date < s || date > e) continue;
        const id = String(r.campaign_id != null ? r.campaign_id : r.campaignId != null ? r.campaignId : '');
        const dv = names.get(id) || (id ? `Campaign ${id}` : 'Campaign');
        if (!names.has(id)) unnamed.add(id);
        campaigns.add(id);
        rows++;
        found.push({ metric: 'ad_impressions', date, dim: 'campaign', dim_value: dv, value: Number(r.impressions || 0) });
        found.push({ metric: 'ad_clicks', date, dim: 'campaign', dim_value: dv, value: Number(r.clicks || 0) });
        found.push({ metric: 'ad_spend', date, dim: 'campaign', dim_value: dv, value: redditSpend(r) });
      }
      next = redditNext(res);
    }
  }
  const usd = await fx.convertSpendToUsd({ metrics: combineMetricRows(found), currency, from, to, http, env });
  // A refresh token Reddit replaced would stop working at the next sync: say so in the coverage row.
  const rotated = !!(tok.refresh_token && tok.refresh_token !== env.REDDIT_ADS_REFRESH_TOKEN);
  const snapshots = [usd.snapshot, { key: 'ads_coverage', from, to, note: 'Reddit Ads reporting (Ads API v3, report by day and campaign)',
    rows: [{ available: true, account, campaigns: campaigns.size, named: names.size, unnamed: unnamed.size, rows, currency, time_zone: timeZone || 'UTC', spend: 'micros of the account currency, converted to US dollars', clicks: 'ad_clicks = Reddit clicks', refresh_token_rotated: rotated }] }];
  snapshots.push(adUrls.error
    ? { key: 'ads_urls', from, to, rows: [{ available: false, error: adUrls.error }], note: 'Reddit ad URLs could not be read' }
    : { key: 'ads_urls', from, to, rows: adUrls.rows, note: 'The URL each Reddit ad opens, with its campaign and status. No people.' });
  // Campaign, ad group and ad settings (campaign_register, ads_register), facts per ad and day, and what changed since
  // the previous sync (lib/adPlatforms.js). Guarded: the rows above never depend on it.
  let adDays, changes, changeCoverage;
  try {
    const r = await adPlatforms.reddit({ api: REDDIT_ADS_API, account, H, campaigns: campObjs, adsRaw: adUrls.error ? null : adUrls.raw, currency, timeZone, from, to, http, rows: redditRows, next: redditNext, spendOf: redditSpend });
    adDays = r.days; changes = r.changes; changeCoverage = r.change_log;
    snapshots.push(...r.snapshots);
  } catch (e) { console.warn('reddit ads ads and settings skipped:', String(e.message || e).slice(0, 200)); }
  return { from, to, metrics: usd.metrics, snapshots, ad_days: adDays, changes, change_log: changeCoverage };
}

const REDDIT_URL_FIELDS = ['click_url', 'destination_url', 'landing_page_url', 'url'];
async function redditAdUrls(account, headers, names) {
  const rows = [];
  const raw = []; // the whole ad objects, for the ad register (lib/adPlatforms.js)
  let url = `${REDDIT_ADS_API}/ad_accounts/${encodeURIComponent(account)}/ads`;
  for (let i = 0; url && i < 20; i++) {
    const res = await http(url, { headers });
    const list = redditRows(res);
    if (!list) throw new Error('Reddit Ads ad list not recognized');
    for (const ad of list) {
      if (!ad || typeof ad !== 'object') continue;
      raw.push(ad);
      const field = REDDIT_URL_FIELDS.find((k) => typeof ad[k] === 'string' && ad[k].trim());
      const id = String(ad.campaign_id != null ? ad.campaign_id : '');
      rows.push({
        campaign: names.get(id) || (id ? `Campaign ${id}` : 'Campaign'), ad: String(ad.name || ad.id || '').slice(0, 80),
        status: String(ad.effective_status || ad.configured_status || ''), url: field ? ad[field].trim().slice(0, 500) : '',
        ...(field ? {} : { fields: Object.keys(ad).sort().join(',').slice(0, 300) }),
      });
    }
    url = redditNext(res);
  }
  return { rows: rows.slice(0, 300), raw };
}

// TikTok Ads reporting (Marketing API v1.3), added 2026-12-21 for the first TikTok campaign (launch_tiktok_glb_202612). Its
// own source, 'tiktok_ads'. Auth is one long-term access token that does not expire (business-api.tiktok.com, "Obtain a
// long-term access token"), sent in the Access-Token header; there is no refresh. Read only: the ad account (currency
// and time zone), the campaigns and the basic report by day and campaign, at most 30 days per request. Days are the ad
// account's. Spend comes in units of the account currency and is converted to US dollars with lib/fx.js. ad_clicks are
// TikTok's "clicks", the clicks to the ad's destination. TikTok answers its errors with HTTP 200 and a code other than
// 0: any of them, or an answer without its list, fails the sync instead of storing zeros.
const TIKTOK_ADS_API = 'https://business-api.tiktok.com/open_api/v1.3';
// The first campaign starts on 2026-12-22; TIKTOK_ADS_SINCE moves the start of the window.
const TIKTOK_ADS_SINCE = '2026-12-15';
// One GET: the arrays and objects of the query go as JSON. Returns the answer's data.
async function tiktokGet(path, params, token) {
  const q = new URLSearchParams(Object.entries(params).filter(([, v]) => v != null).map(([key, v]) => [key, typeof v === 'object' ? JSON.stringify(v) : String(v)]));
  let res;
  // An HTTP error carries TikTok's answer: the token never goes with it.
  try { res = await http(`${TIKTOK_ADS_API}${path}?${q}`, { headers: { 'Access-Token': token, Accept: 'application/json' } }); }
  catch (e) { throw new Error(`TikTok Ads ${path}: ${String(e.message || e).split(token).join('***').slice(0, 200)}`); }
  if (!res || res.code !== 0) {
    const text = String((res && res.message) || 'no code in the answer').split(token).join('***').slice(0, 200);
    throw new Error(`TikTok Ads ${path} answered ${res && res.code != null ? res.code : '?'}: ${text}`);
  }
  return res.data || {};
}
// Every page of a list.
async function tiktokList(path, params, token) {
  const out = [];
  for (let page = 1; page <= 50; page++) {
    const data = await tiktokGet(path, { ...params, page, page_size: 1000 }, token);
    if (!Array.isArray(data.list)) throw new Error(`TikTok Ads ${path} answered without a list; nothing stored`);
    out.push(...data.list);
    const pages = Number(data.page_info && data.page_info.total_page);
    // A full page that does not say how many there are could be cut short.
    if (!Number.isFinite(pages) && data.list.length >= 1000) throw new Error(`TikTok Ads ${path} sent a full page without its page count; nothing stored`);
    if (page >= (pages || 1)) return out;
  }
  throw new Error(`TikTok Ads ${path} has more than 50 pages; nothing stored`);
}
// The basic report by day and one id (campaign_id or ad_id), in requests of 30 days at most.
async function tiktokReport({ account, token, level, id, metrics, from, to }) {
  const addDays = (d, n) => new Date(Date.parse(d + 'T00:00:00Z') + n * 864e5).toISOString().slice(0, 10);
  const out = [];
  for (let s = from; s <= to; s = addDays(s, 30)) {
    const e = addDays(s, 29) < to ? addDays(s, 29) : to;
    const list = await tiktokList('/report/integrated/get/', { advertiser_id: account, report_type: 'BASIC', data_level: level,
      dimensions: [id, 'stat_time_day'], metrics, start_date: s, end_date: e,
      // Without it TikTok leaves out what was deleted later, and its past spend would disappear.
      filtering: [{ field_name: level === 'AUCTION_AD' ? 'ad_status' : 'campaign_status', filter_type: 'IN', filter_value: '["STATUS_ALL"]' }] }, token);
    for (const r of list) {
      const d = r.dimensions || {}, m = r.metrics || {};
      const date = String(d.stat_time_day || '').slice(0, 10);
      if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !d[id]) throw new Error(`TikTok Ads report row without its day or ${id}; nothing stored`);
      if (date < s || date > e) continue;
      const num = (v) => { if (v == null || v === '' || !Number.isFinite(Number(v))) throw new Error('TikTok Ads report row without its spend, impressions or clicks; nothing stored'); return Number(v); };
      out.push({ date, id: String(d[id]), metrics: m, spend: num(m.spend), impressions: num(m.impressions), clicks: num(m.clicks) });
    }
  }
  return out;
}
async function tiktokAds({ env = process.env, now = today, from: since } = {}) {
  const token = String(env.TIKTOK_ADS_ACCESS_TOKEN || '').trim();
  const account = String(env.TIKTOK_ADS_ADVERTISER_ID || '').trim();
  if (!/^\d+$/.test(account)) throw new Error('TIKTOK_ADS_ADVERTISER_ID is not a TikTok ad account id (the aadvid number in the Ads Manager URL)');
  const info = await tiktokGet('/advertiser/info/', { advertiser_ids: [account], fields: ['advertiser_id', 'name', 'currency', 'timezone', 'display_timezone'] }, token);
  const a = (info.list || []).find((x) => String(x.advertiser_id) === account);
  if (!a || !a.currency) throw new Error('TikTok Ads did not return the ad account or its currency; check that the token was authorized for it');
  const currency = a.currency, timeZone = a.display_timezone || a.timezone || null;
  const campObjs = await tiktokList('/campaign/get/', { advertiser_id: account }, token);
  const names = new Map(campObjs.filter((x) => x && x.campaign_id && x.campaign_name).map((x) => [String(x.campaign_id), String(x.campaign_name)]));

  const from = startOn(/^\d{4}-\d{2}-\d{2}$/.test(env.TIKTOK_ADS_SINCE || '') ? env.TIKTOK_ADS_SINCE : TIKTOK_ADS_SINCE, since);
  const to = now();
  const rows = await tiktokReport({ account, token, level: 'AUCTION_CAMPAIGN', id: 'campaign_id', metrics: ['campaign_name', 'spend', 'impressions', 'clicks'], from, to });
  const found = [], unnamed = new Set();
  for (const r of rows) {
    const dv = names.get(r.id) || r.metrics.campaign_name || `Campaign ${r.id}`;
    if (!names.has(r.id) && !r.metrics.campaign_name) unnamed.add(r.id);
    const base = { date: r.date, dim: 'campaign', dim_value: dv };
    found.push({ metric: 'ad_impressions', ...base, value: r.impressions }, { metric: 'ad_clicks', ...base, value: r.clicks }, { metric: 'ad_spend', ...base, value: r.spend });
  }
  const usd = await fx.convertSpendToUsd({ metrics: combineMetricRows(found), currency, from, to, http, env });
  const snapshots = [usd.snapshot, { key: 'ads_coverage', from, to, note: 'TikTok Ads reporting (Marketing API v1.3, basic report by day and campaign)',
    rows: [{ available: true, account, campaigns: new Set(rows.map((r) => r.id)).size, named: names.size, unnamed: unnamed.size, rows: rows.length, currency, time_zone: timeZone, spend: 'account currency, converted to US dollars', clicks: 'ad_clicks = TikTok clicks (destination)' }] }];
  // Ad groups, ads and their links, facts per ad and day, and what changed since the previous sync (lib/adPlatforms.js).
  // Guarded: the campaign rows above never depend on it.
  let adDays, changes, changeCoverage;
  try {
    const r = await adPlatforms.tiktok({ account, campaigns: campObjs, currency, timeZone, from, to, http,
      list: (path) => tiktokList(path, { advertiser_id: account }, token),
      report: () => tiktokReport({ account, token, level: 'AUCTION_AD', id: 'ad_id', metrics: ['ad_name', 'adgroup_name', 'campaign_name', 'spend', 'impressions', 'clicks'], from, to }) });
    adDays = r.days; changes = r.changes; changeCoverage = r.change_log;
    snapshots.push(...r.snapshots);
  } catch (e) { console.warn('tiktok ads ads and settings skipped:', String(e.message || e).slice(0, 200)); }
  return { from, to, tz: timeZone, metrics: usd.metrics, snapshots, ad_days: adDays, changes, change_log: changeCoverage };
}

const REQUIRED = {
  hubspot: ['HUBSPOT_TOKEN'], ga4: ['GA4_PROPERTY_ID', 'GA4_SERVICE_ACCOUNT'],
  posthog: ['POSTHOG_HOST', 'POSTHOG_PROJECT_ID', 'POSTHOG_API_KEY'], meta: ['META_TOKEN', 'META_AD_ACCOUNT_ID'], clarity: ['CLARITY_TOKEN'],
  linkedin: ['LINKEDIN_ORG_ID'], linkedin_ads: ['LINKEDIN_AD_ACCOUNT_ID'],
  // The same names lib/adaccess.js and lib/adloader.js check for Reddit.
  reddit_ads: ['REDDIT_ADS_ACCOUNT_ID', 'REDDIT_ADS_CLIENT_ID', 'REDDIT_ADS_CLIENT_SECRET', 'REDDIT_ADS_REFRESH_TOKEN'],
  tiktok_ads: ['TIKTOK_ADS_ACCESS_TOKEN', 'TIKTOK_ADS_ADVERTISER_ID'],
  google_ads: ['GOOGLE_ADS_DEVELOPER_TOKEN', 'GOOGLE_ADS_CUSTOMER_ID', 'GOOGLE_ADS_CLIENT_ID', 'GOOGLE_ADS_CLIENT_SECRET', 'GOOGLE_ADS_REFRESH_TOKEN'],
};
// Each LinkedIn connector works with a token or with a refresh token plus its app's client id and secret.
const linkedinAuth = () => !!process.env.LINKEDIN_TOKEN || ['LINKEDIN_REFRESH_TOKEN', 'LINKEDIN_CLIENT_ID', 'LINKEDIN_CLIENT_SECRET'].every((v) => process.env[v]);
const linkedinAdsAuth = () => !!process.env.LINKEDIN_ADS_TOKEN || ['LINKEDIN_ADS_REFRESH_TOKEN', 'LINKEDIN_ADS_CLIENT_ID', 'LINKEDIN_ADS_CLIENT_SECRET'].every((v) => process.env[v]);
const configured = (key) => !!REQUIRED[key] && REQUIRED[key].every((v) => process.env[v]) && (key !== 'linkedin' || linkedinAuth()) && (key !== 'linkedin_ads' || linkedinAdsAuth());

module.exports = { connectors, configured, metaResults, metaPlacementRows, utmAttributionRollup, REQUIRED, tiktokAds, redditAds, redditAdsAccountIds, redditSpend, SITE_HOSTS, CLARITY_CALLS, clarityTtlMs, flattenClarity, assembleClarity, identityHash, chunkSnapshots, accountOrigin, accountUtmKey, utmAttributionSnapshots, inappSignupSnapshots, launchCut, metaReviewFilter, metaReviewCheck, metaSocialAccounts, socialAccountsLog };
