'use strict';
/* Campaign register (asked 2026-12-16, analyst list item 2): one row per campaign of Google Ads, Meta, LinkedIn Ads and
   Reddit Ads with what it is set to today (status, dates, budget, objective, countries, audience, placements), its
   ads, the landing pages and utm_campaign its ads' links send, spend to date and who created it. From
   api/campaign-register (lib/adRegister.js). Owner and business goal are not in any platform: people write them here
   (api/campaign-meta, lib/records.js), kept with who wrote them and when. */
(function (A) {
  const RV = { status: 'idle', data: null, error: '', platform: 'all', state: 'all', q: '', editing: '', saving: '' };
  const keyOf = (r) => `${r.platform}|${r.campaign}`;
  const NAME = { google_ads: 'Google Ads', meta: 'Meta', linkedin_ads: 'LinkedIn Ads', reddit_ads: 'Reddit Ads', tiktok_ads: 'TikTok Ads' };
  const PF = { google_ads: 'info', meta: 'neutral', linkedin_ads: 'success', reddit_ads: 'warning', tiktok_ads: 'neutral' };
  const PLATFORMS = ['google_ads', 'meta', 'linkedin_ads', 'reddit_ads', 'tiktok_ads'];
  const STATES = [['all', 'All'], ['active', 'Active'], ['paused', 'Paused'], ['other', 'Ended or other']];
  const stateOf = (r) => (/^(active|enabled)$/i.test(String(r.status || '')) ? 'active' : /^paused$/i.test(String(r.status || '')) ? 'paused' : 'other');

  function load() {
    RV.status = 'loading';
    A.api('api/campaign-register').then((d) => { RV.status = 'loaded'; RV.data = d || {}; RV.error = ''; (A.renderSoon || A.render)(); })
      .catch((e) => { RV.status = 'error'; RV.error = (e && e.message) || 'request failed'; (A.renderSoon || A.render)(); });
  }
  function rows() {
    const q = RV.q.trim().toLowerCase();
    return ((RV.data && RV.data.rows) || []).filter((r) => {
      if (RV.platform !== 'all' && r.platform !== RV.platform) return false;
      if (RV.state !== 'all' && stateOf(r) !== RV.state) return false;
      if (!q) return true;
      return [r.campaign, r.id, r.objective, r.audience, r.owner, r.goal, ...(r.countries || []), ...(r.utm_campaigns || []), ...(r.landing_pages || []), r.created_by].join(' ').toLowerCase().includes(q);
    });
  }
  const budget = (r) => {
    const U = A.ui;
    const one = (v, usd, label) => (v == null ? '' : `<div>${usd != null ? U.money(usd) : `${U.fmt(v)} ${A.ui.esc(r.currency || '')}`}<span class="text-muted"> ${label}</span>${usd != null && r.currency && r.currency !== 'USD' ? `<span class="change-sub">${U.fmt(v)} ${A.ui.esc(r.currency)}</span>` : ''}</div>`);
    return one(r.daily_budget, r.daily_budget_usd, 'a day') + one(r.total_budget, r.total_budget_usd, 'total') || '<span class="text-muted">–</span>';
  };
  const listOf = (l, n = 4) => { const esc = A.ui.esc; return !l || !l.length ? '' : `${l.slice(0, n).map(esc).join(', ')}${l.length > n ? ` +${l.length - n}` : ''}`; };
  // Owner and business goal: written by a person, kept with who wrote them and when.
  function ownerCell(r) {
    const U = A.ui, esc = U.esc, k = esc(keyOf(r));
    if (RV.editing === keyOf(r)) {
      const busy = RV.saving === keyOf(r);
      return `<div class="meta-edit"><input type="text" maxlength="120" value="${esc(r.owner || '')}" data-meta-owner="${k}" aria-label="Owner of ${esc(r.campaign)}" placeholder="Owner">`
        + `<input type="text" maxlength="300" value="${esc(r.goal || '')}" data-meta-goal="${k}" aria-label="Business goal of ${esc(r.campaign)}" placeholder="Business goal, e.g. 300 accounts at 2 USD">`
        + `<div class="meta-actions"><button type="button" class="btn btn-primary btn-sm" data-meta-save="${k}"${busy ? ' disabled' : ''}>${busy ? 'Saving…' : 'Save'}</button>`
        + `<button type="button" class="btn btn-ghost btn-sm" data-meta-cancel${busy ? ' disabled' : ''}>Cancel</button></div></div>`;
    }
    if (!r.owner && !r.goal) return `<button type="button" class="btn btn-ghost btn-sm" data-meta-edit="${k}">${U.icon('pen')} Add</button>`;
    return `${r.owner ? `<div><b>${esc(r.owner)}</b></div>` : '<div class="text-muted">No owner</div>'}${r.goal ? `<div class="reason-text">${esc(r.goal)}</div>` : ''}<span class="change-sub">${r.meta_by ? `${esc(r.meta_by)}, ` : ''}${r.meta_at ? `${esc(U.bogota(r.meta_at))} Bogota` : ''} · <button type="button" class="link-btn" data-meta-edit="${k}">Edit</button></span>`;
  }
  function table() {
    const U = A.ui, esc = U.esc;
    if (RV.status === 'error') return U.empty('Could not load the campaign register', esc(RV.error), 'triangle-exclamation');
    if (RV.status !== 'loaded') return '<p class="card-note">Loading…</p>';
    const all = rows();
    if (!all.length) return U.empty('No campaign here', (RV.data.rows || []).length ? 'Change the filters.' : 'The register fills on the next sync of each ad platform.', 'table-list');
    return U.table([
      { t: 'Campaign', f: (r) => `${U.pill(PF[r.platform] || 'neutral', NAME[r.platform] || r.platform)} <b>${esc(r.campaign)}</b><span class="change-sub">id ${esc(r.id)}${r.created_by ? ` · created by ${esc(r.created_by)}${r.created_logged ? `, ${esc(U.bogota(r.created_logged))} Bogota` : ''}` : r.created_at ? ` · created ${esc(U.bogota(r.created_at))} Bogota` : ''}</span>` },
      { t: 'Owner and goal', f: ownerCell },
      { t: 'Status', f: (r) => `${U.pill(stateOf(r) === 'active' ? 'success' : stateOf(r) === 'paused' ? 'warning' : 'neutral', r.status || '–')}${r.delivery ? `<span class="change-sub">${esc(r.delivery)}</span>` : ''}` },
      { t: 'Dates', tz: U.tzFor(['google_ads', 'meta', 'reddit_ads', 'tiktok_ads', 'linkedin_ads']), f: (r) => `${r.start ? esc(U.dshort(r.start)) : '–'} → ${r.end ? esc(U.dshort(r.end)) : '<span class="text-muted">no end</span>'}${r.first_day ? `<span class="change-sub">spent ${esc(U.win(r.first_day, r.last_day))}</span>` : ''}` },
      { t: 'Budget', f: budget },
      { t: 'Platform goal', f: (r) => `${esc(r.objective || '–')}${r.optimization ? `<span class="change-sub">Optimizes ${esc(r.optimization)}</span>` : ''}${r.bid ? `<span class="change-sub">Bid ${esc(r.bid)}</span>` : ''}` },
      { t: 'Who sees it', f: (r) => `${listOf(r.countries) || '<span class="text-muted">All countries</span>'}${(r.excluded_countries || []).length ? `<span class="change-sub">Not ${listOf(r.excluded_countries, 3)}</span>` : ''}${(r.languages || []).length ? `<span class="change-sub">${listOf(r.languages, 3)}</span>` : ''}${r.audience ? `<span class="change-sub">${esc(r.audience)}</span>` : ''}${(r.placements || []).length ? `<span class="change-sub">${listOf(r.placements, 3)}</span>` : ''}` },
      { t: 'Landing and UTM', f: (r) => `${(r.landing_pages || []).map((p) => `<div class="mono">${esc(p)}</div>`).join('') || '<span class="text-muted">–</span>'}${(r.utm_campaigns || []).length ? `<span class="change-sub">utm_campaign ${listOf(r.utm_campaigns, 3)}</span>` : ''}${r.utm_link ? `<span class="change-sub">Linked to ${esc(r.utm_link)}</span>` : ''}` },
      { t: 'Ads', num: 1, f: (r) => (r.ads ? `${U.fmt(r.ads_active)} of ${U.fmt(r.ads)}<span class="change-sub">active</span>` : '<span class="text-muted">–</span>') },
      { t: 'Spend to date', num: 1, f: (r) => (r.spend_usd ? U.money(r.spend_usd) : '<span class="text-muted">$0</span>') },
    ], all);
  }
  function render() {
    const U = A.ui, esc = U.esc;
    if (RV.status === 'idle') load();
    const read = (RV.data && RV.data.read) || {};
    const when = PLATFORMS.map((p) => `<li><b>${NAME[p]}</b>: ${read[p] ? `read ${esc(U.bogota(read[p]))} Bogota` : 'not read yet; the next sync reads it'}.</li>`).join('');
    const intro = U.card({ title: 'What this register reads', sub: 'Each campaign as it is set today in its platform', body: `<div class="change-block"><ul class="change-coverage">${when}
      <li>Spend to date is the stored daily spend in US dollars. Landing pages and utm_campaign come from the links of the campaign's ads.</li>
      <li>"Created by" comes from the change log, which starts 30 days before 16 Dec 2026.</li>
      <li>Owner and business goal are not in any platform: write them in the Owner and goal column. Platform goal is what the platform optimizes for.</li></ul></div>` });
    const filters = `<form class="form-row" onsubmit="return false">
      <label class="field" for="reg-platform"><span>Platform</span><select id="reg-platform" style="width:160px">${[['all', 'All'], ...PLATFORMS.map((p) => [p, NAME[p]])].map(([v, t]) => `<option value="${v}"${RV.platform === v ? ' selected' : ''}>${t}</option>`).join('')}</select></label>
      <label class="field" for="reg-state"><span>Status</span><select id="reg-state" style="width:160px">${STATES.map(([v, t]) => `<option value="${v}"${RV.state === v ? ' selected' : ''}>${t}</option>`).join('')}</select></label>
      <label class="field grow" for="reg-q"><span>Search</span><input type="search" id="reg-q" value="${esc(RV.q)}" placeholder="Campaign, country, utm_campaign, person…"></label>
      <button type="button" class="btn btn-secondary" id="reg-csv">${U.icon('download')} Download CSV</button></form>`;
    const n = rows().length;
    const body = `<div class="change-block">${filters}</div>${RV.status === 'loaded' ? `<p class="card-sub change-count" id="reg-count">${U.fmt(n)} campaign(s).</p>` : ''}<div id="reg-table">${table()}</div>`;
    return `${intro}<section class="section">${U.card({ title: 'Campaigns', sub: 'Active first, then by last day with spend', body })}</section>`;
  }
  function mount(el) {
    const U = A.ui;
    const redraw = () => { el.querySelector('#reg-table').innerHTML = table(); const c = el.querySelector('#reg-count'); if (c) c.textContent = `${U.fmt(rows().length)} campaign(s).`; };
    el.querySelector('#reg-platform').addEventListener('change', (e) => { RV.platform = e.target.value; redraw(); });
    el.querySelector('#reg-state').addEventListener('change', (e) => { RV.state = e.target.value; redraw(); });
    el.querySelector('#reg-q').addEventListener('input', (e) => { RV.q = e.target.value; redraw(); });
    const saveMeta = async (k) => {
      const row = ((RV.data && RV.data.rows) || []).find((r) => keyOf(r) === k);
      if (!row) return;
      const pick = (attr) => { const i = [...el.querySelectorAll(`[${attr}]`)].find((x) => x.getAttribute(attr) === k); return i ? i.value.trim() : ''; };
      const owner = pick('data-meta-owner'), goal = pick('data-meta-goal');
      RV.saving = k; redraw();
      try {
        const res = await A.api('api/campaign-meta', { method: 'PUT', body: JSON.stringify({ platform: row.platform, campaign: row.campaign, owner, goal }) });
        Object.assign(row, { owner, goal, meta_by: (res && res.meta && res.meta.by) || '', meta_at: (res && res.meta && res.meta.at) || '' });
        RV.saving = ''; RV.editing = ''; redraw();
        U.toast(owner || goal ? 'Owner and goal saved' : 'Owner and goal removed');
      } catch (err) { RV.saving = ''; redraw(); if (err.message !== 'code') U.toast(err.message || 'Could not save', 'error'); }
    };
    el.addEventListener('click', (e) => {
      const ed = e.target.closest('[data-meta-edit]');
      if (ed) {
        RV.editing = ed.getAttribute('data-meta-edit'); redraw();
        const i = [...el.querySelectorAll('[data-meta-owner]')].find((x) => x.getAttribute('data-meta-owner') === RV.editing);
        if (i) i.focus();
      }
      if (e.target.closest('[data-meta-cancel]')) { RV.editing = ''; redraw(); }
      const sv = e.target.closest('[data-meta-save]');
      if (sv) saveMeta(sv.getAttribute('data-meta-save'));
    });
    el.addEventListener('keydown', (e) => {
      const i = e.target.closest('[data-meta-owner], [data-meta-goal]');
      if (!i) return;
      if (e.key === 'Enter') { e.preventDefault(); saveMeta(i.getAttribute('data-meta-owner') || i.getAttribute('data-meta-goal')); }
      if (e.key === 'Escape') { RV.editing = ''; redraw(); }
    });
    el.querySelector('#reg-csv').addEventListener('click', () => {
      const cell = (v) => `"${String(v == null ? '' : Array.isArray(v) ? v.join('; ') : v).replace(/"/g, '""')}"`;
      const cols = ['platform', 'id', 'campaign', 'owner', 'goal', 'account', 'status', 'delivery', 'objective', 'optimization', 'bid', 'start', 'end', 'daily_budget', 'total_budget', 'currency', 'daily_budget_usd', 'total_budget_usd',
        'countries', 'excluded_countries', 'languages', 'audience', 'placements', 'ad_sets', 'ads', 'ads_active', 'landing_pages', 'utm_campaigns', 'utm_link', 'spend_usd', 'first_day', 'last_day', 'created_by', 'created_at'];
      const lines = [cols.join(',')].concat(rows().map((r) => cols.map((c) => cell(c === 'platform' ? NAME[r.platform] || r.platform : r[c])).join(',')));
      U.download(`campaign-register-${new Date().toISOString().slice(0, 10)}.csv`, `${lines.join('\n')}\n`);
    });
  }
  A.views.register = { title: 'Campaign register', render, mount };
})(window.App);
