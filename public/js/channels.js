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
  const META_SOURCES = new Set(['instagram', 'facebook', 'ig', 'fb', 'meta', 'an', 'audience_network', 'audience-network', 'msg', 'messenger', 'th', 'threads', '{{site_source_name}}']);
  const META_MEDIUMS = new Set(['paid_social', 'paid-social', 'paid', 'cpc', 'ppc']);
// Every Rocket campaign (one per language or network): from-rocket, from-rocket-search-en, from_rocket_search_es…
const ROCKET_CAMPAIGN = /^from[-_]rocket([-_]|$)/;
  // The global launch (2026-12-14, Global view, rows 7.1 and 7.2 of the global launch checklist, 2026-12-11): every launch_
  // campaign outside LATAM, so its people and spend never count as LATAM. The region comes from the code after the network
  // in utm_campaign (rule of 2026-12-11, with the names of the HubSpot lists proposal): glb = the global group, a word
  // for a language or country outside LATAM (spain, french, german, italian, arabic, japanese, english) or a two-letter
  // code outside LATAM (us, de, eg, jp, in, fr, pt = Portugal, es = Spain or the Spanish-language search). ar is
  // Argentina, so LATAM; Arabic is arabic. Global names: launch_global_{language}_202612 (the /start landing defaults),
  // launch_{organic,reddit,linkedin,meta,search}_glb_202612, launch_meta_{spain,pt,french,german,arabic,jp…}_202612 and
  // launch_search_{in,es,fr,de,pt,jp,arabic}_202612 (launch_search_glb and _arabic replace _en and _ar, which never ran;
  // _en, _esar, _eses and _ptbr of the first plan still read as global).
  // LATAM keeps its own launch_ names: launch_meta_{co,mx,br,rioplata,pacifico,otros,latam}_202612, launch_meta_{LATAM
  // code}, launch_search_{co,mx,ar}, launch_gmail_co / _mx, launch_linkedin_latam, launch_organic_latam / _br and the older
  // launch_latam_ and launch_co_ campaigns. launch_welcome_202612 (the welcome email, sent after sign-up) stays LATAM's
  // default like any other campaign nobody claims, and so does any launch_ code this rule does not name as global.
  const LATAM_CODES = 'latam|co|mx|br|rioplata|pacifico|otros|ar|bo|cl|cr|cu|do|ec|gt|hn|ni|pa|pe|pr|py|sv|uy|ve';
  const GLOBAL_WORDS = 'spain|french|german|italian|arabic|japanese|english';
  const NETWORKS = 'meta|google|search|reddit|linkedin|tiktok|x';
  const GLOBAL_LAUNCH = new RegExp('^launch[-_](?:'
    + '(?:global|glb|[a-z]+[-_]glb|search[-_](?:es[-_]?(?:ar|es)|pt[-_]?br))(?:[-_]|$)'
    + `|(?:${NETWORKS})[-_](?:${GLOBAL_WORDS})(?:[-_]|$)`
    + `|(?:${NETWORKS})[-_](?!(?:${LATAM_CODES})(?:[-_]|$))[a-z]{2}(?:[-_]|$))`);
  // The /start landing of the global launch in both of HubSpot's URL shapes: /start and /start/{language} until the
  // morning of 2026-12-11 (GA4 rows of those days keep it), and the language group /{language}[-{region}]/start since
  // then (the 16 pages of 2026-12-11, 2:30 p.m.: /start in English, /es/start, /es-es/start, /pt-br/start, /fr/start,
  // /de/start, /it/start, /nl-nl/start, /sv/start, /ru/start, /zh-cn/start, /ja/start, /ko/start, /ar/start, /el/start,
  // /hr/start), plus /{language}[-{region}]/think4ever, the slug HubSpot gave some languages before /start (Portuguese
  // /pt-br/think4ever, Arabic /ar/think4ever). Only /start and that slug: /es/developer-network-co and every other page
  // under /es/ stay out.
  const LANG = '[a-z]{2}(?:-[a-z0-9]{2,4})?';
  const START_PAGES = new RegExp(`^/(?:start(?:/${LANG})?|${LANG}/(?:start|think4ever))/?$`, 'i');
  // The /start pages shared with LATAM: Spanish for Latin America (/es/start, before /start/es) and Portuguese for Brazil
  // (/pt-br/start or /pt-br/think4ever, before /start/pt-br), each also under the think4ever slug. LATAM's paid traffic
  // lands there with LATAM campaigns.
  const SHARED_START = /^\/(?:start\/(?:es|pt-br)|(?:es|pt-br)\/(?:start|think4ever))\/?$/i;
  // A LATAM launch_ campaign (the LATAM paid traffic): what keeps a visit LATAM on any /start page (landingKey below).
  const LAUNCH = /^launch[-_]/;
  const pathOf = (page) => String(page == null ? '' : page).trim().split('?')[0];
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
  // Global launch (2026-12-11): the launch_ campaigns outside LATAM (GLOBAL_LAUNCH above) and the /start landings
  // (START_PAGES above: go.think4ever.com/start and /{language}/start, before 2026-12-11 /start/{language}). The Spanish
  // and Portuguese ones are shared (SHARED_START, sharedLanding): LATAM paid traffic lands on /es/start and the Brazil page
  // with its own campaigns, so a visit there with a LATAM campaign stays LATAM and only visits with a global campaign or
  // no UTM are the global landing. The other languages are the global landing, except a visit with a LATAM launch_
  // campaign, which is LATAM's paid traffic wherever it lands (landingKey below).
  // The campaign landings also take the Spanish page under HubSpot's language prefix (/es/rocket, /es/lovable,
  // /es/anything…), as HubSpot moved /developer-network-co to /es/developer-network-co on 2026-12-11.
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
    { key: 'lovable', name: 'Lovable', product: 'Lovable', icon: 'heart', start: '2026-12-10', prefix: 'from-lovable', utmLabel: 'ready- or from-lovable',
      utm: /^(from[-_]lovable([-_]|$)|ready[-_](lovable|emergent|rocket|checklist|report)$)/,
      landing: /^\/(es\/)?(ready(\/checklist)?|lovable(\/es)?)\/?$/i, landingLabel: '/ready, /ready/checklist and /lovable',
      sources: { google_ads: 'google_ads_lovable', meta: 'meta_lovable', linkedin_ads: 'linkedin_ads_lovable', reddit_ads: 'reddit_ads_lovable' } },
    { key: 'anything', name: 'Anything.com', product: 'Anything (anything.com)', icon: 'right-left', start: '2026-12-10', prefix: 'from-anything',
      utm: /^from[-_](create[-_]?)?anything([-_]|$)/, landing: /^\/(es\/)?(create-?)?anything(\/es)?\/?$/i, landingLabel: '/anything and /anything/es',
      sources: { google_ads: 'google_ads_anything', meta: 'meta_anything', linkedin_ads: 'linkedin_ads_anything', reddit_ads: 'reddit_ads_anything' } },
    { key: 'global', name: 'Global launch', product: 'Think4Ever worldwide', icon: 'globe', start: '2026-12-11', launch: '2026-12-14', prefix: 'launch_global', utmLabel: 'launch_ outside LATAM',
      utm: GLOBAL_LAUNCH, landing: START_PAGES, sharedLanding: SHARED_START, landingLabel: '/start, /{language}/start and /{language}/think4ever (on /es/start and Portuguese, visits without a LATAM campaign)',
      sources: { google_ads: 'google_ads_global', meta: 'meta_global', linkedin_ads: 'linkedin_ads_global', reddit_ads: 'reddit_ads_global' } },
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
    { key: 'global', label: 'Global launch · launch_ outside LATAM', rule: 'any source / medium with a launch_ campaign of the global launch, by the region code after the network: launch_global_…, launch_{network}_glb_… (the global group: organic, reddit, meta, search…), launch_search_{language}_… and launch_meta_{country or language}_… outside LATAM (us, pt, es = Spain, spain, french, german, arabic, jp…). ar is Argentina, so LATAM', group: 'general' },
    { key: 'other', label: 'Other UTM', rule: 'a UTM that matches none of the program links, Meta Ads, Rocket, Lovable, Anything.com or the global launch', group: 'general' },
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
  // The Rocket.new landing, go.think4ever.com/rocket and /rocket/es (also /es/rocket, HubSpot's language prefix; GA4 entry
  // page, query string ignored). Its sessions are the Rocket tab's landing and stay out of the LATAM landing in Overview's
  // funnel (decided 2026-12-03).
  const ROCKET_LANDING = CAMPAIGNS.find((c) => c.key === 'rocket').landing;
  function isRocketLanding(page) { return ROCKET_LANDING.test(pathOf(page)); }
  // A Spanish page by its path: the /es version of a landing (/rocket/es, before 2026-12-11 /start/es) or a page under
  // HubSpot's /es/ language prefix (/es/start, /es/developer-network-co). The landing cards' "/es" count reads it.
  function isEsPage(page) { return /^\/es\/|\/es\/?$/i.test(pathOf(page)); }
  // The campaign a UTM campaign belongs to ('rocket', 'lovable'…), or 'latam' when no other campaign claims it.
  function campaignKey(campaign) { const c = norm(campaign); const hit = c && OWNED.find((x) => x.utm.test(c)); return hit ? hit.key : 'latam'; }
  // The campaign whose landing a GA4 entry page is, or 'latam'. Pass the row's utm_campaign when it has one (GA4 sessions,
  // sign-up steps, post links). On the /start pages shared with LATAM (/es/start, the Brazil page; /start/es and
  // /start/pt-br before 2026-12-11) a visit with a LATAM campaign stays LATAM. On every other /start page (/start,
  // /fr/start, /es-es/start…) only a LATAM launch_ campaign does, since that is LATAM's paid traffic wherever it lands.
  // Without a campaign the page alone decides, so an untagged /es/start visit is the global landing.
  function landingKey(page, campaign) {
    const p = pathOf(page);
    const hit = OWNED.find((x) => x.landing.test(p));
    if (!hit) return 'latam';
    const c = norm(campaign);
    if (hit.sharedLanding && c && campaignKey(c) === 'latam' && (hit.sharedLanding.test(p) || LAUNCH.test(c))) return 'latam';
    return hit.key;
  }
  const campaign = (key) => CAMPAIGNS.find((c) => c.key === key) || null;
  // isCampaign('latam', c) = no other campaign claims c (untagged included); isCampaign('rocket', c) = a from-rocket campaign.
  function isCampaign(key, c) { return campaignKey(c) === key; }
  function isCampaignLanding(key, page, campaign) { return landingKey(page, campaign) === key; }
  // Any campaign other than LATAM (Rocket, Lovable…): what the LATAM views leave out.
  function isOtherCampaign(c) { return campaignKey(c) !== 'latam'; }
  function isOtherLanding(page, campaign) { return landingKey(page, campaign) !== 'latam'; }
  // A /start page shared with LATAM (SHARED_START: /es/start, /pt-br/think4ever or /pt-br/start, before 2026-12-11
  // /start/es and /start/pt-br): its visits belong to LATAM or to the global launch by their campaign. Page views carry no
  // campaign, so the Pages tab lists these pages under LATAM and under Global launch (2026-12-11: LATAM paid traffic moved
  // from /latam and /latam-br to these pages). /start in English and the other languages are Global launch pages only.
  function isSharedLanding(page) { const p = pathOf(page); return OWNED.some((x) => x.sharedLanding && x.landing.test(p) && x.sharedLanding.test(p)); }
  function classify({ source, medium, campaign, content } = {}) {
    const s = norm(source), m = norm(medium), c = norm(campaign);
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
  const api = { CHANNELS, CAMPAIGNS, campaign, campaignKey, landingKey, isCampaign, isCampaignLanding, isOtherCampaign, isOtherLanding, isSharedLanding, isEsPage, classify, isRocketCampaign, isRocketLanding, isTest, isTestPiece, testSql, TEST_RULE: { mediums: TEST_MEDIUMS, prefix: TEST_PREFIX, probe: TEST_PROBE }, formUtm, isMetaPaid: ({ source, medium } = {}) => META_SOURCES.has(norm(source)) && META_MEDIUMS.has(norm(medium)), label: (k) => (byKey[k] ? byKey[k].label : k), group: (k) => (byKey[k] ? byKey[k].group : 'general') };
  if (typeof module === 'object' && module.exports) module.exports = api;
  else if (root && root.App) root.App.channels = api;
})(typeof window !== 'undefined' ? window : this);
