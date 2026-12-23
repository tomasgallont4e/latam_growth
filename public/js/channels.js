'use strict';
// Channel of a form submission or an account, from its first-touch UTMs. Shared by the browser
// (App.channels) and Node (lib/connectors.js), like paid.js.
// Same rule as the Early Builders dashboard (think4ever project 290, lib/campaigns.js): the official
// links match on utm_source + utm_medium + utm_campaign, case-insensitive; utm_content is the piece and never
// decides the channel; Tests follow isTest() below (explicit markers, 2026-11-18). One difference, decided on 2026-11-17: the
// Developer Network emails sent from HubSpot (hs_email, hs_automation, hubspot with medium email) count with
// Referrals · Developer Network. Each builder's own referral link (any network, medium influencer, campaign
// early_builders_co_202611; utm_content = the builder's public user) is its own channel, Influencers.
// One difference from project 290, decided on 2026-11-23: the Meta Ads (boosted Instagram posts) land with
// instagram or facebook / paid_social and their own campaign (launch_latam_202611), so any campaign with that
// source and a paid medium is its own channel, Meta Ads, instead of Other UTM.
// Added on 2026-12-02: the Google Search campaigns for Rocket.new users land with google / cpc and a campaign
// that starts with from-rocket (from-rocket-search-en since 2026-12-03, from-rocket-search-es from 2026-12-09;
// from_rocket is accepted too) and are their own channel, Rocket · Google Search, instead of Other UTM.
// Fixed on 2026-12-03: the ads carry from-rocket-search-en, so an exact match on from-rocket left them in Other UTM.
// Widened on 2026-12-03 (Research): from-rocket is the campaign every Rocket.new visit arrives with, often with no
// source or medium (the /rocket landing's Google button carries utm_campaign=from-rocket alone; G2 sends
// g2 / directory / from-rocket). Any source or medium with a from-rocket campaign is now the Rocket channel, ahead
// of the email and Meta rules; Acquisition's source / medium / campaign rows still tell Google Search apart.
(function (root) {
  const LINKS = [
    { key: 'referral', source: 'equipo', medium: 'referral', campaign: 'developer-network' },
    { key: 'gmail', source: 'google', medium: 'cpc', campaign: 'early_builders_co_202611' },
    { key: 'linkedin', source: 'linkedin', medium: 'paid_social', campaign: 'early_builders_co_202611' },
  ];
  const DN_EMAIL_SOURCES = new Set(['hs_email', 'hs_automation', 'hubspot']);
  const PROGRAM_CAMPAIGN = 'early_builders_co_202611';
  // an, msg and th: Meta's {{site_source_name}} for Audience Network, Messenger and Threads (added 2026-12-07; the
  // accounts of the Rocket Meta campaign that arrived through Audience Network were showing under Other).
  // '{{site_source_name}}': Meta's macro left unreplaced (12 launch_meta_co_202612 visits on 2026-12-10).
  // whatsapp and wa: Meta ads on WhatsApp (global launch, 2026-12-11). The macro has no WhatsApp value, so links shared in a
  // WhatsApp chat carry utm_source=whatsapp by hand; with a paid medium only a Meta ad can bring them.
  const META_SOURCES = new Set(['instagram', 'facebook', 'ig', 'fb', 'meta', 'an', 'audience_network', 'audience-network', 'msg', 'messenger', 'th', 'threads', 'whatsapp', 'wa', '{{site_source_name}}']);
  const META_MEDIUMS = new Set(['paid_social', 'paid-social', 'paid', 'cpc', 'ppc']);
// Every Rocket campaign (one per language or network): from-rocket, from-rocket-search-en, from_rocket_search_es…
const ROCKET_CAMPAIGN = /^from[-_]rocket([-_]|$)/;
  // The campaigns of the Growth dashboard (2026-12-08: the LATAM Growth dashboard became one Growth dashboard with a
  // section per campaign). Each campaign other than LATAM owns its UTM campaigns (utm, on utm_campaign) and its landing
  // (landing, on the GA4 entry page, query string ignored); LATAM is everything no other campaign claims, untagged
  // visits included. sources = the names lib/latamScope.js and lib/connectors.js give each paid platform's rows of
  // that campaign, so its spend never adds to LATAM. Lovable (from-lovable…, go.think4ever.com/lovable) launches on
  // 2026-12-10 on the same ad accounts as Rocket. Anything.com (from-anything…, go.think4ever.com/anything, added
  // 2026-12-08) is the campaign that brings anything.com users over to Think4Ever, built like Lovable: same ad accounts,
  // start assumed the same day. It also takes from-createanything and /createanything (Anything's former name).
  // Reddit Ads (reddit_ads) added 2026-12-08 with from-rocket-reddit.
  // Lovable also takes the Production-Readiness Report (campaign 2, for Lovable and Emergent builders, added 2026-12-09):
  // Research's landing go.think4ever.com/ready and its checklist /ready/checklist, with every link tagged ready-lovable,
  // ready-emergent, ready-rocket, ready-checklist or ready-report (exact, - or _) from any source and medium (reddit /
  // post, email / organizer, x / reply…). It launches with Anything.com on 2026-12-10, with no paid media. from-lovable
  // and /lovable stay for the links Special Services set up in HubSpot. utmLabel = how the tabs name a campaign's UTM
  // rule when it is more than its prefix (prefix stays the name of its LinkedIn boosts: from-lovable-boost · …).
  // The global launch (2026-12-11, launch checklist 7.1): a launch_ campaign of a market outside LATAM is its own campaign,
  // so its sign-ups, projects and spend no longer read as LATAM, and the /start pages outside LATAM are its landing. Paid
  // campaigns follow the LATAM names, launch_<network>_<code>_202612 (launch_search_de_202612, launch_meta_co_202612). Every
  // name of the launch is in public/js/launch.js and fits the 29 characters lib/connectors.js accountUtmKey keeps.
  // Region rule since 2026-12-11, 5:00 p.m. (the rule of Special Services' HubSpot lists proposal for the /start group): the
  // region comes first from the country or group code in utm_campaign. "ar" is Argentina (LATAM) and Arabic is "arabic";
  // "es" as a country is Spain and "pt" is Portugal (both Global); "br" is Brazil (LATAM). A code that joins a language
  // and a country (esar = Spanish for Argentina, eses = Spain, ptbr = Brazil) goes by its country, so
  // launch_global_esar_202612 (the Argentina page, /start/es-ar) is LATAM. Any LATAM code wins: launch_global_esar is LATAM
  // although it says global. A 2-letter code outside LATAM (us, de, fr, jp, in, eg, gb…) and glb (the global group) are
  // Global. A launch_ campaign with no code (launch_welcome_202612, the welcome email, which reaches sign-ups of every
  // country) follows its page when the page decides (visitKey: /fr/start is Global, /es/start LATAM), and is Global when
  // no page decides or none is known (ad spend, accounts by first-touch campaign). Since 2026-12-11, 5:10 p.m.
  // The /start pages also send a name of their own when the visit brings no UTM (landing-{region}-v1-{language}:
  // landing-global-v1-en, landing-latam-v1-es, landing-es-v1-es, landing-br-v1-pt, landing-it-v1-it), read the same way
  // by its region; landing-v1-es (the old /latam page) carries none.
  const LATAM_MARKETS = new Set(('latam latinoamerica mx mexico co colombia ar argentina pe peru cl chile ec ecuador uy uruguay py paraguay bo bolivia '
    + 've venezuela br brasil brazil do dominicana cr costarica pa panama gt guatemala hn honduras sv elsalvador ni nicaragua cu cuba pr puertorico '
    + 'otros andina andino pacifico rioplata caribe centroamerica 419').split(' '));
  const GLOBAL_WORDS = new Set('global glb spain espana portugal french german italian arabic japanese english india'.split(' '));
  // Short words of a name that are a network, not a country (ig, fb…).
  const NOT_CODES = new Set('ig fb yt tt li tw rd gg'.split(' '));
  const words = (campaign) => norm(campaign).split(/[^a-z0-9]+/).filter(Boolean);
  function codeRegion(x) {
    if (LATAM_MARKETS.has(x)) return 'latam';
    if (GLOBAL_WORDS.has(x)) return 'global';
    const pair = /^(es|pt|en)([a-z]{2})$/.exec(x);
    if (pair) return LATAM_MARKETS.has(pair[2]) ? 'latam' : 'global';
    return /^[a-z]{2}$/.test(x) && !NOT_CODES.has(x) ? 'global' : '';
  }
  // On a landing- name the code is the page's language (2026-12-12, 1:55 p.m.: the redesigned /start pages send
  // landing-sv-v1-sv, landing-ar-v1-ar, landing-ja-v1-ja… with no UTM). Swedish (sv) and Arabic (ar) share their code
  // with El Salvador and Argentina, so on a landing- name they read as Global; as a launch_ code they stay LATAM.
  const LANDING_LANGUAGES = new Set(['sv', 'ar']);
  // 'latam', 'global' or '' (no launch_ or landing- name, or no code in it).
  function campaignRegion(campaign) {
    const w = words(campaign);
    const landing = w[0] === 'landing' && w[1] && !/^v\d+$/.test(w[1]);
    const codes = w[0] === 'launch' ? w.slice(1) : landing ? [w[1]] : [];
    const found = codes.map((x) => (landing && LANDING_LANGUAGES.has(x) ? 'global' : codeRegion(x)));
    return found.includes('latam') ? 'latam' : found.includes('global') ? 'global' : '';
  }
  function isGlobalLaunch(campaign) { return !isCommunityCampaign(campaign) && (campaignRegion(campaign) === 'global' || isCodelessLaunch(campaign)); }
  function isCodelessLaunch(campaign) { return words(campaign)[0] === 'launch' && !isCommunityCampaign(campaign) && !campaignRegion(campaign); }
  // Communities (2026-12-22, asked in the call with Direction): the posts and replies the team writes in communities and
  // groups are a campaign of their own, whatever country they name, instead of counting in Global launch or LATAM. New links
  // carry it in utm_campaign: launch_community_<country or group>_<yyyymm>. The links published before (since 2026-12-15)
  // carry a launch_ campaign, so communityCampaign() tells them by utm_medium community or a utm_content that starts with
  // reply_ or comment_, and names them "community · <campaign>", which this rule reads. A community link of another
  // campaign (from-lovable, from-rocket, developer_network…) stays in that campaign.
  // To add links that follow neither form, add their utm_campaign here.
  const COMMUNITY_CAMPAIGN = /^(launch[-_]community([-_]|$)|community · )/;
  function isCommunityCampaign(campaign) { return COMMUNITY_CAMPAIGN.test(norm(campaign)); }
  function communityCampaign({ medium, campaign, content } = {}) {
    if (words(campaign)[0] !== 'launch' || isCommunityCampaign(campaign)) return campaign;
    return norm(medium) === 'community' || /^(reply|comment)[-_]/.test(norm(content)) ? `community · ${campaign}` : campaign;
  }
  // The stored rows with community visits under their own campaign name. Read-time only, like lib/latamScope.js: nothing
  // stored changes. Rows that keep the campaign alone (no medium and no content) cannot be told apart and stay as they are.
  function separateCommunities({ metrics = [], snapshots = [], ...rest } = {}) {
    const utmMetric = (r) => {
      if (!r || r.dim !== 'utm') return r;
      const old = String(r.dim_value || ''), dim_value = joined(old);
      return dim_value === old ? r : { ...r, dim_value };
    };
    const joined = (v) => {
      const p = v.split('|'), name = communityCampaign({ medium: p[1], campaign: p[2], content: p[3] });
      return name === p[2] ? v : [p[0], p[1], name, ...p.slice(3)].join('|');
    };
    const row = (r) => {
      // The customer path rows keep the four UTMs in one field.
      if (r && typeof r.utm === 'string') { const utm = joined(r.utm); return utm === r.utm ? r : { ...r, utm }; }
      if (!r || typeof r !== 'object' || !r.campaign || !('medium' in r || 'content' in r)) return r;
      const name = communityCampaign(r);
      return name === r.campaign ? r : { ...r, campaign: name };
    };
    return { ...rest, metrics: metrics.map(utmMetric), snapshots: snapshots.map((s) => (s && Array.isArray(s.rows) ? { ...s, rows: s.rows.map(row) } : s)) };
  }
  // The /start pages (HubSpot's language group since 2026-12-11: /start in English, /{language}[-{region}]/start, and
  // /{language}/think4ever, the slug Portuguese and Arabic had for a while; before that /start/{language}). With no UTM
  // and no code, the page decides: Spanish for Latin America and Portuguese for Brazil are LATAM's pages (/es/start,
  // /es/think4ever, /pt-br/start, /pt-br/think4ever; /start/es, /start/pt-br and /start/es-ar before), as is any page whose
  // region is a LATAM country (es-ar, es-mx, es-419…). /start and every other language are Global (/es-es/start,
  // /pt-pt/start, /fr/start, /ar/start, /zh-cn/start…).
  const LANG_TAG = '[a-z]{2}(?:-[a-z0-9]{2,4})?';
  const START_PAGES = new RegExp(`^/(?:start(?:/(${LANG_TAG}))?|(${LANG_TAG})/(?:start|think4ever))/?$`, 'i');
  function startPageRegion(path) {
    const m = START_PAGES.exec(path);
    if (!m) return '';
    const [lang, region] = String(m[1] || m[2] || '').toLowerCase().split('-');
    if (!lang) return 'global';
    if (region) return LATAM_MARKETS.has(region) ? 'latam' : 'global';
    return lang === 'es' ? 'latam' : 'global';
  }
  // The landing language a global campaign names, or '' (launch_meta_de_202612 is de, launch_meta_glb_202612 is en).
  const LAUNCH_LANGUAGES = ['en', 'es', 'pt', 'fr', 'de', 'ar', 'ja'], LANGUAGE_TAGS = { jp: 'ja', in: 'en', glb: 'en', arabic: 'ar' };
  function campaignLanguage(campaign) {
    if (!isGlobalLaunch(campaign)) return '';
    return words(campaign).slice(1).map((x) => LANGUAGE_TAGS[x] || (/^(es|pt|en)[a-z]{2}$/.test(x) ? x.slice(0, 2) : x)).find((x) => LAUNCH_LANGUAGES.includes(x)) || '';
  }
  const CAMPAIGNS = [
    { key: 'latam', name: 'LATAM', icon: 'earth-americas', start: '2026-10-01' },
    { key: 'rocket', name: 'Rocket', product: 'Rocket.new', icon: 'rocket', start: '2026-12-03', prefix: 'from-rocket', utm: ROCKET_CAMPAIGN, landing: /^\/(es\/)?rocket(\/es)?\/?$/i, landingLabel: '/rocket and /rocket/es',
      sources: { google_ads: 'google_ads_rocket', meta: 'meta_rocket', linkedin_ads: 'linkedin_ads_rocket', reddit_ads: 'reddit_ads_rocket' },
      // Pieces set up before they get traffic (2026-12-08, the Reddit ads the team sent): Results by piece lists them at 0
      // until a visit or an account carries their UTMs.
      pieces: [
        { content: 'image-en-continue', campaign: 'from-rocket-reddit', source: 'reddit', medium: 'paid_social' },
        { content: 'image-en-switch', campaign: 'from-rocket-reddit', source: 'reddit', medium: 'paid_social' },
      ] },
    // 2026-12-15: the Lovable Google Search campaigns are from-lovable-search-en, -es and -pt. Its landing also takes the /es and
    // /pt pages of /ready and /ready/checklist (/ready/es, /ready/pt, /ready/checklist/es, /ready/checklist/pt), which were
    // counting as LATAM. from-emergent… counted here from 2026-12-15 to 2026-12-16, when Emergent got its own campaign below.
    { key: 'lovable', name: 'Lovable', product: 'Lovable', icon: 'heart', start: '2026-12-10', prefix: 'from-lovable', utmLabel: 'ready- or from-lovable',
      utm: /^(from[-_]lovable([-_]|$)|ready[-_](lovable|emergent|rocket|checklist|report)$)/,
      landing: /^\/(es\/)?(ready(\/checklist)?(\/(es|pt))?|lovable(\/es)?)\/?$/i, landingLabel: '/ready, /ready/checklist (with their /es and /pt pages) and /lovable',
      sources: { google_ads: 'google_ads_lovable', meta: 'meta_lovable', linkedin_ads: 'linkedin_ads_lovable', reddit_ads: 'reddit_ads_lovable' },
      // The links of the launch on Thursday, Dec 17 (company network links and Google Search, sent 2026-12-16): listed at 0
      // until a visit or an account carries them. The Google pieces are the utm_content of each ad's final URL as Google Ads
      // has it (read 2026-12-16), not the rsa-en-<group> pattern of the sheet.
      pieces: [
        { content: 'li-company-1217', campaign: 'from-lovable', source: 'linkedin', medium: 'social' },
        { content: 'x-company-1217', campaign: 'from-lovable', source: 'x', medium: 'social' },
        { content: 'ig-company-1217', campaign: 'from-lovable', source: 'instagram', medium: 'social' },
        { content: 'fb-company-1217', campaign: 'from-lovable', source: 'facebook', medium: 'social' },
        { content: 'rsa-en-lov-host-alt', campaign: 'from-lovable-search-en', source: 'google', medium: 'cpc' },
        { content: 'rsa-en-lov-host-exit', campaign: 'from-lovable-search-en', source: 'google', medium: 'cpc' },
        { content: 'rsa-en-lov-host-hire', campaign: 'from-lovable-search-en', source: 'google', medium: 'cpc' },
        { content: 'rsa-en-lov-host-prod', campaign: 'from-lovable-search-en', source: 'google', medium: 'cpc' },
        { content: 'rsa-en-lov-host-sec', campaign: 'from-lovable-search-en', source: 'google', medium: 'cpc' },
        { content: 'rsa-en-lov-host-credits', campaign: 'from-lovable-search-pricing', source: 'google', medium: 'cpc' },
        { content: 'rsa-en-lov-host-price', campaign: 'from-lovable-search-pricing', source: 'google', medium: 'cpc' },
        { content: 'rsa-es-lov-alt-main', campaign: 'from-lovable-search-es', source: 'google', medium: 'cpc' },
        { content: 'rsa-es-lov-exit-main', campaign: 'from-lovable-search-es', source: 'google', medium: 'cpc' },
        { content: 'rsa-es-lov-host-alt', campaign: 'from-lovable-search-es', source: 'google', medium: 'cpc' },
        { content: 'rsa-es-lov-host-exit', campaign: 'from-lovable-search-es', source: 'google', medium: 'cpc' },
        { content: 'rsa-es-lov-host-price', campaign: 'from-lovable-search-es', source: 'google', medium: 'cpc' },
        { content: 'rsa-es-lov-price-main', campaign: 'from-lovable-search-es', source: 'google', medium: 'cpc' },
        { content: 'rsa-pt-lov-alt-main', campaign: 'from-lovable-search-pt', source: 'google', medium: 'cpc' },
        { content: 'rsa-pt-lov-exit-main', campaign: 'from-lovable-search-pt', source: 'google', medium: 'cpc' },
        { content: 'rsa-pt-lov-host-alt', campaign: 'from-lovable-search-pt', source: 'google', medium: 'cpc' },
        { content: 'rsa-pt-lov-host-exit', campaign: 'from-lovable-search-pt', source: 'google', medium: 'cpc' },
        { content: 'rsa-pt-lov-host-price', campaign: 'from-lovable-search-pt', source: 'google', medium: 'cpc' },
        { content: 'rsa-pt-lov-price-main', campaign: 'from-lovable-search-pt', source: 'google', medium: 'cpc' },
      ] },
    // Emergent (2026-12-16, launch Thursday, Dec 17): Emergent builders moving to Think4Ever, on the same ad accounts, told apart
    // by utm_campaign from-emergent… (ready-emergent, the readiness report, stays in Lovable). Its links land on
    // /ready?from=emergent: GA4 reads the entry page without its query string, so /ready is shared with Lovable and the
    // visit's campaign decides (landingKey); a /ready visit with no Emergent campaign stays Lovable.
    { key: 'emergent', name: 'Emergent', product: 'Emergent', icon: 'bolt', start: '2026-12-17', prefix: 'from-emergent',
      utm: /^from[-_]emergent([-_]|$)/,
      landing: /^\/(es\/)?(ready(\/(es|pt))?|emergent(\/es)?)\/?$/i, landingLabel: '/ready?from=emergent (also /ready/es and /ready/pt) and /emergent',
      sources: { google_ads: 'google_ads_emergent', meta: 'meta_emergent', linkedin_ads: 'linkedin_ads_emergent', reddit_ads: 'reddit_ads_emergent' },
      pieces: [
        { content: 'li-company-1217', campaign: 'from-emergent', source: 'linkedin', medium: 'social' },
        { content: 'x-company-1217', campaign: 'from-emergent', source: 'x', medium: 'social' },
        { content: 'ig-company-1217', campaign: 'from-emergent', source: 'instagram', medium: 'social' },
        { content: 'fb-company-1217', campaign: 'from-emergent', source: 'facebook', medium: 'social' },
        { content: 'rsa-en-emg-alt-free', campaign: 'from-emergent-search-en', source: 'google', medium: 'cpc' },
        { content: 'rsa-en-emg-exit-paid', campaign: 'from-emergent-search-en', source: 'google', medium: 'cpc' },
        { content: 'rsa-en-emg-price-free', campaign: 'from-emergent-search-en', source: 'google', medium: 'cpc' },
        { content: 'rsa-es-emg-alt-free', campaign: 'from-emergent-search-es', source: 'google', medium: 'cpc' },
        { content: 'rsa-es-emg-price-free', campaign: 'from-emergent-search-es', source: 'google', medium: 'cpc' },
        { content: 'rsa-pt-emg-alt-free', campaign: 'from-emergent-search-pt', source: 'google', medium: 'cpc' },
        { content: 'rsa-pt-emg-price-free', campaign: 'from-emergent-search-pt', source: 'google', medium: 'cpc' },
      ] },
    { key: 'anything', name: 'Anything.com', product: 'Anything (anything.com)', icon: 'right-left', start: '2026-12-10', prefix: 'from-anything',
      utm: /^from[-_](create[-_]?)?anything([-_]|$)/, landing: /^\/(es\/)?(create-?)?anything(\/es)?\/?$/i, landingLabel: '/anything and /anything/es',
      sources: { google_ads: 'google_ads_anything', meta: 'meta_anything', linkedin_ads: 'linkedin_ads_anything', reddit_ads: 'reddit_ads_anything' } },
    { key: 'global', name: 'Global launch', product: 'Think4Ever global launch', icon: 'globe', start: '2026-12-11', prefix: 'launch_global', utmLabel: 'launch_ outside LATAM',
      utm: { test: isGlobalLaunch }, landing: START_PAGES, landingLabel: '/start and /{language}/start outside LATAM (/fr/start, /es-es/start…)', sharedLanding: true,
      sources: { google_ads: 'google_ads_global', meta: 'meta_global', linkedin_ads: 'linkedin_ads_global', reddit_ads: 'reddit_ads_global' } },
    // Communities: no paid media (sources empty) and no landing of its own; any campaign landing one of its links opens is its landing.
    { key: 'communities', name: 'Communities', product: 'Posts and replies in communities', icon: 'comments', start: '2026-12-15', prefix: 'launch_community', utmLabel: 'launch_community or community',
      utm: { test: isCommunityCampaign }, landing: /(?!)/, landingLabel: 'landings opened from a community link', sources: {} },
  ];
  const OWNED = CAMPAIGNS.filter((c) => c.utm);
  // group: 'program' = the official links of the Developer Network (Early Builders) program, 'general' = everything
  // else, 'test' = left out.
  const CHANNELS = [
    { key: 'referral', label: 'Referrals · Developer Network', rule: 'equipo / referral / developer-network, and HubSpot emails (hs_email, hs_automation, hubspot / email)', group: 'program' },
    { key: 'gmail', label: 'Gmail ads · Google Ads', rule: 'google / cpc / early_builders_co_202611 · piece gmail_promo_01', group: 'program', platform: 'Google Ads' },
    { key: 'linkedin', label: 'LinkedIn paid', rule: 'linkedin / paid_social / early_builders_co_202611', group: 'program', platform: 'LinkedIn Ads' },
    { key: 'influencer', label: 'Influencers · builder links', rule: 'linkedin, instagram… / influencer / early_builders_co_202611 (each builder shares their own link)', group: 'program' },
    { key: 'meta', label: 'Meta Ads · Instagram and Facebook', rule: 'instagram or facebook / paid_social (paid-social, paid, cpc) / any campaign', group: 'general', platform: 'Meta Ads' },
    { key: 'rocket', label: 'Rocket · from-rocket', rule: 'any source / medium with a campaign starting from-rocket (from-rocket, from-rocket-search-en, from-rocket-search-es, from_rocket…) · Rocket.new users: Google Search ads, Reddit ads (from-rocket-reddit), the /rocket landing, G2', group: 'general', platform: 'Google Ads' },
    { key: 'lovable', label: 'Lovable · ready- and from-lovable', rule: 'any source / medium with campaign ready-lovable, ready-emergent, ready-rocket, ready-checklist or ready-report (the Production-Readiness Report for Lovable and Emergent builders, the /ready landing, no paid media), or a campaign starting from-lovable (from-lovable, from-lovable-search-en, from_lovable…, the /lovable landing)', group: 'general' },
    { key: 'anything', label: 'Anything.com · from-anything', rule: 'any source / medium with a campaign starting from-anything (from-anything, from-anything-search-en, from_anything, from-createanything…) · anything.com users moving to Think4Ever: ads and the /anything landing', group: 'general' },
    { key: 'global', label: 'Global launch · launch_ outside LATAM', rule: 'any source / medium with a launch_ campaign whose country or group code is outside LATAM, or with no code when the page does not make it LATAM (launch_meta_glb_202612, launch_search_arabic_202612, launch_meta_spain_202612…; ar is Argentina and stays LATAM) · the global launch: ads outside LATAM and the /start pages outside LATAM', group: 'general' },
    { key: 'emergent', label: 'Emergent · from-emergent', rule: 'any source / medium with a campaign starting from-emergent (from-emergent, from-emergent-search-en, from_emergent…) · Emergent builders moving to Think4Ever: company posts and Google Search, landing /ready?from=emergent', group: 'general' },
    { key: 'communities', label: 'Communities · posts and replies', rule: 'a launch_community campaign, or a launch_ campaign with medium community or a piece starting reply_ or comment_ · posts and replies in communities and groups, any country', group: 'general' },
    { key: 'other', label: 'Other UTM', rule: 'a UTM that matches none of the program links, Meta Ads, Rocket, Lovable, Emergent, Anything.com, the global launch or Communities', group: 'general' },
    { key: 'none', label: 'No UTM', rule: 'no utm_source, utm_medium or utm_campaign', group: 'general' },
    { key: 'test', label: 'Tests', rule: 'utm_medium qa, test or prueba; source or campaign starting qa-, test- or prueba- (or _); known probes (posthog_prodcheck…)', group: 'test' },
  ];
  const EMPTY = new Set(['', '(not set)', '(none)', 'null', 'undefined']);
  const norm = (v) => { const s = String(v == null ? '' : v).trim().toLowerCase(); return EMPTY.has(s) ? '' : s; };

  // THE test rule (agreed 2026-11-18), the one place every tab and the PostHog connector read: explicit markers
  // only, so a real campaign or an A/B piece that happens to contain "test" is never dropped.
  //   utm_medium exactly qa, test or prueba;
  //   utm_source or utm_campaign starting qa, test or prueba followed by - or _ (qa-sync-1106, qa_dn);
  //   known probes: utm_source or utm_campaign starting posthog_prodcheck (also posthog-prodcheck, posthogprodcheck).
  // utm_content never decides. The qa_probe event property is applied separately in the PostHog queries.
  // The Early Builders dashboard (project 290) adopts the same rule.
  const TEST_MEDIUMS = ['qa', 'test', 'prueba'];
  const TEST_PREFIX = '^(qa|test|prueba)[-_]';
  const TEST_PROBE = '^posthog[-_]?prodcheck';
  const PREFIX_RE = new RegExp(TEST_PREFIX), PROBE_RE = new RegExp(TEST_PROBE);
  function isTest({ source, medium, campaign } = {}) {
    const s = norm(source), m = norm(medium), c = norm(campaign);
    return TEST_MEDIUMS.includes(m) || [s, c].some((v) => PREFIX_RE.test(v) || PROBE_RE.test(v));
  }
  // A test piece: utm_content starting qa, test or prueba followed by - or _, or a known probe (prueba-claude-1203,
  // qa_utm_check_20261202). Read only by the Results by piece tables (decided 2026-12-04); isTest() above still ignores
  // utm_content, so those visits keep their channel in every other table.
  function isTestPiece(content) { const v = norm(content); return PREFIX_RE.test(v) || PROBE_RE.test(v); }
  // The same rule as a HogQL condition over three SQL expressions (lower-cased here; '(not set)' never matches).
  function testSql(source, medium, campaign) {
    const low = (x) => `lower(toString(${x}))`;
    return `(${low(medium)} IN (${TEST_MEDIUMS.map((v) => `'${v}'`).join(', ')})`
      + [source, campaign].map((x) => ` OR match(${low(x)}, '${TEST_PREFIX}') OR match(${low(x)}, '${TEST_PROBE}')`).join('') + ')';
  }

  // Rocket.new campaigns run worldwide, outside the LATAM program (also used by lib/latamScope.js on the server).
  function isRocketCampaign(campaign) { return ROCKET_CAMPAIGN.test(norm(campaign)); }
  const pathOf = (page) => String(page == null ? '' : page).trim().split('?')[0];
  // The Rocket.new landing, go.think4ever.com/rocket and /rocket/es, also /es/rocket (HubSpot's language prefix, 2026-12-11;
  // GA4 entry page, query string ignored). Its sessions are the Rocket tab's landing and stay out of the LATAM landing in
  // Overview's funnel (decided 2026-12-03).
  function isRocketLanding(page) { return CAMPAIGNS.find((c) => c.key === 'rocket').landing.test(pathOf(page)); }
  // A Spanish page by its path: the /es version of a landing (/rocket/es) or a page under HubSpot's /es/ prefix (/es/rocket,
  // /es/start, /es/developer-network-co). The landing cards' "/es" count reads it.
  function isEsPage(page) { return /^\/es\/|\/es\/?$/i.test(pathOf(page)); }
  // The campaign a UTM campaign belongs to ('rocket', 'lovable'…), or 'latam' when no other campaign claims it.
  function campaignKey(campaign) { const c = norm(campaign); const hit = c && OWNED.find((x) => x.utm.test(c)); return hit ? hit.key : 'latam'; }
  // The campaign whose landing a GA4 entry page is, or 'latam'. The /start pages are shared with LATAM (sharedLanding): the
  // region code of the visit's campaign decides first (launch_meta_co_202612 on /fr/start is LATAM, launch_meta_spain_202612
  // on /es/start is Global), and with no UTM or no code the page decides (startPageRegion: /es/start and the Brazil page
  // are LATAM, /start and the other languages Global). Any other landing belongs to its campaign, whatever brings the visit.
  function landingKey(page, campaign) {
    // A community link has no landing of its own: the visit is Communities' on any landing of go.think4ever.com it opens.
    // Other pages (the blog, the site) are nobody's landing, so the campaigns add up to the funnel of all of them.
    if (isCommunityCampaign(campaign)) return pageKey(page) ? 'communities' : 'latam';
    const p = pathOf(page), hits = OWNED.filter((x) => x.landing.test(p));
    if (!hits.length) return 'latam';
    // A page two campaigns share (/ready: Lovable and Emergent) belongs to the visit's campaign when it is one of them,
    // otherwise to the first (Lovable).
    const byUtm = hits.length > 1 ? campaignKey(campaign) : '';
    const hit = hits.find((x) => x.key === byUtm) || hits[0];
    if (!hit.sharedLanding) return hit.key;
    return (campaignRegion(campaign) || startPageRegion(p)) === 'global' ? hit.key : 'latam';
  }
  const campaign = (key) => CAMPAIGNS.find((c) => c.key === key) || null;
  // isCampaign('latam', c) = no other campaign claims c (untagged included); isCampaign('rocket', c) = a from-rocket campaign.
  // What a page says by itself: the campaign of a product landing (/rocket, /es/anything…), 'latam' or 'global' for a
  // /start page (startPageRegion), 'latam' for /latam, /latam-br and the Developer Network page, or '' for any other page.
  function pageKey(page) {
    const p = pathOf(page), hit = OWNED.find((x) => !x.sharedLanding && x.landing.test(p));
    if (hit) return hit.key;
    return startPageRegion(p) || (/^\/(es\/)?(latam(-br)?|developer-network(-co)?)\/?$/i.test(p) ? 'latam' : '');
  }
  // The campaign a visit counts in when its campaign and its entry page are both known. A launch_ campaign with no region
  // code follows the page (pageKey), and is Global when the page decides nothing; any other campaign keeps campaignKey,
  // and a LATAM one landingKey, so product campaigns (from-rocket, from-anything, from-lovable, ready-, developer-network)
  // count as before.
  function visitKey(campaign, page) {
    if (isCodelessLaunch(campaign)) return pageKey(page) || 'global';
    const byUtm = campaignKey(campaign);
    return byUtm !== 'latam' ? byUtm : landingKey(page, campaign);
  }
  function isCampaign(key, c) { return campaignKey(c) === key; }
  function isCampaignLanding(key, page, campaign) { return landingKey(page, campaign) === key; }
  // Any campaign other than LATAM (Rocket, Lovable…): what the LATAM views leave out.
  function isOtherCampaign(c) { return campaignKey(c) !== 'latam'; }
  function isOtherLanding(page, campaign) { return landingKey(page, campaign) !== 'latam'; }
  function classify({ source, medium, campaign, content } = {}) {
    const s = norm(source), m = norm(medium), c = norm(communityCampaign({ medium, campaign, content }));
    if (!s && !m && !c) return 'none';
    if (isTest({ source, medium, campaign })) return 'test';
    const hit = LINKS.find((l) => l.source === s && l.medium === m && l.campaign === c);
    if (hit) return hit.key;
    if (isRocketCampaign(c)) return 'rocket';
    // Every other campaign with its own section (Lovable, Anything.com…) is its own channel.
    const own = campaignKey(c);
    if (own !== 'latam' && byKey[own]) return own;
    if (m === 'email' && DN_EMAIL_SOURCES.has(s)) return 'referral';
    if (m === 'influencer' && c === PROGRAM_CAMPAIGN) return 'influencer';
    if (META_SOURCES.has(s) && META_MEDIUMS.has(m)) return 'meta';
    return 'other';
  }
  // A HubSpot form row: its first-touch UTMs when it has any, otherwise the UTMs of the submission.
  function formUtm(e = {}) {
    const first = { source: e.first_utm_source, medium: e.first_utm_medium, campaign: e.first_utm_campaign, content: e.first_utm_content };
    return norm(first.source) || norm(first.medium) || norm(first.campaign)
      ? first : { source: e.utm_source, medium: e.utm_medium, campaign: e.utm_campaign, content: e.utm_content };
  }
  const byKey = Object.fromEntries(CHANNELS.map((c) => [c.key, c]));
  const api = { CHANNELS, CAMPAIGNS, isCommunityCampaign, communityCampaign, separateCommunities, campaign, campaignKey, landingKey, isCampaign, isCampaignLanding, isOtherCampaign, isOtherLanding, isGlobalLaunch, isCodelessLaunch, campaignRegion, startPageRegion, pageKey, visitKey, campaignLanguage, LAUNCH_LANGUAGES, isEsPage, classify, isRocketCampaign, isRocketLanding, isTest, isTestPiece, testSql, TEST_RULE: { mediums: TEST_MEDIUMS, prefix: TEST_PREFIX, probe: TEST_PROBE }, formUtm, isMetaPaid: ({ source, medium } = {}) => META_SOURCES.has(norm(source)) && META_MEDIUMS.has(norm(medium)), label: (k) => (byKey[k] ? byKey[k].label : k), group: (k) => (byKey[k] ? byKey[k].group : 'general') };
  if (typeof module === 'object' && module.exports) module.exports = api;
  else if (root && root.App) root.App.channels = api;
})(typeof window !== 'undefined' ? window : this);
