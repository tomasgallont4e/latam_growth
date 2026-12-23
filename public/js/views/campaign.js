'use strict';
/* Campaign tabs (2026-12-08, Growth Dashboard). Every campaign (public/js/channels.js CAMPAIGNS: LATAM, Rocket since
   2026-12-03, Lovable from 2026-12-10) has the same tabs, built from the Rocket tab that ran from 2026-12-03 to
   2026-12-08. LATAM = everything Rocket, Lovable, Anything.com and Global launch do not claim, untagged visits included:
     Executive    KPIs, the 7-step funnel and the paid ads day by day
     Acquisition  every channel paid and organic, the Google Ads campaigns and ads, the LinkedIn Ads
     Conversion   the funnel and the sign-up attempts by origin
     Social       results by piece and the campaign's LinkedIn posts
     Landing      the campaign landing and its visitors by app
   Product usage, Pages and Targets are the LATAM views read for the campaign (A.S.campaign, set by router.js).
   A campaign = utm_campaign starting with its prefix (from-rocket, from-lovable; Lovable also ready-… and from-emergent…, channels.js utmLabel), wherever it comes from. Its ads run on
   the same ad accounts as Rocket: lib/latamScope.js moves their campaign rows to <platform>_<campaign> (google_ads_rocket,
   meta_lovable…), lib/connectors.js labels their GA4 paid sessions the same way, and none of it counts in LATAM.
   Accounts come from PostHog first-touch UTMs, the campaign setup from the read-only Google Ads snapshots (ads_config,
   ads_config_ads). The funnel is the Overview funnel (A.funnelKit, views/overview.js) read for the campaign only. */
