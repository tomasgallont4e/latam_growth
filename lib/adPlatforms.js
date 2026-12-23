'use strict';
// Ads and campaign settings of the ad platforms (asked 2026-12-16, analyst list items 1, 2 and 5). Called by the
// connectors in lib/connectors.js, which pass their own http() and headers. Read only: nothing is written to any
// platform. Every part is guarded by its caller, so a failure here never touches the campaign rows of the sync.
//   - days: spend (US dollars), impressions and clicks per ad and day, for lib/adResults.js (ingest kind adday). Left
//     out (undefined) when any part of the read fails, so the stored days stay as they were.
//   - campaigns, ads: the campaign_register and ads_register snapshots (lib/adRegister.js shapes). When a read fails,
//     the rows stored by the previous sync are sent again (a connector load replaces every snapshot of its source).
//   - changes: LinkedIn Ads and Reddit Ads only, what changed in campaigns and ads since the previous sync
//     (lib/adRegister.js diff).
const fx = require('./fx');
const campaignGeo = require('./geo');
const adRegister = require('./adRegister');

const { cut, money, utmOf } = adRegister;
const MAX_PAGES = 30;
const words = (s) => String(s || '').toLowerCase().replace(/_/g, ' ').replace(/^\w/, (c) => c.toUpperCase());
const uniq = (list) => [...new Set((list || []).filter((x) => x != null && x !== ''))];
// A date from a platform: ISO text, a Meta time (2026-12-16T15:20:11-0500) or epoch milliseconds.
function dateOf(v) {
  if (v == null || v === '') return null;
  if (typeof v === 'number' && Number.isFinite(v)) return new Date(v).toISOString().slice(0, 10);
  const s = String(v);
  if (/^\d{4}-\d{2}-\d{2}/.test(s)) return s.slice(0, 10);
  const t = Date.parse(s);
  return Number.isFinite(t) ? new Date(t).toISOString().slice(0, 10) : null;
}
const isoOf = (v) => { if (v == null || v === '') return null; const t = typeof v === 'number' ? v : Date.parse(String(v).replace(/([+-]\d{2})(\d{2})$/, '$1:$2')); return Number.isFinite(t) ? new Date(t).toISOString() : null; };

// Rows of one day and ad added up (an ad can appear in two rows of the same day).
function sumDays(rows) {
  const out = new Map();
  for (const r of rows || []) {
    if (!r || !/^\d{4}-\d{2}-\d{2}$/.test(String(r.date || '')) || r.ad_id == null || r.ad_id === '') continue;
    const k = `${r.date}|${r.ad_id}`;
    const a = out.get(k);
    if (!a) out.set(k, { ...r, ad_id: String(r.ad_id), spend: Number(r.spend) || 0, impressions: Number(r.impressions) || 0, clicks: Number(r.clicks) || 0 });
    else { a.spend += Number(r.spend) || 0; a.impressions += Number(r.impressions) || 0; a.clicks += Number(r.clicks) || 0; }
  }
  return [...out.values()];
}
// Spend of the ad days from the account currency to US dollars, at the same daily rates as the campaign rows.
async function daysUsd(rows, currency, { from, to, http }) {
  if (!rows.length) return rows;
  const conv = await fx.convertSpendToUsd({ metrics: rows.map((r) => ({ metric: 'ad_spend', date: r.date, value: r.spend })), currency, from, to, http });
  return rows.map((r, i) => ({ ...r, spend: Math.round(Number(conv.metrics[i].value || 0) * 100) / 100 }));
}
// One unit of the currency in US dollars on the last day (budgets), null when unknown.
async function usdRate(currency, { to, http }) {
  if (!currency) return null;
  if (String(currency).toUpperCase() === 'USD') return 1;
  try {
    const conv = await fx.convertSpendToUsd({ metrics: [{ metric: 'ad_spend', date: to, value: 1000000 }], currency, from: to, to, http });
    return Number(conv.metrics[0].value) / 1000000 || null;
  } catch (e) { return null; }
}
const inUsd = (v, rate) => (v == null || rate == null ? null : Math.round(v * rate * 100) / 100);

// The latest stored snapshot rows of the sources asked, by `${source}|${key}`. One read of the snapshot table.
async function storedSnapshots(sources) {
  const out = new Map();
  try {
    const store = require('./store');
    for (const s of await store.list('snapshot')) {
      if (!s || !sources.includes(s.source)) continue;
      const k = `${s.source}|${s.key}`, prev = out.get(k);
      if (!prev || String(s.pulled_at || '') > String(prev.at || '')) out.set(k, { rows: s.rows || [], at: s.pulled_at || null });
    }
  } catch (e) { console.warn('stored snapshots not read:', String(e.message || e).slice(0, 120)); }
  return out;
}
const register = (stored, source) => {
  const c = stored.get(`${source}|campaign_register`), a = stored.get(`${source}|ads_register`);
  return c || a ? { campaigns: (c && c.rows) || [], ads: (a && a.rows) || [], at: (c && c.at) || (a && a.at) || null } : null;
};
const snapshotsOf = (from, to, campaigns, ads, note) => [
  { key: 'campaign_register', from, to, note: `${note} campaigns: status, dates, budget, objective, countries, audience, placements. Read only.`, rows: campaigns.slice(0, 1000) },
  { key: 'ads_register', from, to, note: `${note} ads: status, link and its UTM tags, text, image. Read only.`, rows: ads.slice(0, 1000) },
];
const activeFirst = (a, b) => (/^active$/i.test(String(a.status)) ? 0 : 1) - (/^active$/i.test(String(b.status)) ? 0 : 1);

