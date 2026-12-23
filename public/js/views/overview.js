'use strict';
/* Overview: opens with the MONTHLY overall goal strip (LATAM's 500K plus each campaign's goal in Targets) for the
   global top-bar Month (memory #141), then the goal per campaign, the
   7-step funnel with a country selector, the assistant, the last two complete periods compared, and the
   daily sign-ups vs goal chart with a collapsible monthly history. The funnel uses the same step definitions as the Executive
   campaign funnel (lib/campaignFunnel.js, docs/executive-campaign-funnel.md). Its steps come from
   different sources, so % between steps are indicative, not a tracked person-by-person journey. */
(function (A) {
  const NOT_SPLIT = 'Not split by country';
  const lower = (v) => String(v == null ? '' : v).trim().toLowerCase();
  // Campaign networks of funnel step 2, by the UTM of a GA4 landing session. Any other session is organic or another source.
  const CAMPAIGNS = [
    { label: 'Meta', match: (r) => A.channels.isMetaPaid(r) },
    { label: 'Google Ads', match: (r) => lower(r.source) === 'google' && lower(r.medium) === 'cpc' },
    { label: 'LinkedIn', match: (r) => lower(r.source) === 'linkedin' },
    // Reddit ads (2026-12-08, from-rocket-reddit): reddit / paid_social. Until the Reddit Ads connector has loaded
    // impressions (reddit_ads or a campaign's reddit_ads_rocket…), step 1 holds none for Reddit, so its visits are kept
    // apart from the step % (impBase). Once it has, they count like any network (or as past ads in channelRows).
    { label: 'Reddit', match: (r) => /reddit/.test(lower(r.source)) && A.paid.paidMedium(r.medium), impBase: 'reddit_ads' },
    // TikTok ads (2026-12-21, launch_tiktok_glb_202612): tiktok / paid_social, kept apart from the step % until its connector loads, like Reddit.
    { label: 'TikTok', match: (r) => /tiktok/.test(lower(r.source)) && A.paid.paidMedium(r.medium), impBase: 'tiktok_ads' },
    // X ads (2026-12-14): x or twitter with a paid medium. No X Ads connector yet, so kept apart from the step % like Reddit was.
    { label: 'X', match: (r) => /^(x|twitter|t\.co|x\.com|twitter\.com)$/.test(lower(r.source)) && A.paid.paidMedium(r.medium), impBase: 'x_ads' },
  ];
  // Origin of the other landing sessions (organic and other sources), first match wins.
  const ORIGINS = [
    { label: 'Email', match: (r) => lower(r.medium) === 'email' },
    { label: 'Instagram and Facebook, organic', match: (r) => /^(instagram|facebook|ig|fb)$/.test(lower(r.source)) },
    { label: 'Referral', match: (r) => lower(r.medium) === 'referral' },
    { label: 'No UTM or direct', match: (r) => ['', '(not set)', '(none)'].includes(lower(r.medium)) },
    { label: 'Other', match: () => true },
  ];
  // Monthly 500K chart (memory #141): one bar per month since launch, height = % of that month's goal.
  // Same numbers as D.goalAccounts, so Overview and Executive always agree. A click (or Enter/Space)
  // on a bar sets the global Month; call A.bindGoalMonthChart(el) after render.
  function nice(v) {
    if (!(v > 0)) return 0.01;
    const e = Math.pow(10, Math.floor(Math.log10(v))), m = v / e;
    return (m <= 1 ? 1 : m <= 2 ? 2 : m <= 2.5 ? 2.5 : m <= 5 ? 5 : 10) * e;
  }
  A.goalMonthChart = (selected = A.S.goalMonth) => {
    const U = A.ui, D = A.D;
    const pct = (r) => (A.charts && A.charts.sharePct ? A.charts.sharePct(r) : U.pct(r, 1));
    const months = A.months().map((m) => ({ ...m, g: D.goalAccounts(m.id) }));
    if (!months.some((m) => m.g.goal > 0)) return U.empty('No monthly goal saved', 'Set the 500K goal in Targets to chart progress by month.', 'bullseye');
    const ratio = (m) => (m.g.status === 'loaded' && m.g.goal > 0 ? m.g.value / m.g.goal : null);
    const peak = Math.max(0, ...months.map(ratio).filter((v) => v != null));
    const max = nice(peak * 1.15);
    const W = 1000, H = 250, L = 60, R = 16, T = 24, B = 212;
    const y = (v) => B - (v / max) * (B - T);
    const step = (W - L - R) / months.length;
    const bw = Math.min(step * 0.56, 88);
    let g = '';
    for (let k = 0; k <= 4; k++) {
      const v = (max * k) / 4, yy = y(v).toFixed(1);
      g += `<line class="grid" x1="${L}" x2="${W - R}" y1="${yy}" y2="${yy}"/><text x="${L - 8}" y="${(y(v) + 4).toFixed(1)}" text-anchor="end">${U.esc(pct(v))}</text>`;
    }
    if (max >= 1) g += `<line class="gm-target" x1="${L}" x2="${W - R}" y1="${y(1).toFixed(1)}" y2="${y(1).toFixed(1)}"><title>100% of the monthly goal</title></line>`;
    months.forEach((m, j) => {
      const r = ratio(m), sel = m.id === selected;
      const x0 = L + j * step, cx = (x0 + step / 2).toFixed(1);
      const tip = m.g.status === 'loaded'
        ? `${m.label} · ${U.fmt(m.g.value)} accounts created${m.g.goal ? ` · ${pct(r)} of ${U.fmt(m.g.goal)}` : ''} · cumulative since launch ${m.g.cumulative != null ? U.fmt(m.g.cumulative) : 'Pending'}`
        : `${m.label} · Pending: ${m.g.reason || 'coverage unavailable'}`;
      let inner = `<rect class="day-hit" x="${x0.toFixed(2)}" y="${T}" width="${step.toFixed(2)}" height="${B - T}"/>`;
      if (r != null) {
        const top = y(Math.min(r, max));
        inner += `<rect class="goal-col" x="${(x0 + (step - bw) / 2).toFixed(2)}" y="${top.toFixed(2)}" width="${bw.toFixed(2)}" height="${Math.max(0.8, B - top).toFixed(2)}"/>`;
        inner += `<text class="gm-val" x="${cx}" y="${(top - 6).toFixed(1)}" text-anchor="middle">${U.esc(pct(r))}</text>`;
      } else inner += `<text class="gm-val" x="${cx}" y="${B - 6}" text-anchor="middle">Pending</text>`;
      inner += `<text x="${cx}" y="${H - 14}" text-anchor="middle">${U.esc(m.label)}</text>`;
      g += `<g class="gm-bar${sel ? ' is-sel' : ''}" data-goal-month="${U.esc(m.id)}" tabindex="0" role="button" aria-pressed="${sel}" aria-label="${U.esc(tip)}"><title>${U.esc(tip)}</title>${inner}</g>`;
    });
    return `<div class="chart-scroll"><svg class="chart-svg goal-month-svg" viewBox="0 0 ${W} ${H}" role="group" aria-label="Accounts created by month as a percent of the monthly goal">${g}</svg></div><p class="card-note">Bars: External accounts created in each month ÷ that month's goal (internal accounts always excluded). The highlighted bar is the selected Month; click a bar to switch the Month for every view.</p>`;
  };
  A.bindGoalMonthChart = (el) => {
    el.querySelectorAll('[data-goal-month]').forEach((node) => {
      const pick = () => { const id = node.getAttribute('data-goal-month'); if (id && id !== A.S.goalMonth) A.setGoalMonth(id); };
      node.addEventListener('click', pick);
      node.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); pick(); } });
    });
  };

  // Change vs the same days of the previous month (g.prev from D.goalAccounts): +/− accounts and %.
  A.goalPrevHtml = (g) => {
    const U = A.ui, pr = g && g.prev;
    if (!pr) return '<span class="text-muted">–</span>';
    if (pr.status !== 'loaded') return '<span class="text-muted">Pending</span>';
    const up = pr.delta >= 0;
    const pctTxt = pr.change == null ? '' : ` (${up ? '+' : '−'}${U.pct(Math.abs(pr.change), 1)})`;
    return `<span class="gp-status gp-${up ? 'ahead' : 'behind'}">${U.icon(up ? 'arrow-trend-up' : 'arrow-trend-down')} ${up ? '+' : '−'}${U.fmt(Math.abs(pr.delta))}${U.esc(pctTxt)}</span>`;
  };
  A.goalPrevHint = (g) => (g && g.prev ? `Same days: ${A.ui.win(g.prev.from, g.prev.to)}` : 'No previous month since launch');
  // "This month: N · Cumulative since launch: M" (shared with Executive; same D.goalAccounts numbers).
  A.goalActualCumText = (g) => {
    const U = A.ui;
    const cur = g && g.status === 'loaded' ? U.fmt(g.value) : 'Pending';
    const cum = g && g.cumulative != null ? U.fmt(g.cumulative) : 'Pending';
    return `This month: ${cur} · Cumulative since launch: ${cum}`;
  };
  // Where the goal comes from. The overall goal (2026-12-08) lists its parts: LATAM's, then each campaign's from Targets.
  A.goalSourceText = (g) => {
    const latam = g && g.goalSource === 'targets' ? 'Goal from Targets' : g && g.goalSource === 'default' ? 'Default 500K plan' : '';
    if (!latam || !g.campaignGoals || !g.campaignGoals.length) return latam;
    const fmt = A.ui.fmt;
    return `LATAM ${fmt(g.latamGoal)} ${g.goalSource === 'targets' ? 'from Targets' : 'from the 500K plan'} + ${g.campaignGoals.map((x) => `${x.name} ${fmt(x.value)}`).join(' + ')} from Targets`;
  };

  // Sign-ups vs the 500K goal for one Month: daily cumulative Accounts created (D.goalDaily, same
  // number as the goal card), required pace and the 100% goal line. Shared with Executive.
  // opts.head === false hides the summary line (the Overview hero already shows those numbers).
  A.goalPaceChart = (month = A.S.goalMonth, opts = {}) => {
    const U = A.ui, C = A.charts;
    const p = A.D.goalDaily(month);
    if (!(p.goal > 0)) return U.empty('No monthly goal saved', 'Set the 500K goal in Targets to chart sign-ups against it.', 'bullseye');
    let head = '';
    if (opts.head === false) head = '';
    else if (p.status !== 'loaded') {
      head = `<div class="gp-head"><span class="kpi-awaiting">Pending</span><span>${U.esc(p.reason || 'Coverage unavailable.')}</span></div>`;
    } else {
      const gap = Math.round(Math.abs(p.delta));
      head = `<div class="gp-head"><span><b>${U.fmt(p.value)}</b> sign-ups to date</span><span><b>${U.esc(C.sharePct(p.ratio))}</b> of ${U.fmt(p.goal)}${p.goalSource ? ` <small>(${U.esc(A.goalSourceText(p))})</small>` : ''}</span><span>Minimum to date <b>${U.fmt(Math.ceil(p.required))}</b></span>`
        + `<span class="gp-status gp-${p.ahead ? 'ahead' : 'behind'}">${U.icon(p.ahead ? 'arrow-trend-up' : 'arrow-trend-down')} ${p.ahead ? 'Ahead of pace' : 'Behind pace'} · ${p.ahead ? '+' : '−'}${U.fmt(gap)}</span>`
        + (p.prev ? `<span>vs previous month (${U.esc(U.win(p.prev.from, p.prev.to))}) ${A.goalPrevHtml(p)}</span>` : '') + '</div>';
    }
    const fit = !!opts.fit && p.status === 'loaded';
    // opts.focus = { from, to }: the dates typed in From/To. Those days stay solid and the rest of the month dims.
    const focus = opts.focus && p.dates.some((d) => d >= opts.focus.from && d <= opts.focus.to) ? opts.focus : null;
    // opts.compact (Overview): no right % axis or repeated line, and a short note.
    const chart = C.goalProgress({ dates: p.dates, values: p.values, goal: p.goal, pace: p.pace, goalLine: true, fit, focus, label: `Sign-ups vs goal · ${U.monthName(month)}`, unit: 'sign-ups', pctAxis: !opts.compact });
    const through = p.to ? `Through ${U.dshort(p.to)}. ` : '';
    const fitNote = fit ? ' Scaled to the actual: the required pace line leaves the top of the chart and the goal is off the scale.' : '';
    const focusNote = focus ? ` Solid bars are the dates typed at the top (${U.win(focus.from, focus.to)}); the other days of the month are dimmed.` : '';
    if (opts.compact) return `${head}${chart}<p class="card-note">${U.esc(through)}${fit ? 'The goal is far above the actual, so the chart is scaled to the actual; Full goal shows the goal and the required pace.' : 'Dashed line: required pace = goal × day ÷ days in month.'}${U.esc(focusNote)}</p>`;
    return `${head}${chart}<p class="card-note">${U.esc(through)}Bars: cumulative External accounts created this month (first account_created or $identify, internal always excluded). Dashed line: required pace = goal × day ÷ days in month. Days without data yet are empty.${U.esc(fitNote)}${U.esc(focusNote)}</p>`;
  };

  // The Overview window for the accounts of the selected period, always inside the selected Month (memory #141
  // population: External first account_created or $identify, all hosts, internal always excluded). Group by sets
  // it, ending at To when To is in the Month (same window as the 7-step funnel), else at the Month's last day.
  // Dates typed in From/To win: exactly From -> To, the same window and number as step 5 of the funnel.
  // What Group by picks, in words: the funnel window (windowText) and the "Selected period" cell. A.grainWindow
  // ends every window at the end date at the top; Monthly starts at the start date, Yearly at launch.
  const PERIOD_LABEL = { day: 'end date', week: 'last 7 days', biweek: 'last 14 days', month: 'all the dates', quarter: 'last 3 months', year: 'since launch' };
  const WINDOW_TEXT = { day: 'the end date at the top', week: 'the 7 days up to the end date at the top', biweek: 'the 14 days up to the end date at the top', month: 'all the dates at the top', quarter: 'the 3 months up to the end date at the top', year: 'every day from launch to the end date at the top' };
  function windowText(win) {
    const U = A.ui, span = U.win(win.from, win.to);
    if (win.mode === 'range') return `${span} covers the dates typed at the top.`;
    return `${span} covers ${WINDOW_TEXT[win.grain] || 'the dates at the top'}, because Group by is ${A.D.grainName()}.`;
  }
  function periodWindow(month) {
    const D = A.D, S = A.S;
    const ow = A.overviewWindow();
    const byRange = ow.mode === 'range';
    const mr = A.monthRange(month);
    const pTo = S.to >= mr.from && S.to <= mr.to ? S.to : mr.to;
    const pFrom = S.from >= mr.from && S.from <= pTo ? S.from : mr.from;
    return { byRange, pw: byRange ? ow : A.grainWindow(D.grain(), pFrom, pTo) };
  }

  // The Month at a glance in one strip (the same numbers as Executive: D.goalAccounts / D.goalDaily): accounts
  // created this month, the selected period (it leads when dates are typed in From/To), cumulative since launch,
  // the change versus the same days of the previous month, and the goal with its pace. The daily chart and the
  // monthly history sit in their own card further down, so the funnel shows on the first screen.
  function statusCard() {
    const U = A.ui, D = A.D, S = A.S, C = A.charts;
    const month = S.goalMonth, mName = U.monthName(month);
    const g = D.goalAccounts(month);
    const p = D.goalDaily(month);
    const loaded = g.status === 'loaded';
    const pending = '<span class="kpi-awaiting">Pending</span>';
    const num = (v) => `<b class="ov-stat-num">${U.fmt(v)}</b>`;
    const { byRange, pw } = periodWindow(month);
    const pOk = D.covered('posthog', 'account_coverage', pw.from, pw.to);
    const pVal = pOk ? D.sum('posthog', 'ph_accounts', (r) => r.dim === 'account_type' && r.dim_value !== 'Internal', pw.from, pw.to) : null;
    // By campaign (2026-12-08): each campaign's accounts in the same window, step 5 of its funnel (A.campaignFunnel).
    // LATAM = no Rocket, Lovable, Anything.com or Global launch campaign, no UTM included, so the campaigns add up to the total. It replaces the old
    // "of which LATAM" by country (the 11 plan markets), which read as a second, different LATAM number.
    const split = (from, to) => (A.campaignFunnel ? A.channels.CAMPAIGNS.filter((c) => c.start <= to).map((c) => { const st = A.campaignFunnel(c.key, from, to)[4]; return `${U.esc(c.name)} ${st && st.n != null ? U.fmt(st.n) : '–'}`; }).join(' · ') : '');
    // Goals follow the dates (2026-12-08) when they were typed in From/To or Group by spans several months (Quarterly,
    // Yearly): the goal of the selected period = each month's goal prorated by its days in the period (D.goalRange).
    const gw = byRange || pw.grain === 'year' || pw.grain === 'quarter';
    const rg = gw && D.goalRange ? D.goalRange(pw.from, pw.to) : null;
    const cumOk = loaded && g.cumulative != null;
    const paceOk = p.status === 'loaded' && p.goal > 0;
    // Cumulative accounts per day of the Month, drawn small beside the month total.
    const vals = p.status === 'loaded' ? (p.values || []).map((v) => (v == null ? null : Number(v) || 0)) : [];
    const top = Math.max(1, ...vals.filter((v) => v != null));
    const spark = vals.some((v) => v > 0)
      ? `<svg class="ov-spark" viewBox="0 0 ${vals.length * 4} 28" preserveAspectRatio="none" aria-hidden="true">${vals.map((v, j) => (v > 0 ? `<rect x="${j * 4 + 0.5}" y="${(28 - (v / top) * 28).toFixed(1)}" width="3" height="${((v / top) * 28).toFixed(1)}"/>` : '')).join('')}</svg>`
      : '';
    const cell = (cls, label, value, hint) => `<div class="ov-stat ${cls}"><span class="ov-stat-label">${label}</span><div class="ov-stat-value">${value}</div><small class="ov-stat-hint">${hint}</small></div>`;
    const monthCell = cell('ov-stat-month', `This month · ${U.esc(mName)}`,
      loaded ? `${num(g.value)}<span class="ov-stat-unit">accounts created</span>${spark}` : pending,
      loaded ? split(g.from, g.to) : U.esc(g.reason || 'Coverage unavailable.'));
    const periodCell = cell('ov-stat-period', byRange ? 'Selected dates · Accounts created' : `Selected period · ${U.esc(PERIOD_LABEL[pw.grain] || D.grainName())}`,
      pOk ? num(pVal) : pending,
      pOk ? `${split(pw.from, pw.to)} · ${U.esc(U.win(pw.from, pw.to))}${byRange ? ' · the dates typed at the top' : ''}` : `Account coverage unavailable for ${U.esc(U.win(pw.from, pw.to))}; not zero.`);
    const cumCell = cell('ov-stat-cum', 'Cumulative since launch',
      cumOk ? num(g.cumulative) : pending,
      cumOk ? `${split(g.cumulativeFrom, g.to)} · ${U.esc(U.win(g.cumulativeFrom, g.to))}` : 'Needs account coverage for every month since launch; not zero.');
    const prevCell = cell('ov-stat-prev', 'vs previous month', loaded ? A.goalPrevHtml(g) : '–', U.esc(A.goalPrevHint(g)));
    const paceTip = paceOk ? `Versus the minimum to date: ${U.fmt(Math.ceil(p.required))} (goal × day ÷ days in month)` : '';
    const pace = paceOk ? ` <span class="gp-status gp-${p.ahead ? 'ahead' : 'behind'}" title="${U.esc(paceTip)}">${U.icon(p.ahead ? 'arrow-trend-up' : 'arrow-trend-down')} ${p.ahead ? 'Ahead' : 'Behind'} · ${p.ahead ? '+' : '−'}${U.fmt(Math.round(Math.abs(p.delta)))}<span class="sr-only"> ${U.esc(paceTip)}</span></span>` : '';
    let goalCell;
    if (rg) {
      const rOk = pOk && rg.goal > 0, ahead = rOk && pVal >= rg.required;
      const rTip = rOk ? `Versus the minimum to date: ${U.fmt(Math.ceil(rg.required))} (each month's goal × its days to date ÷ its days)` : '';
      const rPace = rOk ? ` <span class="gp-status gp-${ahead ? 'ahead' : 'behind'}" title="${U.esc(rTip)}">${U.icon(ahead ? 'arrow-trend-up' : 'arrow-trend-down')} ${ahead ? 'Ahead' : 'Behind'} · ${ahead ? '+' : '−'}${U.fmt(Math.round(Math.abs(pVal - rg.required)))}<span class="sr-only"> ${U.esc(rTip)}</span></span>` : '';
      const byMonth = rg.months.filter((m) => m.goal > 0).map((m) => `${U.monthName(m.month).slice(0, 3)} ${U.fmt(Math.round(m.goal))}${m.days < m.of ? ` (${m.days} of ${m.of} days)` : ''}`).join(' + ');
      goalCell = cell('ov-stat-goal', `Goal · ${byRange ? 'selected dates' : U.esc(PERIOD_LABEL[pw.grain] || D.grainName())}`,
        rg.goal ? `<b class="ov-stat-num is-goal">${U.fmt(Math.round(rg.goal))}</b>${rPace}` : '–',
        !rg.goal ? 'No goal saved for these months.' : `${rOk ? `${U.esc(C.sharePct(pVal / rg.goal))} reached · ` : ''}${U.esc(U.win(pw.from, pw.to))} · monthly goals by day: ${U.esc(byMonth)}`);
    } else {
      goalCell = cell('ov-stat-goal', 'Monthly goal',
        g.goal ? `<b class="ov-stat-num is-goal">${U.fmt(g.goal)}</b>${loaded ? pace : ''}` : '–',
        !g.goal ? 'No monthly goal saved in Targets.' : `${loaded ? `${U.esc(C.sharePct(g.value / g.goal))} reached · ` : ''}${U.esc(A.goalSourceText(g))}`);
    }
    const def = 'Monthly · External accounts created, sign-ups once per person (first account_created or $identify, all hosts, all countries) · internal accounts always excluded · America/Bogota';
    const cells = gw ? [periodCell, monthCell, cumCell, prevCell, goalCell] : [monthCell, periodCell, cumCell, prevCell, goalCell];
    const head = `Overall goal · ${rg ? U.win(pw.from, pw.to) : mName}`;
    return `<section class="card ov-status" aria-label="${U.esc(head)}"><div class="ov-status-head"><span class="ov-status-title">${U.esc(head)}<span class="ov-status-def" title="${U.esc(def)}">${U.icon('circle-info')}<span class="sr-only">${U.esc(def)}</span></span></span>`
      + `<button class="btn btn-secondary btn-sm" type="button" data-go="targets">${U.icon('bullseye')} View targets</button></div><div class="ov-status-row${gw ? ' is-range' : ''}">${cells.join('')}</div></section>`;
  }

  // Sign-ups vs the goal day by day for the global Month (D.goalDaily) and the collapsible monthly history.
  function trendCard() {
    const U = A.ui, D = A.D, S = A.S;
    const month = S.goalMonth, mName = U.monthName(month);
    const p = D.goalDaily(month);
    const { byRange, pw } = periodWindow(month);
    const paceOk = p.status === 'loaded' && p.goal > 0;
    // Far below the goal (under 20% of the minimum to date) the full-goal scale flattens the bars, so the
    // chart opens scaled to the actual; the toggle shows the full goal.
    const canFit = paceOk && p.required > 0 && p.value < p.required * 0.2;
    const fit = canFit && !S.ovPaceFull;
    const scaleToggle = canFit ? `<div class="seg" role="group" aria-label="Chart scale"><button type="button" class="btn btn-ghost btn-sm" data-ov-scale="fit" aria-pressed="${fit}">Fit to actual</button><button type="button" class="btn btn-ghost btn-sm" data-ov-scale="full" aria-pressed="${!fit}">Full goal</button></div>` : '';
    const rows = A.months().map((m) => ({ ...m, g: D.goalAccounts(m.id) }));
    const bar = (r) => {
      if (r.g.status !== 'loaded' || !r.g.goal) return '<span class="text-muted">–</span>';
      const ratio = r.g.value / r.g.goal, width = Math.min(100, Math.max(0, ratio * 100));
      return `<div class="goal-bar" role="progressbar" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${Math.round(width)}" aria-label="${U.esc(r.label)} percent of goal"><i style="width:${width.toFixed(1)}%"></i></div><small>${U.pct(ratio, 1)}</small>`;
    };
    const history = U.table([
      { t: 'Month', f: (r) => (r.id === month ? `<b>${U.esc(r.label)}</b>` : U.esc(r.label)) },
      { t: 'Accounts created', num: 1, f: (r) => (r.g.status === 'loaded' ? U.fmt(r.g.value) : '<span class="text-muted">Pending</span>') },
      { t: 'Cumulative', num: 1, f: (r) => (r.g.cumulative != null ? U.fmt(r.g.cumulative) : '<span class="text-muted">Pending</span>') },
      { t: '% of goal', f: bar },
    ], rows);
    const historyPanel = `<details class="goal-panel ov-history" id="ov-history"${S.ovHistoryOpen ? ' open' : ''}><summary><span><b>Monthly history</b><small>% of the monthly goal and accounts created per month since launch · click a bar to switch the Month</small></span><span class="goal-summary">Details ${U.icon('chevron-down')}</span></summary><div class="goal-body"><h4 class="cf-sub">% of the monthly goal by month</h4>${A.goalMonthChart(month)}<h4 class="cf-sub">Accounts created by month</h4>${history}</div></details>`;
    return U.card({
      cls: 'ov-trend-card', title: `Sign-ups vs goal · ${mName}`,
      sub: 'Cumulative External accounts created each day of the Month · internal accounts always excluded · America/Bogota',
      right: scaleToggle,
      body: A.goalPaceChart(month, { head: false, fit, compact: true, focus: byRange ? { from: pw.from, to: pw.to } : null }) + historyPanel,
    });
  }

  // ---------- 7-step funnel (From/To window, optional country)
  function metricsList() {
    const D = A.D;
    return typeof D.M === 'function' ? D.M() : ((A.S.data && A.S.data.metrics) || []);
  }
  function countryOptions() {
    const plan = (A.S.data && A.S.data.goalPlan && A.S.data.goalPlan.countries) || {};
    const seen = new Set(Object.keys(plan));
    for (const r of metricsList()) {
      if (r.dim === 'country' && r.dim_value && (r.metric === 'ph_accounts_geo' || r.metric === 'ga_exec_geo_sessions')) seen.add(r.dim_value);
    }
    return [...seen].sort((a, b) => a.localeCompare(b));
  }
  // Targets for the % that should continue from the step above, shared with Acquisition (public/js/charts.js).
  // Logins have none: they are a reference, not part of the step %.
  const STEP_TARGETS = A.charts.STEP_TARGETS;
  const applyTargets = (steps) => {
    for (const st of steps) {
      const t = STEP_TARGETS[st.name];
      if (t && !st.separate) Object.assign(st, { target: t.pct, targetMax: t.max, targetAtLeast: !!t.atLeast, targetBasis: t.basis });
    }
    return steps;
  };
  // Step 3 (Landing sessions): bars restart here, because impressions are ~100x larger than every on-site step and one
  // scale would flatten steps 4 to 7. Step 2 is part of it, so it shows the split by origin instead of a % or a target
  // (separate); Started sign-up still compares with it. visits = step 2, utmTotal = every landing session in the
  // same UTM rows, utm = those rows (tests out), whose non-campaign part opens under the step.
  function onSiteFlags(visits, utmTotal, utm) {
    const fromCampaigns = utmTotal ? Math.round((visits / utmTotal) * 100) : null;
    const origin = fromCampaigns == null ? 'Every source: campaigns, organic, direct and email' : `${fromCampaigns}% from campaigns · ${100 - fromCampaigns}% organic and other sources`;
    return { group: 'On the site · bars restart at landing sessions', rescale: true, separate: true, bridge: origin, organic: utm ? utm.filter((r) => !CAMPAIGNS.some((c) => c.match(r))) : null, over: 'landing sessions come from every source (organic, direct, emails), not only from campaigns' };
  }
  // Step 6 (Logins) is a reference drawn in place, never part of a step % or the weakest step.
  const LOGINS_ASIDE = { aside: true, em: 'people', bridge: 'Unique people who signed in, including accounts created earlier · not part of the step %' };
  // scope (2026-12-08, Growth Dashboard): 'all' = every campaign together (LATAM, Rocket, Lovable, Anything.com and Global launch), Overview's
  // default; 'latam' = LATAM alone, without the campaigns that have their own tabs (public/js/channels.js
  // isOtherCampaign: their landings in steps 2 and 3, their people in steps 4 to 7, their ads in step 1).
  function funnelSteps(from, to, country, scope = 'all') {
    const D = A.D, all = !country || country === 'all', latamOnly = scope === 'latam';
    // The ad rows of the campaigns (google_ads_rocket, meta_lovable…, lib/latamScope.js), added to step 1 for every campaign.
    const campSources = latamOnly ? [] : A.channels.CAMPAIGNS.filter((c) => c.utm).flatMap((c) => Object.values(c.sources || {}));
    const inCountry = (r) => r.dim === 'country' && r.dim_value === country;
    const split = (name, src) => ({ name, src, n: null, note: NOT_SPLIT });
    const add = (parts) => parts.reduce((s, v) => s + (Number(v) || 0), 0);
    const steps = [];
    // 1. Impressions: Meta Ads + Google Ads + LinkedIn Ads + the organic LinkedIn company page.
    // LinkedIn page statistics have no country, so a country view counts the ads only.
    const impMetric = all ? 'ad_impressions' : 'ad_impressions_geo';
    // A platform counts only when it has at least one reported day inside the window. When none has,
    // the step is Pending (daily sync limit reached), never 0: the current day is not reported yet.
    const reported = (src, metric, f) => D.M().some((r) => r.source === src && r.metric === metric && r.date >= from && r.date <= to && (!f || f(r)));
    const pendingNote = () => 'Pending · daily sync limit reached';
    // LinkedIn Ads (sponsored and boosted posts), source linkedin_ads: the Advertising API sync or the CSV import.
    const impNets = ['meta', 'google_ads', 'linkedin_ads', 'reddit_ads', 'tiktok_ads', ...(all ? campSources : [])].filter((k) => D.has(k, impMetric));
    const liOn = all && D.has('linkedin', 'post_impressions');
    const liImp = liOn ? D.sum('linkedin', 'post_impressions', null, from, to) : null;
    const redditImp = impNets.some((k) => /^reddit_ads/.test(k)), tiktokImp = impNets.some((k) => /^tiktok_ads/.test(k));
    const impSrc = all ? `Meta Ads · Google Ads · ${impNets.includes('linkedin_ads') ? 'LinkedIn Ads · ' : ''}${redditImp ? 'Reddit Ads · ' : ''}${tiktokImp ? 'TikTok Ads · ' : ''}LinkedIn page` : `Meta Ads · Google Ads${redditImp ? ' · Reddit Ads' : ''}${tiktokImp ? ' · TikTok Ads' : ''}`;
    const impReported = impNets.some((k) => reported(k, impMetric, all ? null : inCountry)) || (liOn && reported('linkedin', 'post_impressions'));
    if ((impNets.length || liOn) && impReported) steps.push({ name: 'Impressions', src: impSrc, n: add([...impNets.map((k) => D.sum(k, impMetric, all ? null : inCountry, from, to)), liImp]) });
    else if (impNets.length || liOn) steps.push({ name: 'Impressions', src: impSrc, n: null, note: pendingNote([...impNets.map((k) => [k, impMetric]), ...(liOn ? [['linkedin', 'post_impressions']] : [])]) });
    else steps.push(all ? { name: 'Impressions', src: impSrc, n: null, note: 'No ad platform has reported' } : split('Impressions', impSrc));
    steps[0].group = all ? 'Ads and LinkedIn page' : 'Ads';
    // With the Advertising API synced (ads_coverage), a day without rows is a day without delivery, not a missing load.
    steps[0].liAdsMissing = all && !reported('linkedin_ads', 'ad_impressions') && !D.covered('linkedin_ads', 'ads_coverage', from, to);
    // 2. Clicks to the landing (decided 2026-11-25): GA4 go.think4ever.com sessions whose UTM belongs to a campaign
    // network, test UTMs left out. Platform clicks stay in the channel table only: Meta reports about 5 outbound
    // clicks per session. Never split by country.
    const visitsSrc = `GA4 · go.think4ever.com sessions with the UTM of Meta Ads · Google Ads · LinkedIn · Reddit · TikTok${all ? (latamOnly ? ' · without the campaign landings' : ' · every campaign landing') : ''}`;
    const utmAll = all ? landingUtmRows(from, to, scope) : null;
    const utm = utmAll ? utmAll.filter((r) => !A.channels.isTest(r)) : null;
    const byChannel = utm ? CAMPAIGNS.map((c) => ({ label: c.label, n: add(utm.filter(c.match).map((r) => r.sessions)) })) : null;
    const visits = byChannel ? add(byChannel.map((c) => c.n)) : null;
    const utmTotal = utm ? add(utm.map((r) => r.sessions)) : 0;
    const testSessions = utmAll ? add(utmAll.map((r) => r.sessions)) - utmTotal : 0;
    // Visits with the UTM of a channel that reported no impressions in these dates come from links of past ads or
    // posts, so step 1 does not hold them: the step % uses only the visits of these dates (pctN), and the share
    // from past ads is shown beside it.
    const orphans = utm ? channelRows(from, to, scope).filter((c) => c.noImpressions) : [];
    // Networks with no impression source loaded at all (Reddit before its connector) are kept apart the same way.
    const impLoaded = (base) => [base, ...campSources.filter((k) => k.startsWith(`${base}_`))].some((k) => D.has(k, 'ad_impressions'));
    const uncounted = byChannel ? byChannel.filter((c, i) => CAMPAIGNS[i].impBase && !impLoaded(CAMPAIGNS[i].impBase) && c.n > 0) : [];
    const pastVisits = add(orphans.map((c) => c.sessions)) + add(uncounted.map((c) => c.n));
    const pastLabel = uncounted.length ? (orphans.length ? 'from earlier ads or networks with no impression count' : 'with no impression count') : undefined;
    const past = visits > 0 && pastVisits > 0 ? { visits: pastVisits, current: visits - pastVisits, share: pastVisits / visits, channels: [...orphans.map((c) => c.name), ...uncounted.map((c) => c.label)], unit: 'visits', base: 'impressions',
      ...(pastLabel ? { label: pastLabel, pastName: `${orphans.length ? 'Earlier ads or no impression count' : 'No impression count'} · ${[...orphans.map((c) => c.name), ...uncounted.map((c) => c.label)].join(', ')}` } : {}) } : null;
    if (!all) steps.push(split('Clicks to the landing', visitsSrc));
    else steps.push({ name: 'Clicks to the landing', src: visitsSrc, n: visits, byChannel, past, pctN: past ? past.current : undefined, note: 'GA4 landing UTM report does not cover these dates; not zero' });
    // 3. Landing sessions (GA4, go.think4ever.com only), test visits left out when the UTM report covers the window.
    // Bars restart here: impressions are ~100x larger than every on-site step, so one scale would
    // flatten steps 4 to 7.
    // Step 2 is part of Landing sessions, so step 3 shows the split by origin instead of a % or a target
    // (separate); Started sign-up still compares with it. The split comes from the same UTM rows as step 2.
    const onSite = onSiteFlags(visits, utmTotal, utm);
    // The Rocket.new landing (/rocket, /rocket/es, tests included) has its own funnel in the Rocket tab, so it is taken
    // out of the go-host sessions here (decided 2026-12-03). GA4 does not split it by country: a country view keeps it.
    // Since 2026-12-08 only the LATAM scope takes them out: every campaign landing (/rocket, /lovable, /ready, /anything) has its tab.
    const rocketRows = all && latamOnly ? D.otherLandingRows(from, to) : null;
    const rocketSessions = rocketRows ? add(rocketRows.map((r) => r.sessions)) : 0;
    const landingSrc = `GA4 · go.think4ever.com${all && latamOnly ? ' without the campaign landings (/rocket, /lovable, /ready, /anything, and the /start pages outside LATAM unless a LATAM campaign brought the visit)' : ''}`;
    // All countries with the go-host UTM report: step 3 counts the same rows as step 2 and the origin list under it (the
    // Rocket landing taken out row by row, tests out), so the list adds up to the step. Decided 2026-12-07: the country
    // report minus the Rocket count of another GA4 report left 13 of the Dec 1–7 sessions unexplained (102 shown, 115
    // listed). A country view, or dates the UTM report does not cover, keep the country report.
    steps.push(utm
      ? { name: 'Landing sessions', src: landingSrc, n: utmTotal, rocketSessions, ...onSite }
      : D.has('ga4', 'ga_exec_geo_sessions')
        ? { name: 'Landing sessions', src: landingSrc, n: Math.max(0, D.sum('ga4', 'ga_exec_geo_sessions', all ? null : inCountry, from, to) - testSessions - rocketSessions), rocketSessions, ...onSite }
        : { name: 'Landing sessions', src: landingSrc, n: null, note: 'GA4 go-host sessions not synced', ...onSite });
    // 4. Started sign-up (PostHog, like Accounts created): people whose first registration_started, account_created or
    // $identify falls in the window, internal excluded. registration_started fires only on the portal's sign-up page;
    // the landing signs people up on its own page (Google button or email code) with no start event in PostHog, so for
    // them starting and creating the account are one moment and this step stays close to step 5 by design. The landing
    // starts measured in GA4 (landingStarts) are a reference for the note under the funnel, never part of the step %.
    const notInternal = (r) => r.dim === 'account_type' && r.dim_value !== 'Internal';
    // Rocket.new people (first-touch campaign starting from-rocket) have their own funnel in the Rocket tab, so steps 4
    // to 7 leave them out (decided 2026-12-03). They are taken from the same PostHog people or events split by first-touch
    // UTM (lib/connectors.js *_utm), so the subtraction is exact. out = null when that split is not synced: the step then
    // keeps them and its source says so. A country view cannot split them (the country rows carry no UTM).
    // Since 2026-12-08 only the LATAM scope leaves them out, Rocket, Lovable, Anything.com and Global launch alike (isOtherCampaign); every campaign
    // together keeps everyone.
    const rocketOut = (metric, coverage) => (all && latamOnly && D.covered('posthog', coverage, from, to)
      ? D.sum('posthog', metric, (r) => { const [source, medium, campaign] = String(r.dim_value || '').split('|'); return r.dim === 'utm' && A.channels.isOtherCampaign(campaign) && !A.channels.isTest({ source, medium, campaign }); }, from, to)
      : null);
    const minusRocket = (n, out) => (n == null ? null : out == null ? n : Math.max(0, n - out));
    const rocketSrc = (src, out) => (latamOnly ? `${src} · ${out == null ? 'campaigns not split yet' : 'without Rocket, Lovable, Anything.com and Global launch'}` : `${src} · every campaign`);
    const startsReady = D.covered('posthog', 'signup_start_coverage', from, to);
    if (!all) steps.push(split('Started sign-up', 'PostHog · registration started or account created'));
    else {
      const out = startsReady ? rocketOut('ph_signup_starts_utm', 'signup_start_utm_coverage') : null;
      const n = startsReady ? minusRocket(D.sum('posthog', 'ph_signup_starts', notInternal, from, to), out) : null;
      // withReg has no split by UTM: capped at the step so it never reads more than the people it describes.
      steps.push({ name: 'Started sign-up', src: rocketSrc('PostHog · registration started or account created · External', out), n, rocketOut: out,
        withReg: startsReady ? Math.min(n, D.sum('posthog', 'ph_signup_starts_reg', notInternal, from, to)) : null, landingStarts: landingStarts(from, to, scope), note: 'Sign-up coverage unavailable; not zero' });
    }
    // 5. Accounts created (memory #134: External first account_created or $identify, all hosts, internal excluded).
    // The overall goal at the top still counts every account (D.goalAccounts); only this funnel leaves Rocket out.
    const covered = D.covered('posthog', 'account_coverage', from, to);
    const accountsOut = covered ? rocketOut('ph_accounts_utm', 'account_utm_coverage') : null;
    const accounts = !covered ? null : all
      ? minusRocket(D.sum('posthog', 'ph_accounts', (r) => r.dim === 'account_type' && r.dim_value !== 'Internal', from, to), accountsOut)
      : D.sum('posthog', 'ph_accounts_geo', inCountry, from, to);
    const accountsSrc = 'PostHog · first account_created or $identify · External';
    steps.push({ name: 'Accounts created', src: all ? rocketSrc(accountsSrc, accountsOut) : accountsSrc, n: accounts, rocketOut: all ? accountsOut : null, note: 'Account coverage unavailable; not zero',
      why: 'some started before these dates', over: 'an account created in these dates can have started signing up before them' });
    // 6. Logins: unique people (portal accounts) with a signed_in in the window, internal excluded, from the PostHog
    // product usage rows. Shown in place but `aside`: they include accounts created earlier, so they are not part of
    // step 5 and never enter a step % or the weakest step. Projects compare with accounts.
    const loginsAside = LOGINS_ASIDE;
    if (!all) steps.push({ ...split('Logins', 'PostHog · signed_in · unique people'), ...loginsAside });
    else {
      const everyone = uniqueLogins(from, to), latam = latamOnly ? uniqueLogins(from, to, true) : everyone;
      const out = latamOnly && latam && latam.split ? everyone.n - latam.n : null;
      steps.push({ name: 'Logins', src: rocketSrc('PostHog · signed_in · unique people, internal excluded', out), n: latam ? latam.n : null, rocketOut: out, note: 'Product usage not synced yet', ...loginsAside });
    }
    // 7. Projects created: unique projects (one portal user + project_id) of non-Internal people, tests out, from the
    // PostHog projects by first-touch UTM (lib/connectors.js ph_projects_utm), so this step counts the same people as
    // steps 4 to 6 and the Rocket tab reads the same rows. Until 2026-12-04 it summed every project_created event: the
    // team's projects (16 of 26 on Dec 1 to 3) and projects sent twice were in. A coverage without unit 'project' is the
    // old event count, so the step waits for the next sync instead of showing it.
    if (!all) steps.push(split('Projects created', 'PostHog · project_created'));
    else {
      const projCov = D.covered('posthog', 'projects_utm_coverage', from, to), projOk = !!projCov && projCov.unit === 'project';
      const out = projOk ? rocketOut('ph_projects_utm', 'projects_utm_coverage') : null;
      const everyoneProj = projOk ? D.sum('posthog', 'ph_projects_utm', (r) => { const [source, medium, campaign] = String(r.dim_value || '').split('|'); return r.dim === 'utm' && !A.channels.isTest({ source, medium, campaign }); }, from, to) : null;
      steps.push({ name: 'Projects created', src: rocketSrc('PostHog · project_created · unique projects, internal excluded', out), n: minusRocket(everyoneProj, out), rocketOut: out, note: 'PostHog projects not synced yet',
        why: 'older accounts build too, some several', over: 'counts every project created in these dates, also by accounts created earlier, and an account can create several' });
    }
    return applyTargets(steps);
  }
  // People who started signing up on the landing (GA4 go.think4ever.com: Google button or email form, connectors.js
  // LANDING_SIGNUP_START_EVENTS), people per day, test UTMs left out. Counted from the first day with a start (since),
  // so `from` says where the count begins. null when the GA4 report is not synced or starts after the window.
  function landingStarts(from, to, scope = 'all') {
    const D = A.D, cov = D.covered('ga4', 'landing_signup_start', from, to);
    if (!cov || !cov.since || cov.since > to) return null;
    const start = from < cov.since ? cov.since : from;
    const utmOf = (r) => { const [source, medium, campaign] = String(r.dim_value || '').split('|'); return { source, medium, campaign }; };
    // LATAM alone leaves out the starts of the campaigns with their own tabs (from-rocket, from-lovable).
    return { n: D.sum('ga4', 'ga_signup_start_users', (r) => { const u = utmOf(r); return !A.channels.isTest(u) && !(scope === 'latam' && A.channels.isOtherCampaign(u.campaign)); }, start, to), from: start };
  }
  // Unique portal accounts with at least one signed_in day in the window (product usage rows, America/Bogota days).
  // skipRocket leaves out people whose first-touch campaign starts with from-rocket. split = the rows carry that
  // campaign (head.first_touch_campaign, lib/connectors.js); without it nobody can be left out. null when not synced.
  function uniqueLogins(from, to, skipRocket = false) {
    const snaps = (A.S.data && A.S.data.snapshots) || [];
    const head = snaps.filter((x) => x.source === 'posthog' && x.key === 'product_usage' && x.rows && x.rows[0] && x.rows[0].available === true)
      .sort((a, b) => String(b.pulled_at || b._at || '').localeCompare(String(a.pulled_at || a._at || '')))[0];
    if (!head || head.from > from) return null;
    const split = head.rows[0].first_touch_campaign === true;
    const rows = snaps.filter((x) => x.source === 'posthog' && /^product_usage_\d+$/.test(String(x.key || '')) && x.from === head.from && x.to === head.to).flatMap((x) => x.rows || []);
    const n = rows.filter((r) => !r.internal && !(skipRocket && split && A.channels.isOtherCampaign(r.campaign))
      && (r.signin_days || []).some((d) => d >= from && d <= to)).length;
    return { split, n };
  }
  const pageCountry = () => (countryOptions().includes(A.S.overviewCountry) ? A.S.overviewCountry : 'all');
  // Everything the funnel card shows, as data: the assistant reads this, so its findings quote the same
  // window, country, steps, % versus the previous step and tables as the page.
  A.overviewFunnel = () => {
    const U = A.ui, C = A.charts, w = A.overviewWindow(), scope = pageScope(), country = ownScope(scope) ? pageCountry() : 'all';
    const steps = scopeSteps(w.from, w.to, country, scope);
    const weak = C.weakest(steps);
    const prevOf = (i) => (i > 0 && !steps[i].aside ? C.prevStep(steps, i) : -1);
    const all = country === 'all';
    const byChannel = all ? channelSplit(w.from, w.to) : null;
    // The same number of days just before the window, so the assistant can say what moved.
    const days = U.diffDays(w.from, w.to) + 1;
    const prevTo = U.addDays(w.from, -1), prevFrom = U.addDays(w.from, -days);
    const prevSteps = prevTo >= A.LAUNCH ? scopeSteps(prevFrom < A.LAUNCH ? A.LAUNCH : prevFrom, prevTo, country, scope) : [];
    const D = A.D;
    // Spend of the campaigns the funnel reads (2026-12-09): every campaign's rows for All campaigns (meta + meta_rocket +
    // meta_lovable…), the platform's own rows for LATAM, the campaign's rows for one campaign. It read LATAM's rows only, so the
    // assistant saw $28.79 against $421.97 for Dec 3 – Dec 9.
    const spendKeys = (base) => (scope === 'latam' ? [base] : scope === 'all' ? [base, ...A.channels.CAMPAIGNS.map((c) => (c.sources || {})[base]).filter(Boolean)]
      : [((A.channels.campaign(scope) || {}).sources || {})[base]].filter(Boolean));
    const spendOf = (base, a, b) => { const ks = spendKeys(base).filter((k) => D.has(k, 'ad_spend')); return ks.length ? ks.reduce((t, k) => t + D.sum(k, 'ad_spend', null, a, b), 0) : null; };
    return {
      previous_window: prevSteps.length ? { window: U.win(prevFrom < A.LAUNCH ? A.LAUNCH : prevFrom, prevTo), steps: prevSteps.map((x) => ({ step: x.name, value: x.n == null ? null : Number(x.n) })) } : null,
      spend: all ? [['Meta Ads', 'meta'], ['Google Ads', 'google_ads'], ['LinkedIn Ads', 'linkedin_ads'], ['Reddit Ads', 'reddit_ads'], ['TikTok Ads', 'tiktok_ads']].map(([name, k]) => ({ platform: name, spend: spendOf(k, w.from, w.to), previous_spend: prevSteps.length ? spendOf(k, prevFrom, prevTo) : null })).filter((x) => x.spend != null) : [],
      from: w.from, to: w.to, window: U.win(w.from, w.to),
      set_by: w.mode === 'range' ? 'From/To' : `Group by ${A.D.grainName()}`,
      country: all ? 'All countries' : country,
      campaign: scopeName(scope),
      steps: steps.map((s, i) => {
        const p = prevOf(i), base = p >= 0 ? steps[p] : null;
        return {
          step: s.name, source: s.src, value: s.n == null ? null : Number(s.n), counts: s.aside ? (s.em === 'people' ? 'people' : 'events') : undefined, note: s.n == null ? s.note : undefined,
          with_registration_started: s.withReg != null ? s.withReg : undefined,
          landing_sign_up_starts_ga4: s.landingStarts ? s.landingStarts.n : undefined,
          pct_of_previous: base && base.n > 0 && s.n != null ? (s.pctN != null ? s.pctN : s.n) / base.n : null, previous_step: base ? base.name : undefined,
          visits_of_these_dates: s.past ? s.past.current : undefined,
          visits_from_past_ads: s.past ? s.past.visits : undefined,
          share_from_past_ads: s.past ? s.past.share : undefined,
          above_previous_because: base && base.n != null && s.n != null && s.n > base.n ? s.over : undefined,
          target_pct_of_previous: s.target != null ? s.target : undefined,
          target_max_pct_of_previous: s.targetMax != null ? s.targetMax : undefined,
          target_basis: s.targetBasis || undefined,
        };
      }),
      weakest_step: weak > 0 ? { from: steps[C.prevStep(steps, weak)].name, to: steps[weak].name, continue: steps[weak].n / steps[C.prevStep(steps, weak)].n } : null,
      channels: all && ownScope(scope) ? channelRows(w.from, w.to, scope).map((r) => ({ channel: r.name, impressions: r.impressions, clicks: r.clicks, clicks_kind: r.kind, impressions_to_clicks: r.ctr, organic: !!r.organic, sessions_from_its_utm: r.sessions,
        visits_without_impressions: r.noImpressions || undefined, utm_content: r.noImpressions ? r.pieces.map(([content, sessions]) => ({ content, sessions })) : undefined })) : [],
      forms: all ? formRows(w.from, w.to).map(([form, n]) => ({ form, submissions: n })) : [],
      by_channel: byChannel ? byChannel.rows.map((r) => ({ channel: r.label, group: r.group, platform: r.platform, builders: r.builders, accounts: r.accounts, forms: r.forms })) : null,
      click_split: (() => {
        const cs = all ? clickSplitData(w.from, w.to) : null;
        if (!cs) return null;
        const pick = (r) => ({ network: r.name || (r.networks || []).join(' + '), all_clicks: r.all_clicks == null ? null : r.all_clicks, do_not_open_page: r.no_page == null ? null : r.no_page, open_page: r.open_page, landing_sessions: r.sessions, lost_after_click: r.lost_after_click, click_to_session: r.click_to_session });
        return {
          step2: cs.step2,
          networks: cs.networks.filter((r) => r.status === 'loaded').map((r) => ({ ...pick(r), devices: (r.devices || []).map((d) => ({ device: d.device, open_page: d.open_page, landing_sessions: d.sessions, lost_after_click: d.lost_after_click, click_to_session: d.click_to_session })) })),
          sessions_without_ad_data: cs.networks.filter((r) => r.sessions_without_ad_data).map((r) => ({ network: r.name, landing_sessions: r.sessions_without_ad_data })),
          paired_total: cs.total ? pick(cs.total) : null,
        };
      })(),
    };
  };
  // Step 1 → 2 per channel, from the same metrics and window as the funnel: the rows add up to steps 1 and 2.
  // LinkedIn Ads (Advertising API or CSV) and the organic company page, whose clicks are every click on a post.
  // sessions: GA4 go.think4ever.com sessions in the window whose UTM belongs to that channel (the same visits as
  // step 2), null when the go-host UTM report does not cover the window.
  // noImpressions: visits but no impression reported in the window, so they came through links of ads or posts
  // that ran before; pieces names the utm_content behind them.
  // scope 'all' (2026-12-08) adds each campaign's ad rows to its platform (meta + meta_rocket + meta_lovable…), so the
  // rows still add up to steps 1 and 2 of every campaign together; 'latam' reads LATAM's own rows only.
  function channelRows(from, to, scope = 'all') {
    const D = A.D, utm = landingUtmRows(from, to, scope);
    const withCampaigns = (base) => [base, ...(scope === 'latam' ? [] : A.channels.CAMPAIGNS.filter((x) => x.utm).map((x) => (x.sources || {})[base]).filter(Boolean))];
    const sumOf = (base, metric) => withCampaigns(base).reduce((s, k) => s + D.sum(k, metric, null, from, to), 0);
    const low = (v) => String(v == null ? '' : v).trim().toLowerCase();
    // The Advertising API sends clicks on the landing apart from every click; the CSV sends only landing clicks.
    const liClicks = D.has('linkedin_ads', 'ad_landing_clicks') ? 'ad_landing_clicks' : 'ad_clicks';
    return [
      { name: 'Meta Ads', imp: ['meta', 'ad_impressions'], clk: ['meta', 'ad_outbound_clicks'], kind: 'outbound clicks', fromUtm: (r) => A.channels.isMetaPaid(r) },
      { name: 'Google Ads', imp: ['google_ads', 'ad_impressions'], clk: ['google_ads', 'ad_clicks'], kind: 'clicks', fromUtm: (r) => low(r.source) === 'google' && low(r.medium) === 'cpc' },
      { name: 'LinkedIn Ads', imp: ['linkedin_ads', 'ad_impressions'], clk: ['linkedin_ads', liClicks], kind: 'landing page clicks', fromUtm: (r) => low(r.source) === 'linkedin' && /^(paid|cpc|ppc)/.test(low(r.medium)) },
      { name: 'Reddit Ads', imp: ['reddit_ads', 'ad_impressions'], clk: ['reddit_ads', 'ad_clicks'], kind: 'clicks', fromUtm: (r) => /reddit/.test(low(r.source)) && A.paid.paidMedium(r.medium) },
      { name: 'TikTok Ads', imp: ['tiktok_ads', 'ad_impressions'], clk: ['tiktok_ads', 'ad_clicks'], kind: 'clicks', fromUtm: (r) => /tiktok/.test(low(r.source)) && A.paid.paidMedium(r.medium) },
      { name: 'LinkedIn · organic page', imp: ['linkedin', 'post_impressions'], clk: ['linkedin', 'post_clicks'], kind: 'content clicks', organic: true, fromUtm: (r) => low(r.source) === 'linkedin' && (!D.has('linkedin_ads', 'ad_impressions') || !/^(paid|cpc|ppc)/.test(low(r.medium))) },
    // A platform shows when it or one of its campaigns has the metric (Reddit Ads runs only Rocket so far).
    ].filter((c) => withCampaigns(c.imp[0]).some((k) => D.has(k, c.imp[1]))).map(({ fromUtm, ...c }) => {
      const imp = sumOf(c.imp[0], c.imp[1]);
      const clicks = withCampaigns(c.clk[0]).some((k) => D.has(k, c.clk[1])) ? sumOf(c.clk[0], c.clk[1]) : null;
      const mine = utm ? utm.filter(fromUtm) : null;
      const sessions = mine ? mine.reduce((t, r) => t + (Number(r.sessions) || 0), 0) : null;
      const byPiece = {};
      for (const r of mine || []) {
        const k = String(r.content == null ? '' : r.content).trim();
        if (k && low(k) !== '(not set)') byPiece[k] = (byPiece[k] || 0) + (Number(r.sessions) || 0);
      }
      const pieces = Object.entries(byPiece).sort((a, b) => b[1] - a[1]).slice(0, 3);
      return { ...c, impressions: imp, clicks, ctr: clicks != null && imp ? clicks / imp : null, sessions, pieces, noImpressions: !(imp > 0) && sessions > 0 };
    });
  }
  // GA4 go.think4ever.com sessions by UTM source / medium / campaign (executive_landing_utm, parts _1.._N), or null
  // when that report is missing or does not cover the whole window.
  function landingUtmRows(from, to, scope = 'all') {
    const D = A.D;
    if (!D.covered('ga4', 'executive_landing_utm', from, to)) return null;
    const head = D.snapIn('ga4', 'executive_landing_utm', from, to);
    return ((A.S.data && A.S.data.snapshots) || [])
      .filter((x) => x.source === 'ga4' && /^executive_landing_utm_\d+$/.test(String(x.key || '')) && x.from === head.from && x.to === head.to)
      .flatMap((x) => x.rows || []).filter((r) => r.date >= from && r.date <= to)
      .reduce(scope === 'latam' ? withoutRocket(from, to) : (out, r) => { out.push(r); return out; }, []);
  }
  // The LATAM landing without the Rocket.new landing (decided 2026-12-03). The go-host report has no entry page, so the
  // sessions that entered on /rocket or /rocket/es (D.rocketLandingRows, from the UTM report that has the page) are
  // taken out of the rows with the same day and UTM. A reducer: rows.reduce(withoutRocket(from, to), []).
  function withoutRocket(from, to) {
    const key = (r) => [r.date, r.source, r.medium, r.campaign, r.content].map((v) => String(v == null || v === '' ? '(not set)' : v)).join('\u0001');
    const left = new Map();
    for (const r of A.D.otherLandingRows(from, to) || []) left.set(key(r), (left.get(key(r)) || 0) + (Number(r.sessions) || 0));
    return (out, r) => {
      const k = key(r), n = Number(r.sessions) || 0, take = Math.min(n, left.get(k) || 0);
      if (take) left.set(k, left.get(k) - take);
      if (n - take > 0) out.push(take ? { ...r, sessions: n - take } : r);
      return out;
    };
  }
  function channelCtr(from, to, scope = 'all') {
    const U = A.ui, rows = channelRows(from, to, scope);
    if (!rows.length) return '';
    const paid = rows.filter((r) => !r.organic);
    const best = Math.max(0, ...paid.map((r) => r.ctr || 0));
    const orphan = (r) => (r.noImpressions
      ? `<br><small class="ov-no-imp">No impressions in these dates · visits from links of earlier ${r.organic ? 'posts' : 'ads'}${r.pieces.length ? `: ${U.esc(r.pieces.map(([k, n]) => `${k} ${U.fmt(n)}`).join(' · '))}` : ''}</small>`
      : '');
    const table = U.table([
      { t: 'Channel', f: (r) => `${U.esc(r.name)}${r.organic ? '<br><small class="text-muted">Organic posts · every click on a post, not only clicks to the landing</small>' : ''}${orphan(r)}` },
      { t: 'Impressions', num: 1, f: (r) => U.fmt(r.impressions) },
      { t: 'Platform clicks', num: 1, f: (r) => (r.clicks == null ? '<span class="text-muted">Pending</span>' : `${U.fmt(r.clicks)} <small class="text-muted">${r.kind}</small>`) },
      { t: 'Impressions → clicks', num: 1, f: (r) => (r.ctr == null ? '–' : !r.organic && r.ctr === best && paid.length > 1 && best > 0 ? `<b>${U.pct(r.ctr, 2)}</b>` : U.pct(r.ctr, 2)) },
      { t: 'Landing visits with its UTM', num: 1, f: (r) => (r.sessions == null ? '<span class="text-muted">Pending</span>' : U.fmt(r.sessions)) },
    ], rows);
    const note = rows.some((r) => r.noImpressions)
      ? '<p class="card-note">Landing visits are the GA4 sessions of step 2 with the channel\'s UTM. A channel with visits and no impressions in these dates sends people through links of ads or posts that ran before (saved, shared or still circulating), so step 1 does not count them.</p>'
      : '';
    return `<div class="ov-channel-ctr"><h4 class="cf-sub">Impressions → clicks by channel</h4>${table}${note}</div>`;
  }
  // Step 2 → 3 by network (public/js/clickSplit.js): clicks that open the page apart from clicks that never request
  // it, each network paired with its own landing sessions, so the loss after the click is the real one.
  function clickSplitData(from, to) {
    if (!A.clickSplit) return null;
    const out = A.clickSplit.build({ metrics: A.D.M(), snapshots: (A.S.data && A.S.data.snapshots) || [], from, to });
    return out && out.status === 'loaded' && out.networks.length ? out : null;
  }
  // Steps 4 and 5 by channel (public/js/channels.js, the rule of the Early Builders dashboard): forms from the
  // HubSpot first-touch UTMs of each submission, accounts from the PostHog person first-touch UTMs (classified
  // by the connector from the same rows as step 5). Each row counts once, so the columns add up to the steps.
  function channelSplit(from, to) {
    const D = A.D, CH = A.channels;
    const forms = {};
    for (const e of D.forms(from, to)) { const k = CH.classify(CH.formUtm(e)); forms[k] = (forms[k] || 0) + 1; }
    const accountsReady = !!D.covered('posthog', 'account_origin_coverage', from, to);
    const buildersReady = !!D.covered('posthog', 'builders_coverage', from, to);
    const rows = CH.CHANNELS.map((c) => ({
      key: c.key, label: c.label, rule: c.rule, group: c.group, platform: c.platform, forms: forms[c.key] || 0,
      accounts: accountsReady ? D.sum('posthog', 'ph_accounts_origin', (r) => r.dim === 'origin' && r.dim_value === c.key, from, to) : null,
      builders: buildersReady ? D.sum('posthog', 'ph_builders_origin', (r) => r.dim === 'origin' && r.dim_value === c.key, from, to) : null,
    })).filter((r) => r.group !== 'test' || r.forms || r.accounts || r.builders);
    // Gmail ads is a Google Ads campaign: its spend and clicks in the window, to read the cost per builder.
    const gmailCampaign = (r) => /gmail|early.?builders/i.test(String(r.dim_value || ''));
    const gmail = D.has('google_ads', 'ad_spend') ? { spend: D.sum('google_ads', 'ad_spend', gmailCampaign, from, to), clicks: D.sum('google_ads', 'ad_clicks', gmailCampaign, from, to) } : null;
    const internalBuilders = buildersReady ? D.sum('posthog', 'ph_builders_internal', null, from, to) : null;
    return { rows, accountsReady, buildersReady, gmail, internalBuilders };
  }
  // Form submissions split by HubSpot form, so Developer Network registrations (the Early Builders form)
  // read apart from the landing sign-up form. Same window and test filter as step 4.
  function formRows(from, to) {
    const byForm = {};
    for (const e of A.D.forms(from, to)) {
      const name = String(e.form || 'Form not named').replace(/^T4E\s*[–-]\s*/, '');
      byForm[name] = (byForm[name] || 0) + 1;
    }
    return Object.entries(byForm).sort((a, b) => b[1] - a[1]);
  }
  // Where the landing sessions came from, opened in place under step 3: the campaign links of step 2 (split into
  // ads of these dates and earlier ads, or by network), then every other origin with its main sources.
  function originDetail(steps) {
    const U = A.ui, visits = steps[1], st = steps[2];
    if (!st || !st.organic || visits.n == null) return '';
    const groups = ORIGINS.map((o) => ({ label: o.label, n: 0, sources: {} }));
    for (const r of st.organic) {
      const g = groups[ORIGINS.findIndex((o) => o.match(r))];
      const n = Number(r.sessions) || 0;
      const k = lower(r.source) && lower(r.source) !== '(not set)' ? String(r.source).trim() : 'no UTM';
      g.n += n; g.sources[k] = (g.sources[k] || 0) + n;
    }
    const others = groups.filter((g) => g.n > 0).sort((x, y) => y.n - x.n);
    const otherTotal = others.reduce((t, g) => t + g.n, 0);
    const row = (label, n, cls = '', note = '') => `<li class="fo-row${cls}"><span class="fo-label">${U.esc(label)}${note ? ` <small>${U.esc(note)}</small>` : ''}</span><span class="fo-n">${U.fmt(n)}</span></li>`;
    const subs = visits.past
      ? [[visits.past.nowName || 'Ads of these dates', visits.past.current], [visits.past.pastName || 'Earlier ads', visits.past.visits]]
      : (visits.byChannel || []).filter((c) => c.n > 0).map((c) => [c.label, c.n]);
    const top = (g) => Object.entries(g.sources).sort((x, y) => y[1] - x[1]).slice(0, 2).map(([k, n]) => `${k} ${U.fmt(n)}`).join(' · ');
    const list = [
      row('Campaign links (step 2)', visits.n),
      ...subs.map(([label, n]) => row(label, n, ' is-sub')),
      ...others.map((g) => row(g.label, g.n, '', top(g))),
    ].join('');
    const sum = `${U.fmt(visits.n)} campaign links · ${U.fmt(otherTotal)} other sources`;
    return `<details class="funnel-origin" id="ov-origin"${A.S.ovOriginOpen === false ? '' : ' open'}><summary><span class="fo-title">Where they came from</span><span class="fo-sum">${U.esc(sum)}</span>${U.icon('chevron-down')}</summary><ul class="fo-list">${list}</ul></details>`;
  }
  // How the sign-up steps are counted, closed under the funnel: why Started sign-up stays close to Accounts created,
  // what GA4 sees on the landing in the same dates, and the UTC days of PostHog.
  function signupNote(steps, from, where = 'On the landing') {
    const U = A.ui, st = steps[3];
    if (!st || st.n == null) return '';
    const ls = st.landingStarts;
    const p = (html) => `<p>${html}</p>`;
    const body = [
      p('Started sign-up counts people in PostHog who opened the portal sign-up page or created an account.'),
      p('The landing signs people up on its own page, with the Google button or an email code, and that sends no start event to PostHog. For those people, starting and creating the account happen at the same moment, so these two steps stay close.'),
      ls ? p(`${U.esc(where)}, GA4 counted <b>${U.fmt(ls.n)}</b> people who chose Google or sent the email form${ls.from > from ? ` since ${U.esc(U.dshort(ls.from))}` : ' in these dates'}. It shows interest in signing up and is not part of the funnel %.`) : '',
      p('PostHog counts days in UTC, so an account created after 7 pm in Bogotá shows on the next day.'),
    ].join('');
    return `<details class="ov-note" id="ov-signup-note"><summary><span class="fo-title">How sign-up is counted</span>${U.icon('chevron-down')}</summary><div class="ov-note-body">${body}</div></details>`;
  }
  // What the LATAM funnel leaves out because Rocket.new has its own funnel (Rocket tab). Each part shows only when
  // something was taken out; a step whose split is not synced says so in its own source line.
  function rocketNote(steps) {
    const U = A.ui, people = [];
    const landing = steps[2] && steps[2].rocketSessions
      ? `the /rocket and /rocket/es landing in steps 2 and 3 (${U.fmt(steps[2].rocketSessions)} sessions in these dates)` : '';
    [[3, 'started sign-up', 'started sign-up'], [4, 'account created', 'accounts created'], [5, 'login', 'logins'], [6, 'project', 'projects']].forEach(([i, one, many]) => {
      const n = steps[i] && steps[i].rocketOut;
      if (n > 0) people.push(`${U.fmt(n)} ${n === 1 ? one : many}`);
    });
    const who = people.length ? `the people whose first-touch campaign starts with from-rocket, from-lovable, from-emergent, ready-, from-anything or launch_ outside LATAM in steps 4 to 7 (${people.join(', ')})` : '';
    if (!landing && !who) return '';
    return `<p class="card-note">Rocket, Lovable, Anything.com and Global launch have their own funnels in their tabs and are left out of LATAM: ${[landing, who].filter(Boolean).join(', and ')}. The overall goal above still counts every account.</p>`;
  }
  // The campaign the funnel reads (2026-12-08, Growth Dashboard): every campaign together (default), LATAM alone, or one
  // campaign with its own tab (A.campaignFunnel, views/campaign.js). The choice is kept for the visit (A.S.overviewCampaign).
  const overviewScopes = () => [{ key: 'all', name: 'All campaigns' }, ...A.channels.CAMPAIGNS.map((c) => ({ key: c.key, name: c.name }))];
  const pageScope = () => (overviewScopes().some((s) => s.key === A.S.overviewCampaign) ? A.S.overviewCampaign : 'all');
  const scopeName = (scope) => (overviewScopes().find((s) => s.key === scope) || { name: scope }).name;
  // Every campaign together and LATAM alone are this funnel; a campaign with a tab is that tab's funnel (no country split).
  const ownScope = (scope) => scope === 'all' || scope === 'latam';
  const scopeSteps = (from, to, country, scope) => (ownScope(scope) || !A.campaignFunnel ? funnelSteps(from, to, country, ownScope(scope) ? scope : 'all') : A.campaignFunnel(scope, from, to));
  function funnelCard(from, to) {
    const U = A.ui, C = A.charts;
    const options = countryOptions();
    const scope = pageScope(), own = ownScope(scope);
    const country = own ? pageCountry() : 'all';
    const steps = scopeSteps(from, to, country, scope);
    const channels = country === 'all' && own ? channelCtr(from, to, scope) : '';
    const note = country === 'all' ? signupNote(steps, from) : '';
    if (country === 'all' && steps[2]) steps[2].detail = originDetail(steps);
    const organic = (own && steps[0].liAdsMissing ? '<p class="card-note">LinkedIn sponsored impressions are not loaded for these dates (CSV import, LinkedIn Ads).</p>' : '')
      + (scope === 'latam' ? rocketNote(steps) : '')
      + (scope === 'all' ? '<p class="card-note">Every campaign together: LATAM, Rocket, Lovable, Anything.com and Global launch. Step 1 adds the ads of every campaign; steps 2 and 3 count every go.think4ever.com landing, the campaign landings included; steps 4 to 7 count every External person. Pick a campaign to read one alone.</p>' : '')
      + (!own ? `<p class="card-note">The ${U.esc(scopeName(scope))} funnel, the same as its Executive tab. Countries are not split for one campaign.</p>` : '');
    const campPick = `<label class="field market-select"><span>Campaign</span><select id="ov-campaign" aria-label="Select campaign">${overviewScopes().map((s) => `<option value="${U.esc(s.key)}"${s.key === scope ? ' selected' : ''}>${U.esc(s.name)}</option>`).join('')}</select></label>`;
    const picker = !own ? '' : `<label class="field market-select"><span>Country</span><select id="goal-country" aria-label="Select country"><option value="all"${country === 'all' ? ' selected' : ''}>All countries</option>${options.map((name) => `<option value="${U.esc(name)}"${name === country ? ' selected' : ''}>${U.esc(name)}</option>`).join('')}</select></label>`;
    return U.card({
      cls: 'chart-card', title: 'Funnel · 7 steps',
      sub: `${U.win(from, to)} · ${U.esc(scopeName(scope))} · ${country === 'all' ? 'All countries' : U.esc(country)} · % versus the previous step`,
      right: `<div class="ov-pickers">${campPick}${picker}</div>`,
      body: C.funnel(steps, 'Funnel from impressions to projects created', { verdicts: true }) + note + organic + channels,
    });
  }

  // The pieces of this funnel that the campaign tabs (views/campaign.js) reuse, so every landing reads the same 7 steps
  // with the same names, groups, flags, targets and notes; only the rows behind each step change. steps = this
  // funnel's own steps, for tests that compare the two.
  A.funnelKit = { CAMPAIGNS, STEP_TARGETS, applyTargets, onSiteFlags, LOGINS_ASIDE, originDetail, signupNote, steps: funnelSteps };

  // ---------- last two complete periods (in-progress bucket excluded)
  // Follows the Group by selector in the top bar, like the 7-step funnel.
  function periodComparison(comparison = A.D.completeBucketComparison()) {
    const U = A.ui, D = A.D;
    const title = `Last full ${D.grainNoun()} vs the one before`;
    if (!comparison) return U.section(title, `No comparison yet. It needs two full ${D.grainNoun(true)} since launch; pick a shorter Group by at the top.`, U.card({ title: 'Comparison unavailable', body: U.empty('Not enough full periods yet', `The ${D.grainNoun()} in progress is never compared.`) }));
    const cur = comparison.current, prev = comparison.previous;
    const a = D.ga(cur.from, cur.to), b = D.ga(prev.from, prev.to);
    const fields = [
      { label: 'GA4 sessions', source: 'GA4', cur: a && a.sessions, prev: b && b.sessions, format: U.fmt, delta: U.delta },
      { label: 'Engagement rate', source: 'GA4', cur: a && a.rate, prev: b && b.rate, format: U.pct, delta: U.deltaPoints },
      { label: 'HubSpot sessions', source: 'HubSpot', cur: D.has('hubspot', 'sessions') ? D.sessions(cur.from, cur.to) : null, prev: D.has('hubspot', 'sessions') ? D.sessions(prev.from, prev.to) : null, format: U.fmt, delta: U.delta },
      { label: 'CRM contacts', source: 'HubSpot', cur: D.crmTotal(cur.from, cur.to), prev: D.crmTotal(prev.from, prev.to), format: U.fmt, delta: U.delta },
      { label: 'Accounts created (PostHog first account_created or $identify)', source: 'PostHog', cur: D.accounts(cur.from, cur.to), prev: D.accounts(prev.from, prev.to), format: U.fmt, delta: U.delta },
      { label: 'Registration starts', source: 'PostHog', cur: D.registrations(cur.from, cur.to), prev: D.registrations(prev.from, prev.to), format: U.fmt, delta: U.delta },
    ].filter((x) => x.cur != null || x.prev != null);
    const tiles = fields.map((x) => U.kpi({ label: x.label, source: x.source, value: x.format(x.cur), delta: x.delta(x.cur, x.prev), compare: `${prev.label}: ${x.format(x.prev)}` }));
    const body = tiles.length ? U.kpiRow(tiles, tiles.length === 4 ? 4 : 3) : U.empty('No comparable metrics yet', 'The connected sources have no daily facts for these completed buckets.');
    return U.section(title, `${cur.label} vs ${prev.label}. Group by at the top sets the length; the ${D.grainNoun()} in progress is left out because it is not over.`, body);
  }

  // Every campaign side by side (2026-12-08, Growth Dashboard), in the funnel window: what it spent and what it brought.
  // LATAM = this funnel read for LATAM alone, with LATAM's own ad rows (D.paidTotals); Rocket, Lovable, Anything.com and Global launch = their tabs'
  // numbers (A.campaignTotals, views/campaign.js). Ad spend and impressions are paid only, in US dollars.
  // Goal per campaign (asked 2026-12-08): accounts created by each campaign against its goal. The window is the Month,
  // or the selected period when goals follow the dates (typed in From/To, or Group by Quarterly or Yearly; statusCard).
  // LATAM's goal is its part of the strip's (Targets, else the 500K plan); Rocket, Lovable, Anything.com and Global launch read the accounts goal saved
  // in Targets with the campaign as the level (A.targets.accountGoal). Over a period, each month's goal is prorated by its
  // days in the period (D.goalRange). Accounts = step 5 of each campaign's funnel (A.campaignFunnel): External people
  // whose first-touch campaign is the campaign's; LATAM = no Rocket, Lovable, Anything.com or Global launch campaign, no UTM included. A campaign that
  // starts inside the window counts, and paces, from its start day.
  function campaignGoalsCard() {
    const U = A.ui, D = A.D, S = A.S, T = A.targets;
    if (!A.campaignFunnel) return ''; // views/campaign.js not loaded
    const month = S.goalMonth, mName = U.monthName(month), today = U.today();
    const { byRange, pw } = periodWindow(month);
    const rg = (byRange || pw.grain === 'year' || pw.grain === 'quarter') && D.goalRange ? D.goalRange(pw.from, pw.to) : null;
    const g = D.goalAccounts(month);
    const first = rg ? pw.from : `${month}-01`, last = rg ? pw.to : U.endOfMonth(month);
    const to = rg ? (pw.to > today ? today : pw.to) : g.to || [last, today].sort()[0];
    const cards = A.channels.CAMPAIGNS.map((c) => {
      const go = c.key === 'latam' ? 'executive' : `${c.key}/executive`;
      const part = rg ? rg.parts[c.key] : null;
      const saved = rg || c.key === 'latam' ? null : T && T.accountGoal ? T.accountGoal(month, c.name) : null;
      const goal = rg ? (part && part.goal > 0 ? part.goal : null) : c.key === 'latam' ? g.latamGoal : saved ? saved.value : null;
      const goalText = rg ? (goal ? 'Monthly goals prorated by day · part of the overall goal above' : 'No goal saved for these months')
        : c.key === 'latam' ? `${g.goalSource === 'targets' ? 'Goal from Targets · level LATAM' : g.goalSource === 'default' ? 'Default 500K plan' : 'No goal saved'} · part of the overall goal above`
          : saved ? `Goal from Targets · level ${c.name} · part of the overall goal above` : 'No goal saved in Targets';
      const from = c.start > first ? c.start : first;
      const upcoming = from > today || from > last;
      const steps = !upcoming && from <= to ? A.campaignFunnel(c.key, from, to) : null;
      const actual = steps && steps[4] ? steps[4].n : null;
      const elapsed = !upcoming && from <= to ? U.diffDays(from, to) + 1 : 0, span = U.diffDays(from, last) + 1;
      const ongoing = to < last;
      const ratio = goal && actual != null ? actual / goal : null;
      const projected = actual != null && elapsed ? (ongoing ? (actual / elapsed) * span : actual) : null;
      const pr = goal && projected != null ? projected / goal : null;
      const status = pr == null ? 'none' : pr >= 1 ? 'green' : pr >= 0.9 ? 'yellow' : 'red';
      const required = !goal || !elapsed ? null : rg ? part.required : (goal * elapsed) / span;
      let meta;
      if (upcoming) meta = `<span>Starts on ${U.esc(U.dshort(c.start))}</span>`;
      else if (actual == null) meta = '<span>Waiting for the next PostHog sync; not zero</span>';
      else if (!goal) meta = `<span>${U.esc(U.win(from, to))}</span><span>Set a goal in Targets</span>`;
      else if (ongoing) meta = `<span>${actual >= required ? 'Ahead' : 'Behind'} by <b>${U.fmt(Math.round(Math.abs(actual - required)))}</b> · pace to ${rg ? 'the end of these dates' : 'month end'} <b>${U.fmt(Math.round(projected))}</b></span><span><b>${U.pct(ratio, 1)}</b> of goal</span>`;
      else meta = `<span>${rg ? 'Period closed' : 'Month closed'}</span><span><b>${U.pct(ratio, 1)}</b> of goal</span>`;
      const width = ratio != null ? Math.min(100, Math.max(0, ratio * 100)) : 0;
      return `<div class="goal-card st-${status}"><div class="goal-top"><span><a href="#${U.esc(go)}" data-go="${U.esc(go)}">${U.esc(c.name)}</a></span>${!goal && actual != null && !upcoming ? U.pill('neutral', 'No goal', true) : T && T.statusPill ? T.statusPill({ key: 'total_signups', status, upcoming }) : ''}</div>`
        + `<div class="goal-nums"><span class="goal-actual">${actual == null ? '–' : U.fmt(actual)}</span><span class="goal-target">${goal ? `of ${U.fmt(Math.round(goal))} accounts` : 'accounts · no goal'}</span></div>`
        + `<div class="goal-bar" role="progressbar" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${Math.round(width)}" aria-label="${U.esc(`${c.name} accounts goal progress`)}"><i style="width:${width.toFixed(1)}%"></i></div>`
        + `<div class="goal-meta">${meta}</div><small class="text-muted">${U.esc(goalText)}</small></div>`;
    }).join('');
    const def = `Accounts = External people whose first-touch campaign is the campaign's (PostHog first account_created or $identify), internal excluded. LATAM = no Rocket, Lovable, Anything.com or Global launch campaign, no UTM included. ${rg ? 'Goal = each month\'s goal × its days in these dates ÷ its days (from the campaign start when it starts inside the month). Pace = the same up to today.' : 'Pace = goal × days elapsed ÷ days from the start day (the 1st, or the campaign start) to month end.'}`;
    return U.card({ title: `Goal per campaign · ${rg ? U.win(pw.from, pw.to) : mName}`, sub: `${U.win(first, to)} · accounts created against each campaign's ${rg ? 'goal for these dates' : 'monthly goal'}`,
      right: `<button class="btn btn-secondary btn-sm" type="button" data-go="targets">${U.icon('bullseye')} View targets</button>`,
      body: `<div class="goal-row">${cards}</div><p class="card-note">${U.esc(def)}</p>` });
  }
  function campaignsCard(from, to) {
    const U = A.ui, D = A.D, P = A.paid;
    const latam = funnelSteps(from, to, 'all', 'latam'), lp = D.paidTotals(from, to);
    // Builders (first builder step) by the campaign of their first-touch UTM; no UTM counts in LATAM, like accounts.
    const bAll = D.activatedByUtm ? D.activatedByUtm(from, to) : null;
    const bOf = (key) => (bAll ? bAll.filter((r) => A.channels.campaignKey(r.campaign === '(not set)' ? '' : r.campaign) === key).reduce((s, r) => s + r.people, 0) : null);
    const rows = [{ name: 'LATAM', go: 'executive', spend: lp.spend, impressions: lp.impressions, sessions: latam[2].n, accounts: latam[4].n, projects: latam[6].n, builders: bOf('latam') }];
    for (const c of A.channels.CAMPAIGNS.filter((x) => x.utm)) {
      const t = A.campaignTotals ? A.campaignTotals(c.key, from, to) : null;
      if (t) rows.push({ name: c.name, go: `${c.key}/executive`, start: c.start, spend: t.spend, impressions: t.impressions, sessions: t.sessions, accounts: t.accounts, projects: t.projects, builders: bOf(c.key) });
    }
    const sum = (k) => (rows.every((r) => r[k] == null) ? null : rows.reduce((s, r) => s + (Number(r[k]) || 0), 0));
    const total = { total: true, spend: sum('spend'), impressions: sum('impressions'), sessions: sum('sessions'), accounts: sum('accounts'), projects: sum('projects'), builders: sum('builders') };
    const today = U.today();
    // Row 7.2 of the global launch checklist (2026-12-11): a campaign that started inside the window and whose sources
    // returned nothing yet reads "no activity yet as of <last sync>" with dashes, not a row of zeros. On 2026-12-10
    // Anything.com read all zeros at the 2:16 p.m. review: the last sync (every 6 hours) was the morning one, before its
    // ads went on, and the table gave no time for its numbers. The time is the last sync of any source, Bogotá time.
    const last = ((A.S.data && A.S.data.sources) || []).filter((s) => s.last_sync).map((s) => s.last_sync).sort().pop();
    const asOf = last ? new Date(last).toLocaleString('en-US', { timeZone: 'America/Bogota', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }) : null;
    const quiet = (r) => !r.total && !!r.start && r.start <= to && ['spend', 'impressions', 'sessions', 'accounts', 'projects'].every((k) => !Number(r[k]));
    const num = (v, r) => (v == null || (r && quiet(r)) ? '–' : U.fmt(v)), money = (v, r) => (v == null || (r && quiet(r)) ? '–' : U.money(v));
    return U.card({ title: 'Campaigns side by side', sub: `${U.win(from, to)} · the funnel window · open a campaign for its tabs${asOf ? ` · data as of ${U.esc(asOf)} Bogotá` : ''}`,
      body: U.table([
        { t: 'Campaign', f: (r) => (r.total ? '<b>All campaigns</b>' : `<a href="#${U.esc(r.go)}" data-go="${U.esc(r.go)}">${U.esc(r.name)}</a>${r.start && r.start > today ? ` <span class="text-muted">starts ${U.esc(U.dshort(r.start))}</span>` : quiet(r) ? ` <span class="text-muted">no activity yet${asOf ? ` as of ${U.esc(asOf)}` : ''}</span>` : ''}`) },
        { t: 'Ad spend', num: 1, f: (r) => money(r.spend, r) },
        { t: 'Ad impressions', num: 1, f: (r) => num(r.impressions, r) },
        { t: 'Landing sessions', num: 1, f: (r) => num(r.sessions, r) },
        { t: 'Accounts', num: 1, f: (r) => num(r.accounts, r) },
        { t: 'Spend per account', num: 1, f: (r) => (r.spend && r.accounts ? U.money(P.cost(r.spend, r.accounts)) : '–') },
        { t: 'Builders', num: 1, f: (r) => num(r.builders, r) },
        { t: 'Spend per builder', num: 1, f: (r) => (r.spend && r.builders ? U.money(P.cost(r.spend, r.builders)) : '–') },
        { t: 'Projects', num: 1, f: (r) => num(r.projects, r) },
      ], rows.concat([total]), (r) => (r.total ? 'row-total' : ''))
        + '<p class="card-note">A campaign = its UTM campaign (from-rocket…, from-lovable…, from-emergent…, ready-…, from-anything…, launch_ outside LATAM) and its landing (/rocket, /lovable, /ready, /anything, and the /start pages outside LATAM: /start, /fr/start, /es-es/start…); LATAM is everything else. On a /start page the region code of the campaign decides first (launch_meta_co… is LATAM, launch_meta_spain… is Global), and with no UTM the page decides: /es/start and the Brazil page are LATAM\'s. No activity yet = the campaign started in these dates and no source has a row for it at the last sync. Ad spend and impressions are paid ads only, in US dollars converted at sync. Landing sessions = GA4 sessions on each landing, tests out. Accounts and projects = PostHog people by first-touch campaign, internal excluded. Spend per account divides by every account of the campaign, organic ones included.</p>' });
  }
  function render() {
    const U = A.ui, S = A.S;
    // The 7-step funnel uses the Overview window: From -> To when the dates were typed, else the Group by
    // preset ending at To (A.overviewWindow).
    const win = A.overviewWindow();
    const from = win.from, to = win.to;
    const links = `<nav class="ov-links" aria-label="Open a detailed view">${[['acquisition', 'Acquisition', 'bullhorn'], ['conversion', 'Conversion', 'filter'], ['product', 'Product usage', 'cubes'], ['executive', 'Executive', 'chart-line']].map(([go, label, icon]) => `<button class="btn btn-ghost btn-sm" type="button" data-go="${go}">${U.icon(icon)} ${U.esc(label)}</button>`).join('')}</nav>`;
    // Order: the Month in one strip, the funnel, what to do, the period comparison, then the daily chart.
    const goals = campaignGoalsCard();
    return U.section('Overview', 'Accounts created against the overall goal for the month picked at the top: the LATAM goal (Targets, else the 500K plan) plus the goal of each campaign in Targets. Bogotá time.', statusCard(), links)
      + (goals ? U.section('Goal per campaign', 'Accounts created by LATAM, Rocket, Lovable, Anything.com and Global launch against each goal in Targets: the Month at the top, or the selected dates when they are typed or Group by is Quarterly or Yearly', goals) : '')
      + U.section('Campaigns', 'How each campaign is doing in the funnel window: LATAM, Rocket, Lovable, Anything.com and Global launch.', campaignsCard(from, to))
      + U.section('Funnel', `${windowText(win)} Seven steps, from ad impression to project created, every campaign together. Pick a campaign or a country to read one alone.`, funnelCard(from, to))
      + U.section('What matters', 'The assistant reviews each campaign and all of Think4Ever in the funnel window: what is working, what is not and what to do next.', A.assistant.render())
      + periodComparison()
      + U.section('Month progress', `Accounts created day by day in ${U.esc(U.monthName(S.goalMonth))} against the monthly goal`, trendCard());
  }
  function mount(el) {
    A.assistant.mount(el);
    A.bindGoalMonthChart(el);
    const hist = el.querySelector('#ov-history');
    if (hist) hist.addEventListener('toggle', () => { A.S.ovHistoryOpen = hist.open; });
    const origin = el.querySelector('#ov-origin');
    if (origin) origin.addEventListener('toggle', () => { A.S.ovOriginOpen = origin.open; });
    el.querySelectorAll('[data-ov-scale]').forEach((b) => b.addEventListener('click', () => { A.S.ovPaceFull = b.dataset.ovScale === 'full'; A.render(); }));

    const pick = el.querySelector('#goal-country');
    if (pick) pick.addEventListener('change', () => { A.S.overviewCountry = pick.value; A.render(); });
    const camp = el.querySelector('#ov-campaign');
    if (camp) camp.addEventListener('change', () => { A.S.overviewCampaign = camp.value; A.render(); });
  }
  A.views.overview = { title: 'Overview', render, mount };
})(window.App);
