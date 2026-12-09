
'use strict';
/* Charts drawn as SVG: stacked daily bars with timeline notes, channel mix strip, horizontal bars, funnel.
   Channel colors are fixed (CSS tokens --ch-*), so a channel has the same color on every screen. */
(function (A) {
  const U = A.ui;
  const C = A.charts = {};
  C.CHANNELS = [
    ['Organic Search', 'organic-search'], ['Direct', 'direct'], ['Paid Search', 'paid-search'], ['Paid Social', 'paid-social'],
    ['Organic Social', 'organic-social'], ['Referral', 'referral'], ['Email', 'email'], ['Other', 'other'],
  ].map(([name, cls]) => ({ name, cls, color: `var(--ch-${cls})` }));
  // HubSpot / GA4 source names onto the 8 fixed channels.
  C.channelOf = (raw) => {
    const s = String(raw || '').toLowerCase();
    if (/paid.?search|cpc|google ads/.test(s)) return 2;
    if (/paid.?social|paid_social/.test(s)) return 3;
    if (/organic.?search|^search/.test(s)) return 0;
    if (/direct/.test(s)) return 1;
    if (/social/.test(s)) return 4;
    if (/referr/.test(s)) return 5;
    if (/email/.test(s)) return 6;
    return 7;
  };
  C.PLATFORMS = [
    { key: 'meta', name: 'Meta', color: 'var(--pf-meta)' },
    { key: 'linkedin', name: 'LinkedIn', color: 'var(--pf-linkedin)' },
    { key: 'google_ads', name: 'Google Ads', color: 'var(--pf-google)' },
  ];
  function niceMax(v) {
    if (!(v > 0)) return 4;
    const e = Math.pow(10, Math.floor(Math.log10(v))), m = v / e;
    return (m <= 1 ? 1 : m <= 2 ? 2 : m <= 2.5 ? 2.5 : m <= 5 ? 5 : 10) * e;
  }
  C.legend = (keys, withNotes) => `<div class="channel-legend">${keys.map((k) => `<span style="--ch:${k.color}">${U.esc(k.name)}</span>`).join('')}${withNotes ? '<span class="legend-note">Timeline note</span>' : ''}</div>`;

  C.stacked = ({ dates, keys, value, notes = [], label = 'Chart', fmt = U.fmt }) => {
    const totals = dates.map((d) => keys.reduce((s, k, i) => s + (Number(value(d, i)) || 0), 0));
    if (!dates.length || !totals.some(Boolean)) return U.empty('No data since launch', 'Check Data Sources if this should already be sending rows.', 'chart-column');
    const W = 1000, H = 300, L = 54, R = 12, T = 30, B = 270;
    const max = niceMax(Math.max(...totals));
    const y = (v) => B - (v / max) * (B - T);
    const step = (W - L - R) / dates.length;
    const slot = dates.length > 45 ? 0.74 : 0.62;
    const bw = Math.max(1.5, Math.min(step * slot, dates.length <= 8 ? 96 : step));
    let g = '';
    for (let k = 0; k <= 4; k++) {
      const v = (max * k) / 4, yy = y(v).toFixed(1);
      g += `<line class="grid" x1="${L}" x2="${W - R}" y1="${yy}" y2="${yy}"/><text x="${L - 8}" y="${(y(v) + 4).toFixed(1)}" text-anchor="end">${U.esc(fmt(v))}</text>`;
    }
    const grain = U.grainOf(dates[0]);
    const keyOf = (iso) => U.bucketKey(iso, grain, A.LAUNCH);
    dates.forEach((d, j) => {
      const x = L + j * step + (step - bw) / 2;
      const lines = keys.map((k, i) => [k.name, Number(value(d, i)) || 0]).filter((p) => p[1]).map((p) => `${p[0]}: ${fmt(p[1])}`);
      g += `<rect class="day-hit" x="${(L + j * step).toFixed(2)}" y="${T}" width="${step.toFixed(2)}" height="${B - T}"><title>${U.esc(U.axis(d))} · total ${U.esc(fmt(totals[j]))}${lines.length ? '\n' + U.esc(lines.join('\n')) : ''}</title></rect>`;
      let acc = 0;
      keys.forEach((k, i) => {
        const v = Number(value(d, i)) || 0; if (!v) return;
        g += `<rect class="seg" x="${x.toFixed(2)}" y="${y(acc + v).toFixed(2)}" width="${bw.toFixed(2)}" height="${Math.max(0.5, y(acc) - y(acc + v)).toFixed(2)}" style="fill:${k.color}"><title>${U.esc(U.axis(d))} · ${U.esc(k.name)}: ${U.esc(fmt(v))}</title></rect>`;
        acc += v;
      });
    });
    const every = Math.ceil(dates.length / 8);
    dates.forEach((d, j) => { if (j % every === 0) g += `<text x="${(L + j * step + step / 2).toFixed(1)}" y="${H - 10}" text-anchor="middle">${U.esc(U.axis(d))}</text>`; });
    const groups = new Map();
    notes.forEach((n, k) => {
      const j = dates.indexOf(keyOf(n.date));
      if (j < 0) return;
      if (!groups.has(j)) groups.set(j, []);
      groups.get(j).push({ n, k });
    });
    groups.forEach((list, j) => {
      list.forEach(({ n, k }, slot) => {
        const shift = (slot - (list.length - 1) / 2) * 18;
        const x = (L + j * step + step / 2 + shift).toFixed(1);
        g += `<g class="note-mark"><line x1="${x}" x2="${x}" y1="${T - 7}" y2="${B}"/><circle cx="${x}" cy="${T - 16}" r="9"/><text x="${x}" y="${T - 12.5}" text-anchor="middle">${k + 1}</text><title>${U.esc(U.dshort(n.date))} · ${U.esc(n.label)}</title></g>`;
      });
    });
    return `<div class="chart-scroll"><svg class="chart-svg" viewBox="0 0 ${W} ${H}" role="img" aria-label="${U.esc(label)}">${g}</svg></div>${C.legend(keys, notes.some((n) => dates.includes(keyOf(n.date))))}`;
  };

  // Cumulative month-to-date sign-ups (bars, left) and the same series as a share of the scale goal (line, right).
  // The two axes share a scale, so a bar top and its line point are the same value.
  // Optional `pace` (required cumulative sign-ups per day) draws a dashed pace line and `goalLine`
  // draws the 100% goal as a horizontal line. With either, the scale reaches them so the gap is honest.
  // `fit` scales the axis to the actual values: the pace line is clipped at the top and the goal line
  // is left out, so a month far below its goal still shows its daily shape.
  // pctAxis false (Overview): no right % axis and no line over the bar tops, which only repeated the bars.
  C.goalProgress = ({ dates, values, goal, planned, pace, goalLine = false, fit = false, focus = null, label = 'LATAM 500K goal', unit = 'sign-ups', pctAxis: showPct = true }) => {
    if (!dates.length || !(goal > 0)) return U.empty('No goal to chart yet', 'The 500K plan sets the line this chart measures against.', 'chart-column');
    const W = 1000, H = 292, L = 54, R = showPct ? 68 : 16, T = 18, B = 256;
    const pending = !values.some((v) => v != null);
    const reach = pace ? Math.max(0, ...pace.map((v) => Number(v) || 0)) : 0;
    const maxLeft = fit && !pending
      ? niceMax(Math.max(1, ...values.map((v) => Number(v) || 0)) * 1.2)
      : pace || goalLine
      ? niceMax(Math.max(1, goalLine ? goal : 0, reach, ...values.map((v) => Number(v) || 0)))
      : pending ? goal : niceMax(Math.max(1, ...values));
    const maxRight = planned ? goal : maxLeft / goal;
    const y = (v) => B - (v / maxLeft) * (B - T);
    const step = (W - L - R) / dates.length;
    const bw = Math.max(2, step * 0.62);
    const digits = (() => {
      const maxP = maxRight * 100;
      return maxP !== 0 && maxP < 0.1 ? 3 : maxP < 1 ? 2 : maxP < 10 ? 1 : 0;
    })();
    const pctAxis = (ratio) => `${(ratio * 100).toFixed(digits)}%`;
    let g = '';
    for (let k = 0; k <= 4; k++) {
      const v = (maxLeft * k) / 4, yy = y(v).toFixed(1);
      g += `<line class="grid" x1="${L}" x2="${W - R}" y1="${yy}" y2="${yy}"/>`;
      g += `<text x="${L - 8}" y="${(y(v) + 4).toFixed(1)}" text-anchor="end">${U.esc(U.fmt(v))}</text>`;
      if (showPct) g += `<text class="axis-pct" x="${W - R + 10}" y="${(y(v) + 4).toFixed(1)}" text-anchor="start">${U.esc(planned ? U.fmt((maxRight * k) / 4) : pctAxis((maxRight * k) / 4))}</text>`;
    }
    const pts = [];
    // `focus` = { from, to }: a band marks those days and the bars outside them are dimmed.
    const inFocus = (d) => !focus || (d >= focus.from && d <= focus.to);
    if (focus) {
      const idx = dates.map((d, j) => (inFocus(d) ? j : -1)).filter((j) => j >= 0);
      if (idx.length) g += `<rect class="goal-focus" x="${(L + idx[0] * step).toFixed(2)}" y="${T}" width="${(idx.length * step).toFixed(2)}" height="${B - T}"><title>${U.esc(`Selected dates: ${U.dshort(focus.from)} to ${U.dshort(focus.to)}`)}</title></rect>`;
    }
    dates.forEach((d, j) => {
      if (values[j] == null) return;
      const v = Number(values[j]) || 0;
      const x = L + j * step + (step - bw) / 2;
      const cx = (L + j * step + step / 2).toFixed(2);
      const yy = y(v).toFixed(2);
      const tip = `${U.dshort(d)} · ${U.fmt(v)} ${unit} · ${pctAxis(v / goal)} of goal${pace && pace[j] != null ? ` · required pace ${U.fmt(Math.ceil(pace[j]))}` : ''}`;
      g += `<rect class="day-hit" x="${(L + j * step).toFixed(2)}" y="${T}" width="${step.toFixed(2)}" height="${B - T}"><title>${U.esc(tip)}</title></rect>`;
      if (v > 0) g += `<rect class="goal-col${inFocus(d) ? '' : ' is-dim'}" x="${x.toFixed(2)}" y="${yy}" width="${bw.toFixed(2)}" height="${Math.max(0.6, (B - y(v)).toFixed(2))}"><title>${U.esc(tip)}</title></rect>`;
      pts.push(`${cx},${yy}`);
    });
    if (planned) {
      const planPoints = dates.map((d, j) => `${(L + j * step + step / 2).toFixed(2)},${(B - (planned[j] / goal) * (B - T)).toFixed(2)}`);
      g += `<polyline class="goal-line" points="${planPoints.join(' ')}"><title>Planned sign-ups · right axis</title></polyline>`;
      dates.forEach((d, j) => { g += `<circle class="goal-dot" cx="${(L + j * step + step / 2).toFixed(2)}" cy="${(B - (planned[j] / goal) * (B - T)).toFixed(2)}" r="3.2"><title>${U.esc(`${U.dshort(d)} · ${U.fmt(planned[j])} planned sign-ups`)}</title></circle>`; });
    } else if (pts.length && showPct) g += `<polyline class="goal-line" points="${pts.join(' ')}"/>`;
    if (pace) {
      const pp = dates.map((d, j) => `${(L + j * step + step / 2).toFixed(2)},${y(Number(pace[j]) || 0).toFixed(2)}`);
      g += `<clipPath id="goal-clip"><rect x="${L}" y="${T}" width="${W - L - R}" height="${B - T}"/></clipPath><polyline class="goal-pace" clip-path="url(#goal-clip)" points="${pp.join(' ')}"><title>Required pace: goal × day ÷ days in month</title></polyline>`;
    }
    if (goalLine && goal <= maxLeft) {
      const gy = y(goal).toFixed(1);
      g += `<line class="goal-target-line" x1="${L}" x2="${W - R}" y1="${gy}" y2="${gy}"><title>Goal ${U.esc(U.fmt(goal))} (100%)</title></line>`;
      g += `<text class="goal-target-label" x="${L + 6}" y="${(y(goal) - 6).toFixed(1)}">Goal ${U.esc(U.fmt(goal))}</text>`;
    }
    dates.forEach((d, j) => {
      if (planned || values[j] == null || !showPct) return;
      const v = Number(values[j]) || 0;
      const cx = (L + j * step + step / 2).toFixed(2);
      g += `<circle class="goal-dot" cx="${cx}" cy="${y(v).toFixed(2)}" r="3.2"><title>${U.esc(`${U.dshort(d)} · ${U.fmt(v)} ${unit} · ${pctAxis(v / goal)} of goal`)}</title></circle>`;
    });
    const every = dates.length > 16 ? 4 : Math.max(1, Math.ceil(dates.length / 8));
    dates.forEach((d, j) => {
      if (j % every === 0) g += `<text x="${(L + j * step + step / 2).toFixed(1)}" y="${H - 8}" text-anchor="middle">${U.esc(U.dshort(d))}</text>`;
    });
    if (pending) g += `<text x="${W / 2}" y="${(T + B) / 2}" text-anchor="middle">Actual pending</text>`;
    const legend = !showPct ? `<div class="goal-legend"><span class="swatch-bar">Month-to-date ${U.esc(unit)}</span>${pace && !fit ? '<span class="swatch-pace">Required pace</span>' : ''}${goalLine && goal <= maxLeft ? `<span class="swatch-goal">Goal ${U.esc(U.fmt(goal))}</span>` : ''}</div>`
      : `<div class="goal-legend"><span class="swatch-bar">Month-to-date ${U.esc(unit)} (left axis)</span><span class="swatch-line">${planned ? 'Planned cumulative sign-ups' : `% of ${U.esc(U.fmt(goal))} goal`} (right axis)</span>${pace ? '<span class="swatch-pace">Required pace</span>' : ''}${goalLine && goal <= maxLeft ? `<span class="swatch-goal">Goal ${U.esc(U.fmt(goal))}</span>` : ''}</div>`;
    return `<div class="chart-scroll"><svg class="chart-svg goal-svg" viewBox="0 0 ${W} ${H}" role="img" aria-label="${U.esc(label)}">${g}</svg></div>${legend}`;
  };

  // Percent of a goal, with enough decimals that a small share does not round to 0%.
  C.sharePct = (ratio) => {
    if (!U.num(ratio)) return '–';
    const p = Number(ratio) * 100;
    if (p === 0) return '0%';
    const abs = Math.abs(p);
    const digits = abs >= 10 ? 0 : abs >= 1 ? 1 : abs >= 0.1 ? 2 : abs >= 0.001 ? 3 : 4;
    return `${p.toFixed(digits)}%`;
  };
  // Running total as a share of a goal. The dashed bar sits on current completion.
  // Under 8% the axis zooms in so that bar can move; from 8% up the axis is 0–100%
  // and the bar climbs toward the goal. `mini` drops the axis labels.
  C.goalShare = ({ dates, daily, goal, mini = false, label = 'Progress toward the goal', labels }) => {
    if (!dates.length || !(goal > 0)) return U.empty('No goal set', 'Set the goal in Targets to see progress.', 'bullseye');
    let run = 0; const cum = daily.map((v) => (run += Number(v) || 0)), share = cum.map((v) => v / goal);
    const latest = share[share.length - 1] || 0;
    const peak = Math.max(0, latest, ...share);
    const axisMax = !(peak > 0) || peak >= 0.08 ? 1 : Math.min(1, niceMax(peak * 100 * 1.25) / 100);
    const barAt = peak > 0 ? latest : axisMax;
    // One decimal width for the whole axis, so 0.0015% does not print as 0.002% next to a real 0.002% tick.
    const axisDigits = (() => {
      const stepPct = (axisMax * 100) / 4;
      for (let d = 0; d <= 4; d++) {
        const labels = [0, 1, 2, 3, 4].map((k) => (stepPct * k).toFixed(d));
        const distinct = new Set(labels).size === 5;
        const faithful = Math.abs(Number(labels[1]) - stepPct) <= stepPct * 0.15;
        if (distinct && faithful) return d;
      }
      return 4;
    })();
    const pctLabel = (ratio) => {
      const p = Number(ratio) * 100;
      if (!Number.isFinite(p) || p === 0) return '0%';
      return `${p.toFixed(axisDigits)}%`;
    };
    const W = mini ? 300 : 1000, H = mini ? 96 : 250, L = mini ? 6 : 78, R = mini ? 6 : 16, T = mini ? 8 : 16, B = mini ? 82 : 214;
    const y = (r) => B - (Math.min(axisMax, Math.max(0, r)) / axisMax) * (B - T);
    const step = (W - L - R) / Math.max(1, dates.length - 1), x = (j) => L + j * step;
    const labelAt = (date, i) => Array.isArray(labels) && labels[i] ? labels[i] : U.dshort(date);
    let g = '';
    const ticks = (mini ? [0, 1] : [0, 0.25, 0.5, 0.75, 1]).map((t) => t * axisMax);
    for (const t of ticks) {
      const yy = y(t).toFixed(1);
      g += `<line class="grid" x1="${L}" x2="${W - R}" y1="${yy}" y2="${yy}"/>${mini ? '' : `<text x="${L - 8}" y="${(+yy + 4).toFixed(1)}" text-anchor="end">${pctLabel(t)}</text>`}`;
    }
    const by = y(barAt).toFixed(1);
    g += `<line class="grid gp-goal" x1="${L}" x2="${W - R}" y1="${by}" y2="${by}"/>`;
    if (!mini) g += `<text class="gp-goal-label" x="${W - R}" y="${(Number(by) - 5).toFixed(1)}" text-anchor="end">${peak > 0 && latest < 0.995 ? pctLabel(latest) : 'Goal'}</text>`;
    dates.forEach((d, j) => { g += `<rect class="day-hit" x="${(x(j) - step / 2).toFixed(2)}" y="${T}" width="${step.toFixed(2)}" height="${B - T}"><title>${U.esc(labelAt(d, j))} · ${U.esc(U.fmt(daily[j]))} new · ${U.esc(U.fmt(cum[j]))} total · ${U.esc(C.sharePct(share[j]))} of goal</title></rect>`; });
    const pts = share.map((v, j) => `${x(j).toFixed(1)},${y(v).toFixed(1)}`);
    g += `<polygon class="trend-area" points="${x(0).toFixed(1)},${B} ${pts.join(' ')} ${x(dates.length - 1).toFixed(1)},${B}"/><polyline class="trend-line" points="${pts.join(' ')}"/><circle class="trend-dot" cx="${x(dates.length - 1).toFixed(1)}" cy="${y(share[share.length - 1]).toFixed(1)}" r="${mini ? 3 : 4.5}"/>`;
    if (!mini) {
      const every = Math.ceil(dates.length / 8);
      dates.forEach((d, j) => { if (j % every === 0) g += `<text x="${x(j).toFixed(1)}" y="${H - 8}" text-anchor="middle">${U.esc(labelAt(d, j))}</text>`; });
    }
    return `<div class="chart-scroll${mini ? ' mini' : ''}"><svg class="chart-svg${mini ? ' mini' : ''}" viewBox="0 0 ${W} ${H}" role="img" aria-label="${U.esc(label)}">${g}</svg></div>`;
  };

  // Fixed country colors for the stacked sign-up columns. Same order as the goal plan, largest market first.
  C.COUNTRY_COLORS = ['#6366f1', '#0891b2', '#059669', '#d97706', '#e11d48', '#7c3aed', '#ea580c', '#0284c7', '#65a30d', '#db2777', '#4f46e5'];
  // Running total of a day map. The total starts again at 0 on the first day of each calendar month.
  C.runningByMonth = (dates, byDay) => {
    let run = 0, month = '';
    const out = {};
    for (const d of dates) {
      const m = String(d).slice(0, 7);
      if (m !== month) { run = 0; month = m; }
      run += Number(byDay && byDay[d]) || 0;
      out[d] = run;
    }
    return out;
  };

  C.mix = (values, keys = C.CHANNELS, unit = 'sessions') => {
    const total = values.reduce((a, b) => a + b, 0);
    if (!total) return U.empty('No sessions in this period', '', 'chart-pie');
    const strip = keys.map((k, i) => (values[i] ? `<i style="width:${((values[i] / total) * 100).toFixed(2)}%;--ch:${k.color}" title="${U.esc(k.name)}: ${U.fmt(values[i])} ${unit} (${U.pct(values[i] / total)})"></i>` : '')).join('');
    const labels = keys.map((k, i) => `<div class="mix-cell" style="--ch:${k.color}"><div class="mix-name">${U.esc(k.name)}</div><div class="mix-val">${U.fmt(values[i])}</div><span class="share">${U.pct(values[i] / total)}</span></div>`).join('');
    return `<div class="mix-strip" role="img" aria-label="Share of ${unit} by channel">${strip}</div><div class="mix-labels">${labels}</div>`;
  };

  C.hbars = (rows, total) => {
    if (!rows.length) return U.empty('Nothing to show yet');
    const top = Math.max(1e-9, ...rows.map((r) => r.value || 0));
    return `<div class="hbar-list">${rows.map((r) => `<div class="hbar"><span class="hbar-name"><span class="ch-dot" style="--ch:${r.color}"></span>${U.esc(r.name)}</span><span class="hbar-track"><span class="hbar-fill" style="width:${(((r.value || 0) / top) * 100).toFixed(1)}%;--ch:${r.color}"></span></span><span class="hbar-val">${r.label != null ? r.label : U.fmt(r.value)}${total ? `<small>${U.pct((r.value || 0) / total)}</small>` : ''}${r.extra || ''}</span></div>`).join('')}</div>`;
  };

  // An `aside` step (e.g. Logins: events, not people) is drawn in place but never takes part in a
  // step %: the next step compares with the last step before it.
  const prevOf = (steps, k) => { let j = k - 1; while (j >= 0 && steps[j].aside) j--; return j; };
  C.prevStep = prevOf;
  // The part of a step that comes from the step above (pctN), when the step also holds people the step above never
  // reported: clicks to the landing from links of past ads, with no impressions in these dates.
  const rateN = (s) => (s.pctN != null ? s.pctN : s.n);
  // past.label / past.nowLabel name the two parts when they are not earlier ads and ads of these dates (the Rocket tab).
  const pastNote = (s) => (s.past ? `${U.pct(s.past.share, 0)} ${s.past.label || 'from earlier ads'}` : '');
  C.weakest = (steps) => {
    let worst = -1, wv = Infinity;
    for (let k = 1; k < steps.length; k++) {
      const p = prevOf(steps, k);
      if (p < 0 || steps[k].aside || steps[k].kind === 'rate' || steps[k].separate || steps[p].kind === 'rate') continue;
      const a = steps[p].n, b = rateN(steps[k]);
      if (a == null || b == null || !a || b > a) continue;
      if (b / a < wv) { wv = b / a; worst = k; }
    }
    return worst;
  };
  const pctLabel = (v) => `${+(v * 100).toFixed(1)}%`;
  C.targetLabel = (t) => `${t.atLeast ? 'at least ' : ''}${t.max != null ? `${+(t.pct * 100).toFixed(1)}–${pctLabel(t.max)}` : pctLabel(t.pct)}`;
  // Compact target for the verdict box: the same size as the actual %, so "at least" becomes ≥.
  const targetShort = (t) => `${t.atLeast ? '≥' : ''}${t.max != null ? `${+(t.pct * 100).toFixed(1)}–${pctLabel(t.max)}` : pctLabel(t.pct)}`;
  // Targets for the % that should continue from the step above, shared by every tab that reads one of these
  // steps (Overview's funnel, Acquisition's paid funnel), so a rate has one target everywhere. Clicks and Started
  // sign-up are team targets (2026-11-17); the rest come from market benchmarks.
  C.STEP_TARGETS = {
    'Clicks to the landing': { pct: 0.1, basis: 'team target; the market CTR for technology ads is about 2 to 4% (WordStream)' },
    'Landing sessions': { pct: 0.85, basis: 'ad clicks that become GA4 sessions, normally 85 to 95%' },
    'Started sign-up': { pct: 0.5, atLeast: true, basis: 'team target, half of the landing sessions start signing up; the SaaS landing page median is 3.8% (Unbounce)' },
    'Accounts created': { pct: 0.7, basis: 'sign-up completion after an email code; no solid benchmark, a verification gate costs 8 to 20 points' },
    'Projects created': { pct: 0.4, basis: '7-day activation, median about 41.7% and average 37.5% (Userpilot)' },
  };
  // The actual-vs-target box: the % and its target at the same size, a meter between them and a short verdict.
  // foot: an optional line under the numbers that says what the % divides.
  // edge: which two funnel steps the % compares ("Step 3 → 4"), so the box is never read as the next transition
  // (on a phone it stacks above its own step: app.css, added 2026-12-07).
  const verdictBox = (cls, big, head, sub, target, fill, foot, edge) => {
    const meter = target != null ? `<span class="fv-meter" aria-hidden="true"><i style="width:${Math.round(Math.max(0, Math.min(1, fill || 0)) * 100)}%"></i></span>` : '';
    const goal = target != null ? `<span class="fv-target"><span class="sr-only">target </span>${U.esc(target)}</span>` : '';
    return `<div class="funnel-verdict ${cls}"><span class="fv-head"><b>${U.esc(head)}</b>${sub ? `<small>${U.esc(sub)}</small>` : ''}</span>`
      + `<span class="fv-nums${target != null ? '' : ' no-target'}"><span class="fv-pct"><span class="sr-only">actual </span>${U.esc(big)}</span>${meter}${goal}</span>${foot ? `<span class="fv-foot">${U.esc(foot)}</span>` : ''}${edge ? `<span class="fv-edge">${U.esc(edge)}</span>` : ''}</div>`;
  };
  // One rate against a target outside the funnel, with the funnel's thresholds: on target at the target, close
  // from 80% of it, below under that. compact = the table-cell size (class is-compact).
  C.rateVerdict = (num, den, t, compact) => {
    const c = compact ? ' is-compact' : '';
    if (num == null || !den) return verdictBox(`is-empty${c}`, '–', 'No data yet', 'not zero', t ? targetShort(t) : null, 0);
    const kp = num / den, big = U.pct(kp, kp && kp < 0.001 ? 2 : 1);
    if (!t) return verdictBox(`is-plain${c}`, big, 'continue', '');
    const tgt = targetShort(t), fill = kp / t.pct;
    if (kp >= t.pct) return verdictBox(`is-met${c}`, big, 'On target', '', tgt, 1);
    if (kp >= t.pct * 0.8) return verdictBox(`is-close${c}`, big, 'Close to target', '', tgt, fill);
    const times = kp ? t.pct / kp : Infinity;
    return verdictBox(`is-below${c}`, big, !kp ? 'No one continued' : times >= 2 ? `${Math.round(times)}× below target` : 'Below target', '', tgt, fill);
  };
  // The % versus the previous step and its target, the same size on one line with a meter between them
  // (how much of the target is reached), under a short verdict.
  function verdict(steps, k, weak) {
    const s = steps[k];
    const note = (t) => `<span class="fv-note">${U.esc(t)}</span>`;
    const tgt = s.target != null ? targetShort({ pct: s.target, max: s.targetMax, atLeast: s.targetAtLeast }) : null;
    const block = verdictBox;
    if (k === 0) return s.n == null ? block('is-empty', '–', 'No data yet', 'not zero') : note('Start of the funnel');
    if (s.aside) return note('Reference · not part of the %');
    if (s.kind === 'rate' || s.separate) return note(s.bridge || 'Separate path');
    const p = prevOf(steps, k), a = steps[p].n, b = rateN(s);
    const vs = p === k - 1 ? '' : `vs ${steps[p].name}`;
    const edge = `Step ${p + 1} → ${k + 1}`;
    if (a == null || b == null) return block('is-empty', '–', 'No data yet', 'not zero', tgt, 0, null, edge);
    // A step that also holds people from earlier ads says what its % divides, under the numbers.
    const foot = s.past ? `${U.fmt(b)} ${s.past.unit} ÷ ${U.fmt(a)} ${s.past.base}` : null;
    const box = (cls, big, head, sub, target, fill) => verdictBox(cls, big, head, sub, target, fill, foot, edge);
    // More people than the step above, also when the step above is 0 (no ratio then: show how many more).
    if (b > a) {
      const r = a ? b / a : null;
      return box('is-over', r == null ? `+${U.fmt(b)}` : r >= 1.5 ? `${r.toFixed(1)}×` : `+${Math.round((r - 1) * 100)}%`, 'More than the step above', s.why || 'not comparable', tgt != null ? '–' : null, 0);
    }
    const kp = a ? b / a : 0;
    const big = U.pct(kp, kp && kp < 0.001 ? 2 : 1);
    if (tgt == null) return box('is-plain', big, 'continue', vs);
    const fill = kp / s.target;
    if (kp >= s.target) return box('is-met', big, 'On target', vs, tgt, 1);
    if (kp >= s.target * 0.8) return box('is-close', big, 'Close to target', vs, tgt, fill);
    const times = kp ? s.target / kp : Infinity;
    const gap = !kp ? 'No one continued' : times >= 2 ? `${Math.round(times)}× below target` : 'Below target';
    const head = k === weak ? 'Biggest leak' : gap;
    const sub = [k === weak ? gap : '', vs].filter(Boolean).join(' · ');
    return box(`is-below${k === weak ? ' is-weak' : ''}`, big, head, sub, tgt, fill);
  }
  C.funnel = (steps, label = 'Independent measurement stages', opts = {}) => {
    const baseStep = steps.find((s) => s.kind !== 'rate' && s.n != null);
    const base = baseStep ? baseStep.n : 0;
    const weak = C.weakest(steps);
    const verdicts = !!opts.verdicts;
    let h = '';
    let pathBase = null;
    steps.forEach((s, k) => {
      if ((s.separate || s.rescale) && s.n != null) pathBase = s.n;
      const denom = pathBase != null ? pathBase : base;
      if (k > 0 && !verdicts) {
        if (s.kind === 'rate' || s.separate || s.aside) h += `<div class="funnel-conn"><span class="conn-note">${U.icon('arrow-down')} ${U.esc(s.bridge || (s.kind === 'rate' ? 'Rate for the step above' : s.aside ? 'Not part of the step %' : 'Separate path'))}</span></div>`;
        else {
          const p = prevOf(steps, k);
          const a = steps[p].n, b = rateN(s);
          const vs = `${p === k - 1 ? '' : ` vs ${steps[p].name}`}${s.past ? ` · ${pastNote(s)}` : ''}`;
          if (a == null || b == null) h += `<div class="funnel-conn pending"><span class="keep">${U.icon('arrow-down')} –</span><span class="conn-note">Step-to-step % appears once ${U.esc(b == null ? s.src : steps[p].src)} sends data</span></div>`;
          else if (b > a) {
            // A step larger than the one above is a different group, not a conversion above 100%.
            h += `<div class="funnel-conn is-over"><span class="keep">${U.icon('arrow-down')} ${U.fmt(b)} vs ${U.fmt(a)}${U.esc(vs)}</span><span class="conn-note">More than the step above: ${U.esc(s.over || 'a different source, not a subset of the step above')}</span></div>`;
          } else {
            const kp = a ? b / a : 0;
            const tgt = s.target != null ? `<span class="target ${kp >= s.target ? 'is-met' : 'is-below'}">target ${U.pct(s.target, s.target < 0.1 ? 1 : 0)}</span>` : '';
            h += `<div class="funnel-conn${k === weak ? ' weakest' : ''}"><span class="keep">${U.icon('arrow-down')} ${U.pct(kp)} continue${U.esc(vs)}</span>${tgt}<span class="drop">${U.pct(Math.max(0, 1 - kp))} drop-off</span>${k === weak ? `<span class="weak-badge">${U.icon('triangle-exclamation')} Weakest step</span>` : ''}</div>`;
          }
        }
      }
      if (s.group) h += `<div class="funnel-group">${U.esc(s.group)}</div>`;
      const pend = s.n == null;
      const rate = s.kind === 'rate';
      const restarted = (s.separate || s.rescale) && s.n != null && s.n === pathBase;
      const w = pend ? 0 : rate ? Math.min(100, Math.max(0, Number(s.n) * 100)) : (denom ? Math.min(100, Math.max(0.8, (s.n / denom) * 100)) : 0);
      const count = pend
        ? `<span class="awaiting-chip">${U.esc(s.note || `Awaiting ${s.src}`)}</span>`
        : rate
          ? `${U.pct(s.n)}${s.em ? `<em>${U.esc(s.em)}</em>` : ''}`
          : `${U.fmt(s.n)}${s.aside ? `<em>${U.esc(s.em || 'events')}</em>` : !verdicts && !restarted && denom ? `<em>${U.pct(s.n / denom)}</em>` : ''}`;
      // A step with people from earlier ads splits its bar: solid for the part of these dates, striped for the rest.
      const split = !pend && !rate && s.past && denom;
      const width = (v) => Math.min(100, Math.max(0, (v / denom) * 100)).toFixed(2);
      const bar = split
        ? `<div class="funnel-bar"><div class="funnel-track is-split">${s.past.current ? `<div class="funnel-fill" style="width:${width(s.past.current)}%"></div>` : ''}<div class="funnel-fill is-past" style="width:${width(s.past.visits)}%"></div></div>`
          + `<div class="funnel-legend"><span class="fl-now">${U.fmt(s.past.current)} ${U.esc(s.past.nowLabel || 'from these dates')}</span><span class="fl-past">${U.fmt(s.past.visits)} ${U.esc(s.past.label || 'from earlier ads')}</span></div></div>`
        : `<div class="funnel-track${pend ? ' pending' : ''}">${pend ? '' : `<div class="funnel-fill" style="width:${w.toFixed(2)}%"></div>`}</div>`;
      h += `<div class="funnel-step${s.aside ? ' is-aside' : ''}" role="listitem"><span class="funnel-idx">${k + 1}</span><span class="funnel-name">${U.esc(s.name)}<small>${U.esc(s.src)}</small></span>${bar}<span class="funnel-count">${count}</span>${verdicts ? verdict(steps, k, weak) : ''}</div>`;
      // detail: HTML the caller opens in place under the step (Overview: where the landing sessions came from).
      if (s.detail) h += `<div class="funnel-detail" role="listitem">${s.detail}</div>`;
    });
    return `<div class="funnel${verdicts ? ' has-verdicts' : ''}" role="list" aria-label="${U.esc(label)}">${h}</div>`;
  };

  // Executive month chart: daily bars, cumulative line, dotted minimum, optional projection.
  // Zoom drops the goal from the axis so a small actual can be read against a large target.
  C.executiveSignups = ({ points, goal, goalLabel, zoom, label }) => {
    if (!points.length) return U.empty('No days in this month');
    const nums = [];
    points.forEach((point) => ['signups', 'cumulative', 'projected'].forEach((key) => { if (point[key] != null) nums.push(Number(point[key])); }));
    if (!zoom && goal != null) {
      nums.push(Number(goal));
      points.forEach((point) => { if (point.minimum != null) nums.push(Number(point.minimum)); });
    }
    const max = niceMax(Math.max(1, ...nums, 0));
    const W = 1000, H = 292, L = 54, R = 16, T = 18, B = 256;
    const y = (v) => B - (Math.max(0, v) / max) * (B - T);
    const step = (W - L - R) / points.length;
    const bw = Math.max(2, step * 0.62);
    let g = '';
    for (let k = 0; k <= 4; k++) {
      const v = (max * k) / 4, yy = y(v).toFixed(1);
      g += `<line class="grid" x1="${L}" x2="${W - R}" y1="${yy}" y2="${yy}"/><text x="${L - 8}" y="${(y(v) + 4).toFixed(1)}" text-anchor="end">${U.esc(U.fmt(v))}</text>`;
    }
    if (!zoom && goal != null && goal <= max) {
      const yy = y(goal).toFixed(1);
      g += `<line class="grid gp-goal" x1="${L}" x2="${W - R}" y1="${yy}" y2="${yy}"/><text class="gp-goal-label" x="${W - R}" y="${(Number(yy) - 6).toFixed(1)}" text-anchor="end">${U.esc(goalLabel || `Goal ${U.fmt(goal)}`)}</text>`;
    }
    const line = [];
    const guide = [];
    const projected = [];
    points.forEach((point, j) => {
      const cx = L + j * step + step / 2;
      const tip = [U.dshort(point.date)];
      if (point.signups != null) tip.push(`${U.fmt(point.signups)} sign-ups`);
      if (point.cumulative != null) tip.push(`${U.fmt(point.cumulative)} cumulative`);
      if (point.minimum != null) tip.push(`${U.fmt(Math.round(point.minimum))} minimum to date`);
      g += `<rect class="day-hit" x="${(L + j * step).toFixed(2)}" y="${T}" width="${step.toFixed(2)}" height="${B - T}"><title>${U.esc(tip.join(' · '))}</title></rect>`;
      if (point.signups > 0) {
        const yy = y(point.signups);
        g += `<rect class="goal-col" x="${(cx - bw / 2).toFixed(2)}" y="${yy.toFixed(2)}" width="${bw.toFixed(2)}" height="${Math.max(0.6, B - yy).toFixed(2)}"></rect>`;
      }
      if (point.cumulative != null) line.push(`${cx.toFixed(1)},${y(point.cumulative).toFixed(1)}`);
      if (!zoom && point.minimum != null) guide.push(`${cx.toFixed(1)},${y(point.minimum).toFixed(1)}`);
      if (point.projected != null) projected.push(`${cx.toFixed(1)},${y(point.projected).toFixed(1)}`);
    });
    if (guide.length) g += `<polyline class="goal-line exec-guide" points="${guide.join(' ')}"/>`;
    if (projected.length) g += `<polyline class="goal-line exec-proj" points="${projected.join(' ')}"/>`;
    if (line.length) g += `<polyline class="goal-line" points="${line.join(' ')}"/>`;
    const every = Math.max(1, Math.ceil(points.length / 8));
    points.forEach((point, j) => { if (j % every === 0) g += `<text x="${(L + j * step + step / 2).toFixed(1)}" y="${H - 8}" text-anchor="middle">${U.esc(U.dshort(point.date))}</text>`; });
    const legend = `<div class="goal-legend"><span class="swatch-bar">Daily sign-ups</span><span class="swatch-line">Cumulative</span>${goal != null && !zoom ? '<span class="swatch-guide">Minimum to date</span>' : ''}${projected.length ? '<span class="swatch-proj">Projection</span>' : ''}</div>`;
    return `<div class="chart-scroll"><svg class="chart-svg goal-svg" viewBox="0 0 ${W} ${H}" role="img" aria-label="${U.esc(label)}">${g}</svg></div>${legend}`;
  };
})(window.App);