// ---------- Google Ads: spend, impressions and clicks per ad and day (the register comes from ads_config).
async function googleDays({ gaql, from, to, currency, http }) {
  const rows = await gaql(`SELECT segments.date, campaign.name, ad_group.name, ad_group_ad.ad.id, ad_group_ad.ad.name, metrics.cost_micros, metrics.impressions, metrics.clicks FROM ad_group_ad WHERE segments.date BETWEEN '${from}' AND '${to}' AND metrics.impressions > 0`);
  const days = sumDays(rows.map((r) => {
    const ad = (r.adGroupAd && r.adGroupAd.ad) || {}, m = r.metrics || {};
    return { date: r.segments && r.segments.date, ad_id: ad.id ? String(ad.id) : '', ad: ad.name || '', ad_set: (r.adGroup && r.adGroup.name) || '', campaign: (r.campaign && r.campaign.name) || '',
      spend: Number(m.costMicros || 0) / 1e6, impressions: Number(m.impressions || 0), clicks: Number(m.clicks || 0) };
  }));
  return daysUsd(days, currency, { from, to, http });
}

// ---------- Meta
// Budgets come in the smallest unit of the account currency; these currencies have none below the unit.
const META_NO_CENTS = new Set(['CLP', 'COP', 'CRC', 'HUF', 'ISK', 'IDR', 'JPY', 'KRW', 'PYG', 'TWD', 'VND']);
const META_LOCALE = { 6: 'English (US)', 24: 'English (UK)', 1001: 'English (all)', 23: 'Spanish', 7: 'Spanish (Spain)', 1002: 'Spanish (all)', 16: 'Portuguese (Brazil)' };
function metaAudience(t) {
  if (!t) return null;
  const parts = [];
  if (t.age_min || t.age_max) parts.push(`Age ${t.age_min || 18}-${t.age_max && t.age_max < 65 ? t.age_max : '65+'}`);
  if (Array.isArray(t.genders) && t.genders.length === 1) parts.push(t.genders[0] === 1 ? 'Men' : 'Women');
  const named = (l) => (l || []).map((x) => x && x.name).filter(Boolean);
  const ca = named(t.custom_audiences), ex = named(t.excluded_custom_audiences);
  if (ca.length) parts.push(`Audiences: ${ca.join(', ')}`);
  if (ex.length) parts.push(`Excluded: ${ex.join(', ')}`);
  const interests = (t.flexible_spec || []).flatMap((f) => [...named(f.interests), ...named(f.behaviors), ...named(f.work_positions), ...named(f.industries), ...named(f.education_majors)]);
  if (interests.length) parts.push(`Interests: ${interests.slice(0, 8).join(', ')}${interests.length > 8 ? ` +${interests.length - 8}` : ''}`);
  if (t.targeting_automation && Number(t.targeting_automation.advantage_audience) === 1) parts.push('Advantage+ audience');
  return parts.join(' · ') || 'Broad';
}
function metaPlacements(t) {
  if (!t || !Array.isArray(t.publisher_platforms) || !t.publisher_platforms.length) return ['Advantage+ placements (automatic)'];
  const pos = [...(t.facebook_positions || []).map((p) => `Facebook ${words(p).toLowerCase()}`), ...(t.instagram_positions || []).map((p) => `Instagram ${words(p).toLowerCase()}`)];
  return pos.length ? pos : t.publisher_platforms.map(words);
}
// ids: ad account ids without act_. keep(id, campaignName): which campaigns of that account belong to the dashboard.
async function meta({ base, token, ids, keep, from, to, http, clean }) {
  const page = async (url) => { const out = []; for (let i = 0; url && i < MAX_PAGES; i++) { const res = await http(url); out.push(...(res.data || [])); url = res.paging && res.paging.next; } return out; };
  const firstOf = async (urls, label) => { let last; for (const u of urls) { try { return await page(u); } catch (e) { last = e; console.warn(`meta ${label}: trying fewer fields:`, clean(e.message)); } } throw last; };
  const tok = `access_token=${encodeURIComponent(token)}`;
  const range = encodeURIComponent(JSON.stringify({ since: from, until: to }));
  const stored = await storedSnapshots(['meta']);
  const prev = register(stored, 'meta');
  let days = [], daysOk = true;
  const campaigns = [], ads = [], failed = [];
  for (const id of ids) {
    const act = `act_${id}`;
    let currency = null;
    try { currency = (await http(`${base}/${act}?fields=currency&${tok}`)).currency || null; } catch (e) { failed.push(`${act} currency: ${clean(e.message)}`); daysOk = false; }
    // Facts per ad and day.
    if (currency) {
      try {
        const rows = await page(`${base}/${act}/insights?level=ad&time_increment=1&fields=campaign_name,adset_name,ad_id,ad_name,spend,impressions,inline_link_clicks&time_range=${range}&limit=500&${tok}`);
        const found = sumDays(rows.filter((r) => keep(id, r.campaign_name)).map((r) => ({ date: r.date_start, ad_id: r.ad_id, ad: r.ad_name || '', ad_set: r.adset_name || '', campaign: r.campaign_name || '',
          spend: Number(r.spend || 0), impressions: Number(r.impressions || 0), clicks: Number(r.inline_link_clicks || 0) })));
        days.push(...await daysUsd(found, currency, { from, to, http }));
      } catch (e) { daysOk = false; failed.push(`${act} ads by day: ${clean(e.message)}`); }
    }
    // Settings of campaigns, ad sets and ads.
    try {
      const rate = await usdRate(currency, { to, http });
      const unit = (v) => (v == null || v === '' ? null : Number(v) / (META_NO_CENTS.has(String(currency).toUpperCase()) ? 1 : 100));
      const camps = await firstOf([
        `${base}/${act}/campaigns?fields=id,name,status,effective_status,objective,daily_budget,lifetime_budget,start_time,stop_time,created_time,bid_strategy&limit=200&${tok}`,
        `${base}/${act}/campaigns?fields=id,name,status,effective_status,objective&limit=200&${tok}`,
      ], 'campaigns');
      const sets = await firstOf([
        `${base}/${act}/adsets?fields=id,name,campaign_id,status,effective_status,optimization_goal,bid_strategy,daily_budget,lifetime_budget,start_time,end_time,targeting&limit=200&${tok}`,
        `${base}/${act}/adsets?fields=id,name,campaign_id,status,effective_status,optimization_goal&limit=200&${tok}`,
      ], 'ad sets');
      const adList = await firstOf([
        `${base}/${act}/ads?fields=id,name,campaign_id,adset_id,status,effective_status,created_time,creative{title,body,image_url,thumbnail_url,object_url,link_url,url_tags,object_story_spec,asset_feed_spec}&limit=100&${tok}`,
        `${base}/${act}/ads?fields=id,name,campaign_id,adset_id,status,effective_status,created_time,creative{url_tags,object_story_spec}&limit=100&${tok}`,
        `${base}/${act}/ads?fields=id,name,campaign_id,adset_id,status,effective_status&limit=100&${tok}`,
      ], 'ads');
      const campName = new Map(camps.map((c) => [String(c.id), c.name]));
      const setsOf = new Map();
      for (const s of sets) (setsOf.get(String(s.campaign_id)) || setsOf.set(String(s.campaign_id), []).get(String(s.campaign_id))).push(s);
      const setName = new Map(sets.map((s) => [String(s.id), s.name]));
      for (const c of camps) {
        if (!keep(id, c.name)) continue;
        const mine = setsOf.get(String(c.id)) || [];
        const live = mine.filter((s) => /^active$/i.test(String(s.status || '')));
        const pick = live.length ? live : mine;
        const sum = (f) => { const v = pick.map((s) => unit(s[f])).filter((x) => x != null); return v.length ? v.reduce((a, b) => a + b, 0) : null; };
        const daily = unit(c.daily_budget) != null ? unit(c.daily_budget) : sum('daily_budget');
        const total = unit(c.lifetime_budget) != null ? unit(c.lifetime_budget) : sum('lifetime_budget');
        const t = pick.map((s) => s.targeting).filter(Boolean);
        campaigns.push({
          id: String(c.id), campaign: c.name, account: act, status: words(c.status), delivery: c.effective_status ? words(c.effective_status) : null,
          objective: c.objective ? words(c.objective.replace(/^OUTCOME_/, '')) : null, optimization: uniq(pick.map((s) => s.optimization_goal && words(s.optimization_goal))).join(', ') || null,
          bid: uniq([c.bid_strategy, ...pick.map((s) => s.bid_strategy)].map((b) => b && words(b))).join(', ') || null,
          start: dateOf(c.start_time) || uniq(pick.map((s) => dateOf(s.start_time))).sort()[0] || null, end: dateOf(c.stop_time) || uniq(pick.map((s) => dateOf(s.end_time))).sort().pop() || null,
          daily_budget: money(daily), total_budget: money(total), currency, daily_budget_usd: inUsd(daily, rate), total_budget_usd: inUsd(total, rate),
          countries: uniq(t.flatMap((x) => ((x.geo_locations || {}).countries || []).map((cc) => campaignGeo.fromCode(cc)))),
          excluded_countries: uniq(t.flatMap((x) => ((x.excluded_geo_locations || {}).countries || []).map((cc) => campaignGeo.fromCode(cc)))),
          languages: uniq(t.flatMap((x) => (x.locales || []).map((l) => META_LOCALE[l] || `Locale ${l}`))),
          audience: cut(uniq(t.map(metaAudience)).join(' | '), 300) || null, placements: uniq(t.flatMap(metaPlacements)).slice(0, 12),
          ad_sets: mine.length, created_at: isoOf(c.created_time),
        });
      }
      for (const a of adList) {
        const cname = campName.get(String(a.campaign_id)) || '';
        if (!keep(id, cname)) continue;
        const cr = a.creative || {}, os = cr.object_story_spec || {}, ld = os.link_data || {}, vd = os.video_data || {}, af = cr.asset_feed_spec || {};
        const cta = (x) => (x && x.call_to_action && x.call_to_action.value && x.call_to_action.value.link) || null;
        const url = ld.link || cta(ld) || cta(vd) || ((af.link_urls || [])[0] || {}).website_url || cr.link_url || cr.object_url || null;
        const ad = {
          id: String(a.id), ad: a.name || `Ad ${a.id}`, ad_set: setName.get(String(a.adset_id)) || null, ad_set_id: a.adset_id ? String(a.adset_id) : null,
          campaign: cname || null, campaign_id: a.campaign_id ? String(a.campaign_id) : null, account: act,
          status: words(a.status), delivery: a.effective_status ? words(a.effective_status) : null, url: url ? cut(url, 500) : null,
          title: cut(cr.title || ld.name || vd.title || ((af.titles || [])[0] || {}).text || '', 200) || null,
          text: cut(cr.body || ld.message || vd.message || ((af.bodies || [])[0] || {}).text || '', 300) || null,
          image: cr.image_url || cr.thumbnail_url || ld.picture || vd.image_url || null, created_at: isoOf(a.created_time),
        };
        ads.push({ ...ad, ...utmOf(ad, [cr.url_tags, url]) });
      }
    } catch (e) {
      failed.push(`${act} settings: ${clean(e.message)}`);
      // Sent again as the previous sync stored them, so this account's rows are not lost.
      if (prev) { campaigns.push(...prev.campaigns.filter((r) => r.account === act)); ads.push(...prev.ads.filter((r) => r.account === act)); }
    }
  }
  ads.sort(activeFirst);
  console.log(`meta ads and settings ${from}..${to}: ${days.length} ad days${daysOk ? '' : ' (not stored: a read failed)'}, ${campaigns.length} campaigns, ${ads.length} ads${failed.length ? `; failed ${failed.join(' | ').slice(0, 500)}` : ''}`);
  return { days: daysOk ? days : undefined, snapshots: snapshotsOf(from, to, campaigns, ads, 'Meta') };
}

