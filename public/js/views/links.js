'use strict';
/* Campaign links (asked 2026-12-16): which utm_campaign each ad campaign's visits, sign-ups and accounts carry
   (lib/campaignLinks.js, api/campaign-links). An ad campaign joins on the identical utm_campaign or on the tag a person
   sets here; a suggestion (the longest tag the campaign name starts with) is applied only when someone saves it.
   The Daily Landing Funnel and the Executive campaign funnel use these links. */
(function (A) {
  const LV = { status: 'idle', data: null, error: '', show: 'open', saving: '' };
  const HOW = {
    linked: ['success', 'Linked'],
    same: ['info', 'Same name'],
    suggested: ['warning', 'Suggestion, not saved'],
    none: ['neutral', 'No link'],
  };
  const SHOW = [['open', 'Needs a link'], ['all', 'All'], ['linked', 'Linked'], ['same', 'Same name']];

  function load() {
    LV.status = 'loading';
    A.api('api/campaign-links').then((d) => { LV.status = 'loaded'; LV.data = d || {}; LV.error = ''; (A.renderSoon || A.render)(); })
      .catch((e) => { LV.status = 'error'; LV.error = (e && e.message) || 'request failed'; (A.renderSoon || A.render)(); });
  }
  const shown = (rows) => rows.filter((r) => (LV.show === 'all' ? true : LV.show === 'open' ? r.how === 'none' || r.how === 'suggested' : r.how === LV.show));

  function table() {
    const U = A.ui, esc = U.esc;
    const d = LV.data || {}, rows = shown(d.rows || []);
    if (!rows.length) return U.empty('No campaign here', LV.show === 'open' ? 'Every ad campaign with spend joins its visits and accounts.' : 'Change the filter.', 'link');
    return U.table([
      { t: 'Ad campaign', f: (r) => `${esc(r.campaign)}<span class="change-sub">${esc(r.platforms.join(' + '))}${r.last_day ? ` · last day ${esc(U.dshort(r.last_day))}` : ''}</span>` },
      { t: `Spend since ${U.dshort(d.since || '')}`, num: 1, f: (r) => U.money ? U.money(r.spend) : U.fmt(r.spend) },
      { t: 'Joins on', f: (r) => { const [k, t] = HOW[r.how] || HOW.none; return `${U.pill(k, t, true)}${r.utm_campaign ? ` <span class="mono">${esc(r.utm_campaign)}</span>` : ''}${r.how === 'linked' && (r.by || r.at) ? `<span class="change-sub">Set${r.by ? ` by ${esc(r.by)}` : ''}${r.at ? `, ${esc(U.bogota(r.at))} Bogota` : ''}</span>` : ''}`; } },
      { t: 'utm_campaign', f: (r) => {
        if (r.how === 'same') return '<span class="text-muted">Nothing to set</span>';
        const val = r.how === 'linked' ? r.utm_campaign : r.suggestion || '';
        const busy = LV.saving === r.campaign;
        return `<div class="link-edit"><input type="text" list="utm-campaigns" value="${esc(val)}" data-link-input="${esc(r.campaign)}" aria-label="utm_campaign for ${esc(r.campaign)}" placeholder="utm_campaign">`
          + `<button type="button" class="btn btn-secondary btn-sm" data-link-save="${esc(r.campaign)}"${busy ? ' disabled' : ''}>${busy ? 'Saving…' : r.how === 'linked' ? 'Update' : 'Save'}</button>`
          + `${r.how === 'linked' ? `<button type="button" class="btn btn-ghost btn-sm" data-link-remove="${esc(r.campaign)}"${busy ? ' disabled' : ''}>Remove</button>` : ''}</div>`;
      } },
    ], rows);
  }
  function render() {
    const U = A.ui, esc = U.esc;
    if (LV.status === 'idle') load();
    const intro = U.card({ title: 'How campaigns join their visits and accounts', sub: 'Used by the Daily Landing Funnel and the Executive campaign funnel', body: `<div class="change-block"><ul class="change-coverage">
      <li>An ad campaign joins its visits, sign-ups and accounts through their <b>utm_campaign</b>. With the same name it joins by itself.</li>
      <li>When the names differ (for example <span class="mono">from-rocket-meta-lead</span> and the tag <span class="mono">from-rocket-meta</span>), set the tag here. Several ad campaigns can share one tag; they are then read together.</li>
      <li>A suggestion is the longest tag the campaign name starts with. Nothing joins until someone saves it. Who saved each link and when stays next to it.</li></ul></div>` });
    let body;
    if (LV.status === 'loading' || LV.status === 'idle') body = '<p class="card-note">Loading…</p>';
    else if (LV.status === 'error') body = U.empty('Could not load the campaign links', esc(LV.error), 'triangle-exclamation');
    else {
      const rows = (LV.data && LV.data.rows) || [];
      const n = (h) => rows.filter((r) => r.how === h).length;
      const counts = `<p class="card-sub change-count">${U.fmt(rows.length)} ad campaign(s) with spend or impressions since ${esc(U.dshort(LV.data.since || ''))}: ${U.fmt(n('same'))} same name, ${U.fmt(n('linked'))} linked, ${U.fmt(n('suggested'))} with a suggestion, ${U.fmt(n('none'))} without a link.</p>`;
      const filter = `<form class="form-row" onsubmit="return false"><label class="field" for="link-show"><span>Show</span><select id="link-show" style="width:190px">${SHOW.map(([v, t]) => `<option value="${v}"${LV.show === v ? ' selected' : ''}>${t}</option>`).join('')}</select></label></form>`;
      const list = `<datalist id="utm-campaigns">${((LV.data && LV.data.utm_campaigns) || []).map((u) => `<option value="${esc(u)}"></option>`).join('')}</datalist>`;
      body = `<div class="change-block">${filter}</div>${counts}<div id="link-table">${table()}</div>${list}`;
    }
    return `${intro}<section class="section">${U.card({ title: 'Ad campaigns', sub: 'Google Ads, Meta, LinkedIn Ads, Reddit Ads and TikTok Ads · last 60 days', body })}</section>`;
  }
  function mount(el) {
    const U = A.ui;
    const sel = el.querySelector('#link-show');
    if (sel) sel.addEventListener('change', (e) => { LV.show = e.target.value; el.querySelector('#link-table').innerHTML = table(); });
    const save = async (campaign, utm) => {
      const row = ((LV.data && LV.data.rows) || []).find((r) => r.campaign === campaign) || {};
      const platform = { 'Google Ads': 'google_ads', Meta: 'meta', 'LinkedIn Ads': 'linkedin_ads', 'Reddit Ads': 'reddit_ads', 'TikTok Ads': 'tiktok_ads' }[(row.platforms || [])[0]] || '';
      LV.saving = campaign; el.querySelector('#link-table').innerHTML = table();
      try {
        await A.api('api/campaign-links', { method: 'PUT', body: JSON.stringify({ campaign, utm_campaign: utm, platform }) });
        if (U.toast) U.toast(utm ? `Linked ${campaign} to ${utm}` : `Link of ${campaign} removed`);
        LV.saving = ''; load();
      } catch (e) {
        LV.saving = '';
        el.querySelector('#link-table').innerHTML = table();
        if (U.toast) U.toast((e && e.message) || 'Could not save', 'error'); else alert((e && e.message) || 'Could not save');
      }
    };
    el.addEventListener('click', (e) => {
      const s = e.target.closest('[data-link-save]');
      if (s) {
        const campaign = s.getAttribute('data-link-save');
        const input = [...el.querySelectorAll('[data-link-input]')].find((i) => i.getAttribute('data-link-input') === campaign);
        const utm = input ? input.value.trim() : '';
        if (!utm) { if (input) input.focus(); return; }
        save(campaign, utm);
      }
      const r = e.target.closest('[data-link-remove]');
      if (r) save(r.getAttribute('data-link-remove'), '');
    });
  }
  A.views.links = { title: 'Campaign links', render, mount };
})(window.App);
