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
  const STORE = 't4e-growth-pages-site';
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
    // One campaign at a time (2026-12-08): Rocket and Lovable see the pages of their landing (go.think4ever.com/rocket…,
    // /lovable…); LATAM sees every other page. The website and the platform carry no campaign, so they stay in LATAM.
    const CH = A.channels, key = S.campaign || 'latam', camp = CH.campaign(key);
    const onLanding = (p) => p.site === 'go.think4ever.com' && CH.landingKey(p.path.replace(/ .*$/, '')) !== 'latam';
    const all = pageRows(S.from, S.to).filter((p) => (key === 'latam' ? !onLanding(p) : p.site === 'go.think4ever.com' && CH.landingKey(p.path.replace(/ .*$/, '')) === key));
    if (key !== 'latam') {
      const views = all.reduce((n, p) => n + p.views, 0), secs = all.reduce((n, p) => n + p.seconds, 0);
      const cols = [
        { t: 'Page', f: (p) => `<a href="https://${U.esc(p.page.replace(/ .*$/, ''))}" target="_blank" rel="noopener">${U.esc(p.path)}</a>` },
        { t: 'Views', num: true, f: (p) => U.fmt(p.views) },
        { t: 'Avg. time per view', num: true, f: (p) => (p.seconds ? U.duration(p.seconds / p.views) : '–') },
        { t: 'Views per day', f: (p) => U.spark(p.daily) || '–' },
      ];
      const tiles = U.kpiRow([
        U.kpi({ label: `${camp.name} landing views`, source: 'GA4', value: U.fmt(views), compare: `go.think4ever.com${camp.landingLabel.replace(/ and /, ' and go.think4ever.com')} · GA4 cannot leave tests out` }),
        U.kpi({ label: 'Avg. time per view', source: 'GA4', value: views && secs ? U.duration(secs / views) : '–', compare: 'GA4 engagement time' }),
      ], 2);
      const card = U.card({ cls: 'pages-card', title: `Pages of the ${camp.name} landing`, sub: `${U.fmt(all.length)} pages · ${U.fmt(views)} views · ${U.win(S.from, S.to)}`,
        body: all.length ? U.table(cols, all) : U.empty(`No views of ${camp.landingLabel} in these dates`, S.to < camp.start ? `The ${camp.name} campaign starts on ${U.dshort(camp.start)}.` : 'Widen the dates at the top.') });
      return U.section(`Most visited pages · ${camp.name}`, `${U.win(S.from, S.to)}. The ${camp.name} landing on go.think4ever.com, from GA4. The website and the platform carry no campaign, so they are in LATAM Pages.`, tiles) + `<section class="section">${card}</section>`;
    }
    const stored = A.store(STORE);
    const site = SITES.some((s) => s.key === stored) ? stored : 'all';
    const total = (key) => all.filter((p) => key === 'all' || p.site === key).reduce((n, p) => n + p.views, 0);
    const testsNote = (s) => (s.source === 'GA4' ? 'GA4 cannot leave tests out' : S.exInt ? 'internal tests left out' : 'internal tests included');
    const top = all[0];
    const tiles = SITES.slice(1).map((s) => U.kpi({ label: s.name, source: s.source, value: U.fmt(total(s.key)), compare: `${U.esc(s.label)} · page views · ${testsNote(s)}` }))
      .concat(U.kpi({ label: 'Most visited', source: top ? (top.ga4 ? 'GA4' : 'PostHog') : '', small: true, value: top ? U.esc(top.path) : '–', compare: top ? `${U.esc(top.site)} · ${U.fmt(top.views)} views` : 'No views in these dates' }));

    const list = all.filter((p) => site === 'all' || p.site === site).map((p, i) => ({ ...p, rank: i + 1 }));
    const base = total(site);
    const seg = `<div class="seg pages-sites" role="group" aria-label="Site">${SITES.map((s) => `<button type="button" class="btn btn-ghost btn-sm" data-pages-site="${s.key}" aria-pressed="${s.key === site}">${U.esc(s.label)} <span class="text-muted">${U.fmt(total(s.key))}</span></button>`).join('')}</div>`;
    const link = (p) => (/:id|\(other pages\)/.test(p.path) ? `<code>${U.esc(p.path)}</code>` : `<a href="https://${U.esc(p.page.replace(/ .*$/, ''))}" target="_blank" rel="noopener">${U.esc(p.path)}</a>`);
    const cols = [
      { t: '#', num: true, f: (p) => String(p.rank) },
      { t: 'Page', f: (p) => `${link(p)}${site === 'all' ? ` <small class="text-muted">${U.esc(p.site)}</small>` : ''}` },
      { t: 'Views', num: true, f: (p) => U.fmt(p.views) },
      { t: site === 'all' ? 'Share of all views' : 'Share of the site', num: true, f: (p) => U.pct(base ? p.views / base : 0) },
      { t: 'Avg. time per view', num: true, f: (p) => (p.ga4 && p.seconds ? U.duration(p.seconds / p.views) : '–') },
      { t: 'Views per day', f: (p) => U.spark(p.daily) || '–' },
    ];
    const table = list.length
      ? U.table(cols, list.slice(0, TOP)) + (list.length > TOP ? U.details('The other pages', list.length - TOP, U.table(cols, list.slice(TOP))) : '')
      : U.empty('No page views in these dates', site === 'all' ? 'Widen the dates at the top.' : 'Pick another site or widen the dates at the top.');

    // What the reader needs to know to read the table right.
    const notes = [];
    const portal = all.filter((p) => p.site === 'portal.think4ever.com');
    const portalViews = portal.reduce((n, p) => n + p.views, 0);
    const portalHome = portal.filter((p) => p.path === '/').reduce((n, p) => n + p.views, 0);
    if (site !== 'think4ever.com' && site !== 'go.think4ever.com' && portalViews >= 20 && portalHome / portalViews > 0.8) {
      notes.push(`${U.pct(portalHome / portalViews, 0)} of the platform views are its start page (portal.think4ever.com/). It looks like the platform records a page view when it loads, not when people move between screens, so this table cannot show yet which screens they use inside it.`);
    }
    const cov = D.snap('posthog', 'page_views_coverage');
    const first = cov && cov.rows && cov.rows[0] && cov.rows[0].first_day;
    if (first && first > S.from && site !== 'go.think4ever.com') notes.push(`PostHog page views start on ${U.dshort(first)}; the next syncs fill in the earlier days.`);
    notes.push('Paths with an id, such as a project or a blog post, are grouped as :id. Avg. time per view is GA4 engagement time, so only the landings have it.');

    const card = U.card({ cls: 'pages-card', title: site === 'all' ? 'Most visited pages' : `Most visited pages · ${site}`, sub: `${U.fmt(list.length)} pages · ${U.fmt(base)} views · ${U.win(S.from, S.to)}`, right: seg,
      body: `${table}${notes.map((t) => `<p class="card-note">${U.esc(t)}</p>`).join('')}` });
    return U.section('Most visited pages', sub, U.kpiRow(tiles, 4)) + `<section class="section">${card}</section>`;
  }

  function mount(el) {
    el.addEventListener('click', (e) => {
      const b = e.target.closest('[data-pages-site]');
      if (!b) return;
      A.store(STORE, b.dataset.pagesSite);
      A.render();
    });
  }

  A.views.pages = { title: 'Pages', render, mount };
  // For tests: the merged rows behind the table.
  A.pageRows = pageRows;
})(window.App);
