'use strict';
/* Tracking health (asked 2026-12-16, analyst list item 13: "which pixels load, which links have no tags, which tags
   contain raw text"; lib/trackingHealth.js):
   - the link of every ad and what its tags miss (live ads first);
   - the GA4 visits whose tags still hold a placeholder, visits to campaign pages with no tags, campaigns with no utm_content;
   - ad clicks next to the GA4 visits that carry the campaign's name;
   - the tags each landing page serves, in its HTML or in its Google Tag Manager container (a static check, run from
     the server at most every 5 minutes, automatically when the last one is more than an hour old). */
(function (A) {
  const TV = { key: '', status: 'idle', data: null, error: '', scanning: false, scanError: '', autoScanned: false, allAds: false };
  const TAGS = [['gtm', 'GTM'], ['ga4', 'GA4'], ['google_ads', 'Google Ads'], ['meta_pixel', 'Meta Pixel'], ['reddit_pixel', 'Reddit Pixel'], ['linkedin_insight', 'LinkedIn Insight'], ['posthog', 'PostHog'], ['clarity', 'Clarity'], ['hubspot', 'HubSpot']];
  const LEVEL = { error: ['error', 'Problem'], warning: ['warning', 'Check'], info: ['info', 'Note'] };
  const redraw = () => (A.renderSoon || A.render)();
  const I = () => A.insights;

  function scan() {
    TV.scanning = true; TV.scanError = ''; redraw();
    A.api('api/tracking-health/scan', { method: 'POST', body: '{}' })
      .then((s) => { TV.scanning = false; if (TV.data) TV.data.scan = s; redraw(); })
      .catch((e) => { TV.scanning = false; TV.scanError = (e && e.message) || 'scan failed'; redraw(); });
  }
  function scanCard() {
    const U = A.ui, esc = U.esc, s = TV.data && TV.data.scan;
    const right = `<button type="button" class="btn btn-ghost" id="th-scan"${TV.scanning ? ' disabled' : ''}>${U.icon('rotate')} ${TV.scanning ? 'Checking…' : 'Check again'}</button>`;
    if (!s) return U.card({ title: 'Tags on each page', sub: 'Not checked yet', right, body: TV.scanError ? U.empty('The check failed', esc(TV.scanError), 'triangle-exclamation') : '<p class="card-note">Checking the pages…</p>' });
    const mark = (t) => (!t || !t.found ? '<span class="th-cell th-no">✗</span>' : `<span class="th-cell ${t.where === 'gtm' ? 'th-gtm' : 'th-yes'}" title="${esc((t.ids || []).join(', '))}">✓ ${t.where === 'gtm' ? 'GTM' : 'page'}</span>`);
    const table = U.table([
      { t: 'Page', f: (p) => `<span class="mono">${esc(String(p.url).replace(/^https:\/\//, ''))}</span>${p.ok ? '' : `<span class="th-issue th-no">${esc(p.error || 'Did not load')}</span>`}${p.final_url ? `<span class="change-sub">Ends at ${esc(p.final_url)}</span>` : ''}` },
      ...TAGS.map(([k, name]) => ({ t: name, f: (p) => (p.ok ? mark(p.tags && p.tags[k]) : '<span class="text-muted">–</span>') })),
    ], s.pages || []);
    const containers = (s.containers || []).map((c) => `${esc(c.id)}: ${c.ok ? `${(c.tags_found || []).map((t) => esc((TAGS.find((x) => x[0] === t) || [t, t])[1])).join(', ') || 'no known tag'}` : esc(c.error || 'did not load')}`).join(' · ');
    return U.card({ title: 'Tags on each page', sub: `Checked ${esc(U.bogota(s.checked_at))} Bogota${s.cached ? ' (the last check, under 5 minutes old)' : ''}`, right,
      body: `${table}<p class="card-note">✓ page = in the page's HTML; ✓ GTM = in the Google Tag Manager container the page loads; ✗ = not found. ${esc(s.note || '')}</p>${containers ? `<p class="card-note">Containers: ${containers}</p>` : ''}${TV.scanError ? `<p class="card-note th-no">Last check failed: ${esc(TV.scanError)}</p>` : ''}` });
  }
  function render() {
    const U = A.ui, esc = U.esc, S = A.S;
    const key = `${S.from}|${S.to}`;
    if (TV.key !== key || TV.status === 'idle') {
      I().loader(TV, `api/tracking-health?from=${encodeURIComponent(S.from)}&to=${encodeURIComponent(S.to)}`, key).then(() => {
        const s = TV.data && TV.data.scan;
        if (!TV.autoScanned && !TV.scanning && (!s || Date.now() - Date.parse(s.checked_at || 0) > 3600e3)) { TV.autoScanned = true; scan(); }
      });
    }
    const wait = I().status(TV, 'tracking health');
    if (wait) return `<section class="section">${U.card({ title: 'Tracking health', body: wait })}</section>`;
    const d = TV.data || {};
    const ads = (d.ads && d.ads.rows) || [], sum = (d.ads && d.ads.summary) || {};
    const withIssues = ads.filter((r) => (r.issues || []).length);
    const shown = TV.allAds ? withIssues : withIssues.filter((r) => r.live);
    const plat = (p) => esc(I().PLATFORM[p] || p);
    const adTable = shown.length ? U.table([
      { t: 'Ad', f: (r) => `${esc(r.ad || r.ad_id)}<span class="change-sub">${plat(r.platform)} · ${esc(r.campaign)}${r.live ? ' · live' : ''}</span>` },
      { t: 'Link', f: (r) => (r.url ? `<span class="mono ad-copy">${esc(r.url)}</span>` : '<span class="text-muted">No link</span>') },
      { t: 'What is wrong', f: (r) => (r.issues || []).map((i) => `<span class="th-issue">${U.pill(LEVEL[i.level][0], LEVEL[i.level][1])} ${esc(i.text)}</span>`).join('') },
    ], shown) : U.empty(TV.allAds ? 'Every ad link has its tags' : 'Every live ad link has its tags', TV.allAds ? '' : 'Paused ads with problems are listed with Show paused ads.', 'circle-check');
    const adsCard = U.card({ title: 'Ad links and their tags', sub: `${U.fmt(sum.ads || 0)} ads read, ${U.fmt(sum.live || 0)} live, ${U.fmt(withIssues.length)} with something to fix (${U.fmt(withIssues.filter((r) => r.live).length)} live)`,
      right: `<button type="button" class="btn btn-ghost" id="th-all">${TV.allAds ? 'Live ads only' : 'Show paused ads'}</button>`, body: adTable });
    const ar = d.arrived || {};
    const raw = (ar.raw || []).length ? U.table([
      { t: 'Day', tz: U.tzFor(['ga4']), f: (r) => esc(r.date) },
      { t: 'Tags as they arrived', f: (r) => `<span class="mono">${esc(r.source)} / ${esc(r.medium)} / ${esc(r.campaign)} / ${esc(r.content)}</span><span class="change-sub">Placeholder in ${esc((r.fields || []).join(', '))}</span>` },
      { t: 'Page', f: (r) => `<span class="mono">${esc(r.landing_page)}</span>` },
      { t: 'Visits', num: 1, f: (r) => U.fmt(r.sessions) },
    ], ar.raw) : U.empty('No placeholder text in the tags', 'No visit arrived with {{…}} left in a tag.', 'circle-check');
    const untagged = (ar.untagged || []).length ? U.table([
      { t: 'Campaign page', f: (r) => `<span class="mono">${esc(r.landing_page)}</span>` },
      { t: 'Visits with no utm_campaign', num: 1, f: (r) => U.fmt(r.sessions) },
      { t: 'Days', num: 1, f: (r) => U.fmt(r.days) },
      { t: 'Where they came from', f: (r) => (r.by || []).map((b) => `${esc(b.source_medium)} ${U.fmt(b.sessions)}`).join(' · ') },
    ], ar.untagged.slice(0, 20)) : '';
    const noContent = (ar.no_content || []).length ? U.table([
      { t: 'Campaign', f: (r) => `<span class="mono">${esc(r.campaign)}</span><span class="change-sub">${esc(r.source)} / ${esc(r.medium)}</span>` },
      { t: 'Visits with no utm_content', num: 1, f: (r) => U.fmt(r.sessions) },
      { t: 'Days', num: 1, f: (r) => U.fmt(r.days) },
      { t: 'Pages', f: (r) => (r.pages || []).map((p) => `<span class="mono">${esc(p)}</span>`).join(', ') },
    ], ar.no_content.slice(0, 20)) : '';
    const arrivedCard = U.card({ title: 'Tags that arrived at GA4', sub: `${U.win(d.from, d.to)} · ${U.fmt(ar.raw_sessions || 0)} visits with placeholder text`,
      body: `${raw}${untagged ? `<h4 class="sub-head">Campaign pages visited with no utm_campaign · ${U.fmt(ar.untagged_sessions || 0)} visits</h4>${untagged}` : ''}${noContent ? `<h4 class="sub-head">Campaigns whose visits carry no ad name (utm_content) · ${U.fmt(ar.no_content_sessions || 0)} visits</h4>${noContent}` : ''}` });
    const clicks = (d.clicks && d.clicks.rows) || [];
    const clickTable = clicks.length ? U.table([
      { t: 'Campaign', f: (r) => `<span class="mono">${esc(r.campaign)}</span><span class="change-sub">${plat(r.platform)} · ${esc(I().programName(r.section))}</span>` },
      { t: 'Ad clicks', num: 1, f: (r) => U.fmt(r.clicks) },
      { t: 'GA4 visits', num: 1, f: (r) => U.fmt(r.sessions) },
      { t: 'Visits per click', num: 1, f: (r) => (r.ratio == null ? '–' : U.pct(r.ratio, 0)) },
      { t: 'Reading', f: (r) => `${r.level ? `${U.pill(LEVEL[r.level][0], LEVEL[r.level][1])} ` : ''}${esc(r.text || '')}` },
    ], clicks) : U.empty('No ad clicks in these dates', '', 'arrow-pointer');
    const clicksCard = U.card({ title: 'Ad clicks and visits', sub: `${U.win((d.clicks || {}).from, (d.clicks || {}).to)} · GA4 visits with the campaign's utm_campaign`, body: clickTable });
    return `<section class="section">${scanCard()}</section><section class="section">${adsCard}</section><section class="section">${arrivedCard}</section><section class="section">${clicksCard}</section>`;
  }
  function mount(el) {
    const b = el.querySelector('#th-scan');
    if (b) b.addEventListener('click', scan);
    const all = el.querySelector('#th-all');
    if (all) all.addEventListener('click', () => { TV.allAds = !TV.allAds; redraw(); });
  }
  A.views.tracking = { title: 'Tracking health', render, mount };
})(window.App);
