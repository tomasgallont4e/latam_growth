'use strict';
/* Pages (2026-12-07): the most visited pages of the think4ever sites for the dates at the top. Each site has one
   source, so no page counts twice: go.think4ever.com (the HubSpot landings) from GA4 (ga_page_views, with engagement
   time in ga_page_seconds), think4ever.com (www included) and the platform, portal.think4ever.com, from PostHog
   $pageview (ph_page_views; the team's own views in ph_page_views_internal). lib/connectors.js folds ids in paths. */
(function (A) {
  const SITES = [
    { key: 'all', label: 'All sites' },
    { key: 'think4ever.com', label: 'think4ever.com', name: 'Website', source: 'PostHog' },
    { key: 'go.think4ever.com', label: 'go.think4ever.com', name: 'Landings', source: 'GA4' },
    { key: 'portal.think4ever.com', label: 'portal.think4ever.com', name: 'Platform', source: 'PostHog' },
  ];
  const TOP = 25;
  const clean = (page) => String(page || '').replace(/^www\./, '');
  const siteOf = (page) => clean(page).split(/[/ ]/)[0];
  const pathOf = (page) => { const s = clean(page); const i = s.search(/[/ ]/); return i < 0 ? '/' : s.slice(i).trim(); };

  // One row per page for the dates: views, GA4 engagement seconds and views per day for the trend line.
  function pageRows(from, to) {
    const S = A.S, D = A.D, U = A.ui;
    const days = U.days(from, to), at = new Map(days.map((d, i) => [d, i]));
    const views = [['ga4', 'ga_page_views'], ['posthog', 'ph_page_views']].concat(S.exInt ? [] : [['posthog', 'ph_page_views_internal']]);
    const out = new Map();
    const row = (page) => {
      const key = clean(page);
      if (!out.has(key)) out.set(key, { page: key, site: siteOf(key), path: pathOf(key), views: 0, seconds: 0, ga4: false, daily: days.map(() => 0) });
      return out.get(key);
    };
    for (const r of D.M()) {
      if (r.dim !== 'page' || r.date < from || r.date > to) continue;
      // GA4 counts go.think4ever.com only and PostHog the other sites, so a page never comes from both.
      const isGo = siteOf(r.dim_value) === 'go.think4ever.com';
      if (views.some(([src, metric]) => r.source === src && r.metric === metric)) {
        if (isGo !== (r.source === 'ga4')) continue;
        const o = row(r.dim_value), n = Number(r.value) || 0;
        o.views += n; o.daily[at.get(r.date)] += n;
        if (r.source === 'ga4') o.ga4 = true;
      } else if (r.source === 'ga4' && r.metric === 'ga_page_seconds' && isGo) row(r.dim_value).seconds += Number(r.value) || 0;
    }
    return [...out.values()].filter((o) => o.views > 0).sort((a, b) => b.views - a.views || (a.page < b.page ? -1 : 1));
  }

  function render() {
    const U = A.ui, S = A.S, D = A.D;
    const sub = `${U.win(S.from, S.to)}. Landings on go.think4ever.com come from GA4; think4ever.com and the platform come from PostHog, so no page counts twice.`;
    if (!D.has('ga4', 'ga_page_views') && !D.has('posthog', 'ph_page_views')) {
      return U.section('Most visited pages', sub, U.card({ title: 'No page data yet', body: U.empty('Waiting for the next GA4 and PostHog sync', 'The page report was added on Dec 7, 2026.') }));
    }
    // One campaign at a time (2026-12-08), every campaign in the Rocket layout: Rocket, Lovable and Anything.com see the pages of their
    // landing (go.think4ever.com/rocket…, /lovable…); LATAM sees every other go.think4ever.com page. The website and the
    // platform carry no campaign, so LATAM also lists them, in a card of their own. The /start pages shared with LATAM
    // (2026-12-11: LATAM paid traffic moved to /es/start and /pt-br/think4ever, /start/es and /start/pt-br that morning) show
    // in LATAM and in Global launch, since a page view has no campaign. /start and the other languages are Global launch only.
    const CH = A.channels, key = S.campaign || 'latam', camp = CH.campaign(key), latam = key === 'latam';
    const shared = (p) => !!(CH.isSharedLanding && CH.isSharedLanding(p.path.replace(/ .*$/, '')));
    const onLanding = (p) => p.site === 'go.think4ever.com' && CH.landingKey(p.path.replace(/ .*$/, '')) !== 'latam' && !shared(p);
    const all = pageRows(S.from, S.to).filter((p) => (latam ? !onLanding(p) : p.site === 'go.think4ever.com' && CH.landingKey(p.path.replace(/ .*$/, '')) === key));
    const land = latam ? all.filter((p) => p.site === 'go.think4ever.com') : all;
    const where = latam ? `go.think4ever.com without /rocket, /lovable, /ready, /anything and the Global launch only /start pages${land.some(shared) ? ', the Spanish and Portuguese /start pages included' : ''}` : `go.think4ever.com${camp.landingLabel.replace(/ and /, ' and go.think4ever.com')}`;
    const views = land.reduce((n, p) => n + p.views, 0), secs = land.reduce((n, p) => n + p.seconds, 0);
    const link = (p) => (/:id|\(other pages\)/.test(p.path) ? `<code>${U.esc(p.path)}</code>` : `<a href="https://${U.esc(p.page.replace(/ .*$/, ''))}" target="_blank" rel="noopener">${U.esc(p.path)}</a>`);
    const cols = [
      { t: 'Page', f: link },
      { t: 'Views', num: true, f: (p) => U.fmt(p.views) },
      { t: 'Avg. time per view', num: true, f: (p) => (p.seconds ? U.duration(p.seconds / p.views) : '–') },
      { t: 'Views per day', f: (p) => U.spark(p.daily) || '–' },
    ];
    const tiles = U.kpiRow([
      U.kpi({ label: `${camp.name} landing views`, source: 'GA4', value: U.fmt(views), compare: `${U.esc(where)} · GA4 cannot leave tests out` }),
      U.kpi({ label: 'Avg. time per view', source: 'GA4', value: views && secs ? U.duration(secs / views) : '–', compare: 'GA4 engagement time' }),
    ], 2);
    const landTable = land.length > TOP ? U.table(cols, land.slice(0, TOP)) + U.details('The other pages', land.length - TOP, U.table(cols, land.slice(TOP))) : U.table(cols, land);
    const card = U.card({ cls: 'pages-card', title: `Pages of the ${camp.name} landing`, sub: `${U.fmt(land.length)} pages · ${U.fmt(views)} views · ${U.win(S.from, S.to)}`,
      body: land.length ? landTable : U.empty(`No views of ${latam ? where : camp.landingLabel} in these dates`, !latam && S.to < camp.start ? `The ${camp.name} campaign starts on ${U.dshort(camp.start)}.` : 'Widen the dates at the top.') });
    const head = latam
      ? `${U.win(S.from, S.to)}. Every go.think4ever.com page that is not the Rocket, Lovable, Anything.com or Global launch landing, from GA4. The Spanish and Portuguese /start pages (/es/start and /pt-br/think4ever, /start/es and /start/pt-br before Dec 11) are shared with the global launch: a page view carries no campaign, so they show here and in Global launch Pages. The website and the platform carry no campaign, so they are LATAM's too: they are listed below, from PostHog.`
      : `${U.win(S.from, S.to)}. The ${camp.name} landing on go.think4ever.com, from GA4.${camp.sharedLanding ? ' Its Spanish and Portuguese pages are shared with LATAM, whose paid traffic lands on /es/start and /pt-br/think4ever (/start/es and /start/pt-br before Dec 11): a page view carries no campaign, so they also show in LATAM Pages.' : ''} The website and the platform carry no campaign, so they are in LATAM Pages.`;
    return U.section(`Most visited pages · ${camp.name}`, head, tiles) + `<section class="section">${card}</section>` + (latam ? sitesCard(all) : '');
  }

  // LATAM only: think4ever.com (www included) and the platform, portal.think4ever.com, from PostHog $pageview.
  function sitesCard(all) {
    const U = A.ui, S = A.S, D = A.D;
    const list = all.filter((p) => p.site !== 'go.think4ever.com').map((p, i) => ({ ...p, rank: i + 1 }));
    const base = list.reduce((n, p) => n + p.views, 0);
    const bySite = SITES.filter((s) => s.source === 'PostHog').map((s) => `${s.name} ${U.fmt(list.filter((p) => p.site === s.key).reduce((n, p) => n + p.views, 0))}`).join(' · ');
    const cols = [
      { t: '#', num: true, f: (p) => String(p.rank) },
      { t: 'Page', f: (p) => `${/:id|\(other pages\)/.test(p.path) ? `<code>${U.esc(p.path)}</code>` : `<a href="https://${U.esc(p.page.replace(/ .*$/, ''))}" target="_blank" rel="noopener">${U.esc(p.path)}</a>`} <small class="text-muted">${U.esc(p.site)}</small>` },
      { t: 'Views', num: true, f: (p) => U.fmt(p.views) },
      { t: 'Share of these views', num: true, f: (p) => U.pct(base ? p.views / base : 0) },
      { t: 'Views per day', f: (p) => U.spark(p.daily) || '–' },
    ];
    const table = list.length
      ? U.table(cols, list.slice(0, TOP)) + (list.length > TOP ? U.details('The other pages', list.length - TOP, U.table(cols, list.slice(TOP))) : '')
      : U.empty('No website or platform views in these dates', 'Widen the dates at the top.');
    // What the reader needs to know to read the table right.
    const notes = [];
    const portal = list.filter((p) => p.site === 'portal.think4ever.com');
    const portalViews = portal.reduce((n, p) => n + p.views, 0);
    const portalHome = portal.filter((p) => p.path === '/').reduce((n, p) => n + p.views, 0);
    if (portalViews >= 20 && portalHome / portalViews > 0.8) {
      notes.push(`${U.pct(portalHome / portalViews, 0)} of the platform views are its start page (portal.think4ever.com/). It looks like the platform records a page view when it loads, not when people move between screens, so this table cannot show yet which screens they use inside it.`);
    }
    const cov = D.snap('posthog', 'page_views_coverage');
    const first = cov && cov.rows && cov.rows[0] && cov.rows[0].first_day;
    if (first && first > S.from) notes.push(`PostHog page views start on ${U.dshort(first)}; the next syncs fill in the earlier days.`);
    notes.push(`PostHog $pageview, ${S.exInt ? 'internal tests left out' : 'internal tests included'}. Paths with an id, such as a project or a blog post, are grouped as :id. PostHog has no engagement time, so these pages have no time per view.`);
    return `<section class="section">${U.card({ cls: 'pages-card', title: 'Website and platform pages', sub: `${U.fmt(list.length)} pages · ${U.fmt(base)} views (${bySite}) · ${U.win(S.from, S.to)}`, right: U.srcPill('posthog', 'page views'),
      body: `${table}${notes.map((t) => `<p class="card-note">${U.esc(t)}</p>`).join('')}` })}</section>`;
  }

  A.views.pages = { title: 'Pages', render };
  // For tests: the merged rows behind the table.
  A.pageRows = pageRows;
})(window.App);
