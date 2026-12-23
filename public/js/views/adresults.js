'use strict';
/* Ad results (asked 2026-12-16, analyst list item 5): spend, impressions and clicks of each ad, with the landing
   sessions, sign-ups, accounts, verified people, projects and builders its link brought (first-touch utm_campaign +
   utm_content), for the dates of the Dates filter. From api/ad-results (lib/adResults.js). Ads whose links send the same
   tags are one row: the site cannot tell them apart. */
(function (A) {
  const XV = { key: '', status: 'idle', data: null, error: '', platform: 'all', show: 'all', q: '', limit: 100 };
  const NAME = { google_ads: 'Google Ads', meta: 'Meta', linkedin_ads: 'LinkedIn Ads', reddit_ads: 'Reddit Ads', tiktok_ads: 'TikTok Ads' };
  const PF = { google_ads: 'info', meta: 'neutral', linkedin_ads: 'success', reddit_ads: 'warning', tiktok_ads: 'neutral' };
  const PLATFORMS = ['google_ads', 'meta', 'linkedin_ads', 'reddit_ads', 'tiktok_ads'];
  const SHOW = [['all', 'All ads'], ['joined', 'With visits and accounts'], ['none', 'Without a tag to join']];
  const SITE = [['sessions', 'Sessions', 'Landing sessions in GA4 with this utm_campaign and utm_content.'],
    ['signups', 'Sign-ups', 'People who started a sign-up (PostHog), by their first-touch tags.'],
    ['accounts', 'Accounts', 'Accounts created (PostHog), by their first-touch tags.'],
    ['verified', 'Verified', 'People who verified their e-mail (PostHog account_verified).'],
    ['projects', 'Projects', 'Projects (ideas) created, one per person and project.'],
    ['activated', 'Builders', 'People who reached blueprint ready, import, screens built or publish.']];
  const FROM = { link: 'from the ad link', 'ad name': 'the ad name ({{ad.name}} in the link)', 'ad name (assumed)': 'the ad name (assumed: the link was not read)', campaign: 'the campaign name or its link', dynamic: 'filled by the platform' };

  function load() {
    const S = A.S, key = `${S.from}|${S.to}`;
    XV.key = key; XV.status = 'loading';
    A.api(`api/ad-results?from=${encodeURIComponent(S.from)}&to=${encodeURIComponent(S.to)}`)
      .then((d) => { if (XV.key !== key) return; XV.status = 'loaded'; XV.data = d || {}; XV.error = ''; (A.renderSoon || A.render)(); })
      .catch((e) => { if (XV.key !== key) return; XV.status = 'error'; XV.error = (e && e.message) || 'request failed'; (A.renderSoon || A.render)(); });
  }
  function rows() {
    const q = XV.q.trim().toLowerCase();
    return ((XV.data && XV.data.rows) || []).filter((r) => {
      if (XV.platform !== 'all' && !(r.platforms || []).includes(XV.platform)) return false;
      if (XV.show === 'joined' && !r.joinable) return false;
      if (XV.show === 'none' && r.joinable) return false;
      if (!q) return true;
      return [r.utm_campaign, r.utm_content, ...(r.campaigns || []), ...r.ads.map((a) => `${a.ad} ${a.ad_set || ''} ${a.title || ''}`)].join(' ').toLowerCase().includes(q);
    });
  }
  const safeImg = (u) => (/^https:\/\//i.test(String(u || '')) ? u : null);
  function adCell(r) {
    const U = A.ui, esc = U.esc;
    const a0 = r.ads[0] || {};
    const img = safeImg((r.ads.find((a) => safeImg(a.image)) || {}).image);
    const label = r.joinable ? r.utm_content : a0.ad;
    const list = r.ads.slice(0, 3).map((a) => `<span class="change-sub">${U.pill(PF[a.platform] || 'neutral', NAME[a.platform] || a.platform)} ${esc(a.ad)}${a.ad_set ? ` · ${esc(a.ad_set)}` : ''}${a.status ? ` · ${esc(a.status)}` : ''}${r.ads.length > 1 ? ` · ${U.money(a.spend)}` : ''}</span>`).join('');
    const more = r.ads.length > 3 ? `<span class="change-sub">+${U.fmt(r.ads.length - 3)} more ad(s) with the same tags</span>` : '';
    const text = a0.title || a0.text ? `<span class="change-sub ad-copy">${esc(a0.title || '')}${a0.title && a0.text ? ' · ' : ''}${esc(a0.text || '')}</span>` : '';
    return `<div class="ad-cell">${img ? `<img class="ad-thumb" src="${esc(img)}" alt="" loading="lazy" referrerpolicy="no-referrer">` : ''}<div><b>${esc(label || '–')}</b>${list}${more}${text}</div></div>`;
  }
  function joinCell(r) {
    const esc = A.ui.esc;
    if (!r.joinable) return `<span class="text-muted">No tag to join</span><span class="change-sub">${esc((r.campaigns || []).join(', '))}</span><span class="change-sub">The ad link has no utm_content the dashboard can read.</span>`;
    return `<span class="mono">${esc(r.utm_campaign)}</span><span class="change-sub">utm_campaign ${esc(FROM[r.campaign_from] || '')}</span><span class="change-sub">utm_content ${esc(FROM[r.content_from] || '')}</span>${(r.campaigns || []).some((c) => c.toLowerCase() !== String(r.utm_campaign).toLowerCase()) ? `<span class="change-sub">Campaign: ${esc(r.campaigns.join(', '))}</span>` : ''}`;
  }
  function table() {
    const U = A.ui, esc = U.esc;
    if (XV.status === 'error') return U.empty('Could not load the ad results', esc(XV.error), 'triangle-exclamation');
    if (XV.status !== 'loaded') return '<p class="card-note">Loading…</p>';
    const all = rows();
    if (!all.length) return U.empty('No ad here', (XV.data.rows || []).length ? 'Change the filters.' : 'Ads fill on the next sync of each ad platform. Pick dates from 16 Dec 2026 on until the first full load reads the history.', 'rectangle-ad');
    const shown = all.slice(0, XV.limit);
    const site = (f) => (r) => (r[f] == null ? '<span class="text-muted">–</span>' : U.fmt(r[f]));
    const t = U.table([
      { t: 'Ad', f: adCell },
      { t: 'Joins on', f: joinCell },
      { t: 'Spend', num: 1, f: (r) => U.money(r.spend) },
      { t: 'Impr.', num: 1, f: (r) => U.fmt(r.impressions) },
      { t: 'Clicks', num: 1, f: (r) => U.fmt(r.clicks) },
      ...SITE.map(([f, label]) => ({ t: label, num: 1, f: site(f) })),
      { t: 'Cost per account', num: 1, f: (r) => (r.cost_per_account == null ? '<span class="text-muted">–</span>' : U.money(r.cost_per_account)) },
      { t: 'Cost per builder', num: 1, f: (r) => (r.cost_per_activated == null ? '<span class="text-muted">–</span>' : U.money(r.cost_per_activated)) },
    ], shown);
    const more = all.length > shown.length ? `<div class="change-block"><button type="button" class="btn btn-secondary btn-sm" data-more-ads>${U.icon('chevron-down')} Show ${U.fmt(Math.min(100, all.length - shown.length))} more of ${U.fmt(all.length - shown.length)}</button></div>` : '';
    const legend = `<p class="card-note df-legend">${SITE.map(([, label, tip]) => `<b>${label}</b>: ${esc(tip)}`).join(' ')} Cost per builder: spend of the row over its builders.</p>`;
    return `${legend}${t}${more}`;
  }
  function summary() {
    const U = A.ui, esc = U.esc;
    if (XV.status !== 'loaded') return '';
    const t = XV.data.totals || {};
    const share = t.spend ? Math.round((t.joined_spend / t.spend) * 100) : 0;
    return `<p class="card-sub change-count">${U.fmt(t.ads || 0)} ad(s) with spend or impressions in ${esc(U.win(A.S.from, A.S.to))}: ${U.money(t.spend || 0)}. ${U.money(t.joined_spend || 0)} (${share}%) is on ads whose tags join their visits: ${U.fmt(t.sessions || 0)} sessions, ${U.fmt(t.accounts || 0)} accounts, ${U.fmt(t.activated || 0)} builders${t.cost_per_account != null ? `, ${U.money(t.cost_per_account)} per account` : ''}.</p>`;
  }
  function unclaimed() {
    const U = A.ui, esc = U.esc;
    const list = (XV.status === 'loaded' && XV.data.unclaimed) || [];
    if (!list.length) return '';
    const t = U.table([
      { t: 'utm_campaign', f: (r) => `<span class="mono">${esc(r.utm_campaign)}</span>` },
      { t: 'utm_content', f: (r) => `<span class="mono">${esc(r.utm_content)}</span>` },
      ...SITE.map(([f, label]) => ({ t: label, num: 1, f: (r) => U.fmt(r[f]) })),
    ], list);
    return `<section class="section">${U.card({ title: 'Visits and accounts no ad of these dates claims', sub: 'An advertised utm_campaign with a utm_content no ad link of the window sends: an ad paused earlier, a link typed by hand or a changed tag', body: t })}</section>`;
  }
  function render() {
    const U = A.ui, esc = U.esc;
    if (XV.key !== `${A.S.from}|${A.S.to}` || XV.status === 'idle') load();
    const intro = U.card({ title: 'How an ad meets its visits and accounts', sub: 'Spend from each ad platform, results from GA4 and PostHog, for the Dates filter', body: `<div class="change-block"><ul class="change-coverage">
      <li>Each ad joins its landing sessions and people through the <b>utm_campaign</b> and <b>utm_content</b> its link sends. People count by their first-touch tags, on the day of each step.</li>
      <li>Ads whose links send the same tags (one ad name in several ad sets) are one row: their spend is listed per ad, their visits and accounts together.</li>
      <li>Without a utm_content in the link, Meta, Reddit and TikTok ads are read by their own name (their links use the ad name). Google Ads and LinkedIn Ads ads without one have no join.</li>
      <li>PostHog days are UTC days (7 pm Bogota). The facts per ad start with the first sync after 16 Dec 2026, and the next full load reads each platform's whole history.</li></ul></div>` });
    const filters = `<form class="form-row" onsubmit="return false">
      <label class="field" for="adr-platform"><span>Platform</span><select id="adr-platform" style="width:160px">${[['all', 'All'], ...PLATFORMS.map((p) => [p, NAME[p]])].map(([v, t]) => `<option value="${v}"${XV.platform === v ? ' selected' : ''}>${t}</option>`).join('')}</select></label>
      <label class="field" for="adr-show"><span>Show</span><select id="adr-show" style="width:210px">${SHOW.map(([v, t]) => `<option value="${v}"${XV.show === v ? ' selected' : ''}>${t}</option>`).join('')}</select></label>
      <label class="field grow" for="adr-q"><span>Search</span><input type="search" id="adr-q" value="${esc(XV.q)}" placeholder="Ad, ad set, campaign, utm_content…"></label>
      <button type="button" class="btn btn-secondary" id="adr-csv">${U.icon('download')} Download CSV</button></form>`;
    const body = `<div class="change-block">${filters}</div>${summary()}<div id="adr-table">${table()}</div>`;
    return `${intro}<section class="section">${U.card({ title: 'Ads', sub: 'Most spend first · US dollars · the Dates filter applies', body })}</section>${unclaimed()}`;
  }
  function mount(el) {
    const U = A.ui;
    const redraw = () => { el.querySelector('#adr-table').innerHTML = table(); };
    el.querySelector('#adr-platform').addEventListener('change', (e) => { XV.platform = e.target.value; XV.limit = 100; redraw(); });
    el.querySelector('#adr-show').addEventListener('change', (e) => { XV.show = e.target.value; XV.limit = 100; redraw(); });
    el.querySelector('#adr-q').addEventListener('input', (e) => { XV.q = e.target.value; XV.limit = 100; redraw(); });
    el.addEventListener('click', (e) => { if (e.target.closest('[data-more-ads]')) { XV.limit += 100; redraw(); } });
    el.querySelector('#adr-csv').addEventListener('click', () => {
      const cell = (v) => `"${String(v == null ? '' : v).replace(/"/g, '""')}"`;
      const head = ['platform', 'campaign', 'ad_set', 'ad', 'ad_id', 'status', 'ad_spend_usd', 'ad_impressions', 'ad_clicks', 'utm_campaign', 'utm_content', 'group_spend_usd', 'sessions', 'signups', 'accounts', 'verified', 'projects', 'builders', 'cost_per_account', 'cost_per_builder', 'link'];
      const lines = [head.join(',')];
      for (const r of rows()) for (const a of r.ads) {
        lines.push([NAME[a.platform] || a.platform, a.campaign, a.ad_set, a.ad, a.ad_id, a.status, a.spend, a.impressions, a.clicks, r.joinable ? r.utm_campaign : '', r.joinable ? r.utm_content : '', r.spend,
          r.sessions, r.signups, r.accounts, r.verified, r.projects, r.activated, r.cost_per_account, r.cost_per_activated, a.url].map(cell).join(','));
      }
      U.download(`ad-results-${A.S.from}-${A.S.to}.csv`, `${lines.join('\n')}\n`);
    });
  }
  A.views.adresults = { title: 'Ad results', render, mount };
})(window.App);
