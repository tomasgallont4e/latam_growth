'use strict';
/* Hash router: one view module per sidebar item, swapped inside #view.
   Growth Dashboard (2026-12-08): the sidebar has Overview (every campaign together) and, since 2026-12-11, Global view (views/globalView.js, #global: every campaign by country), then one group per campaign of
   public/js/channels.js CAMPAIGNS (LATAM, Rocket, Lovable, Anything.com since 2026-12-08, Global launch since 2026-12-11) with the same tabs each, then Operate and Data.
   Tabs: LATAM keeps its bare names (#executive, #acquisition…), so old links and saved tabs still open LATAM; the other
   campaigns are #<campaign>/<tab> (#rocket/executive, #lovable/acquisition). Executive, Acquisition, Conversion, Social
   and Landing of every campaign, LATAM included, are views/campaign.js; Product usage, Pages and Targets are the LATAM views read for the
   campaign (A.S.campaign). The Sign-up form tab left the dashboard on 2026-12-08; #form opens Overview.
   Programs (2026-12-08): the Developer Program (shown as Early Builders until the same day) is a fixed group in index.html (data-program="eb") whose tabs are #eb-overview,
   #eb-enrollment, #eb-emails and #eb-builders (views/earlyBuilders.js). Its group opens when one of its tabs is open. */
