'use strict';
/* Records people keep by hand (asked 2026-12-16, analyst list group C; lib/records.js):
   - Plan vs spend (item 9): budget plan lines per channel, program or campaign, next to the stored spend by week or month.
   - Activities and costs (items 10 and 11): marketing work outside the ad accounts and every cost that is not ad spend,
     with the total marketing cost per month (ad spend plus these costs).
   - Landing history (item 12): what changed on a landing page, with the sign-up rate of the days before and after.
   Each record keeps who saved it and when; the Dates filter applies. */
(function (A) {
  const NAME = { google_ads: 'Google Ads', meta: 'Meta', linkedin_ads: 'LinkedIn Ads', reddit_ads: 'Reddit Ads', tiktok_ads: 'TikTok Ads' };
  const PLATFORMS = Object.keys(NAME);
  const SECTION = { all: 'All programs', latam: 'LATAM', rocket: 'Rocket', lovable: 'Lovable', anything: 'Anything.com', global: 'Global launch' };
  const redraw = () => (A.renderSoon || A.render)();
  const val = (el, id) => { const x = el.querySelector(`#${id}`); return x ? x.value.trim() : ''; };
  const field = (id, label, input, cls = '') => `<label class="field ${cls}" for="${id}"><span>${label}</span>${input}</label>`;
  const opts = (list, cur) => list.map(([v, t]) => `<option value="${A.ui.esc(v)}"${String(cur) === String(v) ? ' selected' : ''}>${A.ui.esc(t)}</option>`).join('');
  const cell = (v) => `"${String(v == null ? '' : v).replace(/"/g, '""')}"`;
  const saved = (r) => { const U = A.ui; return `${r.by ? U.esc(r.by) : ''}${r.at ? `${r.by ? ', ' : ''}${U.esc(U.bogota(r.at))} Bogota` : ''}`; };
  const money = (v) => (v == null ? '–' : A.ui.money(v));
  const signed = (v) => (v == null ? '–' : `${v > 0 ? '+' : v < 0 ? '−' : ''}${A.ui.money(Math.abs(v))}`);
  const actions = (id) => `<span class="rec-actions"><button type="button" class="link-btn" data-rec-edit="${A.ui.esc(id)}">Edit</button><button type="button" class="link-btn danger" data-rec-del="${A.ui.esc(id)}">Delete</button></span>`;
  async function send(type, id, body) {
    return A.api(id ? `api/records/${type}/${encodeURIComponent(id)}` : `api/records/${type}`, { method: id ? 'PUT' : 'POST', body: JSON.stringify(body) });
  }
  async function remove(type, id, what) {
    if (!(await A.ui.confirm(`Delete this ${what}?`, 'Delete'))) return false;
    await A.api(`api/records/${type}/${encodeURIComponent(id)}`, { method: 'DELETE' });
    return true;
  }
  const fail = (err) => { if (err && err.message !== 'code') A.ui.toast(err.message || 'Could not save', 'error'); };

  // ---------------------------------------------------------------- Plan vs spend
  const PV = { key: '', status: 'idle', data: null, error: '', grain: 'month', editing: '', busy: false };
  function loadPlan() {
    const S = A.S, key = `${S.from}|${S.to}|${PV.grain}`;
    PV.key = key; PV.status = 'loading';
    A.api(`api/plan-vs-spend?from=${encodeURIComponent(S.from)}&to=${encodeURIComponent(S.to)}&grain=${PV.grain}`)
      .then((d) => { if (PV.key !== key) return; PV.status = 'loaded'; PV.data = d || {}; PV.error = ''; redraw(); })
      .catch((e) => { if (PV.key !== key) return; PV.status = 'error'; PV.error = (e && e.message) || 'request failed'; redraw(); });
  }
  function planForm() {
    const U = A.ui, esc = U.esc, S = A.S;
    const l = ((PV.data && PV.data.lines) || []).find((x) => x.id === PV.editing) || {};
    const camps = [...new Set([...((PV.data && PV.data.unplanned) || []).map((o) => o.campaign), ...((PV.data && PV.data.lines) || []).flatMap((x) => x.campaigns || [])])].sort();
    return `<form id="plan-form" class="form-row rec-form">
      ${field('plan-platform', 'Channel', `<select id="plan-platform" style="width:150px">${opts(PLATFORMS.map((p) => [p, NAME[p]]), l.platform || 'meta')}</select>`)}
      ${field('plan-section', 'Program', `<select id="plan-section" style="width:150px">${opts(Object.entries(SECTION), l.section || 'all')}</select>`)}
      ${field('plan-campaign', 'Campaign (empty = all)', `<input type="text" id="plan-campaign" list="plan-camps" value="${esc(l.campaign || '')}" placeholder="launch_meta_mx_202612 or launch_meta_*" style="width:250px">`)}
      ${field('plan-from', 'From', `<input type="date" id="plan-from" value="${esc(l.from || S.from)}" required style="width:150px">`)}
      ${field('plan-to', 'To', `<input type="date" id="plan-to" value="${esc(l.to || S.to)}" required style="width:150px">`)}
      ${field('plan-amount', 'Planned, USD', `<input type="number" id="plan-amount" min="1" step="0.01" value="${esc(l.amount_usd || '')}" required style="width:120px">`)}
      ${field('plan-owner', 'Owner', `<input type="text" id="plan-owner" maxlength="120" value="${esc(l.owner || '')}" style="width:150px">`)}
      ${field('plan-note', 'Note', `<input type="text" id="plan-note" maxlength="300" value="${esc(l.note || '')}" placeholder="e.g. wave 2 of the launch">`, 'grow')}
      <button class="btn btn-primary"${PV.busy ? ' disabled' : ''}>${U.icon(PV.editing ? 'check' : 'plus')} ${PV.editing ? 'Update line' : 'Add plan line'}</button>
      ${PV.editing ? '<button type="button" class="btn btn-ghost" data-plan-cancel>Cancel</button>' : ''}
      <datalist id="plan-camps">${camps.map((c) => `<option value="${esc(c)}"></option>`).join('')}</datalist></form>`;
  }
  const lineName = (l) => { const esc = A.ui.esc; return `${esc(NAME[l.platform] || l.platform)}${l.section && l.section !== 'all' ? ` · ${esc(SECTION[l.section] || l.section)}` : ''}`; };
  const lineCampaign = (l) => {
    const esc = A.ui.esc;
    const what = l.campaign ? `<span class="mono">${esc(l.campaign)}</span>` : '<span class="text-muted">All campaigns</span>';
    const list = (l.campaigns || []).length && (!l.campaign || l.campaign.endsWith('*')) ? `<span class="change-sub">${(l.campaigns || []).map(esc).join(', ')}${l.campaigns_more ? ` +${l.campaigns_more}` : ''}</span>` : '';
    return what + list;
  };
  const usedPill = (u) => { const U = A.ui; if (u == null) return '<span class="text-muted">–</span>'; return U.pill(u > 1.1 ? 'error' : u > 1 ? 'warning' : u < 0.8 ? 'info' : 'success', U.pct(u), true); };
  function planBody() {
    const U = A.ui, esc = U.esc, d = PV.data || {};
    const lines = d.lines || [];
    const summary = lines.length ? U.table([
      { t: 'Channel', f: (l) => `${lineName(l)}${l.owner ? `<span class="change-sub">Owner ${esc(l.owner)}</span>` : ''}` },
      { t: 'Campaign', f: lineCampaign },
      { t: 'Plan', f: (l) => `${U.money(l.amount_usd)}<span class="change-sub">${esc(U.win(l.from, l.to))} · ${U.money(l.per_day)} a day</span>${l.note ? `<span class="change-sub">${esc(l.note)}</span>` : ''}` },
      { t: 'Planned in these dates', num: 1, f: (l) => money(l.planned) },
      { t: 'Spent', num: 1, f: (l) => money(l.spend) },
      { t: 'Difference', num: 1, f: (l) => `<span class="${l.diff > 0 ? 'rec-over' : ''}">${signed(l.diff)}</span>` },
      { t: 'Used', num: 1, f: (l) => usedPill(l.used) },
      { t: 'Saved', f: (l) => `<span class="change-sub">${saved(l)}</span>${actions(l.id)}` },
    ], lines) : U.empty('No plan lines yet', 'Add the first one above: a channel, a program or a campaign, its dates and the planned amount.', 'scale-balanced');
    const rows = lines.flatMap((l) => (l.buckets || []).map((b) => ({ ...b, line: l })));
    const grainSel = `<form class="form-row" onsubmit="return false">${field('plan-grain', 'By', `<select id="plan-grain" style="width:130px">${opts([['month', 'Month'], ['week', 'Week (Monday)']], PV.grain)}</select>`)}<button type="button" class="btn btn-secondary" id="plan-csv">${U.icon('download')} Download CSV</button></form>`;
    const detail = rows.length ? U.table([
      { t: PV.grain === 'week' ? 'Week' : 'Month', f: (r) => `${esc(PV.grain === 'week' ? `Week of ${U.dshort(r.start)}` : U.monthName ? U.monthName(r.key) : r.key)}<span class="change-sub">${esc(U.win(r.from, r.to))}</span>` },
      { t: 'Channel', f: (r) => lineName(r.line) },
      { t: 'Campaign', f: (r) => (r.line.campaign ? `<span class="mono">${esc(r.line.campaign)}</span>` : '<span class="text-muted">All campaigns</span>') },
      { t: 'Planned', num: 1, f: (r) => money(r.planned) },
      { t: 'Spent', num: 1, f: (r) => money(r.spend) },
      { t: 'Difference', num: 1, f: (r) => `<span class="${r.diff > 0 ? 'rec-over' : ''}">${signed(r.diff)}</span>` },
      { t: 'Used', num: 1, f: (r) => usedPill(r.used) },
    ], rows) : '<p class="card-note">No planned amount or spend of the plan lines in these dates.</p>';
    const open = d.unplanned || [];
    const unplanned = open.length ? U.table([
      { t: 'Channel', f: (o) => `${esc(o.platform_name)} · ${esc(SECTION[o.section] || o.section)}` },
      { t: 'Campaign', f: (o) => `<span class="mono">${esc(o.campaign)}</span>` },
      { t: 'Days with spend', f: (o) => esc(U.win(o.first, o.last)) },
      { t: 'Spent', num: 1, f: (o) => money(o.spend) },
    ], open.slice(0, 40)) + (open.length > 40 ? `<p class="card-note">${U.fmt(open.length - 40)} more in the CSV.</p>` : '') : '<p class="card-note">Every dollar spent in these dates falls under a plan line.</p>';
    return { summary, detail: grainSel + detail, unplanned, openTotal: d.unplanned_total || 0, openCount: open.length };
  }
  function renderPlan() {
    const U = A.ui, esc = U.esc, S = A.S;
    if (PV.key !== `${S.from}|${S.to}|${PV.grain}` || PV.status === 'idle') loadPlan();
    const intro = U.card({ title: 'How plan vs spend reads', sub: 'Planned budget next to the spend the ad platforms report', body: `<div class="change-block"><ul class="change-coverage">
      <li>A plan line is a channel, optionally one program (LATAM, Rocket, Lovable, Anything.com, Global launch) and one campaign, with its dates and planned amount in US dollars. A campaign ending in <span class="mono">*</span> covers every campaign that starts with that text.</li>
      <li>The plan is spread evenly over the days of the line. Spent is the stored daily spend in US dollars on the days of the line that fall in the Dates filter, by the day each platform reports (Google Ads Toronto, Reddit Ads New York, Meta Bogota, LinkedIn Ads UTC).</li>
      <li>A line for a whole channel also counts the campaigns that have their own line, so lines can overlap. Spend with no plan line shows at the bottom. Difference = spent − planned: red means over plan.</li>
      <li>Targets keeps the monthly LATAM ad budget. These lines are per channel and campaign.</li></ul></div>` });
    let summary = '<p class="card-note">Loading…</p>', detail = '', unplanned = '', sub3 = '';
    if (PV.status === 'error') summary = U.empty('Could not load the plan', esc(PV.error), 'triangle-exclamation');
    else if (PV.status === 'loaded') { const b = planBody(); summary = b.summary; detail = b.detail; unplanned = b.unplanned; sub3 = `${U.fmt(b.openCount)} campaign(s), ${U.money(b.openTotal)} in ${U.win(S.from, S.to)}`; }
    return `${intro}<section class="section">${U.card({ title: PV.editing ? 'Edit plan line' : 'Add a plan line', sub: 'Who saved it and when stays with the line', body: planForm() })}</section>`
      + `<section class="section">${U.card({ title: 'Plan lines', sub: `Planned and spent in ${U.win(S.from, S.to)}`, body: summary })}</section>`
      + (detail ? `<section class="section">${U.card({ title: `By ${PV.grain === 'week' ? 'week' : 'month'}`, sub: 'Each plan line in each period of the dates picked', body: detail })}</section>` : '')
      + (PV.status === 'loaded' ? `<section class="section">${U.card({ title: 'Spend with no plan line', sub: sub3, body: unplanned })}</section>` : '');
  }
  function mountPlan(el) {
    const U = A.ui;
    const form = el.querySelector('#plan-form');
    if (form) form.addEventListener('submit', async (e) => {
      e.preventDefault();
      const body = { platform: val(el, 'plan-platform'), section: val(el, 'plan-section'), campaign: val(el, 'plan-campaign'), from: val(el, 'plan-from'), to: val(el, 'plan-to'), amount_usd: val(el, 'plan-amount'), owner: val(el, 'plan-owner'), note: val(el, 'plan-note') };
      PV.busy = true;
      try { await send('plan', PV.editing, body); U.toast(PV.editing ? 'Plan line updated' : 'Plan line added'); PV.editing = ''; PV.busy = false; loadPlan(); }
      catch (err) { PV.busy = false; fail(err); }
    });
    const g = el.querySelector('#plan-grain');
    if (g) g.addEventListener('change', (e) => { PV.grain = e.target.value; loadPlan(); });
    el.addEventListener('click', async (e) => {
      const ed = e.target.closest('[data-rec-edit]');
      if (ed) { PV.editing = ed.getAttribute('data-rec-edit'); redraw(); window.scrollTo({ top: 0, behavior: 'smooth' }); return; }
      if (e.target.closest('[data-plan-cancel]')) { PV.editing = ''; redraw(); return; }
      const del = e.target.closest('[data-rec-del]');
      if (del) { try { if (await remove('plan', del.getAttribute('data-rec-del'), 'plan line')) { U.toast('Plan line deleted'); loadPlan(); } } catch (err) { fail(err); } return; }
      if (e.target.closest('#plan-csv')) {
        const d = PV.data || {};
        const lines = [['period', 'from', 'to', 'channel', 'program', 'campaign', 'planned_usd', 'spent_usd', 'difference_usd', 'used', 'plan_from', 'plan_to', 'plan_amount_usd', 'owner', 'note', 'saved_by', 'saved_at'].join(',')];
        for (const l of d.lines || []) for (const b of l.buckets || []) lines.push([b.key, b.from, b.to, NAME[l.platform], SECTION[l.section] || l.section, l.campaign || 'all', b.planned, b.spend, b.diff, b.used == null ? '' : b.used.toFixed(3), l.from, l.to, l.amount_usd, l.owner, l.note, l.by, l.at].map(cell).join(','));
        for (const o of d.unplanned || []) lines.push(['no plan line', o.first, o.last, o.platform_name, SECTION[o.section] || o.section, o.campaign, '', o.spend, '', '', '', '', '', '', '', '', ''].map(cell).join(','));
        U.download(`plan-vs-spend-${A.S.from}-${A.S.to}.csv`, `${lines.join('\n')}\n`);
      }
    });
  }
  A.views.plan = { title: 'Plan vs spend', render: renderPlan, mount: mountPlan };

  // ---------------------------------------------------------------- Activities and costs
  const MV = { key: '', status: 'idle', list: null, costs: null, types: [], error: '', editing: '', busy: false, show: 'all', q: '' };
  function loadMkt() {
    const S = A.S, key = `${S.from}|${S.to}`;
    MV.key = key; MV.status = 'loading';
    Promise.all([A.api('api/records/mkt'), A.api(`api/marketing-costs?from=${encodeURIComponent(S.from)}&to=${encodeURIComponent(S.to)}`)])
      .then(([l, c]) => { if (MV.key !== key) return; MV.status = 'loaded'; MV.list = (l && l.rows) || []; MV.types = (l && l.types) || []; MV.costs = c || {}; MV.error = ''; redraw(); })
      .catch((e) => { if (MV.key !== key) return; MV.status = 'error'; MV.error = (e && e.message) || 'request failed'; redraw(); });
  }
  const typeName = (t) => (MV.types.find((x) => x[0] === t) || [t, t])[1];
  const isCost = (t) => (MV.types.find((x) => x[0] === t) || [])[2] === 'cost';
  function mktForm() {
    const U = A.ui, esc = U.esc, S = A.S;
    const r = (MV.list || []).find((x) => x.id === MV.editing) || {};
    const group = (g, label) => `<optgroup label="${label}">${MV.types.filter((t) => t[2] === g).map((t) => `<option value="${esc(t[0])}"${(r.type || 'x_post') === t[0] ? ' selected' : ''}>${esc(t[1])}</option>`).join('')}</optgroup>`;
    return `<form id="mkt-form" class="form-row rec-form">
      ${field('mkt-type', 'Type', `<select id="mkt-type" style="width:230px">${group('activity', 'Activity outside the ad accounts')}${group('cost', 'Cost that is not ad spend')}</select>`)}
      ${field('mkt-date', 'Date', `<input type="date" id="mkt-date" value="${esc(r.date || S.to)}" required style="width:150px">`)}
      ${field('mkt-end', 'Until (optional)', `<input type="date" id="mkt-end" value="${esc(r.end || '')}" style="width:150px">`)}
      ${field('mkt-title', 'What was done or paid', `<input type="text" id="mkt-title" maxlength="200" value="${esc(r.title || '')}" placeholder="e.g. Post in the Vibe Coders LATAM group" required>`, 'grow')}
      ${field('mkt-link', 'Link', `<input type="url" id="mkt-link" maxlength="500" value="${esc(r.link || '')}" placeholder="https://" style="width:230px">`)}
      ${field('mkt-owner', 'Owner', `<input type="text" id="mkt-owner" maxlength="120" value="${esc(r.owner || '')}" style="width:150px">`)}
      ${field('mkt-audience', 'Audience', `<input type="text" id="mkt-audience" maxlength="200" value="${esc(r.audience || '')}" placeholder="e.g. devs in Colombia, 12k members" style="width:230px">`)}
      ${field('mkt-section', 'Program', `<select id="mkt-section" style="width:150px">${opts(Object.entries(SECTION), r.section || 'all')}</select>`)}
      ${field('mkt-cost', 'Cost, USD', `<input type="number" id="mkt-cost" min="0" step="0.01" value="${esc(r.cost_usd == null ? '' : r.cost_usd)}" placeholder="0" style="width:110px">`)}
      ${field('mkt-result', 'Result', `<input type="text" id="mkt-result" maxlength="300" value="${esc(r.result || '')}" placeholder="e.g. 140 visits, 12 accounts, 3 winners" style="width:260px">`)}
      <button class="btn btn-primary"${MV.busy ? ' disabled' : ''}>${U.icon(MV.editing ? 'check' : 'plus')} ${MV.editing ? 'Update' : 'Add'}</button>
      ${MV.editing ? '<button type="button" class="btn btn-ghost" data-mkt-cancel>Cancel</button>' : ''}</form>`;
  }
  function mktRows() {
    const S = A.S, q = MV.q.trim().toLowerCase();
    return (MV.list || []).filter((r) => (r.end || r.date) >= S.from && r.date <= S.to)
      .filter((r) => (MV.show === 'all' ? true : MV.show === 'cost' ? isCost(r.type) || r.cost_usd > 0 : !isCost(r.type)))
      .filter((r) => !q || [r.title, r.link, r.owner, r.audience, r.result, typeName(r.type), r.by].join(' ').toLowerCase().includes(q))
      .sort((a, b) => b.date.localeCompare(a.date) || String(b.at || '').localeCompare(String(a.at || '')));
  }
  function mktTable() {
    const U = A.ui, esc = U.esc;
    const rows = mktRows();
    if (!rows.length) return U.empty('Nothing in these dates', (MV.list || []).length ? 'Change the dates or the filters.' : 'Add the first post, event, hackathon, e-mail, partner or cost above.', 'bullhorn');
    return `<p class="card-sub change-count">${U.fmt(rows.length)} record(s), ${U.money(rows.reduce((n, r) => n + (r.cost_usd || 0), 0))} in costs.</p>` + U.table([
      { t: 'Date', tz: U.tzText('America/Bogota', 'Dates the team writes, in Bogota'), f: (r) => `<span class="mono">${esc(r.date)}</span>${r.end && r.end !== r.date ? `<span class="change-sub">until ${esc(r.end)}</span>` : ''}` },
      { t: 'Type', f: (r) => U.pill(isCost(r.type) ? 'warning' : 'info', typeName(r.type), true) },
      { t: 'What', f: (r) => `${esc(r.title)}${r.link ? `<span class="change-sub"><a href="${esc(r.link)}" target="_blank" rel="noopener noreferrer">${esc(r.link.replace(/^https?:\/\//, '').slice(0, 60))}</a></span>` : ''}` },
      { t: 'Program', f: (r) => esc(SECTION[r.section] || r.section || '–') },
      { t: 'Owner and audience', f: (r) => `${r.owner ? esc(r.owner) : '<span class="text-muted">–</span>'}${r.audience ? `<span class="change-sub">${esc(r.audience)}</span>` : ''}` },
      { t: 'Cost', num: 1, f: (r) => (r.cost_usd > 0 ? U.money(r.cost_usd) : '<span class="text-muted">$0</span>') },
      { t: 'Result', f: (r) => (r.result ? esc(r.result) : '<span class="text-muted">Not written yet</span>') },
      { t: 'Saved', f: (r) => `<span class="change-sub">${saved(r)}</span>${actions(r.id)}` },
    ], rows);
  }
  function costCard() {
    const U = A.ui, esc = U.esc, c = MV.costs || {};
    const months = c.months || [];
    if (!months.length) return '<p class="card-note">No months in these dates.</p>';
    return U.table([
      { t: 'Month', f: (m) => `${esc(U.monthName ? U.monthName(m.month) : m.month)}<span class="change-sub">${esc(U.win(m.from, m.to))}</span>` },
      { t: 'Ad spend', num: 1, f: (m) => `${U.money(m.ad_total)}<span class="change-sub">${PLATFORMS.filter((p) => m.ads[p]).map((p) => `${esc(NAME[p])} ${U.money(m.ads[p])}`).join(' · ')}</span>` },
      { t: 'Other costs', num: 1, f: (m) => `${U.money(m.other_total)}<span class="change-sub">${m.other.map((o) => `${esc(o.name)} ${U.money(o.usd)}`).join(' · ') || 'none recorded'}</span>` },
      { t: 'All marketing', num: 1, f: (m) => `<b>${U.money(m.total)}</b>` },
    ], months) + `<p class="card-note">Ad spend is the stored daily spend in US dollars of Google Ads, Meta, LinkedIn Ads, Reddit Ads and TikTok Ads. Other costs are the records below with a cost, by their date. Total in ${esc(U.win(c.from, c.to))}: ${U.money(c.total)} (ads ${U.money(c.ad_total)}, other ${U.money(c.other_total)}).</p>`;
  }
  function renderMkt() {
    const U = A.ui, esc = U.esc, S = A.S;
    if (MV.key !== `${S.from}|${S.to}` || MV.status === 'idle') loadMkt();
    if (MV.status !== 'loaded') return MV.status === 'error' ? U.empty('Could not load the records', esc(MV.error), 'triangle-exclamation') : '<p class="card-note">Loading…</p>';
    const filters = `<form class="form-row" onsubmit="return false">
      ${field('mkt-show', 'Show', `<select id="mkt-show" style="width:170px">${opts([['all', 'All'], ['activity', 'Activities'], ['cost', 'With a cost']], MV.show)}</select>`)}
      ${field('mkt-q', 'Search', `<input type="search" id="mkt-q" value="${esc(MV.q)}" placeholder="What, owner, audience, result…">`, 'grow')}
      <button type="button" class="btn btn-secondary" id="mkt-csv">${U.icon('download')} Download CSV</button></form>`;
    return `${U.card({ title: MV.editing ? 'Edit record' : 'Add an activity or a cost', sub: 'Posts, groups, events, hackathons, e-mails, partners, and costs that are not ad spend (prizes, agencies, freelancers, tools, content). Enter a cost once.', body: mktForm() })}`
      + `<section class="section">${U.card({ title: 'All marketing costs', sub: `Ad spend plus the other costs, by month · ${U.win(S.from, S.to)}`, body: costCard() })}</section>`
      + `<section class="section">${U.card({ title: 'Activities and costs', sub: `Newest first · the Dates filter applies`, body: `<div class="change-block">${filters}</div><div id="mkt-table">${mktTable()}</div>` })}</section>`;
  }
  function mountMkt(el) {
    const U = A.ui;
    const form = el.querySelector('#mkt-form');
    if (form) form.addEventListener('submit', async (e) => {
      e.preventDefault();
      const body = { type: val(el, 'mkt-type'), date: val(el, 'mkt-date'), end: val(el, 'mkt-end'), title: val(el, 'mkt-title'), link: val(el, 'mkt-link'), owner: val(el, 'mkt-owner'), audience: val(el, 'mkt-audience'), section: val(el, 'mkt-section'), cost_usd: val(el, 'mkt-cost'), result: val(el, 'mkt-result') };
      MV.busy = true;
      try { await send('mkt', MV.editing, body); U.toast(MV.editing ? 'Record updated' : 'Record added'); MV.editing = ''; MV.busy = false; loadMkt(); }
      catch (err) { MV.busy = false; fail(err); }
    });
    const sh = el.querySelector('#mkt-show');
    if (sh) sh.addEventListener('change', (e) => { MV.show = e.target.value; el.querySelector('#mkt-table').innerHTML = mktTable(); });
    const q = el.querySelector('#mkt-q');
    if (q) q.addEventListener('input', (e) => { MV.q = e.target.value; el.querySelector('#mkt-table').innerHTML = mktTable(); });
    el.addEventListener('click', async (e) => {
      const ed = e.target.closest('[data-rec-edit]');
      if (ed) { MV.editing = ed.getAttribute('data-rec-edit'); redraw(); window.scrollTo({ top: 0, behavior: 'smooth' }); return; }
      if (e.target.closest('[data-mkt-cancel]')) { MV.editing = ''; redraw(); return; }
      const del = e.target.closest('[data-rec-del]');
      if (del) { try { if (await remove('mkt', del.getAttribute('data-rec-del'), 'record')) { U.toast('Record deleted'); loadMkt(); } } catch (err) { fail(err); } return; }
      if (e.target.closest('#mkt-csv')) {
        const lines = [['date', 'until', 'type', 'kind', 'what', 'link', 'program', 'owner', 'audience', 'cost_usd', 'result', 'saved_by', 'saved_at'].join(',')];
        for (const r of mktRows()) lines.push([r.date, r.end, typeName(r.type), isCost(r.type) ? 'cost' : 'activity', r.title, r.link, SECTION[r.section] || r.section, r.owner, r.audience, r.cost_usd == null ? '' : r.cost_usd, r.result, r.by, r.at].map(cell).join(','));
        U.download(`activities-and-costs-${A.S.from}-${A.S.to}.csv`, `${lines.join('\n')}\n`);
      }
    });
  }
  A.views.activities = { title: 'Activities and costs', render: renderMkt, mount: mountMkt };

  // ---------------------------------------------------------------- Landing history
  const LH = { status: 'idle', data: null, error: '', days: 7, editing: '', busy: false };
  function loadLanding() {
    LH.status = 'loading';
    A.api(`api/landing-history?days=${LH.days}`)
      .then((d) => { LH.status = 'loaded'; LH.data = d || {}; LH.error = ''; redraw(); })
      .catch((e) => { LH.status = 'error'; LH.error = (e && e.message) || 'request failed'; redraw(); });
  }
  function landingForm() {
    const U = A.ui, esc = U.esc;
    const r = ((LH.data && LH.data.rows) || []).find((x) => x.id === LH.editing) || {};
    return `<form id="lh-form" class="form-row rec-form">
      ${field('lh-date', 'Date of the change', `<input type="date" id="lh-date" value="${esc(r.date || U.today())}" required style="width:160px">`)}
      ${field('lh-page', 'Landing page', `<input type="text" id="lh-page" list="lh-pages" value="${esc(r.page || '')}" placeholder="/es/start" required style="width:200px">`)}
      ${field('lh-change', 'What changed', `<input type="text" id="lh-change" maxlength="400" value="${esc(r.change || '')}" placeholder="e.g. New headline and Google button first" required>`, 'grow')}
      ${field('lh-person', 'Person', `<input type="text" id="lh-person" maxlength="120" value="${esc(r.person || '')}" style="width:160px">`)}
      ${field('lh-link', 'Link (optional)', `<input type="url" id="lh-link" maxlength="500" value="${esc(r.link || '')}" placeholder="https://" style="width:220px">`)}
      <button class="btn btn-primary"${LH.busy ? ' disabled' : ''}>${U.icon(LH.editing ? 'check' : 'plus')} ${LH.editing ? 'Update' : 'Add change'}</button>
      ${LH.editing ? '<button type="button" class="btn btn-ghost" data-lh-cancel>Cancel</button>' : ''}
      <datalist id="lh-pages">${((LH.data && LH.data.pages) || []).map((p) => `<option value="${esc(p)}"></option>`).join('')}</datalist></form>`;
  }
  const win = (w) => {
    const U = A.ui, esc = U.esc;
    if (!w || !w.days) return '<span class="text-muted">No days yet</span>';
    const rate = w.rate != null ? U.pct(w.rate) : '–';
    return `${rate}<span class="change-sub">${U.fmt(w.tries)} tried of ${U.fmt(w.sessions)} sessions · ${esc(U.win(w.from, w.to))}${w.days < LH.days ? ` (${w.days} of ${LH.days} days)` : ''}</span>${!w.steps_known ? '<span class="change-sub">Sign-up steps not read for these days</span>' : ''}`;
  };
  function landingTable() {
    const U = A.ui, esc = U.esc, rows = (LH.data && LH.data.rows) || [];
    if (!rows.length) return U.empty('No landing changes yet', 'Add the first one above: the page, the day and what changed.', 'file-pen');
    return U.table([
      { t: 'Date', tz: U.tzText('America/Bogota', 'Dates the team writes, in Bogota'), f: (r) => `<span class="mono">${esc(r.date)}</span>` },
      { t: 'Page', f: (r) => `<span class="mono">${esc(r.page)}</span>` },
      { t: 'What changed', f: (r) => `${esc(r.change)}${r.person ? `<span class="change-sub">By ${esc(r.person)}</span>` : ''}${r.link ? `<span class="change-sub"><a href="${esc(r.link)}" target="_blank" rel="noopener noreferrer">${esc(r.link.replace(/^https?:\/\//, '').slice(0, 60))}</a></span>` : ''}` },
      { t: `Tried to sign up, ${LH.days} days before`, num: 1, f: (r) => win(r.before) },
      { t: `${LH.days} days after`, num: 1, f: (r) => win(r.after) },
      { t: 'Change', num: 1, f: (r) => (r.diff == null ? '<span class="text-muted">–</span>' : `<span class="${r.diff < 0 ? 'rec-over' : 'rec-good'}">${r.diff > 0 ? '+' : r.diff < 0 ? '−' : ''}${(Math.abs(r.diff) * 100).toFixed(1)} pts</span>`) },
      { t: 'Code confirmed', num: 1, f: (r) => `${r.before && r.before.confirm_rate != null ? U.pct(r.before.confirm_rate) : '–'} → ${r.after && r.after.confirm_rate != null ? U.pct(r.after.confirm_rate) : '–'}` },
      { t: 'Saved', f: (r) => `<span class="change-sub">${saved(r)}</span>${actions(r.id)}` },
    ], rows);
  }
  function renderLanding() {
    const U = A.ui, esc = U.esc;
    if (LH.status === 'idle') loadLanding();
    const d = LH.data || {};
    const intro = U.card({ title: 'How the before and after reads', sub: 'GA4 sessions by entry page and the GA4 sign-up steps on that page', body: `<div class="change-block"><ul class="change-coverage">
      <li>Before = the ${LH.days} days before the change; after = the ${LH.days} days after it. The day of the change is left out.</li>
      <li>Tried to sign up = people who tapped Continue with Google or sent the email form on that page, per day added up, divided by the sessions that entered on that page. Code confirmed = entered the 6-digit code. Team tests are left out.</li>
      <li>Other things move these rates too: campaigns that start or stop, countries, budgets. Read the Change log of the same days next to it.${d.steps_from ? ` Sign-up steps are read from ${esc(U.dshort(d.steps_from))}, sessions from ${esc(U.dshort(d.sessions_from || ''))}, through ${esc(U.dshort(d.data_to || ''))}.` : ''}</li></ul></div>` });
    let body;
    if (LH.status === 'error') body = U.empty('Could not load the landing history', esc(LH.error), 'triangle-exclamation');
    else if (LH.status !== 'loaded') body = '<p class="card-note">Loading…</p>';
    else body = `<div class="change-block"><form class="form-row" onsubmit="return false">${field('lh-days', 'Days before and after', `<select id="lh-days" style="width:120px">${opts([[7, '7 days'], [14, '14 days'], [28, '28 days']], LH.days)}</select>`)}<button type="button" class="btn btn-secondary" id="lh-csv">${U.icon('download')} Download CSV</button></form></div>${landingTable()}`;
    return `${intro}<section class="section">${U.card({ title: LH.editing ? 'Edit landing change' : 'Add a landing change', sub: 'Who saved it and when stays with it', body: landingForm() })}</section>`
      + `<section class="section">${U.card({ title: 'Landing page changes', sub: 'Newest first, every date', body })}</section>`;
  }
  function mountLanding(el) {
    const U = A.ui;
    const form = el.querySelector('#lh-form');
    if (form) form.addEventListener('submit', async (e) => {
      e.preventDefault();
      const body = { date: val(el, 'lh-date'), page: val(el, 'lh-page'), change: val(el, 'lh-change'), person: val(el, 'lh-person'), link: val(el, 'lh-link') };
      LH.busy = true;
      try { await send('landing', LH.editing, body); U.toast(LH.editing ? 'Landing change updated' : 'Landing change added'); LH.editing = ''; LH.busy = false; loadLanding(); }
      catch (err) { LH.busy = false; fail(err); }
    });
    const days = el.querySelector('#lh-days');
    if (days) days.addEventListener('change', (e) => { LH.days = Number(e.target.value) || 7; loadLanding(); });
    el.addEventListener('click', async (e) => {
      const ed = e.target.closest('[data-rec-edit]');
      if (ed) { LH.editing = ed.getAttribute('data-rec-edit'); redraw(); window.scrollTo({ top: 0, behavior: 'smooth' }); return; }
      if (e.target.closest('[data-lh-cancel]')) { LH.editing = ''; redraw(); return; }
      const del = e.target.closest('[data-rec-del]');
      if (del) { try { if (await remove('landing', del.getAttribute('data-rec-del'), 'landing change')) { U.toast('Landing change deleted'); loadLanding(); } } catch (err) { fail(err); } return; }
      if (e.target.closest('#lh-csv')) {
        const n = LH.days, lines = [['date', 'page', 'what_changed', 'person', 'link', `sessions_${n}d_before`, `tried_${n}d_before`, 'rate_before', `sessions_${n}d_after`, `tried_${n}d_after`, 'rate_after', 'days_after_so_far', 'saved_by', 'saved_at'].join(',')];
        for (const r of (LH.data && LH.data.rows) || []) lines.push([r.date, r.page, r.change, r.person, r.link, r.before.sessions, r.before.tries, r.before.rate == null ? '' : r.before.rate.toFixed(4), r.after.sessions, r.after.tries, r.after.rate == null ? '' : r.after.rate.toFixed(4), r.after.days, r.by, r.at].map(cell).join(','));
        U.download(`landing-history-${U.today()}.csv`, `${lines.join('\n')}\n`);
      }
    });
  }
  A.views.landinglog = { title: 'Landing history', render: renderLanding, mount: mountLanding };
})(window.App);
