'use strict';
(function (A) {
  const U = A.ui;
  const state = {
    month: '', data: null, error: '', loading: false,
    product: { key: null, status: 'loading' },
    daily: { open: false, month: '', status: 'idle', data: null, error: '', channel: '', campaign: '' },
    review: { month: '', status: 'idle', data: null, error: '' },
    campaignChannel: '', showTests: false, folds: {},
  };
  // A fold keeps its open state across re-renders (a filter change redraws the whole view).
  const fold = (key, label, body) => `<details class="collapsible" data-fold="${key}"${state.folds[key] ? ' open' : ''}><summary>${U.icon('chevron-right', 'fa-solid', 'chev')}${label}</summary><div class="collapsible-body">${body}</div></details>`;
  // Sources the team uses for QA and research checks, not for real campaigns.
  const TEST_SOURCES = new Set(['qa', 'test', 'research_test', 'research', 'prueba']);
  const isTestRow = (r) => TEST_SOURCES.has(String(r.channel).toLowerCase()) || /^qa[_-]/i.test(String(r.campaign));
  function stamp(value) {
    if (!value) return '';
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) return U.esc(String(value).slice(0, 16).replace('T', ' '));
    return new Intl.DateTimeFormat('en-US', { timeZone: 'America/Bogota', month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(date);
  }
  function longDate(iso) {
    if (!iso) return '';
    const [year, month, day] = iso.split('-').map(Number);
    return new Intl.DateTimeFormat('en-US', { timeZone: 'UTC', month: 'short', day: 'numeric', year: 'numeric' }).format(new Date(Date.UTC(year, month - 1, day)));
  }
  const paceLabel = { leading: 'Leading', trailing: 'Trailing', met: 'Met', missed: 'Missed' };

  function card(item, valueHtml) {
    const review = item.underReview ? `<div class="kpi-compare">Under review · ${U.esc(item.underReview.reason)}</div>` : '';
    const lines = (item.lines || []).map((line) => `<div>${U.esc(line)}</div>`).join('');
    const pace = item.pace ? `<div class="pace-${item.pace}">${paceLabel[item.pace] || ''}</div>` : '';
    return U.kpi({
      cls: item.underReview ? 'under-review' : '',
      label: item.label,
      source: item.source,
      value: valueHtml,
      compare: `${pace}${lines}${review}`,
    });
  }
  function money(n) {
    return `US$${Number(n).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
  }
  function pending(item) {
    return `<span class="kpi-awaiting">No data yet</span>`;
  }

  function funnel(block) {
    const steps = block.steps || [];
    let html = '';
    let firstKnown = null;
    let previousKnown = null;
    steps.forEach((step, index) => {
      if (index > 0) {
        const missing = step.status !== 'loaded' || previousKnown == null;
        const rate = !missing && previousKnown > 0 ? step.value / previousKnown : null;
        const marked = block.biggestDrop === index;
        html += `<div class="funnel-conn${marked ? ' weakest' : ''}"><span class="keep">${U.icon('arrow-down')} ${rate == null ? 'n/a' : U.pct(rate)}</span>${marked ? `<span class="weak-badge">${U.icon('triangle-exclamation')} Biggest drop</span>` : ''}</div>`;
      }
      const waiting = step.status !== 'loaded';
      if (!waiting && firstKnown == null) firstKnown = Number(step.value);
      const width = waiting || !(firstKnown > 0) ? 0 : Math.min(100, Math.max(step.value > 0 ? 0.8 : 0, (step.value / firstKnown) * 100));
      if (!waiting) previousKnown = Number(step.value);
      const count = waiting
        ? `<span class="awaiting-chip">No data yet${step.reason ? ` · ${U.esc(step.reason)}` : ''}</span>`
        : `${U.fmt(step.value)}`;
      html += `<div class="funnel-step" role="listitem"><span class="funnel-idx">${index + 1}</span><span class="funnel-name">${U.esc(step.name)}<small>${U.esc(step.source || '')}</small></span><div class="funnel-track${waiting ? ' pending' : ''}">${waiting || !step.value ? '' : `<div class="funnel-fill" style="width:${width.toFixed(2)}%"></div>`}</div><span class="funnel-count">${count}</span></div>`;
    });
    return `<div class="funnel" role="list" aria-label="Paid funnel">${html}</div><p class="card-note">${U.esc(block.note || '')}</p>`;
  }

  const CF_PACE = {
    green: '<span class="pill pill-success">On pace</span>',
    yellow: '<span class="pill pill-warning">Near pace</span>',
    red: '<span class="pill cf-pill-red">Behind pace</span>',
  };
  function cfFormat(kind, value) {
    if (kind === 'status') return value === 'loaded' ? U.pill('success', 'Reported', true) : U.pill('warning', 'Pending', true);
    if (value == null || value === '') return '–';
    if (kind === 'money') return money(value);
    if (kind === 'rate') return U.pct(value, 2);
    if (kind === 'count') return U.fmt(value);
    return U.esc(value);
  }
  function cfTable(table) {
    const title = `<h4 class="cf-sub">${U.esc(table.title)}</h4>`;
    if (!table.rows || !table.rows.length) return `${title}<p class="card-note">${U.esc(table.empty || 'No rows for this period.')}</p>`;
    return title + U.table((table.columns || []).map((c) => ({
      t: c.t,
      num: ['count', 'money', 'rate'].includes(c.kind) ? 1 : 0,
      f: (row) => cfFormat(c.kind || 'text', row[c.k]),
    })), table.rows);
  }
  function cfStage(stage, index, weakest) {
    const loaded = stage.status === 'loaded' && stage.value != null;
    const volume = loaded ? `<span class="cf-volume">${U.fmt(stage.value)}</span>` : '<span class="awaiting-chip">No data yet</span>';
    const c = stage.conversion;
    const conv = !c ? '<span class="text-muted">–</span><small>First stage</small>'
      : c.value != null ? `<b>${U.pct(c.value, 2)}</b><small>${U.esc(c.basis || '')}</small>`
        : `<span class="text-muted">n/a</span><small>${U.esc(c.reason || c.basis || '')}</small>`;
    const weakBadge = weakest && weakest === stage.id ? `<span class="weak-badge">${U.icon('triangle-exclamation')} Weakest step</span>` : '';
    const t = stage.target;
    const target = !t ? '<span class="text-muted">No target</span>'
      : t.progress == null ? `<span class="text-muted">n/a</span><small>Target ${U.fmt(t.value)}</small>`
        : `<b>${U.pct(t.progress, 1)} of ${U.fmt(t.value)}</b>${t.status ? `<span>${CF_PACE[t.status]}</span>` : ''}<div class="cf-bar"><span style="width:${Math.min(100, t.progress * 100).toFixed(1)}%"></span></div><small>${U.esc(t.basis || '')}</small>`;
    const k = stage.cost;
    const costHtml = !k ? '<span class="text-muted">–</span>'
      : k.value != null ? `<b>${money(k.value)}</b><small>${U.esc(k.label || '')}${k.partial ? ' · known spend only' : ''}</small>`
        : `<span class="text-muted">n/a</span><small>${U.esc(k.label || '')}${k.reason ? ` · ${U.esc(k.reason)}` : ''}</small>`;
    const extras = (stage.extras || []).map((x) => `<span><b>${U.esc(x.label)}:</b> ${x.value == null ? 'No data yet' : cfFormat(x.kind || 'count', x.value)}${x.reason ? ` <small>· ${U.esc(x.reason)}</small>` : ''}</span>`).join('');
    const notes = (!loaded && stage.reason ? `<div class="cf-review">${U.icon('circle-info')} ${U.esc(stage.reason)}</div>` : '')
      + (stage.underReview ? `<div class="cf-review">${U.icon('triangle-exclamation')} Under review · ${U.esc(stage.underReview.reason)}</div>` : '');
    const detail = (stage.breakdowns || []).map(cfTable).join('') + (stage.definition ? `<p class="card-note">${U.esc(stage.definition)}</p>` : '');
    return `<div class="cf-stage" role="listitem"><div class="cf-row"><span class="funnel-idx">${index + 1}</span><span class="cf-cell"><b>${U.esc(stage.name)}</b><small>${U.esc(stage.source || '')}</small></span><span class="cf-cell">${volume}</span><span class="cf-cell">${conv}${weakBadge}</span><span class="cf-cell">${target}</span><span class="cf-cell">${costHtml}</span></div>${extras ? `<div class="cf-meta">${extras}</div>` : ''}${notes}${detail ? U.details('Detail by channel, platform and campaign', null, detail) : ''}</div>`;
  }
  function campaignFunnelHtml(block) {
    if (!block) return U.empty('Campaign funnel unavailable', 'The Executive response has no campaign funnel yet.', 'filter');
    if (block.status !== 'loaded') return U.empty('No data yet', U.esc(block.reason || ''), 'filter');
    const head = '<div class="cf-head cf-row" aria-hidden="true"><span></span><span>Stage</span><span>Volume</span><span>vs previous stage</span><span>vs target (pace)</span><span>Cost per result</span></div>';
    const notes = (block.notes || []).map((n) => `<li>${U.esc(n)}</li>`).join('');
    const weakestId = block.weakest && block.weakest.id;
    return `${head}<div class="cf-list" role="list" aria-label="Campaign funnel">${(block.stages || []).map((s, i) => cfStage(s, i, weakestId)).join('')}</div>${notes ? `<ul class="cf-notes">${notes}</ul>` : ''}`;
  }

  function countries(block) {
    const link = `<p class="card-note"><button type="button" class="btn btn-secondary btn-sm" data-go="overview">All countries</button></p>`;
    if (!block || block.status !== 'loaded' || !block.rows.length) return U.empty('No country data yet', block && block.reason || '', 'earth-americas') + link;
    const rows = block.rows.filter((row) => row.signups > 0 || row.sessions > 0);
    if (!rows.length) return U.empty('No country data yet', '', 'earth-americas') + link;
    const paceClass = (pace) => pace === 'Leading' || pace === 'Met' ? 'pace-leading' : pace === 'Trailing' || pace === 'Missed' ? 'pace-trailing' : '';
    const table = U.table([
      { t: 'Country', f: (row) => `${U.esc(row.country)}${row.proposal ? ' · Proposal' : ''}` },
      { t: 'Sign-ups', num: 1, f: (row) => row.signups == null ? '–' : U.fmt(row.signups) },
      { t: 'Sessions', num: 1, f: (row) => row.sessions == null ? '–' : U.fmt(row.sessions) },
      { t: 'Rate', num: 1, f: (row) => row.rate == null ? 'n/a' : U.pct(row.rate, 2) },
      { t: '% of min.', num: 1, f: (row) => row.percentOfMin == null ? 'n/a' : U.pct(row.percentOfMin, 0) },
      { t: 'Pace', f: (row) => `<span class="${paceClass(row.pace)}">${U.esc(row.pace)}</span>` },
    ], rows);
    const missing = block.noCountry ? `<p class="card-note">No country: ${U.fmt(block.noCountry)} sign-ups</p>` : '';
    return table + missing + link;
  }

  function subscriptionBreakdown(block) {
    const details = block || {};
    const plan = details.byPlan || {};
    const reason = plan.reason || 'Plan data is unavailable.';
    const byCountry = details.byCountry || {};
    const rows = Object.entries(byCountry).map(([country, accounts]) => ({ country, accounts }));
    const countryTable = rows.length ? U.table([
      { t: 'Country', k: 'country' }, { t: 'Approved-host sign-ups', num: 1, f: (row) => U.fmt(row.accounts) },
    ], rows) : U.empty('No approved-host country split yet', 'Country attribution is unavailable or no approved-host account has a country.', 'earth-americas');
    const coverage = `<p class="card-note">Approved-host external sign-ups since launch: ${U.fmt(details.sinceLaunch)} · ${U.fmt(details.country_assigned)} assigned a country · ${U.fmt(details.country_missing)} without country · ${U.fmt(details.excludedHosts)} external sign-ups on unapproved hosts excluded.</p>`;
    const plans = plan.status === 'loaded' ? `<p class="card-note">Last plan reported by signed_in / plan_changed · not verified current billing status.</p>${U.kpiRow([
      U.kpi({ label: 'Last reported Free', source: 'PostHog', value: U.fmt(plan.free), compare: 'Latest reported plan event per approved-host external sign-up' }),
      U.kpi({ label: 'Last reported Paid', source: 'PostHog', value: U.fmt(plan.paid), compare: 'Latest reported plan event per approved-host external sign-up' }),
      U.kpi({ label: 'Other plan', source: 'PostHog', value: U.fmt(plan.other), compare: 'Plan value other than free or paid' }),
      U.kpi({ label: 'Plan unknown', source: 'PostHog', value: U.fmt(plan.unknown), compare: 'No plan value found in plan events' }),
    ], 4)}` : U.empty('Plan data unavailable', reason, 'circle-question');
    return plans + coverage + countryTable;
  }

  // ---------- CEO brief (docs/ceo-brief.md). Logic lives in public/js/ceoBrief.js; this only draws it.
  function productCutoff(month) {
    const yesterday = U.addDays(U.today(), -1);
    const end = U.endOfMonth(month);
    const cut = end < yesterday ? end : yesterday;
    return cut < A.LAUNCH || cut < `${month}-01` ? null : cut;
  }
  function ensureProduct(month) {
    const cutoff = productCutoff(month);
    const key = cutoff || `none:${month}`;
    if (state.product.key === key) return;
    if (!cutoff) { state.product = { key, status: 'unavailable', reason: 'This month has no complete day yet.' }; return; }
    state.product = { key, status: 'loading' };
    A.api(`api/product/metrics?cutoff=${encodeURIComponent(cutoff)}`).then((d) => {
      if (state.product.key !== key) return;
      state.product = { key, status: 'loaded', data: { ...(d || {}), projectDays: (d && d.projectDays) || [] } };
      (A.renderSoon || A.render)();
    }).catch((e) => {
      if (state.product.key !== key) return;
      state.product = { key, status: 'error', error: (e && e.message) || 'request failed' };
      (A.renderSoon || A.render)();
    });
  }
  const BRIEF_EMPTY = { loading: 'Loading…', nodata: 'No data' };
  function briefValue(t) {
    if (t.value != null) return U.esc(t.value);
    const text = t.state === 'waiting' ? `Waiting for event${t.event ? ` · ${t.event}` : ''}` : BRIEF_EMPTY[t.state] || 'No data';
    return `<span class="kpi-awaiting">${U.esc(text)}</span>`;
  }
  function ceoBrief(view) {
    const B = A.ceoBrief;
    if (!B) return '';
    const cards = view.cards || {};
    // Same Accounts created number as the Overview 500K card (External, all hosts, internal always excluded).
    const goal = A.D.goalAccounts(state.month);
    const countries = ((view.countries && view.countries.rows) || []).filter((r) => !r.noCountry).map((r) => ({ country: r.country, signups: r.signups, pace: r.pace }));
    const m = B.build({ month: state.month, goal, product: state.product, spend: cards.spend || {}, cps: cards.cps || {}, countries, changed: (view.changed && view.changed.phrases) || [], dataThrough: view.cutoff });
    const tile = (t) => `<div class="ceo-tile ceo-tile-${t.tone || 'neutral'}"><div class="ceo-tile-label">${U.esc(t.label)}${t.badge ? ` <span class="ceo-badge ceo-badge-${t.tone || 'neutral'}">${U.esc(t.badge)}</span>` : ''}</div><div class="ceo-tile-value">${briefValue(t)}${t.delta ? ` <span class="ceo-delta ceo-delta-${t.delta.tone}">${U.esc(t.delta.text)}</span>` : ''}</div><div class="ceo-tile-sub">${U.esc(t.sub || '')}</div></div>`;
    const chip = (c) => `<div class="ceo-chip"><span>${U.esc(c.label)}</span><b>${briefValue(c)}</b><small>${U.esc(c.sub || '')}</small></div>`;
    const list = (cls, title, icon, items) => `<div class="ceo-list ceo-list-${cls}"><h4>${U.icon(icon)} ${U.esc(title)}</h4><ul>${items.map((i) => `<li>${U.esc(i)}</li>`).join('')}</ul></div>`;
    return `<section class="card ceo-brief ceo-${m.headline.tone}"><div class="ceo-top"><div><div class="ceo-eyebrow">${U.icon('briefcase')} CEO brief · ${U.esc(m.monthLabel)} · ${U.esc(m.through)}</div><h2 class="ceo-headline">${U.esc(m.headline.text)}</h2>${m.subline ? `<p class="ceo-subline">${U.esc(m.subline)}</p>` : ''}</div><button type="button" class="btn btn-secondary btn-sm ceo-print" data-ceo-print>${U.icon('file-pdf')} Export PDF</button></div>`
      + `<div class="ceo-kpis">${m.tiles.map(tile).join('')}</div><div class="ceo-strip">${m.strip.map(chip).join('')}</div>`
      + `<div class="ceo-lists">${list('changed', 'What changed', 'arrow-trend-up', m.changed)}${list('risks', 'Risks & blockers', 'triangle-exclamation', m.risks)}${list('actions', 'Next actions', 'list-check', m.actions)}</div>`
      + `<p class="ceo-foot">${U.esc(m.foot)}</p></section><div class="ceo-detail-sep"><span>Detail</span></div>`;
  }

  // ---------- Daily Landing Funnel Report (docs/daily-landing-funnel.md). Folded by default, loaded on open.
  function ensureDaily(month) {
    if (state.daily.month === month && state.daily.status !== 'idle') return;
    state.daily = { ...state.daily, month, status: 'loading', data: null, error: '' };
    A.api(`api/daily-funnel?month=${encodeURIComponent(month)}`).then((d) => {
      if (state.daily.month !== month) return;
      state.daily = { ...state.daily, status: 'loaded', data: d || {} };
      (A.renderSoon || A.render)();
    }).catch((e) => {
      if (state.daily.month !== month) return;
      state.daily = { ...state.daily, status: 'error', error: (e && e.message) || 'request failed' };
      (A.renderSoon || A.render)();
    });
  }
  const dfVal = (v, kind) => (v == null ? '<span class="text-muted">–</span>' : kind === 'money' ? money(v) : U.fmt(v));
  // A value with its state (lib/dailyFunnel.js, 2026-12-16): final (plain), not final (marked: it can still change) or
  // not received (the source has not sent that day; never shown as 0). A row without states keeps the plain value.
  const DF_NF = 'Arrived but not final: the source can still change this day.';
  const DF_NR = 'The source has not loaded this day yet. It is not a 0.';
  const dfMark = (html, st) => (st === 'not_final' ? `<span class="df-nf" title="${DF_NF}">${html}</span>` : html);
  const dfCell = (x, field, kind) => {
    const st = x.state && x.state[field];
    if (x[field] == null) return st === 'not_received' ? `<span class="df-nr" title="${DF_NR}">Not received</span>` : '<span class="text-muted">–</span>';
    return dfMark(kind === 'money' ? money(x[field]) : U.fmt(x[field]), st);
  };
  const dfCost = (x) => {
    const v = x.metrics && x.metrics.costPerAccountBlended;
    if (v == null) return '<span class="text-muted">–</span>';
    const st = x.state && [x.state.spend, x.state.accounts].some((s) => s && s !== 'final') ? 'not_final' : 'final';
    return dfMark(money(v), st);
  };
  const dfLegend = '<p class="card-note df-legend">Plain number: final. <span class="df-nf">123</span>: arrived, not final (can still change). <span class="df-nr">Not received</span>: the source has not sent that day yet, never a 0. Hover a value for its detail.</p>';
  const DF_STATUS = { loaded: ['success', 'Loaded'], no_data: ['warning', 'No data'], not_connected: ['neutral', 'Not connected'], pending: ['warning', 'Pending'] };
  function dailyBody() {
    const d = state.daily;
    if (d.status === 'loading' || d.status === 'idle') return '<p class="card-note">Loading…</p>';
    if (d.status === 'error') return U.empty('Could not load the daily report', U.esc(d.error), 'triangle-exclamation');
    const r = d.data || {};
    if (r.status !== 'loaded') return U.empty('No data yet', U.esc(r.reason || 'No day in this month yet.'), 'calendar-day');
    // Only a stage that did not load is worth a line; a full load says nothing new.
    const stages = (r.stages || []).filter((s) => s.status !== 'loaded').map((s) => {
      const [kind, text] = DF_STATUS[s.status] || ['neutral', s.status || 'Unknown'];
      return `<li><b>${U.esc(s.name)}</b> ${U.pill(kind, text, true)} <small class="text-muted">${U.esc(s.source || '')}${s.reason ? ` · ${U.esc(s.reason)}` : ''}</small></li>`;
    }).join('');
    const rows = r.rows || [];
    const channels = [...new Set(rows.map((x) => x.channel))].sort();
    const campaigns = [...new Set(rows.filter((x) => !d.channel || x.channel === d.channel).map((x) => x.campaign))].sort();
    const opt = (list, cur, all) => `<option value="">${all}</option>${list.map((v) => `<option value="${U.esc(v)}"${v === cur ? ' selected' : ''}>${U.esc(v)}</option>`).join('')}`;
    const filters = `<div class="form-row"><label class="field"><span>Channel</span><select data-df-channel aria-label="Channel">${opt(channels, d.channel, 'All channels')}</select></label><label class="field"><span>Campaign</span><select data-df-campaign aria-label="Campaign">${opt(campaigns, d.campaign, 'All campaigns')}</select></label></div>`;
    const cols = [
      { t: 'Spend', num: 1, f: (x) => dfCell(x, 'spend', 'money') },
      { t: 'Impressions', num: 1, f: (x) => dfCell(x, 'impressions') },
      { t: 'Clicks', num: 1, f: (x) => dfCell(x, 'clicks') },
      { t: 'Sessions', num: 1, f: (x) => dfCell(x, 'sessions') },
      { t: 'Forms', num: 1, f: (x) => dfCell(x, 'forms') },
      { t: 'Accounts', num: 1, f: (x) => dfCell(x, 'accounts') },
      { t: 'Projects', num: 1, f: (x) => dfCell(x, 'projects') },
    ];
    const totals = U.table([
      { t: 'Day', tz: U.tzFor(['google_ads', 'meta', 'reddit_ads', 'tiktok_ads', 'linkedin_ads', 'ga4', 'hubspot', 'posthog']), f: (x) => `${U.esc(U.dshort(x.date))}${x.partial ? ' <span class="pill pill-neutral">Today · partial</span>' : ''}` },
      ...cols.slice(0, 6),
      { t: 'Logins', num: 1, f: (x) => dfCell(x, 'logins') },
      ...cols.slice(6),
      { t: 'Cost per account', num: 1, f: dfCost },
    ], (r.days || []).slice().reverse());
    const filtered = rows.filter((x) => (!d.channel || x.channel === d.channel) && (!d.campaign || x.campaign === d.campaign));
    const detail = filtered.length
      ? U.table([{ t: 'Day', tz: U.tzFor(['google_ads', 'meta', 'reddit_ads', 'tiktok_ads', 'linkedin_ads', 'ga4', 'hubspot', 'posthog']), f: (x) => U.esc(U.dshort(x.date)) }, { t: 'Channel', f: (x) => U.esc(x.channel) },
        // A row joined through a campaign link carries the utm_campaign; its ad campaigns follow.
        { t: 'Campaign', f: (x) => `${U.esc(x.campaign)}${x.ad_campaigns && x.ad_campaigns.length && (x.ad_campaigns.length > 1 || x.ad_campaigns[0].toLowerCase() !== String(x.campaign).toLowerCase()) ? `<small class="text-muted df-ads">Ads: ${U.esc(x.ad_campaigns.join(', '))}</small>` : ''}` }, ...cols], filtered.slice(0, 200))
      : U.empty('No rows', 'No row matches this channel and campaign.', 'filter');
    const notes = (r.notes || []).map((n) => `<li>${U.esc(n)}</li>`).join('');
    const byDay = `${filters}${detail}${filtered.length > 200 ? `<p class="card-note">Showing the first 200 of ${U.fmt(filtered.length)} rows.</p>` : ''}`;
    return `${stages ? `<ul class="cf-notes">${stages}</ul>` : ''}<h4 class="cf-sub">Daily totals</h4>${dfLegend}${totals}${fold('df-detail', `By day, channel and campaign · ${U.fmt(rows.length)} rows`, byDay)}${notes ? fold('df-notes', 'How it is calculated', `<ul class="cf-notes">${notes}</ul>`) : ''}`;
  }
  // ---------- Month review (lib/monthReview.js): same-days comparison, channels and campaigns.
  function ensureReview(month) {
    if (state.review.month === month) return;
    state.review = { month, status: 'loading', data: null, error: '' };
    const done = (patch) => { if (state.review.month !== month) return; state.review = { ...state.review, ...patch }; A.render(); };
    A.api(`api/month-review?month=${encodeURIComponent(month)}`)
      .then((d) => done({ status: 'loaded', data: d || {} }))
      .catch((e) => done({ status: 'error', error: (e && e.message) || 'request failed' }));
  }
  const reviewPending = '<span class="kpi-awaiting">Pending</span>';
  function reviewState() {
    const r = state.review;
    if (r.status === 'error') return U.empty('Could not load the month review', U.esc(r.error), 'triangle-exclamation');
    if (r.status !== 'loaded') return '<p class="card-note">Loading…</p>';
    return null;
  }
  function momSection() {
    const s = (state.review.data && state.review.data.sameDays) || {};
    const sub = s.status === 'loaded'
      ? `${U.win(s.current.from, s.through)} against ${U.win(s.previous.from, s.previous.to)} · today is left out until it closes`
      : 'Closed days of this month against the same days of the previous month';
    const val = (r, v) => (v == null ? reviewPending : r.kind === 'money' ? money(v) : U.fmt(v));
    const body = reviewState() || (s.status !== 'loaded' ? U.empty('No comparison yet', U.esc(s.reason || ''), 'calendar-day') : U.table([
      { t: 'Metric', f: (r) => `${U.esc(r.name)}<br><small class="text-muted">${U.esc(r.source)}</small>` },
      { t: 'This month', num: 1, f: (r) => val(r, r.current) },
      { t: 'Last month', num: 1, f: (r) => val(r, r.previous) },
      { t: 'Change', num: 1, f: (r) => U.delta(r.current, r.previous, { invert: r.lowerIsBetter }) },
    ], s.rows) + (s.reason ? `<p class="card-note">${U.esc(s.reason)} Pending is not zero.</p>` : '<p class="card-note">Pending means a day in the window has no data from that source. Only one month is closed, so full months are not compared yet.</p>'));
    return U.section('This month vs last month · same days', sub, U.card({ title: 'This month vs last month', sub: 'Same days of each month · from the daily report', body }));
  }

  const TOP_CHANNELS = 6;
  function channelBars(list, color, label) {
    const top = list.slice(0, TOP_CHANNELS);
    const rest = list.slice(TOP_CHANNELS).reduce((n, x) => n + x.value, 0);
    const rows = [...top, ...(rest ? [{ name: `Other ${list.length - TOP_CHANNELS}`, value: rest }] : [])];
    const total = rows.reduce((n, x) => n + x.value, 0);
    return A.charts.hbars(rows.map((x) => ({ name: x.name, value: x.value, color, label: label(x.value) })), total);
  }
  function channelsSection() {
    const c = (state.review.data && state.review.data.channels) || {};
    const block = (list, reason, color, label, emptyText) => (list == null
      ? U.empty('Pending', U.esc(reason || 'This stage has no data yet.'), 'hourglass-half')
      : list.length ? channelBars(list, color, label) : U.empty(emptyText, '', 'chart-bar'));
    const loaded = !reviewState() && c.status === 'loaded';
    const body = (list, key, color, label, emptyText) => reviewState() || (c.status !== 'loaded' ? U.empty('No data yet', U.esc(c.reason || ''), 'calendar-day') : block(list, c.reasons && c.reasons[key], color, label, emptyText));
    const win = loaded ? U.win(c.from, c.to) : U.monthName(state.month);
    return U.section('Where traffic and spend come from', `${win} · month to date, today included · the same rows as the daily report`, `<div class="grid-2">`
      + U.card({ title: 'Landing sessions by channel', sub: 'GA4 · go.think4ever.com · ad network when the campaign matches, otherwise utm_source', body: body(c.sessions, 'sessions', 'var(--series-a)', (v) => U.fmt(v), 'No landing sessions this month') })
      + U.card({ title: 'Ads spend by platform', sub: 'Meta Ads · Google Ads · LinkedIn Ads', body: body(c.spend, 'spend', 'var(--series-b)', (v) => money(v), 'No ads spend this month') })
      + '</div>');
  }

  // Meta Ads by country: the connector's insights with breakdowns=country (*_geo metrics, dim country).
  // Clicks are link clicks, so CTR and CPC here differ from the outbound clicks in the campaign funnel.
  function metaCountries(from, to) {
    const D = A.D;
    if (!D.has('meta', 'ad_spend_geo')) return null;
    const out = new Map();
    const FIELDS = { ad_spend_geo: 'spend', ad_impressions_geo: 'impressions', ad_clicks_geo: 'clicks' };
    for (const r of D.M()) {
      const f = r.source === 'meta' && r.dim === 'country' && r.date >= from && r.date <= to && FIELDS[r.metric];
      if (!f) continue;
      if (!out.has(r.dim_value)) out.set(r.dim_value, { country: r.dim_value, spend: 0, impressions: 0, clicks: 0 });
      out.get(r.dim_value)[f] += Number(r.value) || 0;
    }
    return [...out.values()]
      .filter((c) => c.spend || c.impressions || c.clicks)
      .map((c) => ({ ...c, ctr: c.impressions ? c.clicks / c.impressions : null, cpc: c.clicks ? c.spend / c.clicks : null }))
      .sort((a, b) => b.spend - a.spend || b.impressions - a.impressions);
  }
  function metaCountrySection() {
    const from = `${state.month}-01`, end = U.endOfMonth(state.month), today = U.today();
    const to = end < today ? end : today;
    const rows = metaCountries(from, to);
    const total = rows && rows.reduce((n, r) => n + r.spend, 0);
    const body = rows == null
      ? U.empty('Pending', 'Meta has not sent the country breakdown yet. It arrives with the next Meta sync.', 'hourglass-half')
      : !rows.length ? U.empty('No Meta delivery by country this month', '', 'globe') : U.table([
        { t: 'Country', f: (r) => U.esc(r.country) },
        { t: 'Spend', num: 1, f: (r) => `${money(r.spend)}<small class="text-muted"> ${U.pct(total ? r.spend / total : null)}</small>` },
        { t: 'Impressions', num: 1, f: (r) => U.fmt(r.impressions) },
        { t: 'Link clicks', num: 1, f: (r) => U.fmt(r.clicks) },
        { t: 'CTR', num: 1, f: (r) => U.pct(r.ctr) },
        { t: 'Cost per click', num: 1, f: (r) => (r.cpc == null ? '<span class="text-muted">–</span>' : money(r.cpc)) },
      ], rows) + '<p class="card-note">Meta reports the country where the ad was shown. Clicks are link clicks, not the outbound clicks of the campaign funnel. LinkedIn Ads is synced by campaign, without countries, so it has no country split here.</p>';
    return U.card({ title: 'Meta Ads by country', sub: `${U.win(from, to)} · where the ads were shown · sorted by spend`, body: fold('meta-country', `Open Meta Ads by country${rows && rows.length ? ` · ${U.fmt(rows.length)} countries` : ''}`, body) });
  }

  // World regions (plan 6.4.21): landing sessions and accounts by country, grouped by A.regions. One window for both
  // sources, ending on the last day both have synced, so the two shares compare.
  const REGION_SOURCES = [
    { id: 'sessions', src: 'ga4', cover: 'executive_landing', metric: 'ga_exec_geo_sessions' },
    { id: 'accounts', src: 'posthog', cover: 'account_coverage', metric: 'ph_accounts_geo' },
  ];
  function regionRows(from, to) {
    const D = A.D, R = A.regions;
    const heads = REGION_SOURCES.map((s) => { const h = D.snap(s.src, s.cover, from, to); return h && h.from <= from && h.rows && h.rows[0] && h.rows[0].available === true ? h.to : null; });
    const ends = heads.filter(Boolean);
    const through = ends.length ? ends.reduce((a, b) => (a < b ? a : b), to) : to;
    if (through < from) return { from, through, rows: [], ready: {}, planCount: 0 };
    const ready = Object.fromEntries(REGION_SOURCES.map((s) => [s.id, !!D.covered(s.src, s.cover, from, through)]));
    const plan = Object.keys((A.S.data && A.S.data.goalPlan && A.S.data.goalPlan.countries) || {});
    const out = new Map(R.ORDER.map((r) => [r.id, { ...r, sessions: 0, accounts: 0, countries: new Map() }]));
    for (const row of D.M()) {
      const s = row.dim === 'country' && row.date >= from && row.date <= through && REGION_SOURCES.find((x) => x.src === row.source && x.metric === row.metric);
      if (!s || !ready[s.id]) continue;
      const g = out.get(R.regionOf(row.dim_value, plan));
      const v = Number(row.value) || 0;
      g[s.id] += v;
      g.countries.set(row.dim_value || '(not set)', (g.countries.get(row.dim_value || '(not set)') || 0) + v);
    }
    // An account created by the backend (account_created, no $identify) has no country. It still counts in
    // the Overview total, so it goes to "Country not reported" and the column adds up to the same number.
    if (ready.accounts) {
      const assigned = [...out.values()].reduce((n, g) => n + g.accounts, 0);
      const total = D.sum('posthog', 'ph_accounts', (x) => x.dim === 'account_type' && x.dim_value !== 'Internal', from, through);
      const missing = Math.max(0, (Number(total) || 0) - assigned);
      if (missing) {
        const g = out.get(R.regionOf('', plan));
        g.accounts += missing;
        g.countries.set('no country (account without identify)', (g.countries.get('no country (account without identify)') || 0) + missing);
      }
    }
    const rows = [...out.values()].filter((g) => g.sessions || g.accounts).map((g) => ({
      ...g, countries: [...g.countries].sort((a, b) => b[1] - a[1]).map(([c]) => c),
    }));
    return { from, through, rows, ready, planCount: plan.length };
  }
  function regionSection() {
    const from = `${state.month}-01`, end = U.endOfMonth(state.month), today = U.today();
    const r = regionRows(from, end < today ? end : today);
    const tot = (k) => r.rows.reduce((n, g) => n + g[k], 0);
    const total = { sessions: tot('sessions'), accounts: tot('accounts') };
    const cell = (g, k) => (!r.ready[k] ? reviewPending : `${U.fmt(g[k])}<small class="text-muted"> ${U.pct(total[k] ? g[k] / total[k] : null)}</small>`);
    const top = (g) => `${g.countries.slice(0, 3).map(U.esc).join(', ')}${g.countries.length > 3 ? ` and ${g.countries.length - 3} more` : ''}`;
    const none = !r.ready.sessions && !r.ready.accounts;
    const body = none
      ? U.empty('Pending', 'Neither GA4 landing sessions nor PostHog accounts by country cover this month yet.', 'hourglass-half')
      : !r.rows.length ? U.empty('No sessions or accounts by country this month', '', 'globe') : U.table([
        { t: 'Region', f: (g) => `${U.esc(g.name)}<br><small class="text-muted">${top(g)}</small>` },
        { t: 'Sessions', num: 1, f: (g) => cell(g, 'sessions') },
        { t: 'Accounts', num: 1, f: (g) => cell(g, 'accounts') },
      ], r.rows) + `<p class="card-note">Landing sessions are GA4 on go.think4ever.com. Accounts created is PostHog first account_created or identify, External, all hosts, the same number as Overview. Both use the visitor's IP country; an account created without an identify event has no country and is counted under Country not reported. LATAM plan countries are the ${U.fmt(r.planCount)} countries of the goal plan.${r.rows.some((g) => g.id === 'unmapped') ? ' "Not in the region table" lists countries the table does not know yet, by name.' : ''}</p>`;
    return U.section('Sessions and accounts by world region', `${U.win(r.from, r.through)} · month to date, through the last day both sources synced`, U.card({ title: 'By world region', sub: 'Landing sessions (GA4) and accounts created (PostHog) · country grouped into regions', body }));
  }

  function personaSection() {
    const c = (state.review.data && state.review.data.personas) || {};
    const cell = (f) => (r) => (c.loaded && !c.loaded[f] ? reviewPending : dfVal(r[f]));
    const share = (f) => (c.tagged && c.tagged[f] != null ? U.pct(c.tagged[f]) : null);
    const shares = [['sessions', 'landing sessions'], ['forms', 'form submissions'], ['accounts', 'attributed accounts']].map(([f, label]) => (share(f) ? `${share(f)} of ${label}` : null)).filter(Boolean);
    const body = reviewState() || (c.status !== 'loaded' ? U.empty('No data yet', U.esc(c.reason || ''), 'calendar-day') : !c.rows.length ? U.empty('No sessions, forms or accounts this month', '', 'users') : U.table([
      { t: 'Persona', f: (r) => (r.name ? `${U.pill('info', r.persona)} ${U.esc(r.name)}` : `<span class="text-muted">${U.esc(r.persona)}</span>`) },
      { t: 'Sessions', num: 1, f: cell('sessions') },
      { t: 'Forms', num: 1, f: cell('forms') },
      { t: 'Accounts', num: 1, f: cell('accounts') },
    ], c.rows, (r) => (r.name ? '' : 'muted')) + `<p class="card-note">${shares.length ? `A persona code reaches ${shares.join(', ')}. ` : ''}The persona is the code at the start of utm_content (p01 to p13), the rule every ad piece follows. Visits and sign-ups without it stay under "(no persona code)", never spread across personas. Accounts here are the identity cohort with its UTMs, so they add up to less than the Overview total.</p>`);
    const win = c.status === 'loaded' ? U.win(c.from, c.to) : U.monthName(state.month);
    // With no tagged row the table is one untagged line, so one sentence says the same thing.
    if (!reviewState() && c.status === 'loaded' && c.rows.length && !c.rows.some((r) => r.name)) {
      const r = c.rows[0];
      const counts = [['sessions', 'landing sessions'], ['forms', 'forms']].filter(([f]) => r[f] != null).map(([f, label]) => `${U.fmt(r[f])} ${label}`).join(' and ');
      return U.section('Personas this month', win, `<p class="card-note">No visit this month carries a persona code (p01 to p13 at the start of utm_content)${counts ? `, so all ${counts} stay untagged` : ''}. The split by persona appears once the ads carry the code.</p>`);
    }
    return U.section('Personas this month', `${win} · month to date · from the daily report, by utm_content`, U.card({ title: 'By persona', sub: 'Landing sessions (GA4) · forms (HubSpot) · accounts (PostHog identity cohort)', body }));
  }

  const CAMPAIGN_ROWS = 25;
  function campaignsSection() {
    const c = (state.review.data && state.review.data.campaigns) || {};
    const every = c.rows || [];
    const tests = every.filter(isTestRow);
    const all = state.showTests ? every : every.filter((r) => !isTestRow(r));
    const channels = [...new Set(all.map((r) => r.channel))].sort();
    const pick = channels.includes(state.campaignChannel) ? state.campaignChannel : '';
    const rows = all.filter((r) => !pick || r.channel === pick);
    const filter = channels.length > 1 ? `<label class="field"><span>Channel</span><select data-mr-channel aria-label="Channel"><option value="">All channels</option>${channels.map((v) => `<option value="${U.esc(v)}"${v === pick ? ' selected' : ''}>${U.esc(v)}</option>`).join('')}</select></label>` : '';
    const n = (v) => dfVal(v), m = (v) => dfVal(v, 'money');
    const body = reviewState() || (c.status !== 'loaded' ? U.empty('No data yet', U.esc(c.reason || ''), 'calendar-day') : !rows.length ? U.empty('No campaign rows this month', '', 'bullhorn') : U.table([
      { t: 'Campaign', f: (r) => `<code>${U.esc(r.campaign)}</code>` },
      { t: 'Channel', f: (r) => U.esc(r.channel) },
      { t: 'Spend', num: 1, f: (r) => m(r.spend) },
      { t: 'Impressions', num: 1, f: (r) => n(r.impressions) },
      { t: 'Clicks', num: 1, f: (r) => n(r.clicks) },
      { t: 'Sessions', num: 1, f: (r) => n(r.sessions) },
      { t: 'Forms', num: 1, f: (r) => n(r.forms) },
      { t: 'Accounts', num: 1, f: (r) => n(r.accounts) },
      { t: 'Cost per account', num: 1, f: (r) => m(r.costPerAccount) },
    ], rows.slice(0, CAMPAIGN_ROWS)) + `<p class="card-note">${rows.length > CAMPAIGN_ROWS ? `Showing the ${CAMPAIGN_ROWS} rows with the most spend of ${U.fmt(rows.length)}. ` : ''}Accounts per campaign need the identity cohort (UTM match). A campaign without that match shows –, never 0. Open the daily report below for each day.</p>`);
    const win = c.status === 'loaded' ? U.win(c.from, c.to) : U.monthName(state.month);
    const sum = (f) => tests.reduce((n, r) => n + (r[f] || 0), 0);
    const testToggle = tests.length ? `<label class="check-chip"><input type="checkbox" data-mr-tests${state.showTests ? ' checked' : ''}>Show test traffic · ${U.fmt(sum('sessions'))} sessions, ${U.fmt(sum('forms'))} form${sum('forms') === 1 ? '' : 's'}</label>` : '';
    const controls = [filter, testToggle].filter(Boolean).join('');
    return U.section('Campaigns this month', `${win} · one row per campaign, rolled up from the daily report · sorted by spend`, U.card({ title: 'Campaigns this month', sub: 'Spend, traffic and results per campaign', body: (controls ? `<div class="form-row">${controls}</div>` : '') + body }));
  }

  function dailySection() {
    const body = state.daily.open ? dailyBody() : '';
    return U.section('Daily Landing Funnel Report', `Ad → landing → form → account → project, per day × channel × campaign · ${U.esc(U.monthName(state.month))} · America/Bogota · read-only`,
      U.card({ title: 'Daily Landing Funnel Report', body: `<details class="collapsible" data-df-toggle${state.daily.open ? ' open' : ''}><summary>${U.icon('chevron-right', 'fa-solid', 'chev')}Open the daily report by date, channel and campaign</summary><div class="collapsible-body">${body}</div></details>` }));
  }

  function render() {
    // The page follows the global top-bar Month (memory #141).
    const month = A.S.goalMonth || A.bogotaMonth();
    if (state.month !== month) {
      state.month = month;
      state.data = null;
      state.error = '';
      state.daily = { ...state.daily, month: '', status: 'idle', data: null, error: '', channel: '', campaign: '' };
    }
    if (state.error) return U.section('Executive', '', U.card({ title: 'Executive', body: U.empty('Could not load Executive', state.error, 'triangle-exclamation') }));
    if (!state.data || state.data.month !== state.month) {
      if (!state.loading) {
        state.loading = true;
        const requested = state.month;
        A.api(`api/executive?month=${encodeURIComponent(requested)}&goalMonth=${encodeURIComponent(requested)}`).then((data) => {
          if (state.month === requested) { state.data = data; state.error = ''; }
          state.loading = false;
          (A.renderSoon || A.render)();
        }).catch((error) => {
          state.loading = false;
          state.error = error.message || 'The Executive data did not load.';
          (A.renderSoon || A.render)();
        });
      }
      return U.section('Executive', 'Loading the selected month…', U.card({ title: 'Executive', body: '<p class="card-note">Loading…</p>' }));
    }
    const view = state.data.view || {};
    ensureProduct(state.month);
    if (state.daily.open) ensureDaily(state.month);
    ensureReview(state.month);
    const cards = view.cards || {};

    const signups = cards.signups || {};
    const spend = cards.spend || {};
    const pendingReason = (item, fallback) => U.esc(item.reason || fallback);
    const loaded = view.lastLoad ? ` · last load ${stamp(view.lastLoad)}` : '';
    const cutoff = view.cutoff ? `Data through ${longDate(view.cutoff)}${loaded}` : ((cards.signups && cards.signups.reason) || 'No complete day in this month yet');
    const header = `<div class="form-row"><span class="text-muted">${U.esc(U.monthName(state.month))} · ${U.esc(cutoff)} · change the month with the Month selector at the top</span></div>`;
    const outcomes = view.outcomes || {};
    const outcomeTile = (label, outcome, event) => U.kpi({
      label,
      source: `PostHog · ${event}`,
      value: outcome && outcome.status === 'loaded' && outcome.value != null ? U.fmt(outcome.value) : '<span class="kpi-awaiting">Pending</span>',
      compare: U.esc((outcome && outcome.reason) || `${event} coverage unavailable.`),
    });
    const tiles = [
      card({ ...signups, label: 'Sign-ups target progress' }, signups.value != null ? U.fmt(signups.value) : pending(signups)),
      card({ ...spend, label: 'Ads spend', labelStatus: spend.underReview && spend.underReview.label }, spend.value != null ? money(spend.value) : pending(spend)),
      outcomeTile('Accounts created', outcomes.accountsCreated, 'account_created'),
      outcomeTile('Projects created', outcomes.projectsCreated, 'project_created'),
      outcomeTile('14-day project activation', outcomes.activation14d, 'account_created + project_created'),
    ];
    if (spend.underReview || spend.complete === false) tiles[1] = A.ui.kpi({
      cls: 'under-review', label: 'Ads spend', source: spend.source || 'Ads',
      value: spend.value != null ? `<span class="under-review-value">${money(spend.value)}</span>` : pending(spend),
      compare: `<span class="under-review">${U.esc(pendingReason(spend.underReview, 'One or more ad sources are pending.'))}</span>${(spend.lines || []).map((line) => `<div>${U.esc(line)}</div>`).join('')}`,
    });
    const cf = view.campaignFunnel || {};
    const cfSub = cf.from && cf.to ? `Window ${U.esc(longDate(cf.from))} – ${U.esc(longDate(cf.to))} · the same window for every stage` : 'Waiting for the first complete day';
    return U.section('Executive', 'Monthly targets, Ads coverage and confirmed product outcomes.', header)
      + ceoBrief(view)
      + '<div class="exec-detail">'
      + momSection()
      + channelsSection()
      + U.section('Management indicators', 'Source-native metrics stay separate. Pending outcomes need verified event coverage and identity linkage.', U.kpiRow(tiles, 3))
      + U.section('Campaign funnel', 'Seven stages from ad and page impressions to projects created. % is versus the previous stage; open a stage to see each channel, platform and campaign.', U.card({ cls: 'cf-card', title: 'Executive funnel · 7 stages', sub: cfSub, body: campaignFunnelHtml(view.campaignFunnel) }))
      + campaignsSection()
      + regionSection()
      + metaCountrySection()
      + personaSection()
      + dailySection()
      + '</div>';
  }

  function mount(el) {
    const print = el.querySelector('[data-ceo-print]');
    if (print) print.addEventListener('click', () => window.print());
    const df = el.querySelector('[data-df-toggle]');
    if (df) df.addEventListener('toggle', () => {
      if (df.open === state.daily.open) return;
      state.daily.open = df.open;
      if (df.open) ensureDaily(state.month);
      A.render();
    });
    const ch = el.querySelector('[data-df-channel]');
    if (ch) ch.addEventListener('change', () => { state.daily.channel = ch.value; state.daily.campaign = ''; A.render(); });
    el.querySelectorAll('[data-fold]').forEach((d) => d.addEventListener('toggle', () => { state.folds[d.dataset.fold] = d.open; }));
    const tests = el.querySelector('[data-mr-tests]');
    if (tests) tests.addEventListener('change', () => { state.showTests = tests.checked; A.render(); });
    const mr = el.querySelector('[data-mr-channel]');
    if (mr) mr.addEventListener('change', () => { state.campaignChannel = mr.value; A.render(); });
    const ca = el.querySelector('[data-df-campaign]');
    if (ca) ca.addEventListener('change', () => { state.daily.campaign = ca.value; A.render(); });
  }

  A.views.executive = { title: 'Executive', render, mount };
})(window.App);