(function (A) {
  const ATTRIBUTION_FROM = '2026-11-06'; // first-touch UTMs reach PostHog from this day (views/acquisition.js)
  // How the tab names the campaign's UTM rule: its prefix, or utmLabel when the rule is wider (Lovable: ready-, from-lovable or from-emergent).
  const tagOf = (c) => c.utmLabel || c.prefix;
  // The paid platforms a campaign can run on, by the base source of its rows (CAMPAIGNS sources). parent = the stored
  // source, to tell "connected, no campaign row in the dates" (zero) from "not connected" (pending). network = the
  // funnel step 2 network (A.funnelKit.CAMPAIGNS). clicks = the click that means a click to the landing (Meta all-clicks
  // also count likes and profile taps, so Meta uses link clicks, like D.paidStats does for LATAM Meta).
  const PLAT = {
    google_ads: { parent: 'google_ads', short: 'Google', network: 'Google Ads', clicks: 'ad_clicks', channel: 'google' },
    meta: { parent: 'meta', short: 'Meta', network: 'Meta', clicks: 'ad_link_clicks', channel: 'meta' },
    linkedin_ads: { parent: 'linkedin_ads', short: 'LinkedIn Ads', network: 'LinkedIn', clicks: 'ad_clicks', channel: 'linkedin_ads' },
    // Reddit Ads (Ads API v3, 2026-12-08): Reddit clicks, which on a Traffic campaign are clicks to the landing.
    reddit_ads: { parent: 'reddit_ads', short: 'Reddit Ads', network: 'Reddit', clicks: 'ad_clicks', channel: 'reddit_ads' },
    // TikTok Ads (Marketing API v1.3, 2026-12-21): TikTok's clicks are clicks to the destination.
    tiktok_ads: { parent: 'tiktok_ads', short: 'TikTok Ads', network: 'TikTok', clicks: 'ad_clicks', channel: 'tiktok_ads' },
  };
  // LATAM has no sources of its own: its rows are the platforms' own (google_ads, meta, linkedin_ads) once
  // lib/latamScope.js has moved the other campaigns out. key = the name D.sum and D.paidStats read (LinkedIn is
  // 'linkedin', which app.js D.AD_SOURCE maps to linkedin_ads for ad metrics, and its GA4 paid sessions are labelled
  // 'linkedin'); src = the stored source, for scans of the raw rows.
  const LATAM_PLATFORMS = [['google_ads', 'google_ads'], ['meta', 'meta'], ['linkedin_ads', 'linkedin']];
  const platforms = (c) => (c.sources
    ? Object.entries(c.sources).filter(([base]) => PLAT[base]).map(([base, key]) => ({ key, src: key, ...PLAT[base] }))
    : LATAM_PLATFORMS.map(([base, key]) => ({ key, src: base, ...PLAT[base] })));
  // "source|medium|campaign|content" of the PostHog by-UTM metrics (lib/connectors.js accountUtmKey) and the GA4
  // landing sign-up starts ("source|medium|campaign").
  const utmOf = (r) => { const [source = '(not set)', medium = '(not set)', campaign = '(not set)', content = '(not set)'] = String(r.dim_value || '').split('|'); return { source, medium, campaign, content }; };

  // The channels of a campaign, paid and organic, in the order of the channel table.
  const CHANNELS = [
    { key: 'google', name: 'Google Search ads', type: 'Paid', paid: true },
    { key: 'meta', name: 'Meta ads · Instagram and Facebook', type: 'Paid', paid: true },
    { key: 'linkedin_ads', name: 'LinkedIn ads', type: 'Paid', paid: true },
    { key: 'reddit_ads', name: 'Reddit ads', type: 'Paid', paid: true },
    { key: 'tiktok_ads', name: 'TikTok ads', type: 'Paid', paid: true },
    // X ads (2026-12-14): visits and accounts by UTM; spend, impressions and clicks wait on an X Ads API connector.
    { key: 'x_ads', name: 'X ads', type: 'Paid' },
    { key: 'linkedin', name: 'LinkedIn posts', type: 'Organic' },
    { key: 'meta_organic', name: 'Instagram and Facebook posts', type: 'Organic' },
    { key: 'x', name: 'X posts', type: 'Organic' },
    { key: 'reddit', name: 'Reddit posts', type: 'Organic' },
    { key: 'tiktok', name: 'TikTok posts', type: 'Organic' },
    // Added 2026-12-09 for the campaigns that live on communities and email (the readiness report under Lovable, Anything.com):
    // their dev.to, Indie Hackers, Discord and Hacker News links and their emails were all landing in Other links.
    { key: 'community', name: 'Developer communities (dev.to, Indie Hackers, Discord, Hacker News)', type: 'Organic' },
    { key: 'email', name: 'Emails (HubSpot, organizers)', type: 'Email' },
    { key: 'directory', name: 'Directories', type: 'Organic' },
    // The buttons of think4ever's own blog guides (utm_source think4ever-blog, Anything.com sheet of 2026-12-10).
    { key: 'blog', name: 'Think4ever blog', type: 'Organic' },
    { key: 'campaign_only', name: 'Campaign only (landing Google button, older links)', type: '–' },
    { key: 'other', name: 'Other links', type: '–' },
  ];
  // The channel a campaign visit or account came from, by its UTM source and medium.
  function channelOf(r) {
    const s = String(r.source || '').trim().toLowerCase(), m = String(r.medium || '').trim().toLowerCase();
    const plat = A.paid.platform(r.source, r.medium);
    if (plat === 'google_ads') return 'google';
    if (plat === 'meta') return 'meta';
    if (plat === 'linkedin') return 'linkedin_ads';
    if (plat === 'reddit') return 'reddit_ads';
    if (plat === 'tiktok') return 'tiktok_ads';
    if (!s || /^\(?(not set|none|direct)\)?$/.test(s)) return 'campaign_only';
    if (/reddit/.test(s)) return A.paid.paidMedium(r.medium) ? 'reddit_ads' : 'reddit';
    if (/tiktok/.test(s)) return A.paid.paidMedium(r.medium) ? 'tiktok_ads' : 'tiktok';
    if (/linkedin/.test(s)) return 'linkedin';
    if (/^(instagram|facebook|ig|fb|meta)$/.test(s)) return 'meta_organic';
    if (/^(x|twitter|t\.co|x\.com|twitter\.com)$/.test(s)) return A.paid.paidMedium(r.medium) ? 'x_ads' : 'x';
    if (/^(email|organizer|newsletter)$/.test(m) || /^(email|hs_email|hs_automation)$/.test(s)) return 'email';
    if (m === 'community' || /^(devto|dev\.to|indiehackers|indie[-_]hackers|discord|hackernews|hacker[-_]news|hn|news\.ycombinator\.com)$/.test(s)) return 'community';
    if (m === 'directory' || /^(g2|saashub|producthunt|alternativeto)$/.test(s)) return 'directory';
    if (/^(think4ever[-_]?blog|blog)$/.test(s)) return 'blog';
    return 'other';
  }
  // The campaign of the tab (router.js sets A.S.campaign); Rocket when a view is drawn without one.
  // LATAM's tabs are drawn here too (2026-12-08), with LATAM's data.
  const current = () => A.channels.campaign(A.S.campaign) || A.channels.campaign('rocket');
  const startWord = (c) => (c.start > A.ui.today() ? 'starts' : 'started');

  // Organic numbers of the campaign's LinkedIn page posts published in the dates (views/social.js A.isCampaignPost: a
  // link with the campaign's UTM or to its landing), lifetime as LinkedIn reports them. null until the LinkedIn sync
  // reads post links. LinkedIn reports only the company page: a share on a personal profile has no impression count
  // here, but its visits still count through the link's UTM.
  function campaignPosts(c, from, to) {
    const posts = A.D.snap('linkedin', 'posts');
    if (!posts || !A.isCampaignPost || !(posts.rows || []).some((r) => r.media)) return null;
    const rows = (posts.rows || []).filter((r) => r.date >= from && r.date <= to && r.impressions != null && A.isCampaignPost(c.key, r));
    const sum = (k) => rows.reduce((s, r) => s + (Number(r[k]) || 0), 0);
    return { posts: rows.length, impressions: sum('impressions'), clicks: sum('clicks') };
  }
  // The campaign's own Instagram and Facebook accounts (lib/socialAccounts.js, the Meta sync's social_accounts table,
  // 2026-12-14): views in the dates, and the posts published in them with their likes and comments. Each number is null
  // until the Meta token can read it (views need instagram_manage_insights, posts instagram_basic).
  function brandOf(c, from, to) {
    const D = A.D, snap = D.snap('meta', 'social_accounts');
    const rows = ((snap && snap.rows) || []).filter((r) => r.campaign === c.key);
    if (!rows.length) return null;
    const ids = new Set(rows.filter((r) => r.read).map((r) => String(r.id)));
    const sum = (metric, field) => (rows.some((r) => r.read && r[field] != null) && D.has('meta', metric) ? D.sum('meta', metric, (m) => ids.has(String(m.dim_value)), from, to) : null);
    const missing = ((snap.token_check || []).filter((t) => !t.error).sort((a, b) => a.missing.length - b.missing.length)[0] || {}).missing || [];
    return { accounts: rows.length, read: ids.size, views: sum('social_views', 'views'), posts: sum('social_posts', 'recent_posts'), likes: sum('social_likes', 'likes'), comments: sum('social_comments', 'comments'), missing };
  }
  // Each paid platform's numbers for the campaign in the dates (D.paidStats) and their sum, in US dollars. A platform
  // whose source is connected but has no campaign row in the dates reads 0; one never connected stays null (pending).
  function paidOf(c, from, to) {
    const D = A.D;
    const rows = platforms(c).map((p) => {
      const st = D.paidStats(p.key, from, to), on = D.has(p.parent, 'ad_spend') || D.has(p.key, 'ad_spend');
      const z = (v) => (v == null && on ? 0 : v);
      const clicks = D.has(p.key, p.clicks) ? D.sum(p.key, p.clicks, null, from, to) : null;
      return { ...p, on, spend: z(st.spend), impressions: z(st.impressions), clicks: z(clicks), sessions: st.sessions,
        pageViews: D.has(p.key, 'ad_landing_page_views') ? D.sum(p.key, 'ad_landing_page_views', null, from, to) : null };
    });
    const sum = (k) => (rows.some((r) => r[k] != null) ? rows.reduce((s, r) => s + (Number(r[k]) || 0), 0) : null);
    return { rows, spend: sum('spend'), impressions: sum('impressions'), clicks: sum('clicks'), sessions: sum('sessions') };
  }
  const latestSnap = (key) => ((A.S.data && A.S.data.snapshots) || []).filter((s) => s.source === 'google_ads' && s.key === key)
    .sort((a, b) => String(b.pulled_at || b._at || b.to || '').localeCompare(String(a.pulled_at || a._at || a.to || '')))[0] || null;

  // People of the campaign who started signing up on the landing, measured in GA4 (Google button or email form) by
  // the session's campaign. A reference for the note under the funnel, like Overview's.
  function landingStarts(c, from, to) {
    const D = A.D, CH = A.channels, cov = D.covered('ga4', 'landing_signup_start', from, to);
    if (!cov || !cov.since || cov.since > to) return null;
    const start = from < cov.since ? cov.since : from;
    return { n: D.sum('ga4', 'ga_signup_start_users', (r) => { const u = utmOf(r); return CH.isCampaign(c.key, u.campaign) && !CH.isTest(u); }, start, to), from: start };
  }
  // Unique portal accounts of the campaign with a signed_in day in the window: Overview's uniqueLogins, kept to the
  // rows whose first-touch campaign is the campaign's. null until product usage carries that campaign.
  function logins(c, from, to) {
    const snaps = (A.S.data && A.S.data.snapshots) || [];
    const head = snaps.filter((x) => x.source === 'posthog' && x.key === 'product_usage' && x.rows && x.rows[0] && x.rows[0].available === true)
      .sort((a, b) => String(b.pulled_at || b._at || '').localeCompare(String(a.pulled_at || a._at || '')))[0];
    if (!head || head.from > from || head.rows[0].first_touch_campaign !== true) return null;
    const rows = snaps.filter((x) => x.source === 'posthog' && /^product_usage_\d+$/.test(String(x.key || '')) && x.from === head.from && x.to === head.to).flatMap((x) => x.rows || []);
    return rows.filter((r) => !r.internal && A.channels.isCampaign(c.key, r.campaign) && (r.signin_days || []).some((d) => d >= from && d <= to)).length;
  }

  // The Overview funnel (views/overview.js funnelSteps) for the campaign's landing: the same 7 steps with the same
  // names, groups, flags, targets and notes (A.funnelKit), each one read for the campaign only:
  //   1 Impressions: every paid platform's campaigns with the campaign prefix, plus the organic impressions of the
  //       campaign's LinkedIn page posts published in the dates.
  //   2-3 Clicks to the landing and Landing sessions: GA4 sessions that entered on the campaign landing (utm_attribution
  //       has the entry page, Overview's go-host report does not), split by Overview's UTM networks, tests out.
  //   4-7 Started sign-up, Accounts created, Logins, Projects created: PostHog people whose first-touch campaign has the
  //       prefix, from the day first-touch UTMs reach PostHog. A sign-up keeps the campaign and not the entry page, so
  //       the campaign is what ties the account to the landing.
  function funnelSteps(c, from, to) {
    const D = A.D, U = A.ui, CH = A.channels, K = A.funnelKit;
    const add = (parts) => parts.reduce((s, v) => s + (Number(v) || 0), 0);
    const PLATFORMS = platforms(c), steps = [];
    // 1. Impressions. Pending, never 0, while no platform has reported a campaign day inside the window.
    const reported = (key) => D.M().some((r) => r.source === key && r.metric === 'ad_impressions' && r.date >= from && r.date <= to);
    const imp = PLATFORMS.map((p) => ({ label: p.short, network: p.network, n: reported(p.src) ? D.sum(p.key, 'ad_impressions', null, from, to) : null }));
    const posts = campaignPosts(c, from, to);
    if (posts && posts.posts) imp.push({ label: 'LinkedIn page posts (organic)', network: 'LinkedIn', n: posts.impressions, organic: true });
    const impKnown = imp.filter((x) => x.n != null);
    const impSrc = `${impKnown.filter((x) => x.n > 0).map((x) => `${x.label} ${U.fmt(x.n)}`).join(' · ') || 'Google Ads · Meta · LinkedIn Ads · Reddit Ads · TikTok Ads'} · paid campaigns starting ${tagOf(c)} and ${c.name} LinkedIn page posts`;
    if (impKnown.length) steps.push({ name: 'Impressions', src: impSrc, n: add(impKnown.map((x) => x.n)), parts: imp });
    else {
      // Pending only when this campaign's ads reported before; ad platforms that report other campaigns but none of this
      // one's ads (the Global launch ads on Dec 13, before their first impression) mean no ad has served yet.
      const why = to < c.start ? `The campaign ${startWord(c)} on ${U.dshort(c.start)}` : PLATFORMS.some((p) => D.has(p.key, 'ad_impressions')) ? 'Pending · daily sync limit reached'
        : PLATFORMS.some((p) => D.has(p.parent, 'ad_impressions')) ? `No ${c.name} ad has reported impressions yet` : 'No ad platform has reported';
      steps.push({ name: 'Impressions', src: impSrc, n: null, note: why, parts: imp });
    }
    steps[0].group = 'Ads';
    // 2. Clicks to the landing: landing sessions with the UTM of a campaign network (Meta Ads, Google Ads, LinkedIn).
    // The same rows Overview takes out of the LATAM landing (D.otherLandingRows), so the funnels add up.
    const landing = D.campaignLandingRows(c.key, from, to);
    const utm = landing ? landing.filter((r) => !CH.isTest(r)) : null;
    const byChannel = utm ? K.CAMPAIGNS.map((n) => ({ label: n.label, n: add(utm.filter(n.match).map((r) => r.sessions)) })) : null;
    const visits = byChannel ? add(byChannel.map((x) => x.n)) : null;
    const utmTotal = utm ? add(utm.map((r) => r.sessions)) : 0;
    // Visits from a network with impressions in step 1 come from what step 1 counted. Visits from a network with no
    // impression count in the dates (a link on a personal LinkedIn profile, say) are kept apart, and the step % uses
    // only the counted ones (pctN), so a step never compares visits with impressions it does not hold.
    const counted = new Set(imp.filter((x) => x.n > 0).map((x) => x.network));
    const orphans = byChannel ? byChannel.filter((x) => x.n > 0 && !counted.has(x.label)) : [];
    const nowNets = byChannel ? byChannel.filter((x) => x.n > 0 && counted.has(x.label)).map((x) => x.label) : [];
    const pastVisits = add(orphans.map((x) => x.n));
    const past = visits > 0 && pastVisits > 0 ? { visits: pastVisits, current: visits - pastVisits, share: pastVisits / visits, channels: orphans.map((x) => x.label), unit: 'visits', base: 'impressions',
      label: 'with no impression count', nowLabel: 'from channels in step 1', nowName: `Channels with impressions in step 1${nowNets.length ? ` · ${nowNets.join(', ')}` : ''}`, pastName: `No impression count · ${orphans.map((x) => x.label).join(', ')}` } : null;
    steps.push({ name: 'Clicks to the landing', src: `GA4 · sessions that entered on ${c.landingLabel} with the UTM of Meta Ads · Google Ads · LinkedIn · Reddit Ads · TikTok Ads`, n: visits, byChannel, past, pctN: past ? past.current : undefined, note: 'GA4 landing report not synced yet; not zero' });
    // 3. Landing sessions: every session that entered on the campaign landing, whatever its origin, tests out.
    const onSite = K.onSiteFlags(visits, utmTotal, utm), lSrc = `GA4 · go.think4ever.com ${c.landingLabel}`;
    steps.push(utm ? { name: 'Landing sessions', src: lSrc, n: utmTotal, ...onSite } : { name: 'Landing sessions', src: lSrc, n: null, note: 'GA4 landing report not synced yet; not zero', ...onSite });
    // 4-7. The campaign's people in PostHog, internal excluded (non-Internal rows, like Overview).
    const aFrom = from > ATTRIBUTION_FROM ? from : ATTRIBUTION_FROM, attrOk = aFrom <= to;
    const pending = attrOk ? 'Waiting for the next PostHog sync; not zero' : `First-touch UTMs reach PostHog from ${U.dshort(ATTRIBUTION_FROM)}`;
    const mine = (r) => { const u = utmOf(r); return r.dim === 'utm' && CH.isCampaign(c.key, u.campaign) && !CH.isTest(u); };
    const people = (metric, coverage) => (attrOk && D.covered('posthog', coverage, aFrom, to) ? D.sum('posthog', metric, mine, aFrom, to) : null);
    const tag = `first-touch campaign ${tagOf(c)}`;
    steps.push({ name: 'Started sign-up', src: `PostHog · registration started or account created · External · ${tag}`, n: people('ph_signup_starts_utm', 'signup_start_utm_coverage'),
      landingStarts: landingStarts(c, from, to), note: pending });
    steps.push({ name: 'Accounts created', src: `PostHog · first account_created or $identify · External · ${tag}`, n: people('ph_accounts_utm', 'account_utm_coverage'), note: pending,
      why: 'some started before these dates', over: 'an account created in these dates can have started signing up before them' });
    steps.push({ name: 'Logins', src: `PostHog · signed_in · unique people, internal excluded · ${tag}`, n: attrOk ? logins(c, aFrom, to) : null, note: pending, ...K.LOGINS_ASIDE });
    // Projects: unique projects (one portal user + project_id), internal excluded, the same rows as Overview's step 7
    // (lib/connectors.js ph_projects_utm). A coverage without unit 'project' is the old event count, so the step waits.
    const projCov = attrOk && D.covered('posthog', 'projects_utm_coverage', aFrom, to);
    steps.push({ name: 'Projects created', src: `PostHog · project_created · unique projects, internal excluded · ${tag}`, n: projCov && projCov.unit === 'project' ? people('ph_projects_utm', 'projects_utm_coverage') : null, note: pending,
      why: 'older accounts build too, some several', over: 'counts every project created in these dates, also by accounts created earlier, and an account can create several' });
    return K.applyTargets(steps);
  }
  // LATAM's funnel is Overview's own, read for LATAM alone (views/overview.js funnelSteps, scope 'latam'), so its numbers
  // equal Overview with Campaign = LATAM and the Campaigns table.
  A.campaignFunnel = (key, from, to) => (key === 'latam' ? A.funnelKit.steps(from, to, 'all', 'latam') : funnelSteps(A.channels.campaign(key), from, to));
  A.rocketFunnel = (from, to) => A.campaignFunnel('rocket', from, to);

  // Accounts of the campaign in the dates: PostHog people whose first-touch campaign has the prefix, tests out (all) and
  // those whose first touch was a paid platform (ads). null before first-touch UTMs reach PostHog or without coverage.
  function accountsOf(c, from, to) {
    const D = A.D, CH = A.channels;
    const aFrom = from > ATTRIBUTION_FROM ? from : ATTRIBUTION_FROM;
    if (aFrom > to) return null;
    const acc = D.accountsByUtm(aFrom, to);
    if (!acc) return null;
    const rows = acc.filter((r) => CH.isCampaign(c.key, r.campaign) && !CH.isTest({ source: r.source, medium: r.medium, campaign: r.campaign }));
    const paid = new Set(CHANNELS.filter((x) => x.paid).map((x) => x.key));
    const sum = (list) => list.reduce((s, r) => s + (Number(r.people) || 0), 0);
    return { all: sum(rows), ads: sum(rows.filter((r) => paid.has(channelOf(r)))) };
  }
  // One campaign's headline numbers, for Overview's table by campaign and for Targets (A.campaignActual).
  A.campaignTotals = (key, from = A.S.from, to = A.S.to) => {
    const c = A.channels.campaign(key), D = A.D, CH = A.channels;
    const pr = paidOf(c, from, to), acc = accountsOf(c, from, to);
    const landing = D.campaignLandingRows(c.key, from, to);
    const sessions = landing ? landing.filter((r) => !CH.isTest(r)).reduce((s, r) => s + (Number(r.sessions) || 0), 0) : null;
    const steps = funnelSteps(c, from, to);
    return { key, name: c.name, spend: pr.spend, impressions: pr.impressions, clicks: pr.clicks, sessions,
      accounts: acc ? acc.all : null, adAccounts: acc ? acc.ads : null, projects: steps[6] ? steps[6].n : null };
  };
  // A campaign target's actual value (views/targets.js, level = the campaign name). Only what the campaign can read
  // apart from LATAM; anything else stays null (not tracked), never borrowed from LATAM.
  A.campaignActual = (metric, key, from, to) => {
    const t = A.campaignTotals(key, from, to);
    switch (metric) {
      case 'total_signups': case 'platform_signups': return t.accounts;
      case 'landing_sessions': return t.sessions;
      case 'ad_spend_budget': return t.spend;
      case 'clicks': return t.clicks;
      case 'total_impressions': return t.impressions;
      case 'ctr': return t.impressions && t.clicks != null ? t.clicks / t.impressions : null;
      case 'cps': return t.adAccounts ? t.spend / t.adAccounts : null;
      default: return null;
    }
  };

  // What the Growth assistant reads for one campaign (2026-12-09: the assistant follows each campaign and all of
  // Think4Ever). Everything is an aggregate the campaign tabs already show, for the dates given (the Overview funnel
  // window), plus the same number of days just before them so the assistant can say what moved. key 'all' = every
  // campaign together: Overview's own funnel, the platforms summed over every campaign and the campaign split.
  // Only counts: no person, email or URL leaves the browser. A null stays null (not loaded), never 0.
  const BRIEF_TOP = 10;
  function briefSteps(steps) {
    const C = A.charts;
    return steps.map((s, i) => {
      const p = i > 0 && !s.aside ? C.prevStep(steps, i) : -1, base = p >= 0 ? steps[p] : null;
      return {
        step: s.name, value: s.n == null ? null : Number(s.n), note: s.n == null ? s.note : undefined,
        counts: s.aside ? (s.em === 'people' ? 'people' : 'events') : undefined,
        pct_of_previous: base && base.n > 0 && s.n != null ? (s.pctN != null ? s.pctN : s.n) / base.n : null, previous_step: base ? base.name : undefined,
        target_pct_of_previous: s.target != null ? s.target : undefined, target_max_pct_of_previous: s.targetMax != null ? s.targetMax : undefined,
        above_previous_because: base && base.n != null && s.n != null && s.n > base.n ? s.over : undefined,
        landing_sign_up_starts_ga4: s.landingStarts ? s.landingStarts.n : undefined,
      };
    });
  }
  // The month goal of the campaign (Overview's Goal per campaign): accounts so far against the goal and the pace to month end.
  function briefGoal(key) {
    const U = A.ui, D = A.D, S = A.S, month = S.goalMonth, today = U.today();
    if (!month || !D.goalAccounts) return null;
    const g = D.goalAccounts(month), first = `${month}-01`, last = U.endOfMonth(month);
    const c = key === 'all' ? null : A.channels.campaign(key);
    const goal = key === 'all' ? g.goal : key === 'latam' ? g.latamGoal : ((g.campaignGoals || []).find((x) => x.name === c.name) || {}).value;
    const from = c && c.start > first ? c.start : first, to = last < today ? last : today;
    if (from > to) return { month, accounts_goal: goal || null, accounts_so_far: null, starts: c ? c.start : undefined };
    const steps = key === 'all' ? A.funnelKit.steps(from, to, 'all', 'all') : A.campaignFunnel(key, from, to);
    const actual = steps[4] ? steps[4].n : null;
    const elapsed = U.diffDays(from, to) + 1, span = U.diffDays(from, last) + 1;
    const projected = actual != null ? (to < last ? (actual / elapsed) * span : actual) : null;
    return { month, from, to, accounts_goal: goal || null, accounts_so_far: actual, days_elapsed: elapsed, days_in_goal: span,
      projected_at_month_end: projected == null ? null : Math.round(projected),
      required_by_today: goal ? Math.round((goal * elapsed) / span) : null };
  }
  // Google Ads campaigns of the campaign at the last sync (read only), with their status and budget.
  function briefGoogleAds(isMine) {
    const cfg = latestSnap('ads_config');
    if (!cfg || (cfg.rows && cfg.rows[0] && cfg.rows[0].available === false)) return null;
    return (cfg.rows || []).filter((x) => x.campaign && isMine(x)).slice(0, BRIEF_TOP).map((x) => ({
      name: x.campaign, status: x.status, serving_status: x.serving_status, primary_status: x.primary_status,
      daily_budget: x.budget, daily_budget_usd: x.budget_usd != null ? x.budget_usd : undefined, currency: x.currency,
      countries: (x.countries || []).slice(0, 10), start: x.start, end: x.end, ads: x.ads }));
  }
  function briefPlatforms(c, from, to, prev) {
    const now = paidOf(c, from, to), before = prev ? paidOf(c, prev.from, prev.to) : null;
    return now.rows.map((r, i) => ({
      platform: r.network === 'Google Ads' ? 'Google Ads' : r.short === 'Meta' ? 'Meta Ads' : r.short, connected: !!r.on,
      spend_usd: r.spend, impressions: r.impressions, clicks: r.clicks, landing_sessions_from_its_utm: r.sessions,
      previous_spend_usd: before ? before.rows[i].spend : null, previous_clicks: before ? before.rows[i].clicks : null,
    }));
  }
  A.campaignBrief = (key, from, to) => {
    const U = A.ui, D = A.D, S = A.S, CH = A.channels;
    const days = U.diffDays(from, to) + 1, prevTo = U.addDays(from, -1), prevFrom = U.addDays(from, -days);
    if (key === 'all') {
      const steps = A.funnelKit.steps(from, to, 'all', 'all');
      const pStart = prevFrom < A.LAUNCH ? A.LAUNCH : prevFrom;
      const prevSteps = prevTo >= A.LAUNCH ? A.funnelKit.steps(pStart, prevTo, 'all', 'all') : [];
      const parts = CH.CAMPAIGNS.filter((c) => c.start <= to).map((c) => ({ c, rows: briefPlatforms(c, from, to, prevTo >= c.start ? { from: prevFrom < c.start ? c.start : prevFrom, to: prevTo } : null) }));
      const plat = new Map();
      for (const { rows } of parts) for (const r of rows) {
        const o = plat.get(r.platform) || { platform: r.platform, connected: false };
        o.connected = o.connected || r.connected;
        for (const k of ['spend_usd', 'impressions', 'clicks', 'landing_sessions_from_its_utm', 'previous_spend_usd', 'previous_clicks']) if (r[k] != null) o[k] = (o[k] || 0) + Number(r[k]);
        plat.set(r.platform, o);
      }
      const geo = new Map();
      for (const c of CH.CAMPAIGNS) for (const r of (A.campaignGeo && A.campaignGeo.countries ? A.campaignGeo.countries(c.key, from, to).list : [])) {
        const o = geo.get(r.country) || { country: r.country, impressions: 0, clicks: 0, spend_usd: 0, sessions: 0, accounts: 0 };
        o.impressions += r.impressions || 0; o.clicks += r.clicks || 0; o.spend_usd += r.spend || 0; o.sessions += r.sessions || 0; o.accounts += r.accounts || 0;
        geo.set(r.country, o);
      }
      return {
        key: 'all', name: 'All of Think4Ever', status: 'live', from, to,
        funnel: briefSteps(steps),
        previous_window: prevSteps.length ? { from: pStart, to: prevTo, funnel: prevSteps.map((s) => ({ step: s.name, value: s.n == null ? null : Number(s.n) })) } : null,
        platforms: [...plat.values()],
        by_campaign: CH.CAMPAIGNS.map((c) => {
          if (c.start > to) return { campaign: c.name, starts: c.start };
          const f = c.start > from ? c.start : from, st = A.campaignFunnel(c.key, f, to), pr = paidOf(c, f, to);
          return { campaign: c.name, spend_usd: pr.spend, impressions: pr.impressions, landing_sessions: st[2] ? st[2].n : null, accounts: st[4] ? st[4].n : null, projects: st[6] ? st[6].n : null };
        }),
        countries: [...geo.values()].sort((a, b) => b.accounts - a.accounts || b.sessions - a.sessions || b.impressions - a.impressions).slice(0, BRIEF_TOP),
        goal: briefGoal('all'),
      };
    }
    const c = CH.campaign(key);
    if (c.start > to) return { key, name: c.name, status: 'not_started', starts: c.start, from, to, goal: briefGoal(key) };
    const f = c.start > from ? c.start : from;
    const prev = prevTo >= c.start ? { from: prevFrom < c.start ? c.start : prevFrom, to: prevTo } : null;
    const steps = A.campaignFunnel(key, f, to), prevSteps = prev ? A.campaignFunnel(key, prev.from, prev.to) : [];
    const isMine = (r) => CH.isCampaign(c.key, r.campaign);
    const notTest = (r) => !CH.isTest({ source: r.source, medium: r.medium, campaign: r.campaign });
    // Sessions with the campaign's UTM (GA4, any page) and accounts by first-touch UTM (PostHog), by channel and by piece.
    const utm = D.utmRows(f, to).filter((r) => notTest(r) && isMine(r));
    const aFrom = f > ATTRIBUTION_FROM ? f : ATTRIBUTION_FROM;
    const acc = aFrom <= to ? D.accountsByUtm(aFrom, to) : null;
    const accRows = acc ? acc.filter((r) => isMine(r) && notTest(r)) : null;
    const byCh = new Map(CHANNELS.map((x) => [x.key, { channel: x.name, paid: !!x.paid, sessions: 0, accounts: accRows ? 0 : null }]));
    for (const r of utm) byCh.get(channelOf(r)).sessions += Number(r.sessions) || 0;
    if (accRows) for (const r of accRows) byCh.get(channelOf(r)).accounts += Number(r.people) || 0;
    const pieceKey = (r) => [r.source, r.medium, r.campaign, r.content].map((v) => String(v == null || v === '' ? '(not set)' : v).trim().toLowerCase()).join('|');
    const byPiece = new Map();
    const pieceOf = (r) => { const k = pieceKey(r); if (!byPiece.has(k)) byPiece.set(k, { piece: r.content || '(not set)', source: r.source || '(not set)', medium: r.medium || '(not set)', utm_campaign: r.campaign || '(not set)', sessions: 0, accounts: accRows ? 0 : null }); return byPiece.get(k); };
    for (const r of utm) pieceOf(r).sessions += Number(r.sessions) || 0;
    if (accRows) for (const r of accRows) pieceOf(r).accounts += Number(r.people) || 0;
    const geo = A.campaignGeo && A.campaignGeo.countries ? A.campaignGeo.countries(c.key, f, to).list : [];
    return {
      key, name: c.name, product: c.product, status: 'live', started: c.start, from: f, to,
      utm_rule: c.prefix ? `utm_campaign starting ${c.prefix}` : 'every campaign not owned by Rocket, Lovable, Anything.com or Global launch, untagged visits included',
      funnel: briefSteps(steps),
      previous_window: prev ? { from: prev.from, to: prev.to, funnel: prevSteps.map((s) => ({ step: s.name, value: s.n == null ? null : Number(s.n) })) } : null,
      platforms: briefPlatforms(c, f, to, prev),
      channels: [...byCh.values()].filter((x) => x.sessions > 0 || x.accounts > 0),
      pieces: [...byPiece.values()].sort((a, b) => (b.accounts || 0) - (a.accounts || 0) || b.sessions - a.sessions).slice(0, BRIEF_TOP),
      countries: geo.filter((r) => r.impressions || r.sessions || r.accounts).sort((a, b) => b.accounts - a.accounts || b.sessions - a.sessions || b.impressions - a.impressions).slice(0, BRIEF_TOP)
        .map((r) => ({ country: r.country, impressions: r.impressions, clicks: r.clicks, spend_usd: r.spend, sessions: r.sessions, accounts: r.accounts })),
      google_ads_campaigns: briefGoogleAds(isMine),
      goal: briefGoal(key),
    };
  };

  // Every card of a campaign tab, from one pass over the data. Each tab picks its cards (SECTIONS below).
  function cards(c) {
    const U = A.ui, C = A.charts, D = A.D, S = A.S, CH = A.channels, P = A.paid;
    const from = S.from, to = S.to, win = U.win(from, to), PLATFORMS = platforms(c);
    const isMine = (r) => CH.isCampaign(c.key, r.campaign);
    const PAID_CH = new Set(CHANNELS.filter((x) => x.paid).map((x) => x.key));
    const isAds = (r) => isMine(r) && PAID_CH.has(channelOf(r));
    const isGoogleAds = (r) => isMine(r) && channelOf(r) === 'google';
    const notTest = (r) => !(S.exInt && CH.isTest({ source: r.source, medium: r.medium, campaign: r.campaign }));
    const people = (rows) => (rows ? rows.reduce((s, r) => s + (Number(r.people) || 0), 0) : null);
    const sessionsOf = (rows) => rows.reduce((s, r) => s + (Number(r.sessions) || 0), 0);
    const startNote = to < c.start ? ` The ${c.name} campaign ${startWord(c)} on ${U.dshort(c.start)}: pick dates that reach that day.` : '';
    const prefix = U.esc(tagOf(c)), landingLabel = U.esc(c.landingLabel);
    // LATAM reads like a campaign (2026-12-08: every LATAM tab is this layout with LATAM data). It owns no UTM prefix or
    // landing: it is everything Rocket, Lovable, Anything.com and Global launch do not claim, untagged visits included, so its words differ.
    const latam = c.key === 'latam';
    const withCamp = latam ? 'a LATAM campaign or no UTM' : `a ${prefix} campaign`;
    const campRule = latam ? 'campaigns not starting from-rocket, from-lovable, from-emergent, ready-, from-anything or launch_ outside LATAM' : `campaigns starting ${prefix}`;
    const landingName = latam ? 'go.think4ever.com without /rocket, /lovable, /ready, /anything and the /start pages outside LATAM' : `go.think4ever.com ${landingLabel}`;

    // Ads: every paid platform's campaign rows (paidOf), in US dollars. A connected platform with no row = zero.
    const pr = paidOf(c, from, to);
    const spend = pr.spend, impressions = pr.impressions, clicks = pr.clicks, adSessions = pr.sessions;
    const byPlat = (k, fmt) => pr.rows.filter((r) => r[k] != null && (r[k] > 0 || r.parent === 'google_ads')).map((r) => `${r.short} ${fmt(r[k])}`).join(' · ');
    const sumDays = (metric) => {
      const out = {};
      for (const p of PLATFORMS) {
        const d = D.byDay(p.key, metric === 'clicks' ? p.clicks : metric, from, to);
        for (const k of Object.keys(d)) out[k] = (out[k] || 0) + (Number(d[k]) || 0);
      }
      return out;
    };
    const posts = campaignPosts(c, from, to);

    // Accounts: PostHog first-touch UTMs, from the day they reach PostHog. Internal people are already left out.
    const aFrom = from > ATTRIBUTION_FROM ? from : ATTRIBUTION_FROM, attrOk = aFrom <= to;
    const acc = attrOk ? D.accountsByUtm(aFrom, to) : null, ver = attrOk ? D.verifiedByUtm(aFrom, to) : null;
    const rAcc = acc && acc.filter((r) => isMine(r) && notTest(r)), rVer = ver && ver.filter((r) => isMine(r) && notTest(r));
    // Builders: people whose first builder step (finished analysis, imported code, built screens, published) came with a campaign UTM.
    const bld = attrOk ? D.activatedByUtm(aFrom, to) : null, rBld = bld && bld.filter((r) => isMine(r) && notTest(r));
    const accounts = people(rAcc), verified = people(rVer);
    const adAccounts = rAcc ? people(rAcc.filter(isAds)) : null, adVerified = rVer ? people(rVer.filter(isAds)) : null;
    const accPending = attrOk ? 'Waiting for the next PostHog sync' : `First-touch UTMs are recorded from ${U.dshort(ATTRIBUTION_FROM)}`;

    // GA4 sessions: with the campaign's UTM on any page, and every session that entered on its landing.
    const utmSnap = D.snap('ga4', 'utm_attribution');
    const utm = D.utmRows(from, to).filter(notTest);
    const rSess = utm.filter(isMine);
    // LATAM's landing = every go.think4ever.com entry page that is not a campaign landing (GA4 only tags that host);
    // sessions with no entry page ((not set)) belong to no landing.
    const lRows = utm.filter((r) => CH.isCampaignLanding(c.key, r.landing_page, r.campaign) && !(c.key === 'latam' && /^\(not set\)$/i.test(String(r.landing_page || '(not set)').trim())));
    const lSessions = sessionsOf(lRows), lMine = sessionsOf(lRows.filter(isMine));
    const lEs = sessionsOf(lRows.filter((r) => CH.isEsPage(D.path(r.landing_page))));
    // Average time on site: GA4 average session duration = total seconds ÷ sessions, over the rows that carry the time
    // (lib/connectors.js duration_seconds; rows synced before that day have none and are skipped, never read as 0).
    const timeOf = (rows) => {
      const t = (rows || []).filter((r) => r.duration_seconds != null), n = sessionsOf(t);
      const total = (k) => t.reduce((s, r) => s + (Number(r[k]) || 0), 0);
      return n ? { avg: total('duration_seconds') / n, engaged: total('engagement_seconds') / n, sessions: n } : null;
    };
    const lTime = timeOf(lRows), lTimeMine = timeOf(lRows.filter(isMine));

    // Configuration, read only from Google Ads at the last sync.
    const cfg = latestSnap('ads_config'), cfgAds = latestSnap('ads_config_ads');
    const cfgOk = !!(cfg && !(cfg.rows && cfg.rows[0] && cfg.rows[0].available === false));
    const camps = cfgOk ? (cfg.rows || []).filter((x) => x.campaign && isMine(x)) : [];
    // Old ads left out (2026-12-13, "quita ese anuncio del dash porque es uno viejo"): paused (ad or ad group) and
    // rejected by Google, like the Global Arabic and Portugal ads that open a 404. They cannot serve and are not counted.
    // Also paused ads that still open the old /start/{language} pages HubSpot replaced on Dec 11 (the Japan ad, /start/ja,
    // 404 though Google approved it; asked 2026-12-13 "quita también el de japón").
    const oldStartPage = (a) => { try { return /^\/start\/[a-z]{2}(-[a-z]{2,4})?\/?$/i.test(new URL(String((a.final_urls || [])[0] || '')).pathname); } catch (e) { return false; } };
    const retiredAd = (a) => !(a.status === 'ENABLED' && a.ad_group_status === 'ENABLED') && (a.approval === 'DISAPPROVED' || oldStartPage(a));
    const ads = cfgAds ? (cfgAds.rows || []).filter((a) => a.campaign && isMine(a) && !retiredAd(a)) : [];
    const budgetUsd = camps.filter((x) => x.status === 'ENABLED').reduce((s, x) => s + (Number(x.budget_usd) || 0), 0);

    // LATAM's funnel is Overview's own (A.campaignFunnel).
    const steps = A.campaignFunnel(c.key, from, to), K = A.funnelKit;
    const whoPaid = latam ? 'LATAM paid campaigns (none starting from-rocket, from-lovable, from-emergent, ready-, from-anything or launch_ outside LATAM)' : `paid campaigns starting ${prefix}`;
    const whereLanding = latam ? 'go.think4ever.com without /rocket, /lovable, /ready, /anything and the /start pages outside LATAM' : landingLabel;
    const lCount = latam && steps[2] && steps[2].n != null ? steps[2].n : lSessions;
    // LATAM's accounts are its funnel step 5 (Overview's rule, the Campaigns table and Goal per campaign): it also reads
    // the days before first-touch UTMs reach PostHog, when every account was LATAM. From the ads and verified need the
    // UTM, so they count from ATTRIBUTION_FROM.
    const accShown = latam && steps[4] && steps[4].n != null ? steps[4].n : accounts;
    const out = {};
    out.kpis = U.kpiRow([
      U.kpi({ label: 'Ad spend', source: 'Ads', hero: true, value: U.money(spend), spark: D.series(sumDays('ad_spend')),
        compare: `${byPlat('spend', U.money) || 'No ad platform reported'} · ${whoPaid} · US dollars, converted at sync · ${win}${budgetUsd ? ` · Google daily budget ${U.money(budgetUsd)}` : ''}${latam ? '' : ' · never counted in LATAM'}` }),
      U.kpi({ label: 'Clicks', source: 'Ads', value: U.fmt(clicks), spark: D.series(sumDays('clicks')),
        compare: `${byPlat('clicks', U.fmt) || '–'} · ${U.fmt(impressions)} ad impressions · CTR ${U.pct(impressions ? clicks / impressions : null)} · CPC ${U.money(P.cost(spend, clicks))}${posts && posts.posts ? ` · LinkedIn page posts ${U.fmt(posts.impressions)} organic impressions` : ''}` }),
      U.kpi({ label: 'Landing sessions', source: 'GA4', value: U.fmt(lCount),
        compare: `${whereLanding}, any origin · ${latam ? `${U.fmt(steps[1] ? steps[1].n : null)} from campaign links (Meta Ads, Google Ads, LinkedIn)` : `${U.fmt(lMine)} with a ${prefix} campaign`} · ${adSessions == null ? 'sessions from the ads pending' : `${U.fmt(adSessions)} from the ads (${byPlat('sessions', U.fmt)})`}` }),
      (rAcc || accShown != null) ? U.kpi({ label: latam ? 'Accounts · LATAM' : `Accounts · ${c.name} channel`, source: 'PostHog', value: U.fmt(accShown),
        compare: `${latam ? 'First-touch campaign not Rocket, Lovable, Anything.com or Global launch, no UTM included' : `First-touch campaign starting ${prefix}`} · ${rAcc ? U.fmt(adAccounts) : '–'} from the ads · ${verified == null ? '–' : U.fmt(verified)} verified · internal excluded${latam && from < ATTRIBUTION_FROM ? ` · from the ads and verified count from ${U.dshort(ATTRIBUTION_FROM)}, when first-touch UTMs start` : ''}` })
        : U.kpi({ label: latam ? 'Accounts · LATAM' : `Accounts · ${c.name} channel`, source: 'PostHog', value: '–', compare: accPending }),
      U.kpi({ label: 'Avg. time on site · landing', source: 'GA4', value: lTime ? U.duration(lTime.avg) : '–',
        compare: lTime ? `Average session duration of the ${U.fmt(lTime.sessions)} sessions that entered on ${whereLanding} · ${U.duration(lTime.engaged)} engaged per session${lTimeMine && !latam ? ` · with a ${prefix} campaign ${U.duration(lTimeMine.avg)}` : ''}` : (utmSnap ? 'Session duration arrives with the next GA4 sync' : 'Waiting for GA4') }),
    ], 5);
    // Cost per account by ad platform (asked 2026-12-08: one cost per platform, not one blended number): the platform's
    // spend ÷ the accounts whose first touch was that platform's ads. Those accounts exist from ATTRIBUTION_FROM, so the
    // spend is read from the same day.
    const costFrom = aFrom > from ? aFrom : from;
    const prCost = attrOk ? paidOf(c, costFrom, to) : null;
    out.costs = U.kpiRow(PLATFORMS.map((p) => {
      const sp = prCost ? (prCost.rows.find((x) => x.key === p.key) || {}).spend : null;
      const n = rAcc ? people(rAcc.filter((r) => channelOf(r) === p.channel)) : null;
      const nv = rVer ? people(rVer.filter((r) => channelOf(r) === p.channel)) : null;
      const since = costFrom > from ? ` · spend and accounts from ${U.dshort(costFrom)}, when first-touch UTMs start` : '';
      const pAds = /ads$/i.test(p.short) ? p.short : `${p.short} ads`;
      return U.kpi({ label: `Cost per account · ${p.short}`, source: 'Ads · PostHog', value: n && sp != null ? U.money(P.cost(sp, n)) : '–',
        compare: !attrOk ? accPending
          : n ? `${U.money(sp)} ÷ ${U.fmt(n)} ${n === 1 ? 'account' : 'accounts'} from ${pAds} · ${nv ? `${U.money(P.cost(sp, nv))} per verified` : 'none verified yet'}${since}`
            : `${sp ? `${U.money(sp)} spent, ` : ''}no account from ${pAds} in these dates${since}` });
    }), PLATFORMS.length > 3 ? 4 : 3);

    // Cost per builder by ad platform (the ads plan, 2026-12-14): the platform's spend ÷ the people whose first builder
    // step came from its ads. The plan scales a line under USD 150 per builder and stops it at USD 250 without one.
    out.builderCosts = U.kpiRow(PLATFORMS.map((p) => {
      const sp = prCost ? (prCost.rows.find((x) => x.key === p.key) || {}).spend : null;
      const n = rBld ? people(rBld.filter((r) => channelOf(r) === p.channel)) : null;
      const pAds = /ads$/i.test(p.short) ? p.short : `${p.short} ads`;
      return U.kpi({ label: `Cost per builder · ${p.short}`, source: 'Ads · PostHog', value: n && sp != null ? U.money(P.cost(sp, n)) : '–',
        compare: !attrOk ? accPending : !rBld ? 'Builders arrive with the next PostHog sync'
          : n ? `${U.money(sp)} ÷ ${U.fmt(n)} ${n === 1 ? 'builder' : 'builders'} from ${pAds}`
            : `${sp ? `${U.money(sp)} spent, ` : ''}no builder from ${pAds} in these dates` });
    }), PLATFORMS.length > 3 ? 4 : 3);

    // The Overview funnel, same 7 steps, read for the campaign.
    if (steps[2]) steps[2].detail = K.originDetail(steps);
    const funnelNote = latam
      ? '<p class="card-note">The Overview funnel read for LATAM alone: the same numbers as Overview with Campaign = LATAM. Step 1 = LATAM ads (Google Ads, Meta, LinkedIn Ads) plus the organic impressions of the LinkedIn company page. Steps 2 and 3 = GA4 go.think4ever.com sessions without the /rocket, /lovable, /ready, /anything and /start landings, tests excluded. Steps 4 to 7 = External people whose first-touch campaign is not Rocket, Lovable, Anything.com or Global launch, no UTM included. The sources are not linked person by person, so each % compares totals. Ad platforms report with a few hours of delay; Google Ads syncs every 6 hours.</p>'
      : null;
    out.funnel = U.card({ cls: 'chart-card', title: 'Funnel · 7 steps', sub: `${win} · the Overview funnel for the ${U.esc(c.name)} landing · % versus the previous step`,
      body: C.funnel(steps, `${c.name} funnel from impressions to projects created`, { verdicts: true }) + K.signupNote(steps, from, latam ? 'On the LATAM landing' : `With a ${tagOf(c)} campaign`)
        + (funnelNote || `<p class="card-note">Same steps, targets and rules as the Overview funnel. Step 1 = the impressions of every paid campaign starting ${prefix} (Google Search, Meta, LinkedIn Ads, Reddit Ads, TikTok Ads) plus the organic impressions of the ${U.esc(c.name)} LinkedIn page posts. A link shared on a personal profile has no impression count, so its visits show apart in step 2. Steps 2 and 3 = GA4 sessions that entered on ${landingLabel}, tests excluded. Steps 4 to 7 = people whose first-touch campaign starts with ${prefix} (the ${U.esc(c.name)} channel), counted from ${U.esc(U.dshort(ATTRIBUTION_FROM))}: a sign-up keeps the campaign, not the entry page. The sources are not linked person by person, so each % compares totals. Ad platforms report with a few hours of delay; Google Ads syncs every 6 hours.${U.esc(startNote)}</p>`) });

    // Every channel of the campaign, paid and organic, side by side: what it cost, what it showed, the visits and the accounts.
    const group = (rows, keyOf, f) => { const m = new Map(); for (const r of rows || []) { const k = keyOf(r); m.set(k, (m.get(k) || 0) + (Number(f(r)) || 0)); } return m; };
    const cAcc = group(rAcc, channelOf, (r) => r.people), cVer = group(rVer, channelOf, (r) => r.people), cSess = group(rSess, channelOf, (r) => r.sessions);
    const cBld = group(rBld, channelOf, (r) => r.people);
    const paidByChannel = new Map(pr.rows.map((r) => [r.channel, r]));
    const placement = (s) => (/^(ig|instagram)$/i.test(s) ? 'Instagram' : /^(fb|facebook)$/i.test(s) ? 'Facebook' : /^(an|audience[-_ ]network)$/i.test(s) ? 'Audience Network' : /^(th|threads)$/i.test(s) ? 'Threads' : /^(msg|messenger)$/i.test(s) ? 'Messenger' : 'other placements');
    const metaSplit = [...group(rSess.filter((r) => channelOf(r) === 'meta'), (r) => placement(String(r.source).trim()), (r) => r.sessions)]
      .filter(([, n]) => n > 0).sort((a, b) => b[1] - a[1]).map(([k, n]) => `${k} ${U.fmt(n)}`).join(' · ');
    // Meta by placement (2026-12-14): impressions, clicks and spend from Meta (dim campaign_placement, lib/connectors.js
    // metaPlacementRows) next to the GA4 sessions of the same placement, so the row shows where the ads ran.
    // Before the first sync with those rows the row keeps the sessions split alone.
    const PLACE_METRIC = { ad_impressions_campaign_placement: 'impressions', ad_clicks_campaign_placement: 'clicks', ad_spend_campaign_placement: 'spend' };
    const places = new Map();
    const placeAt = (k) => { if (!places.has(k)) places.set(k, { impressions: 0, clicks: 0, spend: 0, sessions: 0 }); return places.get(k); };
    let placeReady = false;
    for (const r of D.M()) {
      if (r.source !== 'meta' || r.dim !== 'campaign_placement' || !PLACE_METRIC[r.metric]) continue;
      placeReady = true;
      if (r.date < from || r.date > to) continue;
      const [camp, place = 'Unknown'] = String(r.dim_value || '').split('|');
      if (camp === c.key) placeAt(place)[PLACE_METRIC[r.metric]] += Number(r.value) || 0;
    }
    for (const [k, n] of group(rSess.filter((r) => channelOf(r) === 'meta'), (r) => placement(String(r.source).trim()), (r) => r.sessions)) if (n > 0) placeAt(k).sessions += n;
    const metaPlaces = [...places].filter(([, v]) => v.impressions || v.clicks || v.spend || v.sessions)
      .sort((a, b) => b[1].impressions - a[1].impressions || b[1].sessions - a[1].sessions)
      .map(([k, v]) => `${k}: ${U.fmt(v.impressions)} impressions, ${U.fmt(v.clicks)} clicks, ${U.money(v.spend)}, ${U.fmt(v.sessions)} sessions`).join(' · ');
    const chRows = CHANNELS.map((x) => {
      const p = x.paid ? paidByChannel.get(x.key) : null, org = x.key === 'linkedin' && posts && posts.posts ? posts : null;
      const brand = x.key === 'meta_organic' ? brandOf(c, from, to) : null;
      const notes = [];
      if (x.key === 'meta' && placeReady && metaPlaces) notes.push(`by placement: ${metaPlaces}`);
      else if (x.key === 'meta' && metaSplit) notes.push(`sessions: ${metaSplit}`);
      if (x.key === 'x_ads') notes.push('spend, impressions and clicks need the X Ads API, not connected yet');
      if (p && p.pageViews != null) notes.push(`Meta counts ${U.fmt(p.pageViews)} landing page views`);
      if (org) notes.push(`${U.fmt(org.posts)} page ${org.posts === 1 ? 'post' : 'posts'} · impressions of the company page only`);
      if (brand) notes.push(brand.posts != null ? `brand accounts: ${U.fmt(brand.posts)} posts, ${U.fmt(brand.likes)} likes, ${U.fmt(brand.comments)} comments${brand.views == null ? ' · views need instagram_manage_insights' : ''}` : `${brand.accounts} brand accounts: Meta's token cannot read their posts or views yet (missing ${brand.missing.join(', ') || 'permissions'})`);
      const name = !latam ? x.name : x.key === 'campaign_only' ? 'No UTM source (direct and untagged visits)' : x.key === 'other' ? 'Other sources (search, referrals, other links)' : x.name;
      return { ...x, name, notes, spend: p ? p.spend : null, impressions: p ? p.impressions : org ? org.impressions : brand && brand.views != null ? brand.views : null, clicks: p ? p.clicks : org ? org.clicks : null,
        sessions: cSess.get(x.key) || 0, time: timeOf(rSess.filter((r) => channelOf(r) === x.key)), accounts: cAcc.get(x.key) || 0, verified: rVer ? cVer.get(x.key) || 0 : null, builders: rBld ? cBld.get(x.key) || 0 : null, show: !!(p && p.on) };
    }).filter((r) => r.show || r.sessions || r.accounts || r.spend || r.impressions);
    const tot = (k) => (chRows.some((r) => r[k] != null) ? chRows.reduce((s, r) => s + (Number(r[k]) || 0), 0) : null);
    const totalRow = { total: true, name: 'Total', type: '', notes: [], spend: tot('spend'), impressions: tot('impressions'), clicks: tot('clicks'), sessions: tot('sessions'), time: timeOf(rSess), accounts: tot('accounts'), verified: rVer ? tot('verified') : null, builders: rBld ? tot('builders') : null };
    const money = (v) => (v == null ? '–' : U.money(v)), num = (v) => (v == null ? '–' : U.fmt(v));
    out.channels = U.card({ title: `${c.name} by channel · paid and organic`, sub: `Ad platforms (spend, impressions, clicks), GA4 sessions on any page and PostHog accounts with ${withCamp} · ${win}`, right: U.srcPill('ga4', 'sessions'),
      body: !chRows.length ? U.empty(`No ${c.name} traffic or accounts in these dates`, U.esc(startNote)) : U.table([
        { t: 'Channel', f: (r) => (r.total ? '<b>Total</b>' : `${U.esc(r.name)}${r.notes.length ? `<div class="text-muted">${U.esc(r.notes.join(' · '))}</div>` : ''}`) },
        { t: 'Type', f: (r) => U.esc(r.type || '') },
        { t: 'Spend', num: 1, f: (r) => money(r.spend) },
        { t: 'Impressions', num: 1, f: (r) => num(r.impressions) },
        { t: 'Clicks', num: 1, f: (r) => num(r.clicks) },
        { t: 'Sessions (GA4)', num: 1, f: (r) => (utmSnap ? U.fmt(r.sessions) : '–') },
        { t: 'Avg. time on site', num: 1, f: (r) => (r.time ? U.duration(r.time.avg) : '–') },
        { t: 'Accounts', num: 1, f: (r) => (rAcc ? U.fmt(r.accounts) : '–') },
        { t: 'Cost per session', num: 1, f: (r) => (r.spend && r.sessions && utmSnap ? U.money(P.cost(r.spend, r.sessions)) : '–') },
        { t: 'Cost per account', num: 1, f: (r) => (r.spend && r.accounts ? U.money(P.cost(r.spend, r.accounts)) : '–') },
        { t: 'Verified', num: 1, f: (r) => num(r.verified) },
        { t: 'Builders', num: 1, f: (r) => num(r.builders) },
        { t: 'Cost per builder', num: 1, f: (r) => (r.spend && r.builders ? U.money(P.cost(r.spend, r.builders)) : '–') },
      ], chRows.concat([totalRow]), (r) => (r.total ? 'row-total' : ''))
        + (latam ? `<p class="card-note">Paid rows come from each ad platform (LATAM = every campaign not starting from-rocket, from-lovable, from-emergent, ready-, from-anything or launch_ outside LATAM, US dollars converted at sync, Meta clicks = link clicks). Sessions are GA4 sessions with a LATAM campaign or no UTM on any page, by the UTM source and medium of the visit; accounts are PostHog people whose first-touch campaign is not Rocket, Lovable, Anything.com or Global launch, no UTM included. LinkedIn reports impressions only for the company page: a share of the link on a personal profile counts its visits and accounts here but has no impression count. No UTM source = direct visits and links without UTMs. Other sources = organic search, referrals and links with a source that is not a channel above.</p>` : '')
        + (latam ? '' : `<p class="card-note">Paid rows come from each ad platform (campaigns starting ${prefix}, US dollars converted at sync, Meta clicks = link clicks). Sessions are GA4 sessions with a ${prefix} campaign on any page, by the UTM source and medium of the visit; accounts are PostHog people with a first-touch campaign starting ${prefix}. LinkedIn reports impressions only for the company page: a share of the link on a personal profile counts its visits and accounts here but has no impression count. Campaign only = utm_campaign=${prefix} with no source or medium: the landing's Continue with Google button, which fixes that campaign, and older links. Those sign-ups count as ${U.esc(c.name)} whatever the visit's origin.</p>`) });

    // Campaigns as configured in Google Ads.
    const adsOf = (x) => ads.filter((a) => a.campaign_id === x.campaign_id);
    const live = (a) => a.status === 'ENABLED' && a.ad_group_status === 'ENABLED';
    // The first word of the product (Rocket.new → Rocket, Anything (anything.com) → Anything).
    const brand = new RegExp(String(c.product || c.name).split(/[^a-z0-9]+/i).filter(Boolean)[0] || c.key, 'i');
    const namesBrand = (a) => (a.headlines || []).concat(a.descriptions || []).some((t) => brand.test(t));
    const words = (v) => U.esc(String(v || '–').toLowerCase().replace(/_/g, ' '));
    const statusPill = (x) => {
      const s = String(x.primary_status || x.status || '');
      const kind = /^(ELIGIBLE|ENABLED)$/.test(s) ? 'success' : /PAUSED|PENDING|LIMITED/.test(s) ? 'warning' : 'neutral';
      return U.pill(kind, s ? s.toLowerCase().replace(/_/g, ' ') : '–');
    };
    out.campaigns = U.card({ title: 'Campaigns in Google Ads', sub: cfgOk ? `Read only at the last Google Ads sync · ${campRule}` : '', right: U.srcPill('google_ads', 'configuration'),
      body: !cfg ? U.empty('No Google Ads configuration yet', 'It is read at every Google Ads sync.') : !cfgOk ? U.empty('Configuration not available', 'The last Google Ads sync could not read it.') : !camps.length ? U.empty(`No ${c.name} campaign in Google Ads`, latam ? 'A LATAM campaign shows here after the next Google Ads sync.' : `A campaign whose name starts with ${prefix} shows here after the next Google Ads sync.`) : U.table([
        { t: 'Campaign', f: (x) => `<code>${U.esc(x.campaign)}</code>` },
        { t: 'Status', f: statusPill },
        { t: 'Dates', tz: U.tzFor(['google_ads']), f: (x) => `${U.esc(x.start || '–')} → ${U.esc(x.end || 'no end')}` },
        { t: 'Daily budget', num: 1, f: (x) => (x.budget == null ? '–' : `${U.esc(x.currency || '')} ${U.fmt(x.budget)}${x.budget_usd != null ? ` · ${U.money(x.budget_usd)}` : ''}`) },
        { t: 'Bidding', f: (x) => words(x.bidding) },
        { t: 'Countries', f: (x) => (x.countries && x.countries.length ? U.esc(x.countries.join(', ')) : '<b>All countries</b>') + (x.excluded_countries && x.excluded_countries.length ? ` · excluded ${U.esc(x.excluded_countries.join(', '))}` : '') },
        { t: 'Languages', f: (x) => U.esc((x.languages || []).join(', ') || 'All') },
        { t: 'Live ads', num: 1, f: (x) => `${U.fmt(adsOf(x).filter(live).length)} of ${U.fmt(adsOf(x).length)}` },
        // Live and approved (2026-12-13): the ads that can serve once the campaign is eligible. 0 = the campaign shows nothing.
        { t: 'Live and approved', num: 1, f: (x) => { const n = adsOf(x).filter((a) => live(a) && /^APPROVED/.test(a.approval || '')).length; return n ? U.fmt(n) : U.pill('danger', '0'); } },
        // The brand check fits a competitor campaign (Rocket, Anything); Global ads do not need to say "Global".
        ...(latam || c.key === 'global' ? [] : [{ t: `Live ads naming ${c.name}`, num: 1, f: (x) => U.fmt(adsOf(x).filter((a) => live(a) && namesBrand(a)).length) }]),
        { t: 'Not approved', num: 1, f: (x) => { const n = adsOf(x).filter((a) => a.approval && a.approval !== 'APPROVED').length; return n ? U.pill('warning', String(n)) : '0'; } },
      ], camps) + '<p class="card-note">As configured in Google Ads, read without changing anything. No country means the campaign shows in every country. Live = ad and ad group enabled; it serves while the campaign is eligible. Live and approved = live and approved by Google (approved or approved limited); with 0 the campaign shows no ad. Not approved counts every ad, live or paused. Paused ads that Google rejected or that open an old /start/{language} page are old ads and are left out. Budgets in US dollars at the conversion used for spend.</p>' });

    // Each ad with its sessions and accounts, by the utm_campaign and utm_content of the URL it opens (final URL + the nearest
    // final URL suffix: ad, ad group, campaign, account), so campaigns that share a utm_content (search_01) stay apart.
    const acct = ((latestSnap('ads_config_account') || {}).rows || [])[0] || {}, campOf = new Map(((cfg && cfg.rows) || []).map((x) => [x.campaign_id, x]));
    const adUtm = (a) => { const s = a.final_url_suffix || a.ad_group_final_url_suffix || (campOf.get(a.campaign_id) || {}).final_url_suffix || acct.final_url_suffix || '', f = String((a.final_urls || [])[0] || ''); let u = null; try { u = new URL(f + (s ? (f.includes('?') ? '&' : '?') + s : '')); } catch (e) { u = null; } return { campaign: (u && u.searchParams.get('utm_campaign')) || a.campaign, content: (u && u.searchParams.get('utm_content')) || null }; };
    const adKey = (campaign, content) => `${String(campaign || '').trim().toLowerCase()}|${!content || /^\(not set\)$/i.test(String(content).trim()) ? '' : String(content).trim()}`;
    const sessByAd = group(rSess.filter((r) => P.platform(r.source, r.medium) === 'google_ads'), (r) => adKey(r.campaign, r.content), (r) => r.sessions);
    const accByAd = group((rAcc || []).filter(isGoogleAds), (r) => adKey(r.campaign, r.content), (r) => r.people);
    // An ad with no utm_content: only a live one gets its campaign's visits and accounts that came with no utm_content.
    const adRows = ads.map((a) => { const u = adUtm(a), isLive = live(a), k = adKey(u.campaign, u.content), counted = !!u.content || isLive; return { ...a, content: u.content, isLive, brandWords: namesBrand(a), sessions: counted ? sessByAd.get(k) || 0 : null, accounts: counted && rAcc ? accByAd.get(k) || 0 : null }; })
      .sort((x, y) => (y.isLive - x.isLive) || ((y.sessions || 0) - (x.sessions || 0)) || String(x.ad_group).localeCompare(String(y.ad_group)));
    const state = (a) => (a.isLive ? U.pill('success', 'Live') : a.ad_group_status !== 'ENABLED' ? U.pill('neutral', 'Group paused') : U.pill('neutral', 'Ad paused'));
    // Paused ads do not serve: the table shows the live ones and keeps the paused ones folded below (2026-12-14).
    const liveRows = adRows.filter((a) => a.isLive), pausedRows = adRows.filter((a) => !a.isLive);
    out.ads = U.card({ title: 'Ads · Google Search', sub: ads.length ? `${U.fmt(adRows.filter((a) => a.isLive).length)} live of ${U.fmt(ads.length)} · sessions (GA4) and accounts (PostHog) by the ad's utm_campaign and utm_content · ${win}` : '', right: U.srcPill('google_ads', 'configuration'),
      body: !ads.length ? U.empty(`No ${c.name} ads in Google Ads`, cfg ? '' : 'The configuration is read at every Google Ads sync.') : ((cols) => (liveRows.length ? U.table(cols, liveRows) : U.empty(`No live ${c.name} ads`, 'Every ad of the campaign is paused.')) + (pausedRows.length ? `<details class="more"><summary><i class="fa-solid fa-chevron-right"></i> ${U.fmt(pausedRows.length)} paused ${pausedRows.length === 1 ? 'ad' : 'ads'} (not serving)</summary>${U.table(cols, pausedRows)}</details>` : ''))([
        { t: 'Ad group', f: (a) => U.esc(a.ad_group || '–') },
        { t: 'Ad (utm_content)', f: (a) => (a.content ? `<code>${U.esc(a.content)}</code>` : a.isLive ? U.pill('warning', 'No utm_content') : '<span class="text-muted">No utm_content</span>') },
        { t: 'State', f: state },
        ...(latam || c.key === 'global' ? [] : [{ t: `Names ${c.name}`, f: (a) => (a.brandWords ? U.pill('warning', 'Yes') : '<span class="text-muted">No</span>') }]),
        { t: 'Review', f: (a) => words(a.approval) },
        { t: 'Sessions', num: 1, f: (a) => (a.sessions == null || !utmSnap ? '–' : U.fmt(a.sessions)) },
        { t: 'Accounts', num: 1, f: (a) => (a.accounts == null ? '–' : U.fmt(a.accounts)) },
      ]) + (adRows.some((a) => a.isLive && !a.content) ? '<p class="card-note">No utm_content = the URL the ad opens has utm_campaign but no utm_content, so its visits and accounts can only be told apart by campaign: a live ad without it shows its campaign\'s visits and accounts that came with no utm_content. Add utm_content to the ad\'s final URL in Google Ads to count each ad on its own.</p>' : '') + (latam || c.key === 'global' ? '' : `<p class="card-note">Names ${U.esc(c.name)} = a headline or description mentions ${U.esc(c.product || c.name)}. Google's approval does not replace the legal check for those ads.</p>`) });

    // LinkedIn Ads of the campaign: every <campaign> LinkedIn Ads campaign in the dates, with the post it boosts
    // (lib/connectors.js <key>_boosts joined with the 'linkedin' posts snapshot). A boost made from the page is a campaign
    // named "Boost Post …", read as the campaign's because the boosted post's link is. A boost keeps the post's own link,
    // so its visits and accounts cannot be told apart from the post's organic ones.
    const liKey = c.sources ? c.sources.linkedin_ads : 'linkedin_ads';
    const boostRows = ((D.snap('linkedin_ads', `${c.key}_boosts`) || {}).rows) || [];
    const pagePosts = ((D.snap('linkedin', 'posts') || {}).rows) || [];
    const boostPrefix = latam ? null : `${c.prefix}-boost · `;
    const liCamps = liKey ? [...new Set(D.M().filter((r) => r.source === liKey && r.dim === 'campaign' && r.date >= from && r.date <= to).map((r) => r.dim_value))] : [];
    const liRows = liCamps.map((campaign) => {
      const sum = (m) => D.sum(liKey, m, (r) => r.dim_value === campaign, from, to) || 0;
      const b = boostRows.find((x) => x.campaign === campaign), post = b ? pagePosts.find((p) => p.urn === b.post_urn) || null : null;
      const piece = post && post.utm_content ? String(post.utm_content) : null;
      const same = (r) => piece && String(r.content || '') === piece && /linkedin/i.test(String(r.source || ''));
      return { campaign, post, piece, impressions: sum('ad_impressions'), clicks: sum('ad_clicks'), spend: sum('ad_spend'),
        sessions: piece ? sessionsOf(rSess.filter(same)) : null, accounts: piece && rAcc ? people(rAcc.filter(same)) : null };
    }).sort((x, y) => y.spend - x.spend);
    out.linkedin = !liRows.length ? '' : U.card({ title: 'Ads · LinkedIn', sub: `${U.fmt(liRows.length)} ${liRows.length === 1 ? 'campaign' : 'campaigns'} · Campaign Manager impressions, clicks to the landing and spend, in US dollars · ${win}`, right: U.srcPill('linkedin_ads', 'campaigns'),
      body: U.table([
        { t: 'Campaign', f: (r) => U.esc(boostPrefix && String(r.campaign).startsWith(boostPrefix) ? String(r.campaign).slice(boostPrefix.length) : String(r.campaign)) + (r.post ? `<div class="text-muted">Boosts: ${U.esc(String(r.post.title || r.post.urn).slice(0, 90))}${r.piece ? ` · piece <code>${U.esc(r.piece)}</code>` : ''}</div>` : '') },
        { t: 'Impressions', num: 1, f: (r) => U.fmt(r.impressions) },
        { t: 'Clicks', num: 1, f: (r) => U.fmt(r.clicks) },
        { t: 'CTR', num: 1, f: (r) => U.pct(r.impressions ? r.clicks / r.impressions : null) },
        { t: 'Spend', num: 1, f: (r) => U.money(r.spend) },
        { t: 'CPC', num: 1, f: (r) => U.money(P.cost(r.spend, r.clicks)) },
        { t: 'Sessions (post link)', num: 1, f: (r) => (r.sessions == null || !utmSnap ? '–' : U.fmt(r.sessions)) },
        { t: 'Accounts (post link)', num: 1, f: (r) => (r.accounts == null ? '–' : U.fmt(r.accounts)) },
      ], liRows) + (latam ? '<p class="card-note">LinkedIn Ads campaigns read as LATAM: every campaign of the account that is not Rocket, Lovable, Anything.com or Global launch (no from-rocket, from-lovable, from-emergent, ready-, from-anything or launch_ outside LATAM name, no boost of their posts). Clicks = clicks to the landing. A boost keeps the post\'s own link, so Sessions and Accounts are those of the post link, organic and paid together.</p>' : `<p class="card-note">LinkedIn Ads campaigns read as ${U.esc(c.name)}: a name starting with ${prefix}, or a boost of a ${U.esc(c.name)} post of the page (its link carries a ${prefix} campaign or opens ${landingLabel}). Clicks = clicks to the landing. A boost keeps the post's own link, so Sessions and Accounts are those of the post link, organic and paid together.</p>`) });

    // The landing, whatever the origin of the visit.
    const lGroups = D.group(lRows, (r) => [r.source, r.medium, r.campaign].join('\u0001'), ['sessions', 'engaged_sessions', 'key_events'])
      .map((r) => { const [source, medium, campaign] = r.key.split('\u0001'); return { ...r, source, medium, campaign, mine: CH.isCampaign(c.key, campaign) }; })
      .sort((a, b) => (b.mine - a.mine) || (b.sessions - a.sessions));
    const lByKey = new Map();
    for (const r of lRows) { const k = [r.source, r.medium, r.campaign].join('\u0001'); if (!lByKey.has(k)) lByKey.set(k, []); lByKey.get(k).push(r); }
    out.landing = U.card({ title: latam ? 'Landing · go.think4ever.com without /rocket, /lovable, /ready, /anything and the /start pages outside LATAM' : `Landing · ${c.landingLabel}`, right: U.srcPill('ga4', 'entry page'),
      sub: lSessions ? `${U.fmt(lSessions)} sessions · ${U.fmt(lMine)} with ${withCamp} · ${U.fmt(lSessions - lMine)} ${latam ? 'with a Rocket, Lovable, Anything.com or Global launch campaign' : 'with no UTM or another campaign'} · English ${U.fmt(lSessions - lEs)} · /es ${U.fmt(lEs)} · ${win}` : win,
      body: !utmSnap ? U.awaiting('ga4') : !lGroups.length ? U.empty(`No sessions on ${latam ? landingName : c.landingLabel} in these dates`, `The ${U.esc(c.name)} campaign ${startWord(c)} on ${U.esc(U.dshort(c.start))}.`) : U.table([
        { t: 'Source / medium', f: (r) => `${U.esc(r.source)} / ${U.esc(r.medium)}` },
        { t: 'Campaign', f: (r) => `<code>${U.esc(r.campaign)}</code>` },
        { t: `${c.name} channel`, f: (r) => (r.mine ? U.pill('info', 'Yes') : '<span class="text-muted">No</span>') },
        { t: 'Sessions', num: 1, f: (r) => U.fmt(r.sessions) },
        { t: 'Engagement', num: 1, f: (r) => U.pct(r.sessions ? r.engaged_sessions / r.sessions : null) },
        { t: 'Key events', num: 1, f: (r) => U.fmt(r.key_events) },
        { t: 'Avg. time on site', num: 1, f: (r) => { const t = timeOf(lByKey.get(r.key)); return t ? U.duration(t.avg) : '–'; } },
      ], lGroups.slice(0, 30)) + `<p class="card-note">Every GA4 session that entered on ${landingName}, whatever its UTM${S.exInt ? ', tests excluded' : ''}. ${latam ? 'Sessions with a Rocket, Lovable, Anything.com or Global launch campaign do not count in the LATAM channel; sessions with no entry page are left out.' : `Only campaigns starting with ${prefix} count in the ${U.esc(c.name)} channel.`} Accounts cannot be split by entry page, because the sign-up keeps the UTM and not the page.${lGroups.length > 30 ? ` Top 30 of ${U.fmt(lGroups.length)} rows.` : ''}</p>` });

    // Day by day, every paid campaign of the campaign (all platforms added up).
    const dSpend = sumDays('ad_spend'), dClicks = sumDays('clicks'), dImpr = sumDays('ad_impressions');
    const platKeys = new Set(PLATFORMS.map((p) => p.key)), platSrcs = new Set(PLATFORMS.map((p) => p.src));
    const dSess = D.byDay('ga4', 'ga_paid_sessions', from, to, (r) => platKeys.has(r.dim_value));
    const dAcc = {};
    for (const r of D.M()) {
      if (r.source !== 'posthog' || r.metric !== 'ph_accounts_utm' || r.dim !== 'utm' || r.date < from || r.date > to) continue;
      const [source, medium, campaign] = String(r.dim_value || '').split('|');
      if (isAds({ source, medium, campaign })) dAcc[r.date] = (dAcc[r.date] || 0) + (Number(r.value) || 0);
    }
    // From the first day any paid campaign reported (Meta ran before the Rocket Google Search campaign), at the latest the start.
    const firstPaid = D.M().filter((r) => platSrcs.has(r.source) && r.metric === 'ad_spend' && r.date).reduce((m, r) => (r.date < m ? r.date : m), c.start);
    const days = to < firstPaid ? [] : U.days(from > firstPaid ? from : firstPaid, to).reverse();
    // Builders per day: first builder step on that day, first-touch UTM from the campaign's ads.
    const dBld = {}, bldOk = D.covered('posthog', 'activated_utm_coverage', from, to);
    for (const r of D.M()) {
      if (r.source !== 'posthog' || r.metric !== 'ph_activated_utm' || r.dim !== 'utm' || r.date < from || r.date > to) continue;
      const [source, medium, campaign] = String(r.dim_value || '').split('|');
      if (isAds({ source, medium, campaign })) dBld[r.date] = (dBld[r.date] || 0) + (Number(r.value) || 0);
    }
    // Cost per builder by week (the ads plan, 2026-12-14), Monday to Sunday, every paid campaign of the campaign added up.
    const monday = (d) => { const t = new Date(`${d}T00:00:00Z`); return new Date(t.getTime() - ((t.getUTCDay() + 6) % 7) * 864e5).toISOString().slice(0, 10); };
    const weeks = new Map();
    for (const d of days) {
      const w = weeks.get(monday(d)) || { week: monday(d), first: d, last: d, spend: 0, accounts: 0, builders: 0 };
      w.spend += dSpend[d] || 0; w.accounts += dAcc[d] || 0; w.builders += dBld[d] || 0;
      if (d < w.first) w.first = d;
      if (d > w.last) w.last = d;
      weeks.set(w.week, w);
    }
    const wRows = [...weeks.values()].sort((a, b) => (a.week < b.week ? 1 : -1));
    const perBuilder = (w) => (w.builders ? w.spend / w.builders : null);
    const rule = (w) => (!w.spend ? '<span class="text-muted">No spend</span>'
      : !w.builders ? (w.spend >= 250 ? U.pill('danger', 'USD 250, no builder') : '<span class="text-muted">No builder yet</span>')
        : perBuilder(w) < 150 ? U.pill('success', 'Under USD 150') : perBuilder(w) <= 250 ? U.pill('warning', 'USD 150 to 250') : U.pill('danger', 'Over USD 250'));
    out.weekly = U.card({ title: `Cost per builder by week · paid ${c.name} ads`, sub: `Monday to Sunday · ${win}`, right: U.srcPill('posthog', 'builders'),
      body: !wRows.length ? U.empty('No campaign weeks in this range', U.esc(startNote)) : !bldOk ? U.awaiting('posthog') : U.table([
        { t: 'Week', f: (w) => U.esc(`${U.dshort(w.first)} to ${U.dshort(w.last)}`) },
        { t: 'Spend', num: 1, f: (w) => U.money(w.spend) },
        { t: 'Accounts', num: 1, f: (w) => (rAcc ? U.fmt(w.accounts) : '–') },
        { t: 'Builders', num: 1, f: (w) => U.fmt(w.builders) },
        { t: 'Builders per 100 accounts', num: 1, f: (w) => (w.accounts && rAcc ? (w.builders / w.accounts * 100).toFixed(1) : '–') },
        { t: 'Cost per builder', num: 1, f: (w) => (w.builders ? U.money(P.cost(w.spend, w.builders)) : '–') },
        { t: 'Plan rule', f: rule },
      ], wRows) + `<p class="card-note">Builders = people whose first builder step (finished analysis, imported code, built screens or published an app) fell in the week and whose first-touch UTM is a paid ${U.esc(c.name)} ad: the same steps as the BuilderActivated event sent to Meta, internal excluded. Spend = every paid ${U.esc(c.name)} campaign. Plan rule (ads plan of Dec 14): a line that spends USD 250 without a builder stops; under USD 150 per builder for two weeks it grows 30%; between USD 150 and 250 it holds. A builder can come days after the account, so the latest week reads low.</p>` });
    // GA4 and PostHog take hours to process a day, so today's sessions and accounts read low until the next day's sync.
    const todayNote = days.includes(U.today()) ? `<p class="card-note">Today's numbers (${U.esc(U.today())}) are not final: landing sessions and accounts show tomorrow, after the morning sync, because GA4 and PostHog take several hours to process a day. Google Ads also reports with a few hours of delay.</p>` : '';
    out.daily = U.details(`Paid ${c.name} ads by day`, `${U.fmt(days.length)} ${days.length === 1 ? 'day' : 'days'}`, days.length ? todayNote + U.table([
      { t: 'Date', tz: U.tzFor(['google_ads', 'meta', 'reddit_ads', 'tiktok_ads', 'linkedin_ads', 'ga4', 'hubspot', 'posthog']), f: (d) => U.esc(d) },
      { t: 'Impressions', num: 1, f: (d) => U.fmt(dImpr[d] || 0) },
      { t: 'Clicks', num: 1, f: (d) => U.fmt(dClicks[d] || 0) },
      { t: 'Spend', num: 1, f: (d) => U.money(dSpend[d] || 0) },
      { t: 'Landing sessions', num: 1, f: (d) => (adSessions == null ? '–' : U.fmt(dSess[d] || 0)) },
      { t: 'Accounts', num: 1, f: (d) => (rAcc ? U.fmt(dAcc[d] || 0) : '–') },
      { t: 'Cost per account', num: 1, f: (d) => (dAcc[d] ? U.money(P.cost(dSpend[d] || 0, dAcc[d])) : '–') },
      { t: 'Builders', num: 1, f: (d) => (bldOk ? U.fmt(dBld[d] || 0) : '–') },
    ], days) : U.empty('No campaign days in this range', U.esc(startNote)));

    out.win = win;
    out.startNote = startNote;
    return out;
  }

  // Results by piece for the campaign: Acquisition's table (A.piecesCard, views/acquisition.js) kept to the campaign's
  // UTMs, with a filter for one of its campaigns. The choice is kept in the browser (A.store), and changing it redraws
  // this card only.
  const piecesKey = (c) => `t4e-growth-${c.key}-pieces-campaign`;
  const pieces = (c) => `<section class="section">${A.piecesCard({ from: A.S.from, to: A.S.to, keep: (r) => A.channels.isCampaign(c.key, r.campaign),
    scope: c.key === 'latam' ? 'LATAM UTMs only (not from-rocket, from-lovable, from-emergent, ready-, from-anything or launch_ outside LATAM)' : `${c.name} UTMs only (campaign ${tagOf(c)}…)`,
    note: c.key === 'latam' ? 'Only LATAM UTMs: every campaign that is not Rocket, Lovable, Anything.com or Global launch.' : `Only ${c.name} UTMs: campaigns starting with ${tagOf(c)}, the ${c.name} channel.`, filter: { key: piecesKey(c), all: `All ${c.name} campaigns` }, expected: c.pieces || [] })}</section>`;

  // Before the start day the tab says when it fills in, above whatever the sources already hold.
  function soon(c) {
    const U = A.ui;
    if (U.today() >= c.start) return '';
    return `<section class="section">${U.card({ title: `${c.name} starts on ${U.dshort(c.start)}`,
      body: U.empty('No campaign data yet', `This tab fills in from ${U.esc(U.dshort(c.start))}: paid campaigns whose name starts with <code>${U.esc(tagOf(c))}</code> on the same Google Ads, Meta and LinkedIn Ads accounts as Rocket, GA4 sessions on go.think4ever.com ${U.esc(c.landingLabel)}, and PostHog accounts whose first-touch campaign starts with <code>${U.esc(tagOf(c))}</code>.`, c.icon || 'calendar') })}</section>`;
  }
  const wrap = (html) => (html ? `<section class="section">${html}</section>` : '');

  // The tabs. Each one reads the cards it needs for the campaign of the tab.
  const SECTIONS = {
    executive: (c, k) => soon(c)
      + A.ui.section(`${c.product || c.name} campaign`, c.key === 'latam'
        ? `${k.win} · LATAM = every campaign and visit that is not Rocket, Lovable, Anything.com or Global launch: their campaigns, landings and accounts are read in their own tabs.`
        : `${k.win} · ${A.ui.esc(c.name)} = campaigns starting with ${A.ui.esc(tagOf(c))}, read apart from LATAM: their spend never counts in LATAM spend or cost per account.${A.ui.esc(k.startNote)}`, k.kpis)
      + A.ui.section('Cost per account by ad platform', `${k.win} · each platform's spend ÷ the accounts whose first-touch UTM is its ads · an upper bound: sign-ups that lost the UTM are not counted`, k.costs)
      + A.ui.section('Cost per builder', `${k.win} · each platform's spend ÷ the people whose first builder step came from its ads, and every paid ${A.ui.esc(c.name)} ad by week against the plan's rule`, k.builderCosts + k.weekly)
      + A.ui.section('Funnel', `${k.win} · seven steps from impression to project, the same as Overview, for the ${A.ui.esc(c.name)} landing`, k.funnel)
      + A.ui.section('Details', `Day by day, every paid ${A.ui.esc(c.name)} campaign (Google Ads, Meta, LinkedIn Ads)`, `<div class="detail-group">${k.daily}</div>`),
    acquisition: (c, k) => soon(c)
      + A.ui.section(`Where ${c.name} visitors come from`, `${k.win} · every channel with ${c.key === 'latam' ? 'a LATAM campaign or no UTM' : `a ${A.ui.esc(tagOf(c))} campaign`}, paid and organic, and the ads as configured`, k.channels)
      // Where the campaign is serving, by country (views/campaignGeo.js, 2026-12-08).
      + (A.campaignGeo ? A.ui.section(`Where ${c.name} is serving`, `${k.win} · by country, one layer at a time: where its ads were seen and clicked and where the money went (Google Ads, Meta, LinkedIn Ads), where its visits came from (GA4) and where its accounts signed up (PostHog)`, A.campaignGeo(c)) : '')
      + wrap(k.campaigns) + wrap(k.ads) + wrap(k.linkedin),
    conversion: (c, k) => soon(c)
      + A.ui.section('Funnel', `${k.win} · seven steps from impression to project, for the ${A.ui.esc(c.name)} landing`, k.funnel)
      + (A.landingCards ? A.ui.section('Sign-up attempts', `Whether each origin of ${A.ui.esc(c.name)} visits tries to sign up (GA4, the dates picked)`, A.landingCards.attempts(c.key)) : ''),
    social: (c) => soon(c) + pieces(c) + (A.socialAccounts ? A.socialAccounts(c.key) : '') + (A.postsCard ? A.postsCard(c.key) : ''),
    landing: (c, k) => soon(c)
      + A.ui.section(`${c.name} landing`, `${k.win} · go.think4ever.com ${c.key === 'latam' ? 'without /rocket, /lovable, /ready, /anything and the /start pages outside LATAM' : A.ui.esc(c.landingLabel)}, every visit whatever its origin`, k.landing)
      + (A.landingScope ? A.landingScope(c.key) : ''),
  };
  function mount(el) {
    const c = current();
    el.addEventListener('change', (e) => {
      const select = e.target.closest('[data-pieces-filter]');
      if (!select) return;
      A.store(select.dataset.piecesFilter, select.value);
      const box = document.createElement('div');
      box.innerHTML = pieces(c);
      select.closest('section.section').replaceWith(box.firstElementChild);
    });
    if (A.bindPosts) A.bindPosts(el, c.key);
    if (A.campaignGeo && A.campaignGeo.bind) A.campaignGeo.bind(el, c);
  }
  const TITLES = { executive: 'Executive', acquisition: 'Acquisition', conversion: 'Conversion', social: 'Social and Paid', landing: 'Landing' };
  for (const [section, draw] of Object.entries(SECTIONS)) {
    A.views[`campaign-${section}`] = { title: TITLES[section], render: () => { const c = current(); return draw(c, cards(c)); }, mount };
  }
  A.campaignCards = (key) => cards(A.channels.campaign(key));
})(window.App);