// ---------- LinkedIn Ads
const LI_FACET = /urn:li:adTargetingFacet:([a-zA-Z]+)/;
// campaigns: the adCampaigns search elements. nameOf(id, name): the name the campaign rows carry (boosts renamed).
async function linkedin({ H, account, campaigns: campObjs, campaignsRead = true, nameOf, from, to, http }) {
  const stored = await storedSnapshots(['linkedin', 'linkedin_ads']);
  const prev = register(stored, 'linkedin_ads');
  const posts = new Map((((stored.get('linkedin|posts') || {}).rows) || []).filter((p) => p && p.urn).map((p) => [String(p.urn), p]));
  const at = new Date().toISOString();
  const idOf = (urn) => String(urn || '').split(':').pop();
  const ymd = (d) => { const [y, m, dd] = d.split('-').map(Number); return `(year:${y},month:${m},day:${dd})`; };
  const iso = (o) => `${o.year}-${String(o.month).padStart(2, '0')}-${String(o.day).padStart(2, '0')}`;
  const addDays = (d, n) => new Date(Date.parse(`${d}T00:00:00Z`) + n * 864e5).toISOString().slice(0, 10);
  const failed = [];
  // Country names of the targeting (urn:li:geo ids).
  const geoIds = new Set(), facetsOf = (c, part) => {
    const tc = (c && c.targetingCriteria) || {};
    const groups = part === 'include' ? ((tc.include && tc.include.and) || []).map((x) => x.or || {}) : [(tc.exclude && tc.exclude.or) || {}];
    return groups;
  };
  for (const c of campObjs) for (const part of ['include', 'exclude']) for (const g of facetsOf(c, part)) for (const [facet, vals] of Object.entries(g)) if (/locations$/i.test(facet)) for (const v of vals || []) if (/^urn:li:geo:\d+$/.test(String(v))) geoIds.add(idOf(v));
  const geoName = new Map(), ids = [...geoIds];
  for (let i = 0; i < ids.length; i += 50) {
    try {
      const g = await http(`https://api.linkedin.com/rest/geo?ids=List(${ids.slice(i, i + 50).join(',')})`, { headers: H });
      for (const [gid, v] of Object.entries((g && g.results) || {})) { const n = v && v.defaultLocalizedName && v.defaultLocalizedName.value; if (n) geoName.set(String(gid), n); }
    } catch (e) { failed.push(`geo names: ${String(e.message).slice(0, 120)}`); break; }
  }
  const places = (c, part) => uniq(facetsOf(c, part).flatMap((g) => Object.entries(g).filter(([f]) => /locations$/i.test(f)).flatMap(([, v]) => (v || []).map((u) => geoName.get(idOf(u)) || `Place ${idOf(u)}`))));
  const audience = (c) => {
    const counts = {};
    for (const g of facetsOf(c, 'include')) for (const [facet, v] of Object.entries(g)) { const f = (LI_FACET.exec(facet) || [])[1]; if (f && !/locations$|interfaceLocales$/i.test(f)) counts[f] = (counts[f] || 0) + (v || []).length; }
    const ex = Object.keys(facetsOf(c, 'exclude')[0] || {}).length;
    const parts = Object.entries(counts).map(([f, n]) => `${words(f.replace(/([a-z])([A-Z])/g, '$1_$2'))} (${n})`);
    if (ex) parts.push(`${ex} exclusion(s)`);
    return parts.join(' · ') || 'Locations only';
  };
  const amount = (b) => (b && b.amount != null && Number.isFinite(Number(b.amount)) ? Number(b.amount) : null);
  const campaigns = campObjs.filter((c) => c && c.id != null).map((c) => {
    const id = String(c.id), cur = (c.dailyBudget && c.dailyBudget.currencyCode) || (c.totalBudget && c.totalBudget.currencyCode) || (c.unitCost && c.unitCost.currencyCode) || null;
    const usd = String(cur || '').toUpperCase() === 'USD';
    const rs = c.runSchedule || {};
    return {
      id, campaign: nameOf(id, String(c.name || `Campaign ${id}`)), account: `urn:li:sponsoredAccount:${account}`,
      status: words(c.status), delivery: Array.isArray(c.servingStatuses) && c.servingStatuses.length ? c.servingStatuses.map(words).join(', ') : null,
      objective: c.objectiveType ? words(c.objectiveType) : null, optimization: c.optimizationTargetType ? words(c.optimizationTargetType) : null,
      bid: [c.costType && words(c.costType), amount(c.unitCost) != null ? `${amount(c.unitCost)} ${(c.unitCost || {}).currencyCode || ''}`.trim() : ''].filter(Boolean).join(' · ') || null,
      start: dateOf(rs.start), end: dateOf(rs.end), daily_budget: money(amount(c.dailyBudget)), total_budget: money(amount(c.totalBudget)), currency: cur,
      daily_budget_usd: usd ? money(amount(c.dailyBudget)) : null, total_budget_usd: usd ? money(amount(c.totalBudget)) : null,
      countries: places(c, 'include'), excluded_countries: places(c, 'exclude'),
      languages: uniq([c.locale && c.locale.language ? `${c.locale.language}${c.locale.country ? `_${c.locale.country}` : ''}` : null]),
      audience: audience(c), placements: c.offsiteDeliveryEnabled ? ['LinkedIn', 'LinkedIn Audience Network'] : ['LinkedIn'],
      ad_sets: null, created_at: isoOf(c.changeAuditStamps && c.changeAuditStamps.created && c.changeAuditStamps.created.time),
    };
  });
  const campBy = new Map(campaigns.map((c) => [c.id, c]));
  // Creatives (the ads), and their post's text and link when the page's posts snapshot has it.
  let creatives = null;
  try {
    creatives = [];
    let pageToken = '';
    for (let i = 0; i < 20; i++) {
      const r = await http(`https://api.linkedin.com/rest/adAccounts/${account}/creatives?q=criteria&pageSize=100${pageToken ? `&pageToken=${encodeURIComponent(pageToken)}` : ''}`, { headers: H });
      creatives.push(...(r.elements || []));
      pageToken = (r.metadata && r.metadata.nextPageToken) || '';
      if (!pageToken) break;
    }
  } catch (e) { creatives = null; failed.push(`creatives: ${String(e.message).slice(0, 160)}`); }
  const ads = (creatives || []).map((cr) => {
    const id = idOf(cr.id), cid = idOf(cr.campaign), c = campBy.get(cid) || {};
    const ref = cr.content && cr.content.reference ? String(cr.content.reference) : null;
    const post = ref ? posts.get(ref) : null;
    const ad = {
      id, ad: cut(cr.name || (post && post.title) || `Creative ${id}`, 120), ad_set: null, ad_set_id: null, campaign: c.campaign || null, campaign_id: cid || null,
      account: `urn:li:sponsoredAccount:${account}`, status: words(cr.intendedStatus || cr.status), delivery: cr.isServing === true ? 'Serving' : cr.isServing === false ? 'Not serving' : null,
      url: post && post.link ? cut(post.link, 500) : null, title: post && post.title ? cut(post.title, 200) : null, text: null, image: null, post: ref, created_at: isoOf(cr.createdAt),
    };
    return { ...ad, ...utmOf(ad, [ad.url]) };
  }).sort(activeFirst);
  // Facts per creative and day, in 30-day slices (adAnalytics is not paginated).
  let days;
  if (creatives) {
    try {
      const campOf = new Map(ads.map((a) => [a.id, a]));
      const acct = encodeURIComponent(`urn:li:sponsoredAccount:${account}`);
      const found = [];
      for (let a = from; a <= to; a = addDays(a, 30)) {
        const b = addDays(a, 29) < to ? addDays(a, 29) : to;
        const r = await http(`https://api.linkedin.com/rest/adAnalytics?q=analytics&pivot=CREATIVE&timeGranularity=DAILY&dateRange=(start:${ymd(a)},end:${ymd(b)})&accounts=List(${acct})&fields=dateRange,pivotValues,impressions,landingPageClicks,costInUsd`, { headers: H });
        for (const e of r.elements || []) {
          if (!e.dateRange || !e.dateRange.start) continue;
          const id = idOf((e.pivotValues || [])[0]), ad = campOf.get(id) || {};
          found.push({ date: iso(e.dateRange.start), ad_id: id, ad: ad.ad || `Creative ${id}`, ad_set: '', campaign: ad.campaign || '', spend: Number(e.costInUsd || 0), impressions: Number(e.impressions || 0), clicks: Number(e.landingPageClicks || 0) });
        }
      }
      days = sumDays(found).map((d) => ({ ...d, spend: Math.round(d.spend * 100) / 100 }));
    } catch (e) { days = undefined; failed.push(`creatives by day: ${String(e.message).slice(0, 160)}`); }
  }
  // The register sent: this read, or the stored one when the creatives could not be read.
  const sentAds = creatives ? ads : prev ? prev.ads : [];
  // Without the campaign list (the read failed) the stored campaigns are sent again and nothing is compared.
  const sentCampaigns = campaignsRead || !prev ? campaigns : prev.campaigns;
  const changes = prev && creatives && campaignsRead ? adRegister.diff('linkedin_ads', prev, { campaigns, ads }, { prevAt: prev.at, at, account: `urn:li:sponsoredAccount:${account}` }) : [];
  console.log(`linkedin ads creatives and settings ${from}..${to}: ${days ? days.length : 'no'} ad days, ${campaigns.length} campaigns, ${sentAds.length} creatives, ${changes.length} change(s) since the last sync${failed.length ? `; failed ${failed.join(' | ')}` : ''}`);
  return {
    days, snapshots: snapshotsOf(from, to, sentCampaigns, sentAds, 'LinkedIn Ads'), changes,
    change_log: { available: !!(prev && creatives && campaignsRead), detected: true, from: prev && prev.at ? prev.at.slice(0, 10) : at.slice(0, 10), to: at.slice(0, 10), read: changes.length,
      reason: !prev ? 'First comparison: the next sync compares with this one.' : !creatives || !campaignsRead ? 'Campaigns or creatives could not be read.' : '' },
  };
}