(function (A) {
  const SECTIONS = [
    { key: 'executive', label: 'Executive', icon: 'briefcase' },
    { key: 'acquisition', label: 'Acquisition', icon: 'globe' },
    { key: 'conversion', label: 'Conversion', icon: 'filter' },
    { key: 'product', label: 'Product usage', icon: 'cubes' },
    { key: 'social', label: 'Social and Paid', icon: 'bullhorn' },
    { key: 'landing', label: 'Landing', icon: 'mobile-screen' },
    { key: 'pages', label: 'Pages', icon: 'file-lines' },
    { key: 'targets', label: 'Targets', icon: 'bullseye' },
  ];
  A.SECTIONS = SECTIONS;
  const LATAM_TABS = new Set(SECTIONS.map((s) => s.key));
  const SHARED = new Set(['product', 'pages', 'targets']); // LATAM views that read A.S.campaign
  const ALIAS = { channels: 'social', rocket: 'rocket/executive', lovable: 'lovable/executive', emergent: 'emergent/executive', anything: 'anything/executive', createanything: 'anything/executive', 'create-anything': 'anything/executive', latam: 'executive', form: 'overview', eb: 'eb-overview', 'early-builders': 'eb-overview', 'developer-program': 'eb-overview' };
  const sidebar = document.getElementById('sidebar');
  const scrim = document.getElementById('scrim');
  const closeNav = () => { sidebar.classList.remove('open'); scrim.classList.remove('show'); };
  const campaigns = () => (A.channels && A.channels.CAMPAIGNS) || [];
  const owned = (key) => campaigns().find((c) => c.key === key && c.utm);

  // What a tab opens: the view module (base), the campaign it reads and the title of the page.
  A.route = (tab) => {
    const [c, s] = String(tab || '').split('/');
    const section = SECTIONS.find((x) => x.key === s);
    const camp = s ? owned(c) : null;
    if (camp && section) {
      return { tab, base: SHARED.has(s) ? s : `campaign-${s}`, campaign: camp.key, section: s, title: `${camp.name} · ${section.label}` };
    }
    const latam = campaigns().find((x) => x.key === 'latam');
    const view = A.views[tab];
    // LATAM's tabs are the campaign tabs with LATAM's data (asked 2026-12-08: every tab the same as Rocket's).
    if (LATAM_TABS.has(tab)) return { tab, base: SHARED.has(tab) ? tab : `campaign-${tab}`, campaign: 'latam', section: tab, title: `${latam ? latam.name : 'LATAM'} · ${view ? view.title : tab}` };
    return { tab, base: tab, campaign: null, section: null, title: view ? view.title : tab };
  };
  A.resolve = (name) => {
    let n = ALIAS[name] || name;
    if (/^latam\//.test(n)) n = n.slice(6);
    const r = A.route(n);
    return A.views[r.base] ? n : 'overview';
  };
  A.go = (name) => {
    const n = A.resolve(name);
    closeNav();
    if (location.hash.slice(1) !== n) location.hash = n; // hashchange renders
    else A.setTab(n);
  };
  A.setTab = (name) => {
    A.S.tab = A.resolve(name);
    A.store('t4e-growth-tab', A.S.tab);
    A.render();
    window.scrollTo({ top: 0 });
  };
  window.addEventListener('hashchange', () => {
    const n = A.resolve(location.hash.slice(1));
    if (n !== A.S.tab) A.setTab(n);
  });

  // The campaign groups of the sidebar, drawn from CAMPAIGNS. Each group folds (details); the group of the open tab
  // opens on every render, the others keep what the person chose. A campaign that has not started says its start day.
  function drawNav() {
    const host = document.getElementById('nav-campaigns');
    if (!host || !host.dataset || host.dataset.drawn) return;
    const U = A.ui, today = U.today();
    host.innerHTML = campaigns().map((c) => {
      const items = SECTIONS.map((s) => {
        const page = c.key === 'latam' ? s.key : `${c.key}/${s.key}`;
        return `<button class="nav-item nav-sub" data-page="${U.esc(page)}"><i class="fa-solid fa-${s.icon}"></i>${U.esc(s.label)}</button>`;
      }).join('');
      const tag = c.start && c.start > today ? `<span class="nav-tag">${U.esc(U.dshort(c.start))}</span>` : '';
      return `<details class="nav-group" data-campaign="${U.esc(c.key)}"><summary class="nav-item nav-group-head"><i class="fa-solid fa-${U.esc(c.icon || 'flag')}"></i><span class="nav-group-name">${U.esc(c.name)}</span>${tag}<i class="fa-solid fa-chevron-right nav-caret" aria-hidden="true"></i></summary><div class="nav-group-items">${items}</div></details>`;
    }).join('');
    host.dataset.drawn = '1';
  }

  // Background loads (targets, plan, Executive and product data) redraw through renderSoon: answers that arrive close
  // together make one redraw instead of one each (2026-12-14: reloading Overview redrew the page about 30 times).
  let soon = null;
  A.renderSoon = () => {
    if (soon) return;
    soon = setTimeout(() => { soon = null; if (A.S.data) A.render(); }, 80);
  };
  let drawn = '';
  A.render = () => {
    const S = A.S;
    if (soon) { clearTimeout(soon); soon = null; }
    drawNav();
    const r = A.route(S.tab);
    S.campaign = r.campaign;
    const view = A.views[r.base] || A.views.overview;
    document.body.dataset.page = r.base;
    document.body.dataset.campaign = r.campaign || '';
    document.querySelectorAll('#sidebar [data-page]').forEach((b) => b.classList.toggle('active', b.dataset.page === S.tab));
    document.querySelectorAll('#sidebar .nav-group').forEach((g) => {
      const on = g.dataset.program ? S.tab.startsWith(`${g.dataset.program}-`) : g.dataset.campaign === r.campaign;
      if (on) g.open = true;
      g.classList.toggle('has-active', on);
    });
    document.getElementById('page-title').textContent = r.title;
    document.title = `${r.title} · Growth`;
    if (A.syncFilters) A.syncFilters();
    if (!S.data) return;
    const host = document.getElementById('view');
    const el = document.createElement('div');
    // The page fades in only when it changes; a redraw of the same page swaps the content in place, without blinking.
    el.className = `view view-${r.base}${drawn === S.tab ? '' : ' fade-in'}`;
    drawn = S.tab;
    // Dashboard pages (a campaign, Overview, Global view, the Developer Program) open with "Data complete through".
    // Since 2026-12-16 (analyst list item 15) every page opens with it: it also says each source's time zone.
    const fresh = A.ui.freshness ? A.ui.freshness() : '';
    try { el.innerHTML = fresh + view.render(); } catch (e) {
      console.error(e);
      el.innerHTML = `<section class="card">${A.ui.empty('This screen could not be drawn', A.ui.esc(e.message), 'triangle-exclamation')}</section>`;
    }
    host.replaceChildren(el);
    if (view.mount) view.mount(el);
    A.footer();
  };

  sidebar.addEventListener('click', (e) => { const b = e.target.closest('button[data-page]'); if (b) A.go(b.dataset.page); });
  document.getElementById('nav-toggle').addEventListener('click', () => { sidebar.classList.add('open'); scrim.classList.add('show'); });
  scrim.addEventListener('click', closeNav);
  document.addEventListener('click', (e) => { const g = e.target.closest('[data-go]'); if (g) { e.preventDefault(); A.go(g.dataset.go); } });
})(window.App);
