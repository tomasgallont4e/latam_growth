'use strict';
/* Rocket: the Rocket.new campaign read apart from LATAM, laid out like Overview and Acquisition (added 2026-12-03,
   Research). Rocket = any campaign starting with from-rocket (public/js/channels.js isRocketCampaign), wherever it
   comes from. Its Google Search ads are google / cpc with that campaign: their spend, impressions and clicks are the
   google_ads_rocket rows (lib/latamScope.js), their landing sessions the GA4 paid sessions of that platform
   (lib/connectors.js), and they never count in LATAM. Accounts come from PostHog first-touch UTMs; the campaign
   configuration from the read-only Google Ads snapshots (ads_config, ads_config_ads). The funnel is the Overview
   funnel (A.funnelKit, views/overview.js) read for Rocket only.
   Since 2026-12-05 (Direction asked for every paid and organic Rocket campaign, so boost money follows the data) the
   ads are every paid platform with a from-rocket campaign (PLATFORMS: Google Search, Meta and LinkedIn Ads), and the
   organic impressions of the Rocket LinkedIn page posts join funnel step 1, so the top of the funnel holds every
   channel that has an impression count. The channel table puts paid and organic side by side. */
(function (A) {
  const ROCKET = 'google_ads_rocket';
  // Every paid platform of the Rocket campaigns: the campaign rows starting from-rocket that lib/latamScope.js reads
  // apart from LATAM, and the GA4 paid sessions lib/connectors.js labels the same way. parent = the stored source, to
  // tell "connected, no Rocket row in the dates" (zero) from "not connected" (pending). network = the funnel step 2
  // network (A.funnelKit.CAMPAIGNS) its visits fall in. Meta and LinkedIn Ads added 2026-12-05.
  // clicks = the click metric that means a click to the landing (Meta all-clicks also count likes and profile taps,
  // so Meta uses link clicks, like D.paidStats does for LATAM Meta).
  const PLATFORMS = [
    { key: ROCKET, parent: 'google_ads', short: 'Google', network: 'Google Ads', clicks: 'ad_clicks' },
    { key: 'meta_rocket', parent: 'meta', short: 'Meta', network: 'Meta', clicks: 'ad_link_clicks' },
    { key: 'linkedin_ads_rocket', parent: 'linkedin_ads', short: 'LinkedIn Ads', network: 'LinkedIn', clicks: 'ad_clicks' },
  ];
  const START = '2026-12-03'; // first day of from-rocket-search-en
  const ATTRIBUTION_FROM = '2026-11-06'; // first-touch UTMs reach PostHog from this day (views/acquisition.js)
  // "source|medium|campaign|content" of the PostHog by-UTM metrics (lib/connectors.js accountUtmKey) and the GA4
  // landing sign-up starts ("source|medium|campaign").
  const utmOf = (r) => { const [source = '(not set)', medium = '(not set)', campaign = '(not set)', content = '(not set)'] = String(r.dim_value || '').split('|'); return { source, medium, campaign, content }; };

  // The Rocket channels, paid and organic, in the order of the channel table. plat = the paid platform (PLATFORMS).
  const CHANNELS = [
    { key: 'google', name: 'Google Search ads', type: 'Paid', plat: ROCKET },
    { key: 'meta', name: 'Meta ads · Instagram and Facebook', type: 'Paid', plat: 'meta_rocket' },
    { key: 'linkedin_ads', name: 'LinkedIn ads', type: 'Paid', plat: 'linkedin_ads_rocket' },
    { key: 'reddit_ads', name: 'Reddit ads', type: 'Paid · spend not connected' },
    { key: 'linkedin', name: 'LinkedIn posts', type: 'Organic' },
    { key: 'meta_organic', name: 'Instagram and Facebook posts', type: 'Organic' },
    { key: 'x', name: 'X posts', type: 'Organic' },
    { key: 'reddit', name: 'Reddit posts', type: 'Organic' },
    { key: 'directory', name: 'Directories', type: 'Organic' },
    { key: 'campaign_only', name: 'Campaign only (landing Google button, older links)', type: '–' },
    { key: 'other', name: 'Other links', type: '–' },
  ];
  // The channel a from-rocket visit or account came from, by its UTM source and medium.
  function channelOf(r) {
    const s = String(r.source || '').trim().toLowerCase(), m = String(r.medium || '').trim().toLowerCase();
    const plat = A.paid.platform(r.source, r.medium);
    if (plat === 'google_ads') return 'google';
    if (plat === 'meta') return 'meta';
    if (plat === 'linkedin') return 'linkedin_ads';
    if (!s || /^\(?(not set|none|direct)\)?$/.test(s)) return 'campaign_only';
    if (/reddit/.test(s)) return A.paid.paidMedium(r.medium) ? 'reddit_ads' : 'reddit';
    if (/linkedin/.test(s)) return 'linkedin';
    if (/^(instagram|facebook|ig|fb|meta)$/.test(s)) return 'meta_organic';
    if (/^(x|twitter|t\.co)$/.test(s)) return 'x';
    if (m === 'directory' || /^(g2|saashub|producthunt|alternativeto)$/.test(s)) return 'directory';
    return 'other';
  }
  // Organic numbers of the Rocket LinkedIn page posts published in the dates (views/social.js A.isRocketPost: a link
  // with a from-rocket campaign or to the /rocket landing), lifetime as LinkedIn reports them. null until the LinkedIn
  // sync reads post links. LinkedIn reports only the company page: a share or repost of the link on a personal
  // profile has no impression count here, but its visits still count through the link's UTM.
  function rocketPosts(from, to) {
    const posts = A.D.snap('linkedin', 'posts');
    if (!posts || !A.isRocketPost || !(posts.rows || []).some((r) => r.media)) return null;
    const rows = (posts.rows || []).filter((r) => r.date >= from && r.date <= to && r.impressions != null && A.isRocketPost(r));
    const sum = (k) => rows.reduce((s, r) => s + (Number(r[k]) || 0), 0);
    return { posts: rows.length, impressions: sum('impressions'), clicks: sum('clicks') };
  }
  // Each paid platform's Rocket numbers in the dates (D.paidStats) and their sum, in US dollars. A platform whose
  // source is connected but has no Rocket row in the dates reads 0; one never connected stays null (pending).
  function paidRocket(from, to) {
    const D = A.D;
    const rows = PLATFORMS.map((p) => {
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

  // People of the Rocket channel who started signing up on the landing, measured in GA4 (Google button or email
  // form) by the session's from-rocket campaign. A reference for the note under the funnel, like Overview's.
  function landingStarts(from, to) {
    const D = A.D, CH = A.channels, cov = D.covered('ga4', 'landing_signup_start', from, to);
    if (!cov || !cov.since || cov.since > to) return null;
    const start = from < cov.since ? cov.since : from;
    return { n: D.sum('ga4', 'ga_signup_start_users', (r) => { const u = utmOf(r); return CH.isRocketCampaign(u.campaign) && !CH.isTest(u); }, start, to), from: start };
  }
  // Unique portal accounts of the Rocket channel with a signed_in day in the window: Overview's uniqueLogins, kept to
  // the rows whose first-touch campaign starts with from-rocket. null until product usage carries that campaign.
  function logins(from, to) {
    const snaps = (A.S.data && A.S.data.snapshots) || [];
    const head = snaps.filter((x) => x.source === 'posthog' && x.key === 'product_usage' && x.rows && x.rows[0] && x.rows[0].available === true)
      .sort((a, b) => String(b.pulled_at || b._at || '').localeCompare(String(a.pulled_at || a._at || '')))[0];
    if (!head || head.from > from || head.rows[0].first_touch_campaign !== true) return null;
    const rows = snaps.filter((x) => x.source === 'posthog' && /^product_usage_\d+$/.test(String(x.key || '')) && x.from === head.from && x.to === head.to).flatMap((x) => x.rows || []);
    return rows.filter((r) => !r.internal && A.channels.isRocketCampaign(r.campaign) && (r.signin_days || []).some((d) => d >= from && d <= to)).length;
  }

  // The Overview funnel (views/overview.js funnelSteps) for the Rocket landing: the same 7 steps with the same names,
  // groups, flags, targets and notes (A.funnelKit), each one read for Rocket only:
  //   1 Impressions: every paid platform, campaigns starting from-rocket (PLATFORMS), plus the organic impressions of
  //       the Rocket LinkedIn page posts published in the dates.
  //   2-3 Clicks to the landing and Landing sessions: GA4 sessions that entered on /rocket or /rocket/es (utm_attribution
  //       has the entry page, Overview's go-host report does not), split by Overview's UTM networks, tests out.
  //   4-7 Started sign-up, Accounts created, Logins, Projects created: PostHog people whose first-touch campaign starts
  //       with from-rocket (the Rocket channel), from the day first-touch UTMs reach PostHog. A sign-up keeps the
  //       campaign and not the entry page, so the campaign is what ties the account to the landing.
  function funnelSteps(from, to) {
    const D = A.D, U = A.ui, CH = A.channels, K = A.funnelKit;
    const add = (parts) => parts.reduce((s, v) => s + (Number(v) || 0), 0);
    const steps = [];
    // 1. Impressions: every paid platform's Rocket campaigns plus the organic Rocket LinkedIn page posts. Pending,
    // never 0, while none of them has reported a Rocket day inside the window.
    const reported = (key) => D.M().some((r) => r.source === key && r.metric === 'ad_impressions' && r.date >= from && r.date <= to);
    const imp = PLATFORMS.map((p) => ({ label: p.short, network: p.network, n: reported(p.key) ? D.sum(p.key, 'ad_impressions', null, from, to) : null }));
    const posts = rocketPosts(from, to);
    if (posts && posts.posts) imp.push({ label: 'LinkedIn page posts (organic)', network: 'LinkedIn', n: posts.impressions, organic: true });
    const impKnown = imp.filter((x) => x.n != null);
    const impSrc = `${impKnown.filter((x) => x.n > 0).map((x) => `${x.label} ${U.fmt(x.n)}`).join(' · ') || 'Google Ads · Meta · LinkedIn Ads'} · paid campaigns starting from-rocket and Rocket LinkedIn page posts`;
    if (impKnown.length) steps.push({ name: 'Impressions', src: impSrc, n: add(impKnown.map((x) => x.n)), parts: imp });
    else {
      const why = to < START ? `The campaign started on ${U.dshort(START)}` : PLATFORMS.some((p) => D.has(p.key, 'ad_impressions') || D.has(p.parent, 'ad_impressions')) ? 'Pending · daily sync limit reached' : 'No ad platform has reported';
      steps.push({ name: 'Impressions', src: impSrc, n: null, note: why, parts: imp });
    }
    steps[0].group = 'Ads';
    // 2. Clicks to the landing: landing sessions with the UTM of a campaign network (Meta Ads, Google Ads, LinkedIn).
    // The same rows Overview takes out of the LATAM landing (D.rocketLandingRows), so the two funnels add up.
    const landing = D.rocketLandingRows(from, to);
    const utm = landing ? landing.filter((r) => !CH.isTest(r)) : null;
    const byChannel = utm ? K.CAMPAIGNS.map((c) => ({ label: c.label, n: add(utm.filter(c.match).map((r) => r.sessions)) })) : null;
    const visits = byChannel ? add(byChannel.map((c) => c.n)) : null;
    const utmTotal = utm ? add(utm.map((r) => r.sessions)) : 0;
    // Visits from a network with impressions in step 1 come from what step 1 counted. Visits from a network with no
    // impression count in the dates (for example a link on a personal LinkedIn profile when no page post or LinkedIn
    // ad ran) are kept apart, and the step % uses only the counted ones (pctN), so a step never compares visits with
    // impressions it does not hold.
    const counted = new Set(imp.filter((x) => x.n > 0).map((x) => x.network));
    const orphans = byChannel ? byChannel.filter((c) => c.n > 0 && !counted.has(c.label)) : [];
    const nowNets = byChannel ? byChannel.filter((c) => c.n > 0 && counted.has(c.label)).map((c) => c.label) : [];
    const pastVisits = add(orphans.map((c) => c.n));
    const past = visits > 0 && pastVisits > 0 ? { visits: pastVisits, current: visits - pastVisits, share: pastVisits / visits, channels: orphans.map((c) => c.label), unit: 'visits', base: 'impressions',
      label: 'with no impression count', nowLabel: 'from channels in step 1', nowName: `Channels with impressions in step 1${nowNets.length ? ` · ${nowNets.join(', ')}` : ''}`, pastName: `No impression count · ${orphans.map((c) => c.label).join(', ')}` } : null;
    steps.push({ name: 'Clicks to the landing', src: 'GA4 · sessions that entered on /rocket or /rocket/es with the UTM of Meta Ads · Google Ads · LinkedIn', n: visits, byChannel, past, pctN: past ? past.current : undefined, note: 'GA4 landing report not synced yet; not zero' });
    // 3. Landing sessions: every session that entered on /rocket or /rocket/es, whatever its origin, tests out.
    const onSite = K.onSiteFlags(visits, utmTotal, utm), lSrc = 'GA4 · go.think4ever.com/rocket and /rocket/es';
    steps.push(utm ? { name: 'Landing sessions', src: lSrc, n: utmTotal, ...onSite } : { name: 'Landing sessions', src: lSrc, n: null, note: 'GA4 landing report not synced yet; not zero', ...onSite });
    // 4-7. The Rocket channel in PostHog, internal excluded (non-Internal rows, like Overview).
    const aFrom = from > ATTRIBUTION_FROM ? from : ATTRIBUTION_FROM, attrOk = aFrom <= to;
    const pending = attrOk ? 'Waiting for the next PostHog sync; not zero' : `First-touch UTMs reach PostHog from ${U.dshort(ATTRIBUTION_FROM)}`;
    const rocketRow = (r) => { const u = utmOf(r); return r.dim === 'utm' && CH.isRocketCampaign(u.campaign) && !CH.isTest(u); };
    const people = (metric, coverage) => (attrOk && D.covered('posthog', coverage, aFrom, to) ? D.sum('posthog', metric, rocketRow, aFrom, to) : null);
    const tag = 'first-touch campaign from-rocket';
    steps.push({ name: 'Started sign-up', src: `PostHog · registration started or account created · External · ${tag}`, n: people('ph_signup_starts_utm', 'signup_start_utm_coverage'),
      landingStarts: landingStarts(from, to), note: pending });
    steps.push({ name: 'Accounts created', src: `PostHog · first account_created or $identify · External · ${tag}`, n: people('ph_accounts_utm', 'account_utm_coverage'), note: pending,
      why: 'some started before these dates', over: 'an account created in these dates can have started signing up before them' });
    steps.push({ name: 'Logins', src: `PostHog · signed_in · unique people, internal excluded · ${tag}`, n: attrOk ? logins(aFrom, to) : null, note: pending, ...K.LOGINS_ASIDE });
    // Projects: unique projects (one portal user + project_id), internal excluded, the same rows as Overview's step 7
    // (lib/connectors.js ph_projects_utm). A coverage without unit 'project' is the old event count (read until
    // 2026-12-04), so the step waits for the next sync instead of showing it.
    const projCov = attrOk && D.covered('posthog', 'projects_utm_coverage', aFrom, to);
    steps.push({ name: 'Projects created', src: `PostHog · project_created · unique projects, internal excluded · ${tag}`, n: projCov && projCov.unit === 'project' ? people('ph_projects_utm', 'projects_utm_coverage') : null, note: pending,
      why: 'older accounts build too, some several', over: 'counts every project created in these dates, also by accounts created earlier, and an account can create several' });
    return K.applyTargets(steps);
  }
  A.rocketFunnel = funnelSteps;

  function render() {
    const U = A.ui, C = A.charts, D = A.D, S = A.S, CH = A.channels, P = A.paid;
    const from = S.from, to = S.to, win = U.win(from, to);
    const isRocket = (r) => CH.isRocketCampaign(r.campaign);
    const PAID_CH = new Set(CHANNELS.filter((c) => c.plat).map((c) => c.key));
    const isAds = (r) => isRocket(r) && PAID_CH.has(channelOf(r)); // any paid platform of PLATFORMS
    const isGoogleAds = (r) => isRocket(r) && channelOf(r) === 'google';
    const notTest = (r) => !(S.exInt && CH.isTest({ source: r.source, medium: r.medium, campaign: r.campaign }));
    const people = (rows) => (rows ? rows.reduce((s, r) => s + (Number(r.people) || 0), 0) : null);
    const sessionsOf = (rows) => rows.reduce((s, r) => s + (Number(r.sessions) || 0), 0);
    const startNote = to < START ? ` The Rocket.new Google Search campaign started on ${U.dshort(START)}: pick a range that reaches that day.` : '';

    // Ads: every paid platform's Rocket rows (paidRocket), in US dollars. A connected platform with no row = zero.
    const pr = paidRocket(from, to);
    const spend = pr.spend, impressions = pr.impressions, clicks = pr.clicks, adSessions = pr.sessions;
    const byPlat = (k, fmt) => pr.rows.filter((r) => r[k] != null && (r[k] > 0 || r.key === ROCKET)).map((r) => `${r.short} ${fmt(r[k])}`).join(' · ');
    const sumDays = (metric) => {
      const out = {};
      for (const p of PLATFORMS) {
        const d = D.byDay(p.key, metric === 'clicks' ? p.clicks : metric, from, to);
        for (const k of Object.keys(d)) out[k] = (out[k] || 0) + (Number(d[k]) || 0);
      }
      return out;
    };
    const posts = rocketPosts(from, to);

    // Accounts: PostHog first-touch UTMs, from the day they reach PostHog. Internal people are already left out.
    const aFrom = from > ATTRIBUTION_FROM ? from : ATTRIBUTION_FROM, attrOk = aFrom <= to;
    const acc = attrOk ? D.accountsByUtm(aFrom, to) : null, ver = attrOk ? D.verifiedByUtm(aFrom, to) : null;
    const rAcc = acc && acc.filter((r) => isRocket(r) && notTest(r)), rVer = ver && ver.filter((r) => isRocket(r) && notTest(r));
    const accounts = people(rAcc), verified = people(rVer);
    const adAccounts = rAcc ? people(rAcc.filter(isAds)) : null, adVerified = rVer ? people(rVer.filter(isAds)) : null;
    const accPending = attrOk ? 'Waiting for the next PostHog sync' : `First-touch UTMs are recorded from ${U.dshort(ATTRIBUTION_FROM)}`;

    // GA4 sessions: with a from-rocket campaign on any page, and every session that entered on the landing.
    const utmSnap = D.snap('ga4', 'utm_attribution');
    const utm = D.utmRows(from, to).filter(notTest);
    const rSess = utm.filter(isRocket);
    const lRows = utm.filter((r) => CH.isRocketLanding(r.landing_page));
    const lSessions = sessionsOf(lRows), lRocket = sessionsOf(lRows.filter(isRocket));
    const lEs = sessionsOf(lRows.filter((r) => /\/es\/?$/i.test(D.path(r.landing_page))));

    // Configuration, read only from Google Ads at the last sync.
    const cfg = latestSnap('ads_config'), cfgAds = latestSnap('ads_config_ads');
    const cfgOk = !!(cfg && !(cfg.rows && cfg.rows[0] && cfg.rows[0].available === false));
    const camps = cfgOk ? (cfg.rows || []).filter((c) => c.campaign && CH.isRocketCampaign(c.campaign)) : [];
    const ads = cfgAds ? (cfgAds.rows || []).filter((a) => a.campaign && CH.isRocketCampaign(a.campaign)) : [];
    const budgetUsd = camps.filter((c) => c.status === 'ENABLED').reduce((s, c) => s + (Number(c.budget_usd) || 0), 0);

    const kpis = U.kpiRow([
      U.kpi({ label: 'Ad spend', source: 'Ads', hero: true, value: U.money(spend), spark: D.series(sumDays('ad_spend')),
        compare: `${byPlat('spend', U.money) || 'No ad platform reported'} · paid campaigns starting from-rocket · US dollars, converted at sync · ${win}${budgetUsd ? ` · Google daily budget ${U.money(budgetUsd)}` : ''} · never counted in LATAM` }),
      U.kpi({ label: 'Clicks', source: 'Ads', value: U.fmt(clicks), spark: D.series(sumDays('clicks')),
        compare: `${byPlat('clicks', U.fmt) || '–'} · ${U.fmt(impressions)} ad impressions · CTR ${U.pct(impressions ? clicks / impressions : null)} · CPC ${U.money(P.cost(spend, clicks))}${posts && posts.posts ? ` · LinkedIn page posts ${U.fmt(posts.impressions)} organic impressions` : ''}` }),
      U.kpi({ label: 'Landing sessions', source: 'GA4', value: U.fmt(lSessions),
        compare: `/rocket and /rocket/es, any origin · ${U.fmt(lRocket)} with a from-rocket campaign · ${adSessions == null ? 'sessions from the ads pending' : `${U.fmt(adSessions)} from the ads (${byPlat('sessions', U.fmt)})`}` }),
      rAcc ? U.kpi({ label: 'Accounts · Rocket channel', source: 'PostHog', value: U.fmt(accounts),
        compare: `First-touch campaign starting from-rocket · ${U.fmt(adAccounts)} from the ads · ${verified == null ? '–' : U.fmt(verified)} verified · internal excluded` })
        : U.kpi({ label: 'Accounts · Rocket channel', source: 'PostHog', value: '–', compare: accPending }),
      U.kpi({ label: 'Cost per account · ads', source: 'Ads · PostHog', value: adAccounts ? U.money(P.cost(spend, adAccounts)) : '–',
        compare: adAccounts ? `${U.money(spend)} ÷ ${U.fmt(adAccounts)} accounts from the ads · ${adVerified ? `${U.money(P.cost(spend, adVerified))} per verified` : 'none verified yet'} · an upper bound: sign-ups that lost the UTM are not counted` : 'No account from the ads in these dates' }),
    ]);

    // The Overview funnel, same 7 steps, read for Rocket.
    const steps = funnelSteps(from, to), K = A.funnelKit;
    steps[2].detail = K.originDetail(steps);
    const funnel = U.card({ cls: 'chart-card', title: 'Funnel · 7 steps', sub: `${win} · the Overview funnel for the Rocket landing · % versus the previous step`,
      body: C.funnel(steps, 'Rocket funnel from impressions to projects created', { verdicts: true }) + K.signupNote(steps, from, 'With a from-rocket campaign')
        + `<p class="card-note">Same steps, targets and rules as the Overview funnel. Step 1 = the impressions of every paid campaign starting from-rocket (Google Search, Meta, LinkedIn Ads) plus the organic impressions of the Rocket LinkedIn page posts. A link shared on a personal profile has no impression count, so its visits show apart in step 2. Steps 2 and 3 = GA4 sessions that entered on /rocket or /rocket/es, tests excluded. Steps 4 to 7 = people whose first-touch campaign starts with from-rocket (the Rocket channel), counted from ${U.esc(U.dshort(ATTRIBUTION_FROM))}: a sign-up keeps the campaign, not the entry page. The sources are not linked person by person, so each % compares totals. Ad platforms report with a few hours of delay; Google Ads syncs every 6 hours.${U.esc(startNote)}</p>` });

    // Every Rocket channel, paid and organic, side by side: what it cost, what it showed, the visits and the accounts.
    const group = (rows, keyOf, f) => { const m = new Map(); for (const r of rows || []) { const k = keyOf(r); m.set(k, (m.get(k) || 0) + (Number(f(r)) || 0)); } return m; };
    const cAcc = group(rAcc, channelOf, (r) => r.people), cVer = group(rVer, channelOf, (r) => r.people), cSess = group(rSess, channelOf, (r) => r.sessions);
    const paidOf = new Map(pr.rows.map((r) => [r.key, r]));
    const metaSplit = [...group(rSess.filter((r) => channelOf(r) === 'meta'), (r) => (/^(ig|instagram)$/i.test(String(r.source).trim()) ? 'Instagram' : /^(fb|facebook)$/i.test(String(r.source).trim()) ? 'Facebook' : /^(an|audience[-_ ]network)$/i.test(String(r.source).trim()) ? 'Audience Network' : /^(th|threads)$/i.test(String(r.source).trim()) ? 'Threads' : /^(msg|messenger)$/i.test(String(r.source).trim()) ? 'Messenger' : 'other placements'), (r) => r.sessions)]
      .filter(([, n]) => n > 0).sort((a, b) => b[1] - a[1]).map(([k, n]) => `${k} ${U.fmt(n)}`).join(' · ');
    const chRows = CHANNELS.map((c) => {
      const p = c.plat ? paidOf.get(c.plat) : null, org = c.key === 'linkedin' && posts && posts.posts ? posts : null;
      const notes = [];
      if (c.key === 'meta' && metaSplit) notes.push(`sessions: ${metaSplit}`);
      if (p && p.pageViews != null) notes.push(`Meta counts ${U.fmt(p.pageViews)} landing page views`);
      if (org) notes.push(`${U.fmt(org.posts)} page ${org.posts === 1 ? 'post' : 'posts'} · impressions of the company page only`);
      return { ...c, notes, spend: p ? p.spend : null, impressions: p ? p.impressions : org ? org.impressions : null, clicks: p ? p.clicks : org ? org.clicks : null,
        sessions: cSess.get(c.key) || 0, accounts: cAcc.get(c.key) || 0, verified: rVer ? cVer.get(c.key) || 0 : null, show: !!(p && p.on) };
    }).filter((r) => r.show || r.sessions || r.accounts || r.spend || r.impressions);
    const tot = (k) => (chRows.some((r) => r[k] != null) ? chRows.reduce((s, r) => s + (Number(r[k]) || 0), 0) : null);
    const totalRow = { total: true, name: 'Total', type: '', notes: [], spend: tot('spend'), impressions: tot('impressions'), clicks: tot('clicks'), sessions: tot('sessions'), accounts: tot('accounts'), verified: rVer ? tot('verified') : null };
    const money = (v) => (v == null ? '–' : U.money(v)), num = (v) => (v == null ? '–' : U.fmt(v));
    const channelCard = U.card({ title: 'Rocket by channel · paid and organic', sub: `Ad platforms (spend, impressions, clicks), GA4 sessions on any page and PostHog accounts with a campaign starting from-rocket · ${win}`, right: U.srcPill('ga4', 'sessions'),
      body: !chRows.length ? U.empty('No Rocket traffic or accounts in these dates', startNote) : U.table([
        { t: 'Channel', f: (r) => (r.total ? '<b>Total</b>' : `${U.esc(r.name)}${r.notes.length ? `<div class="text-muted">${U.esc(r.notes.join(' · '))}</div>` : ''}`) },
        { t: 'Type', f: (r) => U.esc(r.type || '') },
        { t: 'Spend', num: 1, f: (r) => money(r.spend) },
        { t: 'Impressions', num: 1, f: (r) => num(r.impressions) },
        { t: 'Clicks', num: 1, f: (r) => num(r.clicks) },
        { t: 'Sessions (GA4)', num: 1, f: (r) => (utmSnap ? U.fmt(r.sessions) : '–') },
        { t: 'Accounts', num: 1, f: (r) => (rAcc ? U.fmt(r.accounts) : '–') },
        { t: 'Cost per session', num: 1, f: (r) => (r.spend && r.sessions && utmSnap ? U.money(P.cost(r.spend, r.sessions)) : '–') },
        { t: 'Cost per account', num: 1, f: (r) => (r.spend && r.accounts ? U.money(P.cost(r.spend, r.accounts)) : '–') },
        { t: 'Verified', num: 1, f: (r) => num(r.verified) },
      ], chRows.concat([totalRow]), (r) => (r.total ? 'row-total' : ''))
        + '<p class="card-note">Paid rows come from each ad platform (campaigns starting from-rocket, US dollars converted at sync, Meta clicks = link clicks). Sessions are GA4 sessions with a from-rocket campaign on any page, by the UTM source and medium of the visit; accounts are PostHog people with a first-touch campaign starting from-rocket. LinkedIn reports impressions only for the company page: a share of the link on a personal profile counts its visits and accounts here but has no impression count. Campaign only = utm_campaign=from-rocket with no source or medium: today the landing\'s Continue with Google button, which fixes that campaign, and older links. Those sign-ups count as Rocket whatever the visit\'s origin.</p>' });

    // Campaigns as configured in Google Ads.
    const adsOf = (c) => ads.filter((a) => a.campaign_id === c.campaign_id);
    const live = (a) => a.status === 'ENABLED' && a.ad_group_status === 'ENABLED';
    const namesRocket = (a) => (a.headlines || []).concat(a.descriptions || []).some((t) => /rocket/i.test(t));
    const words = (v) => U.esc(String(v || '–').toLowerCase().replace(/_/g, ' '));
    const statusPill = (c) => {
      const s = String(c.primary_status || c.status || '');
      const kind = /^(ELIGIBLE|ENABLED)$/.test(s) ? 'success' : /PAUSED|PENDING|LIMITED/.test(s) ? 'warning' : 'neutral';
      return U.pill(kind, s ? s.toLowerCase().replace(/_/g, ' ') : '–');
    };
    const campaignCard = U.card({ title: 'Campaigns in Google Ads', sub: cfgOk ? `Read only at the last Google Ads sync · campaigns starting from-rocket` : '', right: U.srcPill('google_ads', 'configuration'),
      body: !cfg ? U.empty('No Google Ads configuration yet', 'It is read at every Google Ads sync.') : !cfgOk ? U.empty('Configuration not available', 'The last Google Ads sync could not read it.') : !camps.length ? U.empty('No Rocket campaign in Google Ads') : U.table([
        { t: 'Campaign', f: (c) => `<code>${U.esc(c.campaign)}</code>` },
        { t: 'Status', f: statusPill },
        { t: 'Dates', f: (c) => `${U.esc(c.start || '–')} → ${U.esc(c.end || 'no end')}` },
        { t: 'Daily budget', num: 1, f: (c) => (c.budget == null ? '–' : `${U.esc(c.currency || '')} ${U.fmt(c.budget)}${c.budget_usd != null ? ` · ${U.money(c.budget_usd)}` : ''}`) },
        { t: 'Bidding', f: (c) => words(c.bidding) },
        { t: 'Countries', f: (c) => (c.countries && c.countries.length ? U.esc(c.countries.join(', ')) : '<b>All countries</b>') + (c.excluded_countries && c.excluded_countries.length ? ` · excluded ${U.esc(c.excluded_countries.join(', '))}` : '') },
        { t: 'Languages', f: (c) => U.esc((c.languages || []).join(', ') || 'All') },
        { t: 'Live ads', num: 1, f: (c) => `${U.fmt(adsOf(c).filter(live).length)} of ${U.fmt(adsOf(c).length)}` },
        { t: 'Live ads naming Rocket', num: 1, f: (c) => U.fmt(adsOf(c).filter((a) => live(a) && namesRocket(a)).length) },
        { t: 'Not approved', num: 1, f: (c) => { const n = adsOf(c).filter((a) => a.approval && a.approval !== 'APPROVED').length; return n ? U.pill('warning', String(n)) : '0'; } },
      ], camps) + '<p class="card-note">As configured in Google Ads, read without changing anything. No country means the campaign shows in every country. Live = ad and ad group enabled; it serves while the campaign is eligible. Budgets in US dollars at the conversion used for spend.</p>' });

    // Each ad with its sessions and accounts (utm_content of its final URL).
    const contentOf = (a) => { const m = String((a.final_urls || [])[0] || '').match(/[?&]utm_content=([^&#]+)/); return m ? decodeURIComponent(m[1]) : null; };
    const sessByContent = group(rSess.filter((r) => P.platform(r.source, r.medium) === 'google_ads'), (r) => r.content, (r) => r.sessions);
    const accByContent = group((rAcc || []).filter(isGoogleAds), (r) => r.content, (r) => r.people);
    const adRows = ads.map((a) => { const content = contentOf(a); return { ...a, content, isLive: live(a), rocketWords: namesRocket(a), sessions: content ? sessByContent.get(content) || 0 : null, accounts: content && rAcc ? accByContent.get(content) || 0 : null }; })
      .sort((x, y) => (y.isLive - x.isLive) || ((y.sessions || 0) - (x.sessions || 0)) || String(x.ad_group).localeCompare(String(y.ad_group)));
    const state = (a) => (a.isLive ? U.pill('success', 'Live') : a.ad_group_status !== 'ENABLED' ? U.pill('neutral', 'Group paused') : U.pill('neutral', 'Ad paused'));
    const adsCard = U.card({ title: 'Ads', sub: ads.length ? `${U.fmt(adRows.filter((a) => a.isLive).length)} live of ${U.fmt(ads.length)} · sessions (GA4) and accounts (PostHog) by the ad's utm_content · ${win}` : '', right: U.srcPill('google_ads', 'configuration'),
      body: !ads.length ? U.empty('No Rocket ads in Google Ads', cfg ? '' : 'The configuration is read at every Google Ads sync.') : U.table([
        { t: 'Ad group', f: (a) => U.esc(a.ad_group || '–') },
        { t: 'Ad (utm_content)', f: (a) => (a.content ? `<code>${U.esc(a.content)}</code>` : '<span class="text-muted">No utm_content</span>') },
        { t: 'State', f: state },
        { t: 'Names Rocket', f: (a) => (a.rocketWords ? U.pill('warning', 'Yes') : '<span class="text-muted">No</span>') },
        { t: 'Review', f: (a) => words(a.approval) },
        { t: 'Sessions', num: 1, f: (a) => (a.sessions == null || !utmSnap ? '–' : U.fmt(a.sessions)) },
        { t: 'Accounts', num: 1, f: (a) => (a.accounts == null ? '–' : U.fmt(a.accounts)) },
      ], adRows) + '<p class="card-note">Names Rocket = a headline or description mentions Rocket. Google\'s approval does not replace the legal check for those ads.</p>' });

    // The landing, whatever the origin of the visit.
    const lGroups = D.group(lRows, (r) => [r.source, r.medium, r.campaign].join('\u0001'), ['sessions', 'engaged_sessions', 'key_events'])
      .map((r) => { const [source, medium, campaign] = r.key.split('\u0001'); return { ...r, source, medium, campaign, rocket: CH.isRocketCampaign(campaign) }; })
      .sort((a, b) => (b.rocket - a.rocket) || (b.sessions - a.sessions));
    const landingCard = U.card({ title: 'Landing · /rocket and /rocket/es', right: U.srcPill('ga4', 'entry page'),
      sub: lSessions ? `${U.fmt(lSessions)} sessions · ${U.fmt(lRocket)} with a from-rocket campaign · ${U.fmt(lSessions - lRocket)} with no UTM or another campaign · /rocket ${U.fmt(lSessions - lEs)} · /rocket/es ${U.fmt(lEs)} · ${win}` : win,
      body: !utmSnap ? U.awaiting('ga4') : !lGroups.length ? U.empty('No sessions on /rocket in these dates', 'The landing went live on Dec 2, 2026.') : U.table([
        { t: 'Source / medium', f: (r) => `${U.esc(r.source)} / ${U.esc(r.medium)}` },
        { t: 'Campaign', f: (r) => `<code>${U.esc(r.campaign)}</code>` },
        { t: 'Rocket channel', f: (r) => (r.rocket ? U.pill('info', 'Yes') : '<span class="text-muted">No</span>') },
        { t: 'Sessions', num: 1, f: (r) => U.fmt(r.sessions) },
        { t: 'Engagement', num: 1, f: (r) => U.pct(r.sessions ? r.engaged_sessions / r.sessions : null) },
        { t: 'Key events', num: 1, f: (r) => U.fmt(r.key_events) },
      ], lGroups.slice(0, 30)) + `<p class="card-note">Every GA4 session that entered on go.think4ever.com/rocket or /rocket/es, whatever its UTM${S.exInt ? ', tests excluded' : ''}. Only campaigns starting with from-rocket count in the Rocket channel. Accounts cannot be split by entry page, because the sign-up keeps the UTM and not the page.${lGroups.length > 30 ? ` Top 30 of ${U.fmt(lGroups.length)} rows.` : ''}</p>` });

    // Day by day, every paid Rocket campaign (all PLATFORMS added up).
    const dSpend = sumDays('ad_spend'), dClicks = sumDays('clicks'), dImpr = sumDays('ad_impressions');
    const platKeys = new Set(PLATFORMS.map((p) => p.key));
    const dSess = D.byDay('ga4', 'ga_paid_sessions', from, to, (r) => platKeys.has(r.dim_value));
    const dAcc = {};
    for (const r of D.M()) {
      if (r.source !== 'posthog' || r.metric !== 'ph_accounts_utm' || r.dim !== 'utm' || r.date < from || r.date > to) continue;
      const [source, medium, campaign] = String(r.dim_value || '').split('|');
      if (isAds({ source, medium, campaign })) dAcc[r.date] = (dAcc[r.date] || 0) + (Number(r.value) || 0);
    }
    // From the first day any paid Rocket campaign reported (Meta ran before the Google Search campaign), at the latest START.
    const firstPaid = D.M().filter((r) => platKeys.has(r.source) && r.metric === 'ad_spend' && r.date).reduce((m, r) => (r.date < m ? r.date : m), START);
    const days = to < firstPaid ? [] : U.days(from > firstPaid ? from : firstPaid, to).reverse();
    // GA4 and PostHog take hours to process a day, so today's sessions and accounts read low until the next day's sync.
    const todayNote = days.includes(U.today()) ? `<p class="card-note">Today's numbers (${U.esc(U.today())}) are not final: landing sessions and accounts show tomorrow, after the morning sync, because GA4 and PostHog take several hours to process a day. Google Ads also reports with a few hours of delay.</p>` : '';
    const daily = U.details('Paid Rocket ads by day', `${U.fmt(days.length)} ${days.length === 1 ? 'day' : 'days'}`, days.length ? todayNote + U.table([
      { t: 'Date', f: (d) => U.esc(d) },
      { t: 'Impressions', num: 1, f: (d) => U.fmt(dImpr[d] || 0) },
      { t: 'Clicks', num: 1, f: (d) => U.fmt(dClicks[d] || 0) },
      { t: 'Spend', num: 1, f: (d) => U.money(dSpend[d] || 0) },
      { t: 'Landing sessions', num: 1, f: (d) => (adSessions == null ? '–' : U.fmt(dSess[d] || 0)) },
      { t: 'Accounts', num: 1, f: (d) => (rAcc ? U.fmt(dAcc[d] || 0) : '–') },
      { t: 'Cost per account', num: 1, f: (d) => (dAcc[d] ? U.money(P.cost(dSpend[d] || 0, dAcc[d])) : '–') },
    ], days) : U.empty('No campaign days in this range', startNote));

    return U.section('Rocket.new campaign', `${win} · Rocket = campaigns starting with from-rocket, read apart from LATAM: their spend never counts in LATAM spend or cost per account.${startNote}`, kpis)
      + U.section('Funnel', `${win} · seven steps from impression to project, the same as Overview, for the Rocket landing`, funnel)
      + `<section class="section">${channelCard}</section>`
      + rocketPieces()
      + (A.postsCard ? A.postsCard('rocket') : '')
      + `<section class="section">${campaignCard}</section>`
      + `<section class="section">${adsCard}</section>`
      + `<section class="section">${landingCard}</section>`
      + U.section('Details', 'Day by day, every paid Rocket campaign (Google Search, Meta, LinkedIn Ads)', `<div class="detail-group">${daily}</div>`);
  }
  // Results by piece for Rocket (asked by Research on 2026-12-04): Acquisition's table (A.piecesCard, views/acquisition.js)
  // kept to the Rocket UTMs, campaigns starting with from-rocket, with a filter for one Rocket campaign. The choice is kept
  // in the browser (A.store), and changing it redraws this card only.
  const PIECES_FILTER = 't4e-growth-rocket-pieces-campaign';
  const rocketPieces = () => `<section class="section">${A.piecesCard({ from: A.S.from, to: A.S.to, keep: (r) => A.channels.isRocketCampaign(r.campaign),
    scope: 'Rocket UTMs only (campaign from-rocket…)', note: 'Only Rocket UTMs: campaigns starting with from-rocket, the Rocket channel.', filter: { key: PIECES_FILTER, all: 'All Rocket campaigns' } })}</section>`;
  // Rocket posts (decided in the 2026-12-04 meeting: Rocket content goes in the Rocket tab): Social's Top and bottom
  // content card for the LinkedIn posts whose link is Rocket (A.postsCard, views/social.js), with its own Rank by, Show
  // and Preview, bound by A.bindPosts.
  function mount(el) {
    el.addEventListener('change', (e) => {
      const select = e.target.closest('[data-pieces-filter]');
      if (!select) return;
      A.store(select.dataset.piecesFilter, select.value);
      const box = document.createElement('div');
      box.innerHTML = rocketPieces();
      select.closest('section.section').replaceWith(box.firstElementChild);
    });
    if (A.bindPosts) A.bindPosts(el, 'rocket');
  }
  A.views.rocket = { title: 'Rocket', render, mount };
})(window.App);