// ---------- Reddit Ads
const pick = (o, keys) => { for (const k of keys) if (o && o[k] != null && o[k] !== '') return o[k]; return null; };
// campaigns: the campaign list elements; adsRaw: the ad list elements (lib/connectors.js redditAdUrls).
async function reddit({ api, account, H, campaigns: campObjs, adsRaw, currency, timeZone, from, to, http, rows: redditRows, next: redditNext, spendOf }) {
  const stored = await storedSnapshots(['reddit_ads']);
  const prev = register(stored, 'reddit_ads');
  const at = new Date().toISOString();
  const failed = [];
  const rate = await usdRate(currency, { to, http });
  const micros = (v) => (v == null || v === '' || !Number.isFinite(Number(v)) ? null : Number(v) / 1e6);
  let groups = null;
  try {
    groups = [];
    let url = `${api}/ad_accounts/${encodeURIComponent(account)}/ad_groups`;
    for (let i = 0; url && i < 20; i++) {
      const res = await http(url, { headers: H });
      const list = redditRows(res);
      if (!list) throw new Error('ad group list not recognized');
      groups.push(...list);
      url = redditNext(res);
    }
  } catch (e) { groups = null; failed.push(`ad groups: ${String(e.message).slice(0, 160)}`); }
  if (groups && groups[0]) console.log(`reddit ads ad group fields: ${Object.keys(groups[0]).sort().join(',').slice(0, 400)}`);
  if (campObjs[0]) console.log(`reddit ads campaign fields: ${Object.keys(campObjs[0]).sort().join(',').slice(0, 400)}`);
  const groupsOf = new Map(), groupName = new Map();
  for (const g of groups || []) { (groupsOf.get(String(g.campaign_id)) || groupsOf.set(String(g.campaign_id), []).get(String(g.campaign_id))).push(g); groupName.set(String(g.id), g.name); }
  const budgetOf = (o, daily) => {
    const type = String(pick(o, ['goal_type', 'budget_type']) || '').toUpperCase();
    const val = micros(pick(o, ['goal_value', 'budget_micro', 'budget']));
    if (val == null) return null;
    if (daily) return /DAILY/.test(type) ? val : null;
    return /LIFETIME|TOTAL/.test(type) ? val : null;
  };
  const geos = (g) => {
    const t = (g && g.targeting) || {};
    const list = [].concat(t.geolocations || t.geo_locations || t.locations || []);
    return list.map((x) => (typeof x === 'string' ? x : x && (x.country || x.name || x.id))).filter(Boolean).map((x) => (/^[A-Z]{2}$/.test(x) ? campaignGeo.fromCode(x) : String(x)));
  };
  const audience = (g) => {
    const t = (g && g.targeting) || {};
    const parts = [];
    const n = (k, label) => { const v = t[k]; if (Array.isArray(v) && v.length) parts.push(`${label} (${v.length})`); };
    n('communities', 'Communities'); n('interests', 'Interests'); n('keywords', 'Keywords'); n('custom_audience_ids', 'Custom audiences'); n('devices', 'Devices'); n('platforms', 'Platforms');
    return parts.join(' · ') || null;
  };
  const campaigns = campObjs.filter((c) => c && c.id != null).map((c) => {
    const id = String(c.id), mine = groupsOf.get(id) || [];
    const live = mine.filter((g) => /ACTIVE/i.test(String(pick(g, ['configured_status', 'status']) || '')));
    const use = live.length ? live : mine;
    const sum = (daily) => { const v = use.map((g) => budgetOf(g, daily)).filter((x) => x != null); return v.length ? v.reduce((a, b) => a + b, 0) : null; };
    const daily = budgetOf(c, true) != null ? budgetOf(c, true) : sum(true);
    const total = budgetOf(c, false) != null ? budgetOf(c, false) : micros(pick(c, ['spend_cap'])) != null ? micros(pick(c, ['spend_cap'])) : sum(false);
    return {
      id, campaign: String(c.name || `Campaign ${id}`), account, status: words(pick(c, ['configured_status', 'status'])), delivery: pick(c, ['effective_status']) ? words(c.effective_status) : null,
      objective: pick(c, ['objective']) ? words(c.objective) : null, optimization: uniq(use.map((g) => pick(g, ['optimization_goal', 'goal_type']) && words(pick(g, ['optimization_goal', 'goal_type'])))).join(', ') || null,
      bid: uniq(use.map((g) => [pick(g, ['bid_strategy', 'bid_type']) && words(pick(g, ['bid_strategy', 'bid_type'])), micros(pick(g, ['bid_value', 'bid_micro'])) != null ? `${money(micros(pick(g, ['bid_value', 'bid_micro'])))} ${currency || ''}`.trim() : ''].filter(Boolean).join(' '))).join(', ') || null,
      start: dateOf(pick(c, ['start_time'])) || uniq(use.map((g) => dateOf(pick(g, ['start_time'])))).sort()[0] || null,
      end: dateOf(pick(c, ['end_time'])) || uniq(use.map((g) => dateOf(pick(g, ['end_time'])))).sort().pop() || null,
      daily_budget: money(daily), total_budget: money(total), currency, daily_budget_usd: inUsd(daily, rate), total_budget_usd: inUsd(total, rate),
      countries: uniq(use.flatMap(geos)), excluded_countries: [], languages: [], audience: cut(uniq(use.map(audience)).join(' | '), 300) || null,
      placements: uniq(use.flatMap((g) => [].concat(((g.targeting || {}).placements) || g.placements || []).map((p) => words(typeof p === 'string' ? p : p && p.name)))),
      ad_sets: groups ? mine.length : null, created_at: isoOf(pick(c, ['created_at', 'created'])),
    };
  });
  const campName = new Map(campaigns.map((c) => [c.id, c.campaign]));
  const URLS = ['click_url', 'destination_url', 'landing_page_url', 'url'];
  const ads = (adsRaw || []).filter((a) => a && a.id != null).map((a) => {
    const cid = String(pick(a, ['campaign_id']) || ''), gid = String(pick(a, ['ad_group_id']) || '');
    const url = pick(a, URLS);
    const ad = { id: String(a.id), ad: cut(a.name || `Ad ${a.id}`, 120), ad_set: groupName.get(gid) || null, ad_set_id: gid || null, campaign: campName.get(cid) || null, campaign_id: cid || null,
      account, status: words(pick(a, ['configured_status', 'status'])), delivery: pick(a, ['effective_status']) ? words(a.effective_status) : null,
      url: url ? cut(String(url).trim(), 500) : null, title: cut(pick(a, ['headline', 'title']) || '', 200) || null, text: null, image: null, post: pick(a, ['post_id', 'post_url']), created_at: isoOf(pick(a, ['created_at', 'created'])) };
    return { ...ad, ...utmOf(ad, [ad.url]) };
  }).sort(activeFirst);
  // Facts per ad and day: the same report as the campaign rows, by DATE and AD_ID.
  let days;
  try {
    const addDays = (d, n) => new Date(Date.parse(`${d}T00:00:00Z`) + n * 864e5).toISOString().slice(0, 10);
    const adBy = new Map(ads.map((a) => [a.id, a]));
    const found = [];
    for (let s = from; s <= to; s = addDays(s, 30)) {
      const e = addDays(s, 29) < to ? addDays(s, 29) : to;
      const body = JSON.stringify({ data: { breakdowns: ['DATE', 'AD_ID'], fields: ['IMPRESSIONS', 'CLICKS', 'SPEND'], starts_at: `${s}T00:00:00Z`, ends_at: `${addDays(e, 1)}T00:00:00Z`, ...(timeZone ? { time_zone_id: timeZone } : {}) } });
      let url = `${api}/ad_accounts/${encodeURIComponent(account)}/reports`;
      for (let i = 0; url && i < 50; i++) {
        const res = await http(url, { method: 'POST', headers: { ...H, 'Content-Type': 'application/json' }, body });
        const list = redditRows(res);
        if (!list) throw new Error('report by ad not recognized');
        for (const r of list) {
          const date = String(r.date || r.day || '').slice(0, 10);
          if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || date < s || date > e) continue;
          const id = String(r.ad_id != null ? r.ad_id : r.adId != null ? r.adId : '');
          if (!id) throw new Error('report row without ad_id');
          const ad = adBy.get(id) || {};
          found.push({ date, ad_id: id, ad: ad.ad || `Ad ${id}`, ad_set: ad.ad_set || '', campaign: ad.campaign || '', spend: spendOf(r), impressions: Number(r.impressions || 0), clicks: Number(r.clicks || 0) });
        }
        url = redditNext(res);
      }
    }
    days = await daysUsd(sumDays(found), currency, { from, to, http });
  } catch (e) { days = undefined; failed.push(`ads by day: ${String(e.message).slice(0, 160)}`); }
  const complete = !!groups && Array.isArray(adsRaw);
  const changes = prev && complete ? adRegister.diff('reddit_ads', prev, { campaigns, ads }, { prevAt: prev.at, at, account }) : [];
  console.log(`reddit ads ads and settings ${from}..${to}: ${days ? days.length : 'no'} ad days, ${campaigns.length} campaigns, ${ads.length} ads, ${changes.length} change(s) since the last sync${failed.length ? `; failed ${failed.join(' | ')}` : ''}`);
  return {
    days, snapshots: snapshotsOf(from, to, groups || !prev ? campaigns : prev.campaigns, Array.isArray(adsRaw) || !prev ? ads : prev.ads, 'Reddit Ads'), changes,
    change_log: { available: !!(prev && complete), detected: true, from: prev && prev.at ? prev.at.slice(0, 10) : at.slice(0, 10), to: at.slice(0, 10), read: changes.length,
      reason: !prev ? 'First comparison: the next sync compares with this one.' : !complete ? 'Ad groups or ads could not be read.' : '' },
  };
}

