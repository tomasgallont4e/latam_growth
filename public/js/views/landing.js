'use strict';
/* Landing: where Clarity sessions opened, whether the page worked, and which ad or page. */
(function (A) {
  // Clarity's export is always the last 72 hours. Percents from the API are 0–100, not fractions.
  const HEALTH = [
    ['ScriptErrorCount', 'Script errors', 'The page hit a code error', 'errors'],
    ['DeadClickCount', 'Dead clicks', 'Taps that did nothing', 'clicks'],
    ['RageClickCount', 'Rage clicks', 'The same spot tapped again and again', 'clicks'],
    ['QuickbackClick', 'Quick backs', 'Left again immediately', 'backs'],
    ['ErrorClickCount', 'Error clicks', 'A tap that caused an error', 'clicks'],
    ['ExcessiveScroll', 'Excessive scrolling', 'Scrolling up and down without a click', 'sessions'],
  ];
  const WATCH_AT = 5;
  function clarityNum(v) {
    const n = Number(String(v == null ? '' : v).replace(/,/g, ''));
    return Number.isFinite(n) ? n : null;
  }
  function clarityRows(snap, metric) {
    return ((snap && snap.rows) || []).filter((r) => r.metric === metric);
  }
  function clarityField(row, names) {
    for (const name of names) if (row && row[name] != null && String(row[name]) !== '') return row[name];
    return '';
  }
  function apiPct(n) {
    const x = Number(n);
    if (!Number.isFinite(x)) return '–';
    return `${x.toFixed(x > 0 && x < 10 ? 1 : 0)}%`;
  }
  function browserLabel(name) {
    const known = {
      InstagramApp: 'Instagram app', FacebookApp: 'Facebook app', ChromeMobile: 'Chrome on mobile',
      MobileSafari: 'Safari on iPhone', SamsungInternet: 'Samsung Internet', Chrome: 'Chrome',
      Edge: 'Edge', Firefox: 'Firefox', Safari: 'Safari', Other: 'Other',
    };
    if (known[name]) return known[name];
    return String(name || 'Unknown').replace(/([a-z])([A-Z])/g, '$1 $2');
  }
  function deviceLabel(name) {
    const s = String(name || '');
    if (/^mobile$/i.test(s)) return 'Phone';
    if (/^tablet$/i.test(s)) return 'Tablet';
    if (/^(pc|desktop)$/i.test(s)) return 'Desktop';
    return s || 'Unknown';
  }
  function browserColor(name) {
    const s = String(name).toLowerCase();
    if (s.includes('instagram') || s.includes('facebook')) return 'var(--pf-meta)';
    if (s.includes('chrome')) return 'var(--series-a)';
    if (s.includes('safari')) return 'var(--ch-referral)';
    if (s.includes('samsung')) return 'var(--ch-paid-search)';
    return 'var(--ch-other)';
  }
  function deviceColor(name) {
    const s = String(name).toLowerCase();
    if (s === 'mobile' || s === 'phone') return 'var(--pf-meta)';
    if (s === 'tablet') return 'var(--series-b)';
    return 'var(--series-a)';
  }
  function inApp(name) { return /instagram|facebook/i.test(String(name || '')); }
  // totalTime and activeTime are seconds. A figure larger than half an hour, whose
  // per-session value is still plausible, is a sum across sessions.
  function asAverageSeconds(value, sessions) {
    const n = clarityNum(value);
    if (n == null) return null;
    if (sessions > 1 && n > 1800) {
      const per = n / sessions;
      if (per <= 1800) return per;
    }
    return n;
  }
  function secondsLabel(n) {
    if (n == null || !Number.isFinite(n)) return '–';
    if (n >= 90) return `${Math.round(n / 60)} min`;
    return `${Math.round(n)}s`;
  }
  function pageParts(raw) {
    const s = String(raw || '').trim();
    const withScheme = /^[a-z][a-z0-9+.-]*:\/\//i.test(s) ? s : `https://${s}`;
    const m = withScheme.match(/^https?:\/\/([^/?#]+)([^?#]*)/i);
    if (!m) return { host: '', path: '', short: s.slice(0, 90) };
    const host = m[1].toLowerCase();
    const path = (m[2] || '/').toLowerCase();
    const clean = path.replace(/\/$/, '') || '/';
    return { host, path, short: `${host}${clean}` };
  }
  function pageKind(url) {
    const p = pageParts(url);
    if (!p.host) return '';
    if (p.host.startsWith('portal.') || p.host.includes('.portal.') || /\/(login|log-in|signin|sign-in)\b/.test(p.path)) return 'Login';
    if (p.host.startsWith('go.')) return 'Landing';
    return 'Site';
  }
  function clarityReading(metaShare, mobileShare, scroll) {
    const where = metaShare >= 0.5
      ? 'Most visitors open the ad inside Instagram or Facebook'
      : metaShare >= 0.25
        ? 'Many visitors open the ad inside Instagram or Facebook'
        : 'Visitors arrive from a mix of browsers';
    const device = mobileShare >= 0.8 ? 'on a phone' : mobileShare >= 0.5 ? 'mostly on a phone' : '';
    const end = scroll != null && scroll < 25 ? 'and leave before the first screen' : scroll != null && scroll < 50 ? 'and only read part of the page' : '';
    const tail = [device, end].filter(Boolean).join(' ');
    return tail ? `${where} ${tail}.` : `${where}.`;
  }
  function totalRow(snap, metric) {
    const dim = ['Browser', 'Device', 'OS', 'Channel', 'Campaign', 'Url', 'URL', 'Country/Region', 'Source', 'Medium', 'name'];
    const rows = clarityRows(snap, metric);
    return rows.find((r) => !clarityField(r, dim)) || rows[0] || null;
  }
  function shareRows(rows, labelOf, colorOf) {
    const items = rows.map((r) => {
      const raw = String(clarityField(r, ['name', 'Name', 'Browser', 'Device', 'OS', 'Country/Region', 'Country']) || '');
      return { raw, name: labelOf(raw), value: clarityNum(r.sessionsCount) || clarityNum(r.totalSessionCount) || 0, color: colorOf(raw) };
    }).filter((r) => r.raw).sort((a, b) => b.value - a.value);
    return { items, total: items.reduce((s, r) => s + r.value, 0) };
  }
  function rowSig(r) {
    return ['Channel', 'Campaign', 'Browser', 'Device', 'OS'].map((k) => clarityField(r, [k])).concat([urlOf(r)]).join('|');
  }
  function clarityGroups(snap, keyFn) {
    const sessionsBySig = new Map();
    const groups = new Map();
    for (const r of clarityRows(snap, 'Traffic')) {
      const key = keyFn(r);
      if (!key) continue;
      sessionsBySig.set(rowSig(r), clarityNum(r.totalSessionCount) || 0);
      const g = groups.get(key) || { key, sessions: 0, sample: r };
      g.sessions += clarityNum(r.totalSessionCount) || 0;
      groups.set(key, g);
    }
    const weightOf = (r) => clarityNum(r.sessionsCount) || clarityNum(r.totalSessionCount) || sessionsBySig.get(rowSig(r)) || 1;
    const weighted = (metric, read) => {
      const map = new Map();
      for (const r of clarityRows(snap, metric)) {
        const key = keyFn(r);
        const v = read(r);
        if (!key || v == null) continue;
        const w = weightOf(r);
        const a = map.get(key) || { s: 0, w: 0 };
        a.s += v * w;
        a.w += w;
        map.set(key, a);
      }
      return map;
    };
    const scroll = weighted('ScrollDepth', (r) => clarityNum(r.averageScrollDepth));
    const errors = weighted('ScriptErrorCount', (r) => clarityNum(r.sessionsWithMetricPercentage));
    const dead = weighted('DeadClickCount', (r) => clarityNum(r.sessionsWithMetricPercentage));
    // Active time: seconds per session with the page in use (EngagementTime, added 2026-12-07).
    const active = weighted('EngagementTime', (r) => clarityNum(r.activeTime));
    const take = (map, key) => (map.get(key) && map.get(key).w ? map.get(key).s / map.get(key).w : null);
    return [...groups.values()].map((g) => ({ ...g, scroll: take(scroll, g.key), errors: take(errors, g.key), dead: take(dead, g.key), active: take(active, g.key) }))
      .sort((a, b) => b.sessions - a.sessions);
  }
  function channelOf(r) { return String(clarityField(r, ['Channel']) || 'Unknown'); }
  function campaignOf(r) {
    const c = String(clarityField(r, ['Campaign']) || '');
    if (!c || c === 'null' || c === '(not set)') return 'Not tagged';
    return c;
  }
  function urlOf(r) { return String(clarityField(r, ['Url', 'URL']) || ''); }
  function popularPages(snap) {
    return (snap.rows || []).filter((r) => r.metric === 'PopularPages' || r.metric === 'PageTitle').map((r) => {
      const url = String(clarityField(r, ['url', 'Url', 'URL', 'name', 'pageTitle', 'PageTitle']) || '');
      return { url, sessions: clarityNum(clarityField(r, ['sessionsCount', 'visitsCount', 'totalSessionCount'])) || 0, kind: pageKind(url) };
    }).filter((r) => r.url).sort((a, b) => b.sessions - a.sessions).slice(0, 8);
  }
  function browserHealth(snap) {
    const scroll = new Map(clarityRows(snap, 'ScrollDepth').map((r) => [String(clarityField(r, ['Browser', 'name'])), clarityNum(r.averageScrollDepth)]));
    // Active time per session in seconds (EngagementTime, shown here since 2026-12-07).
    const active = new Map(clarityRows(snap, 'EngagementTime').map((r) => [String(clarityField(r, ['Browser', 'name'])), r.activeTime]));
    return clarityRows(snap, 'ScriptErrorCount').map((r) => {
      const raw = String(clarityField(r, ['Browser', 'name']) || '');
      const sessions = clarityNum(r.sessionsCount) || 0;
      return { name: browserLabel(raw), sessions, errors: clarityNum(r.sessionsWithMetricPercentage), scroll: scroll.has(raw) ? scroll.get(raw) : null,
        active: active.has(raw) ? asAverageSeconds(active.get(raw), sessions) : null };
    }).filter((r) => r.name).sort((a, b) => b.sessions - a.sessions).slice(0, 8);
  }
  // Rocket or LATAM (asked by Research on 2026-12-07, after reviewing the campaign-visits task): the Rocket tab and the
  // Landing tab each show, for their own visits, time, scroll and errors by app and the campaigns that opened (Clarity,
  // last 72 hours), and the sign-up attempts by origin (GA4, the dates picked). Rocket = a campaign starting with
  // from-rocket (channels.isRocketCampaign), and for GA4 also an entry on /rocket or /rocket/es; LATAM = the rest.
  // Since 2026-12-08 one scope per campaign (public/js/channels.js CAMPAIGNS): Lovable like Rocket, and LATAM = no campaign.
  const SCOPE = {
    latam: { name: 'LATAM', clarity: (c) => !A.channels.isOtherCampaign(c), ga: (campaign, page) => A.channels.visitKey(campaign, page) === 'latam',
      what: 'every campaign except Rocket (from-rocket…), Lovable (from-lovable…, from-emergent… and ready-…), Anything.com (from-anything…) and Global launch (launch_ outside LATAM), untagged visits included', gaWhat: 'no from-rocket, from-lovable, from-emergent, ready-, from-anything or launch_ outside LATAM campaign and no entry on /rocket, /lovable, /ready, /anything or a /start page outside LATAM (a LATAM campaign on any /start page counts here, and a launch_ campaign with no code follows its page)' },
  };
  for (const c of A.channels.CAMPAIGNS.filter((x) => x.key !== 'latam')) {
    SCOPE[c.key] = { name: c.name, clarity: (v) => A.channels.isCampaign(c.key, v), ga: (campaign, page) => (A.channels.isCodelessLaunch(campaign) ? A.channels.visitKey(campaign, page) === c.key
      : A.channels.isCampaign(c.key, campaign) || A.channels.isCampaignLanding(c.key, page, campaign)),
      what: `campaigns starting with ${c.utmLabel || c.prefix}`, gaWhat: `a ${c.utmLabel || c.prefix} campaign or an entry on ${c.landingLabel}` };
  }
  const campaignRaw = (r) => String(clarityField(r, ['Campaign']) || '');
  const keepCampaigns = (snap, keep) => ({ ...snap, rows: ((snap && snap.rows) || []).filter((r) => keep(campaignRaw(r))) });
  const hasApp = (snap) => clarityRows(snap, 'Traffic').some((r) => clarityField(r, ['Browser']));
  const clarityWin = (snap) => (snap && snap.from ? ` · ${A.ui.win(snap.from, snap.to)}` : '');
  const CLARITY_NOTE = 'Active time = seconds per session with the page in use. Scroll = how far down the page, on average. Script errors = share of sessions where the page hit a code error, amber at 5% or more. Clarity’s export is always the last 72 hours and does not follow the date picker.';
  function appCard(scope) {
    const U = A.ui, P = SCOPE[scope], byAcq = A.D.snap('clarity', 'by_acquisition');
    const head = { title: `${P.name} visits by app`, sub: `Last 72 hours · Microsoft Clarity · ${P.what}${clarityWin(byAcq)}` };
    if (!hasApp(byAcq)) return U.card({ ...head, body: '<p class="card-note">Time, scroll and errors by app arrive with the next Clarity sync.</p>' });
    const rows = clarityGroups(keepCampaigns(byAcq, P.clarity), (r) => String(clarityField(r, ['Browser']) || '')).filter((g) => g.key && g.sessions > 0).slice(0, 8);
    return U.card({ ...head, body: (!rows.length ? U.empty(`No ${P.name} visits in the last 72 hours`) : U.table([
      { t: 'App', f: (g) => U.esc(browserLabel(g.key)) },
      { t: 'Sessions', num: 1, f: (g) => U.fmt(g.sessions) },
      { t: 'Active time', num: 1, f: (g) => secondsLabel(g.active) },
      { t: 'Scroll', num: 1, f: (g) => apiPct(g.scroll) },
      { t: 'Script errors', num: 1, f: (g) => apiPct(g.errors) },
    ], rows, (g) => (g.errors != null && g.errors >= WATCH_AT ? 'watch-row' : ''))) + `<p class="card-note">${U.esc(CLARITY_NOTE)}</p>` });
  }
  function campaignsCard(scope) {
    const U = A.ui, P = SCOPE[scope], byAcq = A.D.snap('clarity', 'by_acquisition');
    const head = { title: scope !== 'latam' ? `${P.name} campaigns that opened` : 'Campaigns that opened', sub: `Channel and campaign · ${P.what}${clarityWin(byAcq)}` };
    if (!clarityRows(byAcq, 'Traffic').length) return U.card({ ...head, body: '<p class="card-note">Campaign and page detail arrives on the next Clarity sync.</p>' });
    const all = clarityGroups(byAcq, (r) => `${channelOf(r)}|${campaignOf(r)}`);
    const mine = all.filter((g) => g.sessions > 0 && P.clarity(campaignRaw(g.sample)));
    const rocketOut = scope === 'latam' ? all.filter((g) => !P.clarity(campaignRaw(g.sample))).reduce((s, g) => s + g.sessions, 0) : 0;
    return U.card({ ...head, body: (!mine.length ? U.empty(`No ${P.name} campaign opened in the last 72 hours`) : U.table([
      { t: 'Channel', f: (g) => U.esc(channelOf(g.sample)) },
      { t: 'Campaign', f: (g) => U.esc(campaignOf(g.sample)) },
      { t: 'Sessions', num: 1, f: (g) => U.fmt(g.sessions) },
      { t: 'Active time', num: 1, f: (g) => secondsLabel(g.active) },
      { t: 'Scroll', num: 1, f: (g) => apiPct(g.scroll) },
      { t: 'Script errors', num: 1, f: (g) => apiPct(g.errors) },
    ], mine.slice(0, 8))) + (rocketOut ? `<p class="card-note">Rocket (from-rocket…), Lovable (from-lovable…, from-emergent… and ready-…), Anything.com (from-anything…) and Global launch (launch_ outside LATAM) campaigns are in their own campaign tabs: ${U.fmt(rocketOut)} sessions in these 72 hours.</p>` : '') });
  }
  // GA4 sign-up steps on the landing (lib/connectors.js inapp_signup), people per day added up across days.
  const ATTEMPT = { google_clicked: 'google', signup_submitted: 'email', auth_completed: 'done' };
  const ORIGIN = { ig: 'Instagram', instagram: 'Instagram', fb: 'Facebook', facebook: 'Facebook', an: 'Audience Network', th: 'Threads', msg: 'Messenger' };
  const tagged = (c) => { const s = String(c == null ? '' : c).trim().toLowerCase(); return !!s && !/^\(?(not set|none|direct|organic|referral)\)?$/.test(s); };
  function signupAttempts(scope, from, to) {
    const D = A.D, S = A.S, CH = A.channels, P = SCOPE[scope];
    const snap = D.snap('ga4', 'inapp_signup');
    if (!snap) return null;
    // Since 2026-12-10 the steps come in parts (inapp_signup, inapp_signup_2..N) of the same window, like utm_attribution.
    const parts = ((S.data && S.data.snapshots) || []).filter((x) => x.source === 'ga4' && /^inapp_signup_\d+$/.test(x.key) && x.from === snap.from && x.to === snap.to);
    const steps = [snap, ...parts].flatMap((x) => x.rows || []);
    // Rows synced before 2026-12-07 have no entry page or campaign, so Rocket and LATAM cannot be told apart yet.
    if (!steps.some((r) => r.landing != null || r.campaign != null)) return { pending: true };
    const cov = D.snap('ga4', 'inapp_signup_coverage');
    const completeFrom = cov && cov.rows && cov.rows[0] && cov.rows[0].truncated ? cov.rows[0].complete_from : null;
    const isTest = (source, medium, campaign) => S.exInt && CH.isTest({ source, medium, campaign });
    // GA4 sends no medium with the sign-up steps, and the team's tests are marked by medium (qa / test / from-rocket-qa-a,
    // research_test / qa / …), so a step whose source and campaign belong to a test visit is a test too.
    const pair = (s, c) => `${String(s || '').trim().toLowerCase()}|${String(c || '').trim().toLowerCase()}`;
    const testPairs = new Set(S.exInt ? D.utmRows().filter((r) => CH.isTest({ source: r.source, medium: r.medium, campaign: r.campaign })).map((r) => pair(r.source, r.campaign)) : []);
    const by = new Map();
    // A step of a visit without a UTM campaign (a Google search result, a link) goes to its own row, "google (no UTM)":
    // the sessions column counts only visits with a UTM campaign, so before 2026-12-14 Rocket's "google" row added the
    // organic Google visitors' steps to the Google Ads sessions.
    const row = (src, untagged = false) => {
      const raw = String(src || '').trim().toLowerCase();
      const none = !raw || /^\((not set|direct|none)\)$/.test(raw);
      const k = none ? '(no UTM)' : untagged ? `${raw} (no UTM)` : raw;
      if (!by.has(k)) by.set(k, { source: k, sessions: 0, google: 0, email: 0, done: 0 });
      return by.get(k);
    };
    for (const r of steps) {
      if (r.date < from || r.date > to || !ATTEMPT[r.event] || !P.ga(r.campaign, r.landing) || isTest(r.source, '', r.campaign) || testPairs.has(pair(r.source, r.campaign))) continue;
      row(r.source, !tagged(r.campaign))[ATTEMPT[r.event]] += Number(r.users) || 0;
    }
    for (const r of D.utmRows(from, to)) {
      if (!tagged(r.campaign) || !P.ga(r.campaign, r.landing_page) || isTest(r.source, r.medium, r.campaign)) continue;
      row(r.source).sessions += Number(r.sessions) || 0;
    }
    const tried = (r) => r.google + r.email;
    return { rows: [...by.values()].filter((r) => r.sessions || tried(r) || r.done).sort((a, b) => (b.sessions - a.sessions) || (tried(b) - tried(a))),
      completeFrom: completeFrom && completeFrom > from ? completeFrom : null };
  }
  A.signupAttempts = signupAttempts;
  function attemptsCard(scope) {
    const U = A.ui, S = A.S, P = SCOPE[scope];
    const head = { title: `${P.name} sign-up attempts by origin`, right: U.srcPill('ga4', 'events'),
      sub: `GA4 · ${U.win(S.from, S.to)} · sessions with a UTM and the sign-up steps on the landing, by the visit’s source · ${P.gaWhat}` };
    const got = signupAttempts(scope, S.from, S.to);
    if (!got) return U.card({ ...head, body: U.awaiting('ga4') });
    if (got.pending) return U.card({ ...head, body: '<p class="card-note">The entry page and campaign of each sign-up step arrive with the next GA4 sync. Until then Rocket and LATAM cannot be told apart.</p>' });
    // Top 12 by sessions, plus any origin below them where someone tried (so a sign-up never drops off the list).
    const tried = (r) => r.google + r.email, rows = got.rows.filter((r, i) => i < 12 || tried(r) || r.done);
    return U.card({ ...head, body: (!rows.length ? U.empty(`No ${P.name} visits or sign-up steps in these dates`) : U.table([
      { t: 'Origin', f: (r) => (ORIGIN[r.source] ? `${U.esc(ORIGIN[r.source])} <span class="text-muted">${U.esc(r.source)}</span>` : U.esc(r.source)) },
      { t: 'Sessions with a UTM', num: 1, f: (r) => (r.sessions ? U.fmt(r.sessions) : '–') },
      { t: 'Continue with Google', num: 1, f: (r) => U.fmt(r.google) },
      { t: 'Email sent', num: 1, f: (r) => U.fmt(r.email) },
      { t: 'Email code confirmed', num: 1, f: (r) => U.fmt(r.done) },
      { t: 'Tried ÷ sessions', num: 1, f: (r) => (r.sessions ? U.pct(tried(r) / r.sessions) : '–') },
    ], rows, (r) => (r.sessions >= 100 && !tried(r) ? 'watch-row' : '')))
      + `<p class="card-note">People per day, added up across days: someone who comes back another day counts twice. Continue with Google = tapped the Google button (Google then opens its own sign-in, which it can refuse inside the Instagram and Facebook in-app browsers). Email sent = submitted the email form. Email code confirmed = entered the 6-digit code. Origin = the GA4 session source (utm_source): ig Instagram, fb Facebook, an Audience Network, th Threads. Sessions count only visits with a UTM campaign${S.exInt ? ', tests excluded' : ''}. (no UTM) = sign-up steps from visits without a UTM campaign; google (no UTM) = from a Google search result, not an ad. Amber = 100 sessions or more and nobody tried.${got.completeFrom ? ` GA4 returned more sign-up rows than the dashboard keeps: the steps are complete from ${U.dshort(got.completeFrom)}, so pick dates from then to compare them with sessions.` : ''}${got.rows.length > rows.length ? ` ${U.fmt(rows.length)} of ${U.fmt(got.rows.length)} origins: the rest had a few sessions and no try.` : ''}</p>` });
  }
  // Each card on its own, for the campaign tabs (views/campaign.js): Landing shows app and campaigns, Conversion attempts.
  A.landingCards = { app: appCard, campaigns: campaignsCard, attempts: attemptsCard };
  // Each campaign's Landing tab (views/campaign.js) block: the same three cards, read for that campaign.
  A.landingScope = (scope) => A.ui.section(`${SCOPE[scope].name} visitors by app and origin`,
    `How long ${SCOPE[scope].name} visitors stay in each app and which campaigns opened (Clarity, last 72 hours), and whether each origin tries to sign up (GA4, the dates picked)`,
    `${appCard(scope)}<div style="margin-top:16px">${campaignsCard(scope)}</div><div style="margin-top:16px">${attemptsCard(scope)}</div>`);

  function barCard(title, sub, share) {
    const U = A.ui, C = A.charts;
    const bars = share.items.map((r) => ({ name: r.name, color: r.color, value: r.value, label: U.fmt(r.value) }));
    return U.card({ title, sub, body: bars.length ? C.hbars(bars, share.total) : U.empty('Nothing to show yet') });
  }
  function claritySection() {
    const U = A.ui, D = A.D;
    const cl = D.snap('clarity', 'live_insights');
    const sub = 'Last 72 hours · Microsoft Clarity · this window does not follow the date picker, and these are not GA4 sessions · every landing, Rocket included (the LATAM-only tables are further down)';
    if (!cl) return U.section('Where visitors open the site', sub, `<div class="card">${U.awaiting('clarity', 'Where sessions open, how far people scroll, and whether the page throws errors.')}</div>`);
    const traffic = totalRow(cl, 'Traffic') || {};
    const scrollRow = totalRow(cl, 'ScrollDepth') || {};
    const timeRow = totalRow(cl, 'EngagementTime') || {};
    const sessions = clarityNum(traffic.totalSessionCount);
    const people = clarityNum(clarityField(traffic, ['distinctUserCount', 'distantUserCount']));
    const bots = clarityNum(traffic.totalBotSessionCount) || 0;
    const pages = clarityNum(clarityField(traffic, ['pagesPerSessionPercentage', 'PagesPerSessionPercentage']));
    const scroll = clarityNum(scrollRow.averageScrollDepth);
    const active = asAverageSeconds(timeRow.activeTime, sessions);
    const browsers = shareRows(clarityRows(cl, 'Browser'), browserLabel, browserColor);
    const devices = shareRows(clarityRows(cl, 'Device'), deviceLabel, deviceColor);
    const metaSessions = browsers.items.filter((r) => inApp(r.raw)).reduce((s, r) => s + r.value, 0);
    const metaShare = browsers.total ? metaSessions / browsers.total : null;
    const phone = devices.items.filter((r) => r.raw.toLowerCase() === 'mobile' || r.name === 'Phone').reduce((s, r) => s + r.value, 0);
    const mobileShare = devices.total ? phone / devices.total : null;
    const botNote = sessions && bots / sessions >= 0.05 ? ` · ${U.fmt(bots)} of these are bots` : '';
    const kpis = U.kpiRow([
      U.kpi({ label: 'Sessions', source: 'Clarity', value: U.fmt(sessions), compare: `${U.fmt(people)} people${botNote}` }),
      U.kpi({ label: 'Inside Instagram or Facebook', source: 'Clarity', value: metaShare == null ? '–' : U.pct(metaShare), compare: browsers.total ? `${U.fmt(metaSessions)} of ${U.fmt(browsers.total)} sessions` : '' }),
      U.kpi({ label: 'On a phone', source: 'Clarity', value: mobileShare == null ? '–' : U.pct(mobileShare), compare: devices.total ? `${U.fmt(phone)} sessions` : '' }),
      U.kpi({ label: 'How far they scrolled', source: 'Clarity', value: apiPct(scroll), compare: `${secondsLabel(active)} active · ${pages == null ? '–' : pages.toFixed(1)} pages per session` }),
    ], 4);
    const reading = clarityReading(metaShare || 0, mobileShare || 0, scroll);
    const os = shareRows(clarityRows(cl, 'OS'), (n) => n || 'Unknown', () => 'var(--series-b)');
    const country = shareRows((cl.rows || []).filter((r) => r.metric === 'Country' || r.metric === 'Country/Region'), (n) => n || 'Unknown', () => 'var(--ch-organic-search)');
    const refs = (cl.rows || []).filter((r) => r.metric === 'ReferrerUrl' || r.metric === 'ReferrerURL' || r.metric === 'Referrer')
      .map((r) => ({ name: String(clarityField(r, ['name', 'url', 'Url', 'URL']) || ''), value: clarityNum(r.sessionsCount) || 0 }))
      .filter((r) => r.name).sort((a, b) => b.value - a.value).slice(0, 4);
    const refNote = refs.length ? ` Top referrers: ${refs.map((r) => r.name).join(', ')}.` : '';
    const charts = [barCard('App or browser', `${U.fmt(browsers.total)} sessions${refNote}`, browsers), barCard('Device', `${U.fmt(devices.total)} sessions`, devices)];
    if (os.items.length) charts.push(barCard('Operating system', `${U.fmt(os.total)} sessions`, os));
    if (country.items.length) charts.push(barCard('Country', `${U.fmt(country.total)} sessions`, country));
    const opened = U.section('Where visitors open the site', `${sub} · ${U.win(cl.from, cl.to)}`, `${kpis}<p class="clarity-read">${U.esc(reading)}</p><div class="grid-2" style="margin-top:16px">${charts.join('')}</div>`);

    const health = U.kpiRow(HEALTH.map(([metric, label, hint, unit]) => {
      const row = totalRow(cl, metric) || {};
      const rate = clarityNum(row.sessionsWithMetricPercentage);
      const count = clarityNum(row.subTotal);
      const views = clarityNum(row.pagesViews);
      const watch = rate != null && rate >= WATCH_AT;
      const noun = (n, word) => `${U.fmt(n)} ${n === 1 ? word.replace(/s$/, '') : word}`;
      const compare = count ? `${noun(count, unit)}${views ? ` · ${noun(views, 'page views')}` : ''}` : 'None in this window';
      return U.kpi({ label, source: 'Clarity', value: apiPct(rate), cls: watch ? 'watch' : '', compare: `${compare} · ${hint}` });
    }), 3);
    const byBrowser = D.snap('clarity', 'by_browser');
    const perApp = byBrowser ? browserHealth(byBrowser) : [];
    const appTable = perApp.length ? `<div class="detail-group" style="margin-top:16px">${U.card({ title: 'Script errors by app', sub: 'Same 72 hours, every visit (Rocket and LATAM), split by browser · active time = seconds per session with the page in use · amber when 5% or more of that app’s sessions hit an error', body: U.table([
      { t: 'App', k: 'name' }, { t: 'Sessions', num: 1, f: (r) => U.fmt(r.sessions) }, { t: 'Active time', num: 1, f: (r) => secondsLabel(r.active) }, { t: 'Script errors', num: 1, f: (r) => apiPct(r.errors) }, { t: 'Scroll', num: 1, f: (r) => apiPct(r.scroll) },
    ], perApp, (r) => (r.errors != null && r.errors >= WATCH_AT ? 'watch-row' : '')) })}</div>` : '';
    const worked = U.section('Whether the page worked', 'Share of sessions · amber at 5% or more · this is the landing Clarity records, not what people do after login', health + appTable + '<p class="card-note">Dead clicks, rage clicks and quick backs say the page frustrated someone. Script errors say the page failed to run, which matters most inside an in-app browser.</p>');

    const byAcq = D.snap('clarity', 'by_acquisition');
    const waiting = '<p class="card-note">Campaign and page detail arrives on the next Clarity sync.</p>';
    // Campaigns: LATAM only (campaignsCard), Rocket's are in the Rocket tab. Pages: the URL breakdown while a snapshot
    // still carries it (by_acquisition asked for the URL until 2026-12-07), otherwise Clarity's page list.
    const campaignCard = campaignsCard('latam');
    const urlPages = byAcq ? clarityGroups(byAcq, urlOf).filter((g) => g.key) : [];
    let pageCard;
    if (urlPages.length) {
      const pages = urlPages.slice(0, 8).map((g) => ({ url: pageParts(g.key).short, kind: pageKind(g.key), sessions: g.sessions, scroll: g.scroll, dead: g.dead, errors: g.errors }));
      pageCard = U.card({ title: 'Pages they opened', sub: 'Login is the portal or a login path · landing is go.think4ever.com', body: U.table([
        { t: 'Page', k: 'url' }, { t: 'Kind', f: (r) => (r.kind ? U.pill(r.kind === 'Login' ? 'warning' : r.kind === 'Landing' ? 'success' : 'neutral', r.kind) : '') },
        { t: 'Sessions', num: 1, f: (r) => U.fmt(r.sessions) }, { t: 'Scroll', num: 1, f: (r) => apiPct(r.scroll) }, { t: 'Dead clicks', num: 1, f: (r) => apiPct(r.dead) }, { t: 'Script errors', num: 1, f: (r) => apiPct(r.errors) },
      ], pages) });
    } else {
      const popular = popularPages(cl);
      pageCard = U.card({
        title: 'Pages they opened', sub: popular.length ? 'From the Clarity page list · every visit, Rocket included' : 'Landing, login, or another page',
        body: popular.length ? U.table([{ t: 'Page', f: (r) => U.esc(pageParts(r.url).short) }, { t: 'Kind', f: (r) => (r.kind ? U.pill(r.kind === 'Login' ? 'warning' : r.kind === 'Landing' ? 'success' : 'neutral', r.kind) : '') }, { t: 'Sessions', num: 1, f: (r) => U.fmt(r.sessions) }], popular) : waiting,
      });
    }
    const which = U.section('Which ad, and which page', 'Last 72 hours · LATAM campaigns · a campaign session and a login session stay separate', `<div class="grid-2">${campaignCard}${pageCard}</div>`)
      + U.section('LATAM visitors by app and origin', 'How long LATAM visitors stay in each app (Clarity, last 72 hours) and whether each origin tries to sign up (GA4, the dates picked) · Rocket’s are in the Rocket tab',
        `${appCard('latam')}<div style="margin-top:16px">${attemptsCard('latam')}</div>`);
    return opened + worked + which;
  }

  function render() { return claritySection(); }
  A.views.landing = { title: 'Landing', render };
})(window.App);
