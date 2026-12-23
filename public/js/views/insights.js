'use strict';
/* Analyst list group D (asked 2026-12-16):
   - Customer path (items 6 and 19): every step from the visit to the payment by campaign and by ad, people and cost at
     each step, and how many people came back after 1 and 7 days (lib/customerPath.js).
   - By hour (item 17): spend, clicks, visits and accounts by hour for the last 7 days on the Bogota clock, with the hours
     a campaign started, stopped or lost its visits (lib/hourly.js).
   - Warnings (item 18): computed from the stored data when the page opens (lib/warnings.js). Nothing is sent.
   - Tracking health (item 13): the ads' links and their tags, the tags that arrived at GA4, clicks next to visits, and
     the tags each landing page serves (lib/trackingHealth.js). */
(function (A) {
  const SECTION = { '': 'All programs', latam: 'LATAM', rocket: 'Rocket', lovable: 'Lovable', anything: 'Anything.com', global: 'Global launch' };
  const PLATFORM = { google_ads: 'Google Ads', meta: 'Meta', linkedin_ads: 'LinkedIn Ads', reddit_ads: 'Reddit Ads', tiktok_ads: 'TikTok Ads', ga4: 'GA4', posthog: 'PostHog' };
  const redraw = () => (A.renderSoon || A.render)();
  const field = (id, label, input) => `<label class="field" for="${id}"><span>${label}</span>${input}</label>`;
  const opts = (list, cur) => list.map(([v, t]) => `<option value="${A.ui.esc(v)}"${String(cur) === String(v) ? ' selected' : ''}>${A.ui.esc(t)}</option>`).join('');
  const cell = (v) => `"${String(v == null ? '' : v).replace(/"/g, '""')}"`;
  const programSel = (id, cur) => field(id, 'Program', `<select id="${id}" style="width:160px">${opts(Object.entries(SECTION), cur)}</select>`);
  const programName = (k) => SECTION[k] || k || '–';
  const loader = (state, url, key) => {
    state.key = key; state.status = 'loading';
    return A.api(url).then((d) => { if (state.key !== key) return; state.status = 'loaded'; state.data = d || {}; state.error = ''; redraw(); })
      .catch((e) => { if (state.key !== key) return; state.status = 'error'; state.error = (e && e.message) || 'request failed'; redraw(); });
  };
  const status = (state, what) => {
    const U = A.ui;
    if (state.status === 'error') return U.empty(`Could not load ${what}`, U.esc(state.error), 'triangle-exclamation');
    if (state.status !== 'loaded') return '<p class="card-note">Loading…</p>';
    return null;
  };

  // ---------------------------------------------------------------- Customer path
  const PV = { key: '', status: 'idle', data: null, error: '', program: '', show: 'campaigns' };
  const n = (v) => (v == null ? '–' : A.ui.fmt(v));
  const stepCell = (r, s) => {
    const U = A.ui, v = Number(r[s.id]) || 0;
    const cost = r.cost && r.cost[s.id] != null ? `<span class="change-sub">${U.money(r.cost[s.id])} each</span>` : '';
    const share = s.id !== 'visits' && s.id !== 'started' && s.id !== 'accounts' && r.accounts ? `<span class="change-sub">${U.pct(v / r.accounts, 0)} of accounts</span>` : '';
    return `${n(v)}${cost}${share}`;
  };
  const backCell = (b, e) => { const U = A.ui; return e ? `${U.pct(b / e, 0)}<span class="change-sub">${U.fmt(b)} of ${U.fmt(e)}</span>` : '<span class="text-muted">–</span>'; };
  function pathTable(rows, steps, first) {
    const U = A.ui;
    return U.table([
      first,
      { t: 'Spend', num: 1, f: (r) => (r.spend ? U.money(r.spend) : '<span class="text-muted">$0</span>') },
      ...steps.map((s) => ({ t: s.label, num: 1, f: (r) => stepCell(r, s) })),
      { t: 'Back after 1 day', num: 1, f: (r) => backCell(r.d1_back, r.d1_eligible) },
      { t: 'Back after 7 days', num: 1, f: (r) => backCell(r.d7_back, r.d7_eligible) },
    ], rows);
  }
  function renderPath() {
    const U = A.ui, esc = U.esc, S = A.S;
    const key = `${S.from}|${S.to}|${PV.program}`;
    if (PV.key !== key || PV.status === 'idle') loader(PV, `api/customer-path?from=${encodeURIComponent(S.from)}&to=${encodeURIComponent(S.to)}&program=${encodeURIComponent(PV.program)}`, key);
    const d = PV.data || {};
    const steps = d.steps || [];
    const form = `<form class="form-row" onsubmit="return false">${programSel('path-program', PV.program)}
      ${field('path-show', 'Show', `<select id="path-show" style="width:160px">${opts([['campaigns', 'By campaign'], ['ads', 'By ad']], PV.show)}</select>`)}
      <button type="button" class="btn btn-ghost" id="path-csv">${U.icon('download')} CSV</button></form>`;
    const intro = U.card({ title: 'How the customer path reads', sub: 'From the visit to the payment, people and cost at each step', body: `<div class="change-block"><ul class="change-coverage">
      <li><b>Visits</b> are GA4 landing sessions with the campaign's UTM tags, and <b>Sign-up started</b> is PostHog's first sign-up start per person, both on their own day.</li>
      <li>From <b>Account</b> on, the people are those whose account was created in the dates (by their first-touch UTM), counted at each step they reached by now: ${steps.filter((s) => s.events).map((s) => `${esc(s.label)} = <span class="mono">${esc(s.events.join(' or '))}</span>`).join(', ')}. Internal accounts and tests are left out, as on every tab.</li>
      <li><b>Cost</b> = the spend of the dates ÷ the people at the step. Spend is joined to a campaign by the utm_campaign its link carries (Campaign links page); by ad, by utm_campaign + utm_content, the same join as Ad results.</li>
      <li>${esc(d.return_note || 'Came back after 1 day = an action 24 hours or more after the account was created.')}</li>
      <li>Account days are UTC days in PostHog, so a sign-up after 7 pm Bogota falls on the next day.</li></ul></div>` });
    const wait = status(PV, 'the customer path');
    if (wait) return `${intro}<section class="section">${U.card({ title: 'Customer path', sub: U.win(S.from, S.to), right: form, body: wait })}</section>`;
    const cov = d.coverage || {};
    const note = !d.available ? `<p class="card-note"><b>The steps after the account fill in after the next PostHog load</b> (every 6 hours). Visits, sign-up starts and spend are already here.</p>`
      : cov.stale ? `<p class="card-note"><b>The last PostHog load failed;</b> showing the one of ${esc(U.bogota(cov.last_good_pulled_at || cov.pulled_at))} Bogota.</p>`
        : `<p class="card-note">PostHog read ${esc(U.bogota(cov.pulled_at))} Bogota${cov.truncated ? ' · <b>the table reached its row limit; the oldest days may be missing</b>' : ''}.</p>`;
    const t = d.totals || {};
    const kpis = U.kpiRow([
      U.kpi({ label: 'Spend', source: 'Ad platforms', value: U.money(t.spend || 0) }),
      U.kpi({ label: 'Accounts', source: 'PostHog', value: U.fmt(t.accounts || 0), compare: t.cost && t.cost.accounts != null ? `${U.money(t.cost.accounts)} each` : '' }),
      U.kpi({ label: 'App published', source: 'PostHog deploy_completed', value: U.fmt(t.published || 0), compare: t.cost && t.cost.published != null ? `${U.money(t.cost.published)} each` : '' }),
      U.kpi({ label: 'Back after 7 days', source: 'PostHog', value: t.d7_eligible ? U.pct(t.d7_back / t.d7_eligible, 0) : '–', compare: t.d7_eligible ? `${U.fmt(t.d7_back)} of ${U.fmt(t.d7_eligible)} accounts 7+ days old` : 'No account is 7 days old yet' }),
    ], 4);
    const campaignCol = { t: 'Campaign', f: (r) => `<span class="mono">${esc(r.campaign)}</span><span class="change-sub">${esc(programName(r.program))}${(r.platforms || []).length ? ` · ${r.platforms.map((p) => esc(PLATFORM[p] || p)).join(', ')}` : ''}</span>` };
    const adCol = { t: 'Ad (utm_content)', f: (r) => `<span class="mono">${esc(r.utm_content)}</span><span class="change-sub">${esc(r.utm_campaign)} · ${(r.platforms || []).map((p) => esc(PLATFORM[p] || p)).join(', ')}</span><span class="change-sub">${(r.ads || []).map(esc).join(', ')}${r.ad_count > (r.ads || []).length ? ` +${r.ad_count - r.ads.length}` : ''}</span>` };
    const totalRow = { campaign: 'All campaigns', program: PV.program, platforms: [], ...t };
    const body = PV.show === 'ads'
      ? ((d.ads || []).length ? pathTable(d.ads, steps, adCol) : U.empty('No ads with tags in these dates', 'Ads appear when their link carries utm_campaign and utm_content (Ad results explains the join).', 'rectangle-ad'))
        + (d.ads_without_tags_spend ? `<p class="card-note">${U.money(d.ads_without_tags_spend)} of spend comes from ads without both tags in their link, so it has no row here (Tracking health lists them).</p>` : '')
      : ((d.campaigns || []).length ? pathTable([totalRow, ...d.campaigns], steps, campaignCol) : U.empty('No campaign data in these dates', 'Pick other dates or another program.', 'route'));
    return `${intro}<section class="section">${U.card({ title: 'Customer path', sub: `${U.win(S.from, S.to)} · ${esc(programName(PV.program))}`, right: form, body: kpis + note + body })}</section>`;
  }
  function mountPath(el) {
    const p = el.querySelector('#path-program'), s = el.querySelector('#path-show');
    if (p) p.addEventListener('change', (e) => { PV.program = e.target.value; PV.status = 'idle'; redraw(); });
    if (s) s.addEventListener('change', (e) => { PV.show = e.target.value; redraw(); });
    const csv = el.querySelector('#path-csv');
    if (csv) csv.addEventListener('click', () => {
      const d = PV.data || {}, steps = d.steps || [];
      const head = ['level', 'campaign', 'utm_content', 'program', 'platforms', 'spend_usd', ...steps.flatMap((s) => [s.id, `cost_per_${s.id}_usd`]), 'd1_eligible', 'd1_back', 'd7_eligible', 'd7_back'];
      const line = (level, r) => [level, r.campaign || r.utm_campaign, r.utm_content || '', r.program || '', (r.platforms || []).join(' '), r.spend, ...steps.flatMap((s) => [r[s.id] || 0, r.cost && r.cost[s.id] != null ? r.cost[s.id] : '']), r.d1_eligible, r.d1_back, r.d7_eligible, r.d7_back].map(cell).join(',');
      const lines = [head.join(','), ...(d.campaigns || []).map((r) => line('campaign', r)), ...(d.ads || []).map((r) => line('ad', r))];
      A.ui.download(`customer-path-${A.S.from}-${A.S.to}.csv`, `${lines.join('\n')}\n`);
    });
  }
  A.views.path = { title: 'Customer path', render: renderPath, mount: mountPath };

  // ---------------------------------------------------------------- By hour
  const HV = { key: '', status: 'idle', data: null, error: '', program: '', all: false };
  const MOMENT = { started: ['success', 'Started'], stopped: ['neutral', 'Stopped'], lost: ['error', 'No visits'] };
  // One campaign: spend bars, visits line, accounts dots, and the moments as marks. 168 slots (7 days × 24 hours).
  function hourChart(c, labels, horizon, visitsTo) {
    const U = A.ui, esc = U.esc;
    const N = labels.length, W = 1000, H = 150, L = 46, R = 46, T = 14, B = 118;
    const step = (W - L - R) / N;
    const spend = c.spend || Array(N).fill(0), visits = c.sessions || Array(N).fill(0), acc = c.accounts || Array(N).fill(0), clicks = c.clicks || Array(N).fill(0);
    const maxS = Math.max(...spend, 0.01), maxV = Math.max(...visits, 1);
    const y = (v, m) => B - (v / m) * (B - T);
    let g = '';
    for (let i = 0; i < N; i += 24) {
      const x = L + i * step;
      g += `<line class="grid" x1="${x.toFixed(1)}" x2="${x.toFixed(1)}" y1="${T}" y2="${B}"/><text x="${(x + 12 * step).toFixed(1)}" y="${B + 14}" text-anchor="middle">${esc(U.dshort(labels[i].slice(0, 10)))}</text>`;
    }
    g += `<text x="${L - 6}" y="${T + 4}" text-anchor="end">${esc(U.money(maxS))}</text><text x="${W - R + 6}" y="${T + 4}">${esc(U.fmt(maxV))}</text>`;
    if (horizon != null && horizon < N - 1) g += `<rect class="hour-future" x="${(L + (horizon + 1) * step).toFixed(1)}" y="${T}" width="${((N - horizon - 1) * step).toFixed(1)}" height="${B - T}"><title>Not read yet</title></rect>`;
    for (let i = 0; i < N; i++) {
      const x = L + i * step;
      if (spend[i] > 0) g += `<rect class="hour-spend" x="${(x + 0.5).toFixed(1)}" y="${y(spend[i], maxS).toFixed(1)}" width="${Math.max(1, step - 1).toFixed(1)}" height="${(B - y(spend[i], maxS)).toFixed(1)}"/>`;
      if (acc[i] > 0) g += `<circle class="hour-acc" cx="${(x + step / 2).toFixed(1)}" cy="${B - 4}" r="${Math.min(6, 2 + acc[i]).toFixed(1)}"/>`;
      g += `<rect class="day-hit" x="${x.toFixed(1)}" y="${T}" width="${step.toFixed(2)}" height="${B - T}"><title>${esc(labels[i])} Bogota · spend ${esc(U.money(spend[i]))} · clicks ${clicks[i]} · visits ${visits[i]} · accounts ${acc[i]}</title></rect>`;
    }
    // GA4 runs hours late: the line stops at its last hour with a visit instead of falling to zero after it.
    const pts = visits.slice(0, visitsTo == null ? N : visitsTo + 1).map((v, i) => `${(L + i * step + step / 2).toFixed(1)},${y(v, maxV).toFixed(1)}`).join(' ');
    if (visits.some((v) => v > 0)) g += `<polyline class="hour-visits" points="${pts}"/>`;
    for (const m of c.moments || []) {
      const x = L + m.slot * step + step / 2;
      g += `<line class="hour-mark hour-${m.kind}" x1="${x.toFixed(1)}" x2="${x.toFixed(1)}" y1="${T}" y2="${B}"><title>${esc(m.text)}</title></line>`;
    }
    return `<svg class="hour-chart" viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(c.campaign)} by hour">${g}</svg>`;
  }
  function renderHourly() {
    const U = A.ui, esc = U.esc;
    const key = HV.program;
    if (HV.key !== key || HV.status === 'idle') loader(HV, `api/hourly?program=${encodeURIComponent(HV.program)}`, key);
    const form = `<form class="form-row" onsubmit="return false">${programSel('hour-program', HV.program)}</form>`;
    const wait = status(HV, 'the hourly data');
    if (wait) return `<section class="section">${U.card({ title: 'Spend, visits and accounts by hour', right: form, body: wait })}</section>`;
    const d = HV.data || {};
    const h0 = d.horizon || {};
    const lag = h0.ga4 != null && h0.ga4_read != null && h0.ga4_read > h0.ga4 ? ` · visits shown up to ${esc((d.labels || [])[h0.ga4] || '')}, the last hour GA4 has processed (it runs 2 to 4 hours late)` : '';
    const src = Object.entries(d.sources || {}).map(([k, s]) => `<li><b>${esc(s.name || k)}</b>: ${s.available ? `read ${esc(U.bogota(s.pulled_at))} Bogota, hours in ${esc(s.time_zone || 'its own time zone')}${k === 'ga4' ? lag : ''}${s.stale ? ` · <b>last read failed, showing the previous one</b>` : ''}` : 'fills in after its next load (every 6 hours)'}</li>`).join('');
    const intro = U.card({ title: 'How this page reads', sub: `Last 7 days, ${U.win(d.from, d.to)}, every hour on the Bogota clock`, body: `<div class="change-block"><ul class="change-coverage">
      <li>Bars = ad spend (left scale), line = GA4 visits with the campaign's utm_campaign (right scale), dots = accounts created with it as first touch. Grey = hours not read yet. Hover an hour for its numbers.</li>
      <li>Marks: <span class="pill pill-success">Started</span> spend after ${esc(String((d.rules || {}).gap_hours || 6))}+ hours without; <span class="pill pill-neutral">Stopped</span> no spend in the next ${esc(String((d.rules || {}).gap_hours || 6))} hours; <span class="pill pill-error">No visits</span> ${esc(String((d.rules || {}).lost_hours || 3))}+ hours in a row with paid clicks and no visit (only for campaigns that got visits that week, since lead forms send none).</li>
      ${src}${(d.missing || []).map((m) => `<li>${esc(m)}</li>`).join('')}</ul></div>` });
    const camps = d.campaigns || [];
    const shown = HV.all ? camps : camps.filter((c, i) => i < 12 || (c.moments || []).some((m) => m.kind === 'lost'));
    const labels = d.labels || [];
    const hz = d.horizon || {};
    const horizon = [hz.ads, hz.ga4].filter((v) => v != null).sort((a, b) => b - a)[0];
    // Whole site: spend and clicks of every campaign shown, every GA4 visit and every account of the hour.
    const site = { campaign: 'Whole site', program: HV.program, spend: labels.map((_, i) => camps.reduce((s, c) => s + ((c.spend || [])[i] || 0), 0)), clicks: labels.map((_, i) => camps.reduce((s, c) => s + ((c.clicks || [])[i] || 0), 0)), sessions: (d.site || {}).sessions || [], accounts: (d.site || {}).accounts || [], moments: [] };
    const add = (a) => (a || []).reduce((n, v) => n + (Number(v) || 0), 0);
    site.totals = { spend: add(site.spend), clicks: add(site.clicks), sessions: add(site.sessions), accounts: add(site.accounts) };
    const block = (c) => {
      const t = c.totals || {};
      const marks = (c.moments || []).map((m) => `<li>${U.pill(MOMENT[m.kind][0], MOMENT[m.kind][1])} ${esc(m.text)}</li>`).join('');
      return `<div class="hour-block"><div class="hour-head"><span class="mono">${esc(c.campaign)}</span><span class="change-sub">${esc(programName(c.program))}${(c.platforms || []).length ? ` · ${c.platforms.map((p) => esc(PLATFORM[p] || p)).join(', ')}` : ''} · ${U.money(t.spend || 0)} · ${U.fmt(t.clicks || 0)} clicks · ${U.fmt(t.sessions || 0)} visits · ${U.fmt(t.accounts || 0)} accounts</span></div>${hourChart(c, labels, horizon, hz.ga4)}${marks ? `<ul class="hour-moments">${marks}</ul>` : ''}</div>`;
    };
    const body = !labels.length || !camps.length ? U.empty('No hourly data yet', 'Each source fills in after its next load (every 6 hours).', 'clock')
      : block(site) + shown.map(block).join('') + (camps.length > shown.length ? `<button type="button" class="btn btn-ghost" id="hour-all">Show all ${U.fmt(camps.length)} campaigns</button>` : '');
    return `${intro}<section class="section">${U.card({ title: 'Spend, visits and accounts by hour', sub: `${U.fmt(camps.length)} campaigns with spend, visits or accounts · ${esc(programName(HV.program))}`, right: form, body })}</section>`;
  }
  function mountHourly(el) {
    const p = el.querySelector('#hour-program');
    if (p) p.addEventListener('change', (e) => { HV.program = e.target.value; HV.status = 'idle'; redraw(); });
    const all = el.querySelector('#hour-all');
    if (all) all.addEventListener('click', () => { HV.all = true; redraw(); });
  }
  A.views.hourly = { title: 'By hour', render: renderHourly, mount: mountHourly };

  // ---------------------------------------------------------------- Warnings
  const WV = { key: '', status: 'idle', data: null, error: '', at: 0 };
  const LEVEL = { error: ['error', 'Problem'], warning: ['warning', 'Check'], info: ['info', 'Note'] };
  const KIND = { failed_load: 'Failed load', late_data: 'Late data', no_visits: 'No visits', spend_stopped: 'Spend stopped', spend_no_signups: 'Spend without sign-ups', budget: 'Budget' };
  function badge(d) {
    const b = document.querySelector('.nav-item[data-page="warnings"] .nav-count');
    if (!b) return;
    const c = (d && d.counts) || {};
    const k = (c.error || 0) + (c.warning || 0);
    b.textContent = k ? String(k) : '';
    b.className = `nav-count${c.error ? ' is-error' : k ? ' is-warning' : ''}`;
  }
  function loadWarnings() {
    WV.at = Date.now();
    return loader(WV, 'api/warnings', String(WV.at)).then(() => badge(WV.data));
  }
  function renderWarnings() {
    const U = A.ui, esc = U.esc;
    if (WV.status === 'idle' || Date.now() - WV.at > 5 * 60e3) loadWarnings();
    const right = '<button type="button" class="btn btn-ghost" id="warn-reload">' + U.icon('rotate') + ' Check again</button>';
    const wait = status(WV, 'the warnings');
    if (wait) return `<section class="section">${U.card({ title: 'Warnings', right, body: wait })}</section>`;
    const d = WV.data || {}, c = d.counts || {}, r = d.rules || {};
    const kpis = U.kpiRow([
      U.kpi({ label: 'Problems', source: 'act now', value: U.fmt(c.error || 0) }),
      U.kpi({ label: 'To check', source: 'today', value: U.fmt(c.warning || 0) }),
      U.kpi({ label: 'Notes', source: 'for context', value: U.fmt(c.info || 0) }),
    ], 3);
    const list = (d.items || []).length ? U.table([
      { t: 'Level', f: (it) => U.pill(LEVEL[it.level][0], LEVEL[it.level][1], true) },
      { t: 'What', f: (it) => `<b>${esc(it.title)}</b><span class="change-sub">${esc(it.text)}</span>` },
      { t: 'Kind', f: (it) => `${esc(KIND[it.kind] || it.kind)}${it.program ? `<span class="change-sub">${esc(programName(it.program))}</span>` : ''}` },
      { t: 'Since', f: (it) => (it.since ? esc(/T/.test(it.since) ? `${U.bogota(it.since)} Bogota` : it.since) : '<span class="text-muted">–</span>') },
    ], d.items) : U.empty('Nothing to report', 'Every rule below passed on the stored data.', 'circle-check');
    const late = Object.entries(r.late_hours_by_source || {}).map(([k, v]) => `${PLATFORM[k] || k}: ${v == null ? 'loaded by hand, never late' : `${v} h`}`).join(', ');
    const rules = `<div class="change-block"><ul class="change-coverage">
      <li><b>Failed load</b>: the last load of a source failed; the pages keep the last good one. Cleared by the next good load.</li>
      <li><b>Late data</b>: no good load for more than ${esc(String(r.late_hours))} hours (${esc(late)}).</li>
      <li><b>No visits</b>: GA4 shows no visit to the site for ${esc(String(r.site_quiet_hours))} hours or more up to its last read (GA4 shows an hour 2 to 4 hours late, so a shorter gap is not reported), or a paid campaign with clicks and no visits for ${esc(String(r.lost_visits_hours))} hours in a row up to GA4's last hour with visits (By hour page).</li>
      <li><b>Spend without sign-ups</b>: ${esc(String(r.spend_days))} whole days up to yesterday (Bogota) with at least US$${esc(String(r.spend_min_usd))} spent and no account with that campaign as first touch.</li>
      <li><b>Budget</b>: ${esc(String(Math.round((r.budget_used || 0.9) * 100)))}% or more of a running plan line (Plan vs spend) or of a campaign's total budget spent.</li>
      <li>Computed when this page opens, from the data already loaded (${esc(U.bogota(d.generated_at))} Bogota). Nothing is sent to anyone.</li></ul></div>`;
    return `<section class="section">${U.card({ title: 'Warnings', sub: `${U.fmt((d.items || []).length)} item(s)`, right, body: kpis + list })}</section>`
      + `<section class="section">${U.card({ title: 'Rules', sub: 'The thresholds behind each warning', body: rules })}</section>`;
  }
  function mountWarnings(el) {
    const b = el.querySelector('#warn-reload');
    if (b) b.addEventListener('click', () => { loadWarnings(); redraw(); });
  }
  A.views.warnings = { title: 'Warnings', render: renderWarnings, mount: mountWarnings };
  // The count next to Warnings in the menu, a few seconds after the dashboard opens.
  setTimeout(() => { if (WV.status === 'idle') loadWarnings().catch(() => {}); }, 4000);

  A.insights = { loader, status, programSel, programName, PLATFORM, SECTION, field, opts, cell };
})(window.App);