// ---------- TikTok Ads
// on/off as the other platforms write it; the secondary status says why something on is not delivering
// (AD_STATUS_AUDIT: in review, ..._DELIVERY_OK: delivering).
const TIKTOK_ON = { ENABLE: 'Active', DISABLE: 'Paused', FROZEN: 'Frozen' };
function tiktokDelivery(v) {
  if (!v) return null;
  const s = String(v).replace(/^(CAMPAIGN|ADGROUP|AD)_STATUS_/, '');
  return /^(ENABLE|DELIVERY_OK)$/.test(s) ? 'Active' : words(s);
}
// The link as the visit carries it: TikTok fills its macros when the ad serves (__CAMPAIGN_NAME__, __AID_NAME__ the ad
// group, __CID_NAME__ the ad), and may keep the UTM apart from the link (utm_params). A macro the dashboard cannot know
// (__PLACEMENT__) stays as it is.
function tiktokUrl(a, campaign) {
  if (!a.landing_page_url) return null;
  let url = String(a.landing_page_url);
  const extra = (Array.isArray(a.utm_params) ? a.utm_params : []).filter((p) => p && p.key && p.value && !new RegExp(`[?&]${String(p.key).replace(/\W/g, '\\$&')}=`).test(url));
  if (extra.length) {
    const [base, hash] = url.split('#');
    url = `${base}${base.includes('?') ? '&' : '?'}${extra.map((p) => `${p.key}=${/^__\w+__$/.test(p.value) ? p.value : encodeURIComponent(p.value)}`).join('&')}${hash ? `#${hash}` : ''}`;
  }
  const known = { CAMPAIGN_NAME: campaign, CAMPAIGN_ID: a.campaign_id, AID_NAME: a.adgroup_name, AID: a.adgroup_id, CID_NAME: a.ad_name, CID: a.ad_id };
  return url.replace(/__(CAMPAIGN_NAME|CAMPAIGN_ID|AID_NAME|AID|CID_NAME|CID)__/g, (m, k) => (known[k] ? encodeURIComponent(known[k]) : m));
}
// An ad group's schedule comes in UTC ("2027-01-06 04:59:00"); its day is the ad account's (January 5 in Bogota).
function tiktokDay(v, timeZone) {
  const at = v ? new Date(`${String(v).replace(' ', 'T')}Z`) : null;
  if (!at || Number.isNaN(at.getTime())) return null;
  try { return new Intl.DateTimeFormat('en-CA', { timeZone: timeZone || 'UTC', year: 'numeric', month: '2-digit', day: '2-digit' }).format(at); } catch (e) { return at.toISOString().slice(0, 10); }
}
// campaigns: the /campaign/get/ rows. list(path): every row of a list of the account. report(): the rows by ad and day.
async function tiktok({ account, campaigns: campObjs, currency, timeZone, from, to, http, list, report }) {
  const stored = await storedSnapshots(['tiktok_ads']);
  const prev = register(stored, 'tiktok_ads');
  const at = new Date().toISOString();
  const failed = [];
  const rate = await usdRate(currency, { to, http });
  const read = async (path, label) => { try { return await list(path); } catch (e) { failed.push(`${label}: ${String(e.message).slice(0, 160)}`); return null; } };
  const groups = await read('/adgroup/get/', 'ad groups'), adsRaw = await read('/ad/get/', 'ads');
  const budget = (o, mode) => (o && mode.test(String(o.budget_mode || '')) && Number(o.budget) > 0 ? Number(o.budget) : null);
  const DAILY = /DAY|DAILY/, TOTAL = /TOTAL/;
  const campaigns = campObjs.filter((c) => c && c.campaign_id).map((c) => {
    const id = String(c.campaign_id), mine = (groups || []).filter((g) => String(g.campaign_id) === id);
    const live = mine.filter((g) => g.operation_status === 'ENABLE'), use = live.length ? live : mine;
    const sum = (mode) => { const v = use.map((g) => budget(g, mode)).filter((x) => x != null); return v.length ? v.reduce((x, y) => x + y, 0) : null; };
    const daily = budget(c, DAILY) != null ? budget(c, DAILY) : sum(DAILY), total = budget(c, TOTAL) != null ? budget(c, TOTAL) : sum(TOTAL);
    const audience = uniq(use.map((g) => [(g.age_groups || []).map((x) => String(x).replace('AGE_', '').replace(/_/g, '-')).join(', '), g.gender && g.gender !== 'GENDER_UNLIMITED' ? words(String(g.gender).replace('GENDER_', '')) : '',
      (g.interest_category_ids || []).length ? `Interests (${g.interest_category_ids.length})` : '', (g.audience_ids || []).length ? `Custom audiences (${g.audience_ids.length})` : ''].filter(Boolean).join(' · ') || 'Broad'));
    return {
      id, campaign: String(c.campaign_name || `Campaign ${id}`), account, status: TIKTOK_ON[c.operation_status] || words(c.operation_status), delivery: tiktokDelivery(c.secondary_status),
      objective: c.objective_type ? words(c.objective_type) : null, optimization: uniq(use.map((g) => g.optimization_goal && words(g.optimization_goal))).join(', ') || null,
      bid: uniq(use.map((g) => g.bid_type && words(String(g.bid_type).replace('BID_TYPE_', '')))).join(', ') || null,
      start: uniq(use.map((g) => tiktokDay(g.schedule_start_time, timeZone))).sort()[0] || null,
      end: uniq(use.map((g) => (g.schedule_type === 'SCHEDULE_FROM_NOW' ? null : tiktokDay(g.schedule_end_time, timeZone)))).sort().pop() || null,
      daily_budget: money(daily), total_budget: money(total), currency, daily_budget_usd: inUsd(daily, rate), total_budget_usd: inUsd(total, rate),
      // The ad group gives its places as TikTok location ids, which this read does not translate.
      countries: [], excluded_countries: [], languages: uniq(use.flatMap((g) => g.languages || [])), audience: cut(audience.join(' | '), 300) || null,
      placements: uniq(use.flatMap((g) => (g.placements || []).map((x) => words(String(x).replace('PLACEMENT_', ''))))),
      ad_sets: groups ? mine.length : null, created_at: isoOf(c.create_time && `${String(c.create_time).replace(' ', 'T')}Z`),
    };
  });
  const nameOf = new Map(campaigns.map((c) => [c.id, c.campaign]));
  const ads = (adsRaw || []).filter((a) => a && a.ad_id).map((a) => {
    const campaign = nameOf.get(String(a.campaign_id)) || a.campaign_name || null, url = tiktokUrl(a, campaign);
    const ad = { id: String(a.ad_id), ad: cut(a.ad_name || `Ad ${a.ad_id}`, 120), ad_set: a.adgroup_name || null, ad_set_id: a.adgroup_id ? String(a.adgroup_id) : null, campaign, campaign_id: a.campaign_id ? String(a.campaign_id) : null,
      account, status: TIKTOK_ON[a.operation_status] || words(a.operation_status), delivery: tiktokDelivery(a.secondary_status),
      url: url ? cut(url, 500) : null, title: cut(a.display_name || '', 200) || null, text: cut(a.ad_text || (a.ad_texts || [])[0] || '', 300) || null, image: null, created_at: isoOf(a.create_time && `${String(a.create_time).replace(' ', 'T')}Z`) };
    return { ...ad, ...utmOf(ad, [ad.url]) };
  }).sort(activeFirst);
  let days;
  try {
    const rows = await report();
    days = await daysUsd(sumDays(rows.map((r) => ({ date: r.date, ad_id: r.id, ad: r.metrics.ad_name || `Ad ${r.id}`, ad_set: r.metrics.adgroup_name || '', campaign: r.metrics.campaign_name || '', spend: r.spend, impressions: r.impressions, clicks: r.clicks }))), currency, { from, to, http });
  } catch (e) { days = undefined; failed.push(`ads by day: ${String(e.message).slice(0, 160)}`); }
  const complete = !!groups && !!adsRaw;
  const changes = prev && complete ? adRegister.diff('tiktok_ads', prev, { campaigns, ads }, { prevAt: prev.at, at, account }) : [];
  console.log(`tiktok ads ads and settings ${from}..${to}: ${days ? days.length : 'no'} ad days, ${campaigns.length} campaigns, ${ads.length} ads, ${changes.length} change(s) since the last sync${failed.length ? `; failed ${failed.join(' | ')}` : ''}`);
  const keptAds = adsRaw || !prev ? ads : prev.ads;
  return {
    days, changes,
    snapshots: [...snapshotsOf(from, to, groups || !prev ? campaigns : prev.campaigns, keptAds, 'TikTok Ads'),
      { key: 'ads_urls', from, to, note: 'The URL each TikTok ad opens, with its campaign and status. No people.', rows: keptAds.slice(0, 300).map((a) => ({ campaign: a.campaign, ad: a.ad, status: a.status, url: a.url || '' })) }],
    change_log: { available: !!(prev && complete), detected: true, from: prev && prev.at ? prev.at.slice(0, 10) : at.slice(0, 10), to: at.slice(0, 10), read: changes.length,
      reason: !prev ? 'First comparison: the next sync compares with this one.' : !complete ? 'Ad groups or ads could not be read.' : '' },
  };
}

module.exports = { googleDays, meta, linkedin, reddit, tiktok, tiktokUrl, sumDays, dateOf, metaAudience, metaPlacements, storedSnapshots };
