'use strict';
/* Boot, shared state, header controls and the data helpers every screen uses.
   All numbers come from api/data (connectors, CSV loads, daily routine) — nothing is invented here. */
(function (A) {
  const U = A.ui;
  const LAUNCH = A.LAUNCH = '2026-10-01';
  const S = A.S = { data: null, tab: 'overview', grain: 'week', ovWin: 'grain', from: LAUNCH, to: U.today(), exInt: true, me: null, goalCountry: 'Colombia', goalMonth: '' };

  // ---------- data helpers
  const D = A.D = {};
  const inR = (d, f, t) => d >= f && d <= t;
  D.M = () => (S.data && S.data.metrics) || [];
  // LinkedIn has two sources since 2026-11-27: linkedin (the page) and linkedin_ads (the Advertising API sync).
  // The paid views and the UTM platform still call LinkedIn paid "linkedin", so an ad metric (ad_*) asked of
  // linkedin is read from linkedin_ads; page metrics stay on linkedin. Without this, LinkedIn spend read 0.
  D.AD_SOURCE = { linkedin: 'linkedin_ads' };
  const adSrc = (src, metric) => (D.AD_SOURCE[src] && /^ad_/.test(metric) ? D.AD_SOURCE[src] : src);
  D.sum = (src, metric, filter, from = S.from, to = S.to) => {
    src = adSrc(src, metric);
    let s = 0;
    for (const r of D.M()) if (r.source === src && r.metric === metric && inR(r.date, from, to) && (!filter || filter(r))) s += Number(r.value) || 0;
    return s;
  };
  D.has = (src, metric) => { src = adSrc(src, metric); return D.M().some((r) => r.source === src && r.metric === metric); };
  D.byDay = (src, metric, from = S.from, to = S.to, filter) => {
    src = adSrc(src, metric);
    const out = {};
    for (const d of U.days(from, to)) out[d] = 0;
    for (const r of D.M()) if (r.source === src && r.metric === metric && inR(r.date, from, to) && (!filter || filter(r))) out[r.date] += Number(r.value) || 0;
    return out;
  };
  D.byDim = (src, metric, from = S.from, to = S.to) => {
    src = adSrc(src, metric);
    const out = {};
    for (const r of D.M()) if (r.source === src && r.metric === metric && inR(r.date, from, to)) out[r.dim_value || 'Total'] = (out[r.dim_value || 'Total'] || 0) + (Number(r.value) || 0);
    return Object.entries(out).sort((a, b) => b[1] - a[1]);
  };
  // GA4 stores daily country rows independently of its aggregate snapshots.
  // They are the only live country readout we currently have; do not infer an
  // account country from a PostHog person without an explicit country property.
  D.countryMetric = (metric, country, from = S.from, to = S.to) => D.sum(
    'ga4', metric,
    (r) => r.dim === 'country' && r.dim_value === country,
    from, to,
  );
  D.countrySnapshot = (country, from = S.from, to = S.to) => {
    const s = D.snap('ga4', 'countries', from, to);
    return s && (s.rows || []).find((r) => r.country === country);
  };
  // Snapshot (table pulled for a fixed window): exact window first, then the best overlap, then the latest.
  D.snap = (src, key, from = S.from, to = S.to) => {
    const list = ((S.data && S.data.snapshots) || []).filter((s) => s.source === src && s.key === key);
    if (!list.length) return null;
    const exact = list.find((s) => s.from === from && s.to === to); if (exact) return exact;
    const ov = (s) => Math.max(0, U.diffDays(s.from > from ? s.from : from, s.to < to ? s.to : to) + 1);
    return list.slice().sort((a, b) => ov(b) - ov(a) || (b.to > a.to ? 1 : b.to < a.to ? -1 : 0) || U.diffDays(b.from, b.to) - U.diffDays(a.from, a.to))[0];
  };
  D.snapIn = (src, key, from, to) => { const s = D.snap(src, key, from, to); return s && s.from <= to && s.to >= from ? s : null; };
  D.source = (key) => ((S.data && S.data.sources) || []).find((s) => s.key === key) || { key, name: key, state: 'pending' };
  // A test form: internal, or a test by the shared rule (public/js/channels.js isTest) on its first-touch UTMs
  // (what Overview's channel split reads) or on the submission's own UTMs.
  D.isTestForm = (e) => !!e.internal || A.channels.isTest(A.channels.formUtm(e))
    || A.channels.isTest({ source: e.utm_source, medium: e.utm_medium, campaign: e.utm_campaign });
  D.forms = (from = S.from, to = S.to) => ((S.data && S.data.events) || []).filter((e) => e.kind === 'form_signup' && inR(e.date, from, to) && (!S.exInt || !D.isTestForm(e)));
  D.formsAll = (from = S.from, to = S.to) => ((S.data && S.data.events) || []).filter((e) => e.kind === 'form_signup' && inR(e.date, from, to));
  D.covered = (src, key, from = S.from, to = S.to) => {
    const s = D.snapIn(src, key, from, to);
    return s && s.from <= from && s.to >= to && s.rows && s.rows[0] && s.rows[0].available === true ? s.rows[0] : null;
  };
  D.peopleClassified = (from = S.from, to = S.to) => !!D.covered('posthog', 'people_coverage', from, to) || D.M().some((r) => r.source === 'posthog' && r.metric === 'ph_new_persons' && r.dim === 'account_type');
  D.peopleFilter = (r) => !S.exInt || (r.dim === 'account_type' && r.dim_value !== 'Internal');
  D.platform = (from = S.from, to = S.to) => {
    if ((!D.has('posthog', 'ph_new_persons') && !D.covered('posthog', 'people_coverage', from, to)) || (S.exInt && !D.peopleClassified(from, to))) return null;
    return D.sum('posthog', 'ph_new_persons', D.peopleFilter, from, to);
  };
  D.crmTotal = (from = S.from, to = S.to) => D.formsAll(from, to).length || D.snap('hubspot', 'utm_capture', from, to) || D.has('hubspot', 'sessions') ? D.forms(from, to).length : null;
  D.registrations = (from = S.from, to = S.to, country) => {
    if (!D.covered('posthog', 'registration_coverage', from, to)) return null;
    if (country) {
      const f = (r) => r.dim === 'country' && r.dim_value === country;
      return D.sum('posthog', 'ph_signups_geo', f, from, to) + (S.exInt ? 0 : D.sum('posthog', 'ph_signups_geo_internal', f, from, to));
    }
    return D.sum('posthog', 'ph_signups', D.peopleFilter, from, to);
  };
  // Sign-ups = first PostHog $identify per person (the dashboard's operational proxy).
  // registration_started (D.registrations) is the funnel step before it, never added on top.
  D.accounts = (from = S.from, to = S.to, country) => {
    if (!D.covered('posthog', 'account_coverage', from, to)) return null;
    if (country) {
      const f = (r) => r.dim === 'country' && r.dim_value === country;
      return D.sum('posthog', 'ph_accounts_geo', f, from, to) + (S.exInt ? 0 : D.sum('posthog', 'ph_accounts_geo_internal', f, from, to));
    }
    return D.sum('posthog', 'ph_accounts', D.peopleFilter, from, to);
  };
  // Every country that has accounts (planned markets and the rest), for the "Other markets" row.
  D.execAccounts = (from = S.from, to = S.to, country) => {
    const coverage = D.covered('posthog', 'executive_accounts', from, to);
    if (!coverage) return null;
    if (country) {
      if (coverage.country_available !== true) return null;
      return D.sum('posthog', 'ph_exec_accounts_geo', (r) => r.dim === 'country' && r.dim_value === country, from, to);
    }
    return D.sum('posthog', 'ph_exec_accounts', (r) => r.dim === 'account_type' && String(r.dim_value || '').toLowerCase() === 'external', from, to);
  };
  D.execAccountsByCountry = (from = S.from, to = S.to) => {
    const coverage = D.covered('posthog', 'executive_accounts', from, to);
    if (!coverage || coverage.country_available !== true) return null;
    const out = {};
    for (const r of D.M()) if (r.source === 'posthog' && r.metric === 'ph_exec_accounts_geo' && r.dim === 'country' && inR(r.date, from, to)) out[r.dim_value] = (out[r.dim_value] || 0) + (Number(r.value) || 0);
    return out;
  };
  D.accountBreakdown = (from = S.from, to = S.to) => {
    const coverage = D.covered('posthog', 'executive_accounts', from, to);
    const total = D.execAccounts(from, to);
    return {
      status: total == null ? 'pending' : 'loaded', total,
      byCountry: D.execAccountsByCountry(from, to),
      byPlan: { status: 'pending', free: null, paid: null, reason: 'No account subscription-plan report is configured; Free/Paid counts cannot be derived from first-identify data.' },
      excludedHosts: coverage && Number.isFinite(Number(coverage.excluded_host_accounts)) ? Number(coverage.excluded_host_accounts) : null,
    };
  };
  // Overview remains the separate all-host first-identify population.
  D.outcome = (metric, from = S.from, to = S.to) => {
    const keys = { accounts_created: { fact: 'ph_accounts_created', coverage: 'accounts_created_coverage' }, projects_created: { fact: 'ph_projects_created', coverage: 'projects_created_coverage' } };
    const definition = keys[metric];
    if (!definition) return null;
    const snapshot = D.covered('posthog', definition.coverage, from, to);
    if (!snapshot) return { status: 'pending', value: null, reason: 'Outcome coverage unavailable.' };
    return { status: 'loaded', value: D.sum('posthog', definition.fact, (row) => row.dim === 'account_type' && row.dim_value === 'External', from, to), reason: null };
  };
  D.accountsCountries = (from = S.from, to = S.to) => {
    const out = {};
    for (const r of D.M()) {
      if (r.source !== 'posthog' || r.dim !== 'country' || !inR(r.date, from, to)) continue;
      if (r.metric === 'ph_accounts_geo' || (!S.exInt && r.metric === 'ph_accounts_geo_internal')) out[r.dim_value] = (out[r.dim_value] || 0) + (Number(r.value) || 0);
    }
    return out;
  };
  D.accountsByDay = (from = S.from, to = S.to, country) => {
    if (country) {
      const out = {};
      for (const d of U.days(from, to)) out[d] = 0;
      for (const r of D.M()) if (r.source === 'posthog' && r.dim === 'country' && r.dim_value === country && inR(r.date, from, to) && (r.metric === 'ph_accounts_geo' || (!S.exInt && r.metric === 'ph_accounts_geo_internal'))) out[r.date] += Number(r.value) || 0;
      return out;
    }
    return D.byDay('posthog', 'ph_accounts', from, to, D.peopleFilter);
  };
  D.verified = (from = S.from, to = S.to, country) => {
    const coverage = D.covered('posthog', 'verified_accounts', from, to);
    if (!coverage || coverage.unit !== 'verified_account') return null;
    if (country) {
      if (!coverage.country_complete || (!S.exInt && !coverage.country_internal_complete)) return null;
      const f = (r) => r.dim === 'country' && r.dim_value === country;
      return D.sum('posthog', 'ph_verified_accounts_geo', f, from, to)
        + (S.exInt ? 0 : D.sum('posthog', 'ph_verified_accounts_geo_internal', f, from, to));
    }
    return D.sum('posthog', 'ph_verified_accounts', (r) => r.dim === 'account_type' && (!S.exInt || r.dim_value === 'External'), from, to);
  };
  D.proxy = (from = S.from, to = S.to) => D.covered('posthog', 'activation_action', from, to) || D.has('posthog', 'ph_activated_users') ? D.sum('posthog', 'ph_activated_users', null, from, to) : null;
  D.sessions = (from = S.from, to = S.to) => D.sum('hubspot', 'sessions', null, from, to);
  D.signups = (from = S.from, to = S.to) => D.accounts(from, to);
  // Monthly 500K goal (memory #141): External first-$identify accounts, all hosts, ALL countries.
  // Internal accounts are always excluded, even when "Exclude internal tests" is off.
  // Window = month start to the last covered day (never past month end or today).
  // "Of which LATAM" = the plan's countries (the 11 markets saved in Targets).
  // Goal per month: the LATAM Sign-ups target saved in Targets for that month (total_signups, else
  // platform_signups); without one, the 500K plan (goalPlan.verified_users). goalSource tells which.
  // Since 2026-12-08 the goal is the overall one: LATAM's plus each other campaign's accounts goal in Targets
  // (December 2026: 500K + Rocket 15K + Lovable 100K = 615K). latamGoal and campaignGoals keep the parts.
  // prev = External accounts in the SAME days of the previous month (e.g. Nov 1–12 vs Oct 1–12).
  const prevMonthId = (m) => { const [y, mo] = m.split('-').map(Number); return mo === 1 ? `${y - 1}-12` : `${y}-${String(mo - 1).padStart(2, '0')}`; };
  const goalExternal = (r) => r.dim === 'account_type' && r.dim_value !== 'Internal';
  const goalPrev = (month, to, current) => {
    const pm = prevMonthId(month);
    const pEnd = U.endOfMonth(pm);
    if (pEnd < LAUNCH) return null;
    const day = Math.min(Number(to.slice(8, 10)), Number(pEnd.slice(8, 10)));
    const pFrom = `${pm}-01` < LAUNCH ? LAUNCH : `${pm}-01`;
    const pTo = `${pm}-${String(day).padStart(2, '0')}`;
    if (pTo < pFrom) return null;
    const base = { month: pm, from: pFrom, to: pTo };
    if (!D.covered('posthog', 'account_coverage', pFrom, pTo)) return { ...base, status: 'pending', value: null, delta: null, change: null };
    const value = D.sum('posthog', 'ph_accounts', goalExternal, pFrom, pTo);
    return { ...base, status: 'loaded', value, delta: current - value, change: value ? (current - value) / value : null };
  };
  const goalMonthCore = (month) => {
    const plan = (S.data && S.data.goalPlan) || {};
    const fromTargets = A.targets && typeof A.targets.signupGoal === 'function' ? A.targets.signupGoal(month) : null;
    const planGoal = Number(plan.verified_users) > 0 ? Number(plan.verified_users) : null;
    const latamGoal = fromTargets ? fromTargets.value : planGoal;
    const campaignGoals = latamGoal && A.targets && typeof A.targets.accountGoal === 'function'
      ? ((A.channels && A.channels.CAMPAIGNS) || []).filter((c) => c.utm).map((c) => { const t = A.targets.accountGoal(month, c.name); return t ? { name: c.name, value: t.value } : null; }).filter(Boolean)
      : [];
    const goal = latamGoal ? latamGoal + campaignGoals.reduce((s, x) => s + x.value, 0) : null;
    const goalSource = fromTargets ? 'targets' : planGoal ? 'default' : null;
    const goalKey = fromTargets ? fromTargets.key : planGoal ? 'verified_users' : null;
    const start = `${month}-01` < LAUNCH ? LAUNCH : `${month}-01`;
    const end = U.endOfMonth(month);
    const covTo = ((S.data && S.data.snapshots) || [])
      .filter((s) => s.source === 'posthog' && s.key === 'account_coverage' && s.from <= start && s.rows && s.rows[0] && s.rows[0].available === true)
      .reduce((max, s) => (s.to > max ? s.to : max), '');
    const to = covTo ? [end, U.today(), covTo].sort()[0] : null;
    const base = { month, from: start, to: to && to >= start ? to : null, goal, latamGoal, campaignGoals, goalSource, goalKey, value: null, latam: null, latamShare: null, ratio: null, prev: null };
    if (!to || to < start || !D.covered('posthog', 'account_coverage', start, to)) {
      return { ...base, status: 'pending', reason: 'Account coverage unavailable for this month; not zero.' };
    }
    const value = D.sum('posthog', 'ph_accounts', goalExternal, start, to);
    const markets = new Set(Object.keys(plan.countries || {}));
    const latam = D.sum('posthog', 'ph_accounts_geo', (r) => r.dim === 'country' && markets.has(r.dim_value), start, to);
    return { ...base, status: 'loaded', reason: null, value, latam, latamShare: value ? latam / value : null, ratio: goal ? value / goal : null, prev: goalPrev(month, to, value) };
  };
  // Actual vs cumulative: cumulative = External accounts from launch to the selected month's last covered
  // day (internal always excluded), summed month by month with the same rule as the month number.
  // Every earlier month must be loaded through its last day; otherwise the cumulative is null
  // (Pending), never 0. cumulativeLatam = the same for the 11 plan countries.
  const nextMonthId = (m) => { const [y, mo] = m.split('-').map(Number); return mo === 12 ? `${y + 1}-01` : `${y}-${String(mo + 1).padStart(2, '0')}`; };
  D.goalAccounts = (month = S.goalMonth) => {
    const g = goalMonthCore(month);
    const none = { ...g, cumulative: null, cumulativeLatam: null, cumulativeFrom: LAUNCH };
    if (g.status !== 'loaded') return none;
    let cum = 0, cumLatam = 0;
    for (let m = LAUNCH.slice(0, 7); m < month; m = nextMonthId(m)) {
      const pm = goalMonthCore(m);
      if (pm.status !== 'loaded' || pm.to !== U.endOfMonth(m)) return none;
      cum += pm.value;
      cumLatam += pm.latam;
    }
    return { ...g, cumulative: cum + g.value, cumulativeLatam: cumLatam + g.latam, cumulativeFrom: LAUNCH };
  };
  // Goal of a date range (asked 2026-12-08: goals follow the dates when they are typed in From/To or Group by is Quarterly
  // or Yearly). Each campaign's monthly goal (LATAM: its part of the overall goal; Rocket, Lovable: Targets) is prorated by
  // the days of that month inside the range, counted from the campaign's start day when it starts inside the month, so
  // Oct 1 – Dec 8 = October + November + 8/31 of December. goal = the whole range; required = the same up to today
  // (the minimum to date). parts = the same per campaign; months = each month's share. A full month's goal equals
  // D.goalAccounts(month).goal.
  D.goalRange = (from, to) => {
    const today = U.today(), upTo = to > today ? today : to;
    const camps = (A.channels && A.channels.CAMPAIGNS) || [];
    const parts = {}, months = [];
    for (const c of camps) parts[c.key] = { key: c.key, name: c.name, goal: 0, required: 0 };
    for (let m = from.slice(0, 7); m <= to.slice(0, 7); m = nextMonthId(m)) {
      const g = goalMonthCore(m), first = `${m}-01`, last = U.endOfMonth(m);
      let share = 0;
      for (const c of camps) {
        const G = c.key === 'latam' ? g.latamGoal : ((g.campaignGoals || []).find((x) => x.name === c.name) || {}).value;
        const s = c.start && c.start > first ? c.start : first;
        if (!(G > 0) || s > last) continue;
        const span = U.diffDays(s, last) + 1;
        const a = from > s ? from : s, b = to < last ? to : last, bu = upTo < last ? upTo : last;
        const days = b >= a ? U.diffDays(a, b) + 1 : 0, daysUp = bu >= a ? U.diffDays(a, bu) + 1 : 0;
        parts[c.key].goal += (G * days) / span;
        parts[c.key].required += (G * daysUp) / span;
        share += (G * days) / span;
      }
      const mFrom = from > first ? from : first, mTo = to < last ? to : last;
      months.push({ month: m, goal: share, days: mTo >= mFrom ? U.diffDays(mFrom, mTo) + 1 : 0, of: U.diffDays(first, last) + 1 });
    }
    const list = Object.values(parts);
    const goal = list.reduce((s, p) => s + p.goal, 0), required = list.reduce((s, p) => s + p.required, 0);
    return { from, to, upTo, goal: goal || null, required: goal ? required : null, parts, months };
  };
  // Daily cumulative sign-ups for the Month vs the 500K goal. Same population and window as
  // D.goalAccounts (External ph_accounts, internal always excluded, month start to last covered day),
  // so the last value equals the goal-card number. Days without data yet stay null (drawn empty).
  // Required pace = goal × day of month ÷ days in month.
  D.goalDaily = (month = S.goalMonth) => {
    const g = D.goalAccounts(month);
    const n = Number(U.endOfMonth(month).slice(8, 10));
    const dates = Array.from({ length: n }, (_, i) => `${month}-${String(i + 1).padStart(2, '0')}`);
    const pace = dates.map((d, i) => (g.goal ? (g.goal * (i + 1)) / n : null));
    const base = { ...g, dates, days: n, pace, values: dates.map(() => null), required: null, delta: null, ahead: null };
    if (g.status !== 'loaded') return base;
    const byDay = {};
    for (const r of D.M()) {
      if (r.source === 'posthog' && r.metric === 'ph_accounts' && r.dim === 'account_type' && r.dim_value !== 'Internal' && inR(r.date, g.from, g.to)) byDay[r.date] = (byDay[r.date] || 0) + (Number(r.value) || 0);
    }
    let run = 0;
    const values = dates.map((d) => (d < g.from || d > g.to ? null : (run += byDay[d] || 0)));
    const required = g.goal ? (g.goal * Number(g.to.slice(8, 10))) / n : null;
    return { ...base, values, required, delta: required == null ? null : g.value - required, ahead: required == null ? null : g.value >= required };
  };
  const GRAIN_META = {
    day: { name: 'Daily', bar: 'day', noun: 'day', plural: 'days' },
    week: { name: 'Weekly', bar: 'week', noun: 'week', plural: 'weeks' },
    biweek: { name: 'Bi-weekly', bar: 'two weeks', noun: 'two-week period', plural: 'two-week periods' },
    month: { name: 'Monthly', bar: 'month', noun: 'month', plural: 'months' },
    quarter: { name: 'Quarterly', bar: 'quarter', noun: 'quarter', plural: 'quarters' },
    year: { name: 'Yearly', bar: 'year', noun: 'year', plural: 'years' },
  };
  D.grain = () => (GRAIN_META[S.grain] ? S.grain : 'week');
  D.grainName = () => GRAIN_META[D.grain()].name;
  D.grainBar = () => GRAIN_META[D.grain()].bar;
  // The period in plain words for sentences: "week" / "weeks" for Weekly.
  D.grainNoun = (plural = false) => GRAIN_META[D.grain()][plural ? 'plural' : 'noun'];
  D.ticks = (from = S.from, to = S.to) => U.ticks(from, to, D.grain(), LAUNCH);
  const bucketOf = (d) => U.bucketKey(d, D.grain(), LAUNCH);
  // Sum a day-keyed number map onto the active temporality. Daily keeps one point per day.
  D.series = (byDay) => {
    const ticks = D.ticks();
    if (D.grain() === 'day') return ticks.map((t) => Number(byDay && byDay[t]) || 0);
    const sums = Object.fromEntries(ticks.map((t) => [t, 0]));
    for (const [d, v] of Object.entries(byDay || {})) {
      const k = bucketOf(d);
      if (sums[k] != null) sums[k] += Number(v) || 0;
    }
    return ticks.map((t) => sums[t]);
  };
  D.seriesRate = (numDay, denDay) => {
    const n = D.series(numDay), d = D.series(denDay);
    return n.map((v, i) => (d[i] ? v / d[i] : 0));
  };
  D.rollNum = (byDay) => {
    if (D.grain() === 'day') return byDay;
    const out = Object.fromEntries(D.ticks().map((t) => [t, 0]));
    for (const [d, v] of Object.entries(byDay || {})) if (out[bucketOf(d)] != null) out[bucketOf(d)] += Number(v) || 0;
    return out;
  };
  D.rollChannels = (byDay) => {
    if (D.grain() === 'day') return byDay;
    const out = Object.fromEntries(D.ticks().map((t) => [t, Array(8).fill(0)]));
    for (const [d, arr] of Object.entries(byDay || {})) {
      const bucket = out[bucketOf(d)];
      if (bucket) arr.forEach((v, i) => { bucket[i] += Number(v) || 0; });
    }
    return out;
  };
  D.rollSignups = (byDay) => {
    if (D.grain() === 'day') return byDay;
    const out = Object.fromEntries(D.ticks().map((t) => [t, { form: 0, platform: 0 }]));
    for (const [d, row] of Object.entries(byDay || {})) {
      const bucket = out[bucketOf(d)];
      if (!bucket) continue;
      bucket.form += row.form || 0;
      bucket.platform += row.platform || 0;
    }
    return out;
  };
  // The window is always launch through today, so there is no earlier stretch to compare.
  D.prev = () => null;
  D.versus = () => 'Selected date range';
  D.channels = (from = S.from, to = S.to) => {
    const out = Array(8).fill(0);
    for (const r of D.M()) if (r.source === 'hubspot' && r.metric === 'sessions' && inR(r.date, from, to)) out[A.charts.channelOf(r.dim_value)] += Number(r.value) || 0;
    return out;
  };
  D.dailyChannels = (from = S.from, to = S.to) => {
    const out = {};
    for (const d of U.days(from, to)) out[d] = Array(8).fill(0);
    for (const r of D.M()) if (r.source === 'hubspot' && r.metric === 'sessions' && inR(r.date, from, to)) out[r.date][A.charts.channelOf(r.dim_value)] += Number(r.value) || 0;
    return out;
  };
  D.dailySignups = (from = S.from, to = S.to) => {
    const out = {};
    for (const d of U.days(from, to)) out[d] = { form: 0, platform: 0 };
    for (const e of D.forms(from, to)) if (out[e.date]) out[e.date].form += 1;
    for (const row of D.M()) {
      if (row.source === 'posthog' && row.metric === 'ph_new_persons' && row.dim === 'account_type' && String(row.dim_value || '').toLowerCase() === 'external' && inR(row.date, from, to)) {
        if (out[row.date]) out[row.date].platform += Number(row.value) || 0;
      }
    }
    return out;
  };
  D.ga4Event = (name, from = S.from, to = S.to) => {
    if (D.has('ga4', 'ga_event')) return { count: D.sum('ga4', 'ga_event', (r) => r.dim_value === name, from, to), users: null, label: U.win(from, to) };
    const s = D.snap('ga4', 'events', from, to);
    if (!s) return null;
    const row = (s.rows || []).find((r) => r.event === name) || { count: 0, users: 0 };
    return { count: row.count, users: row.users, label: U.win(s.from, s.to) };
  };
  // ---------- GA4 by period
  // totalUsers and newUsers are not additive across days or channels. Headline counts come
  // from a deduped totals snapshot. New users may also be the sum of site-wide daily rows
  // (one first visit per person). Channel rows are never added into a visitor total.
  const gaSnaps = () => ((S.data && S.data.snapshots) || []).filter((s) => s.source === 'ga4' && s.key === 'totals' && s.rows && s.rows[0]);
  const num = (v) => (v == null || v === '' || !Number.isFinite(Number(v)) ? null : Number(v));
  D.gaWindow = () => gaSnaps().slice().sort((a, b) => U.diffDays(b.from, b.to) - U.diffDays(a.from, a.to) || (a.from < b.from ? -1 : 1))[0] || null;
  D.gaExact = (from = S.from, to = S.to) => gaSnaps().find((s) => s.from === from && s.to === to) || null;
  // True when the selected range contains the whole synced window, so that window's total applies.
  D.gaCovers = (from = S.from, to = S.to) => {
    const s = D.gaWindow(); if (!s) return false;
    return from <= s.from && D.sum('ga4', 'ga_sessions', null, U.addDays(to, 1), s.to) === 0;
  };
  const siteUser = (r) => r.dim !== 'channel';
  D.ga = (from = S.from, to = S.to) => {
    const has = D.has('ga4', 'ga_sessions');
    const snap = D.gaExact(from, to) || (D.gaCovers(from, to) ? D.gaWindow() : null);
    const row = snap && snap.rows[0];
    if (!has && !row) return null;
    const sessions = has ? D.sum('ga4', 'ga_sessions', null, from, to) : num(row.sessions);
    const engaged = has ? D.sum('ga4', 'ga_engaged_sessions', null, from, to) : num(row.engaged_sessions);
    const hasSiteNew = D.M().some((r) => r.source === 'ga4' && r.metric === 'ga_new_users' && siteUser(r) && inR(r.date, from, to));
    return {
      sessions, engaged, rate: sessions ? engaged / sessions : (row ? num(row.engagement_rate) : null),
      users: row ? num(row.users) : null, usersExact: !!row,
      newUsers: row ? num(row.new_users) : (hasSiteNew ? D.sum('ga4', 'ga_new_users', siteUser, from, to) : null),
      userWarning: !!(row && (row.user_counts_inconsistent || Number(row.new_users) > Number(row.users))),
      thresholded: !!(row && row.subject_to_thresholding),
    };
  };
  D.group = (rows, keyFn, fields) => {
    const m = new Map();
    for (const r of rows) {
      const k = keyFn(r); if (k == null) continue;
      const o = m.get(k) || Object.assign({ key: k }, ...fields.map((f) => ({ [f]: 0 })));
      fields.forEach((f) => { o[f] += Number(r[f]) || 0; });
      m.set(k, o);
    }
    return [...m.values()];
  };
  D.gaChannels = (from = S.from, to = S.to) => {
    const out = {};
    for (const [metric, f] of [['ga_sessions', 'sessions'], ['ga_engaged_sessions', 'engaged_sessions']]) {
      for (const r of D.M()) if (r.source === 'ga4' && r.metric === metric && inR(r.date, from, to)) {
        const k = r.dim_value || '(not set)';
        out[k] = out[k] || { channel: k, sessions: 0, engaged_sessions: 0 };
        out[k][f] += Number(r.value) || 0;
      }
    }
    return Object.values(out).sort((a, b) => b.sessions - a.sessions);
  };
  D.gaEvents = (from = S.from, to = S.to) => D.byDim('ga4', 'ga_event', from, to).map(([event, count]) => ({ event, count }));
  D.gaCountries = (from = S.from, to = S.to) => {
    const out = {};
    for (const [metric, f] of [['ga_geo_sessions', 'sessions'], ['ga_geo_users', 'users'], ['ga_geo_engaged_sessions', 'engaged_sessions'], ['ga_geo_key_events', 'key_events']]) {
      for (const r of D.M()) if (r.source === 'ga4' && r.metric === metric && inR(r.date, from, to)) {
        const k = r.dim_value || '(not set)';
        out[k] = out[k] || { country: k, sessions: 0, users: 0, engaged_sessions: 0, key_events: 0 };
        out[k][f] += Number(r.value) || 0;
      }
    }
    return Object.values(out);
  };
  // GA4 sessions by UTM / landing page / city for the period (snapshot rows carry their date).
  // The connector splits the report into utm_attribution (part 1) and utm_attribution_2..N, all for the
  // same window; older loads have part 1 only.
  D.utmRows = (from = S.from, to = S.to) => {
    const s = D.snap('ga4', 'utm_attribution');
    if (!s) return [];
    const parts = ((S.data && S.data.snapshots) || []).filter((x) => x.source === 'ga4' && /^utm_attribution_\d+$/.test(x.key) && x.from === s.from && x.to === s.to);
    return [s, ...parts].flatMap((x) => x.rows || []).filter((r) => inR(r.date, from, to));
  };
  // Sessions that entered on the Rocket.new landing (/rocket, /rocket/es: channels.isRocketLanding), tests included, or
  // null without the UTM report. The Rocket tab reads them as its landing; Overview's funnel takes them out of LATAM.
  D.rocketLandingRows = (from = S.from, to = S.to) => (D.snap('ga4', 'utm_attribution') ? D.utmRows(from, to).filter((r) => A.channels.isRocketLanding(r.landing_page)) : null);
  // The same for any campaign's landing (2026-12-08: Lovable's /lovable), and for every campaign landing at once
  // (what Overview's LATAM landing leaves out).
  D.campaignLandingRows = (key, from = S.from, to = S.to) => (D.snap('ga4', 'utm_attribution') ? D.utmRows(from, to).filter((r) => A.channels.isCampaignLanding(key, r.landing_page, r.campaign)) : null);
  D.otherLandingRows = (from = S.from, to = S.to) => (D.snap('ga4', 'utm_attribution') ? D.utmRows(from, to).filter((r) => A.channels.isOtherLanding(r.landing_page, r.campaign)) : null);
  // Coverage row of the paged report ({ rows, parts, truncated }), or null for older loads.
  D.utmCoverage = () => { const s = D.snap('ga4', 'utm_attribution_coverage'); return s && s.rows && s.rows[0] ? s.rows[0] : null; };
  // Non-Internal people by first-touch source / medium / campaign / content, from ph_accounts_utm (accounts
  // created, the same people as Overview) or ph_builders_utm (verified). Null until the connector sends it.
  const byUtmKey = (metric, coverage) => (from = S.from, to = S.to) => {
    if (!D.covered('posthog', coverage, from, to)) return null;
    const out = new Map();
    for (const r of D.M()) {
      if (r.source !== 'posthog' || r.metric !== metric || r.dim !== 'utm' || !inR(r.date, from, to)) continue;
      const [source = '(not set)', medium = '(not set)', campaign = '(not set)', content = '(not set)'] = String(r.dim_value || '').split('|');
      const o = out.get(r.dim_value) || { source, medium, campaign, content, people: 0 };
      o.people += Number(r.value) || 0;
      out.set(r.dim_value, o);
    }
    return [...out.values()].sort((a, b) => b.people - a.people);
  };
  D.accountsByUtm = byUtmKey('ph_accounts_utm', 'account_utm_coverage');
  D.verifiedByUtm = byUtmKey('ph_builders_utm', 'builders_utm_coverage');
  // Builders: first builder step per person (ph_activated_utm, the BuilderActivated steps sent to Meta), by first-touch UTM.
  D.activatedByUtm = byUtmKey('ph_activated_utm', 'activated_utm_coverage');
  // Non-Internal people by first-touch channel: accounts (ph_accounts_origin, the Overview split) or verified
  // (ph_builders_origin). Null until covered.
  const byOrigin = (metric, coverage) => (from = S.from, to = S.to) => {
    if (!D.covered('posthog', coverage, from, to)) return null;
    const out = {};
    for (const r of D.M()) if (r.source === 'posthog' && r.metric === metric && r.dim === 'origin' && inR(r.date, from, to)) out[r.dim_value] = (out[r.dim_value] || 0) + (Number(r.value) || 0);
    return out;
  };
  D.accountsByOrigin = byOrigin('ph_accounts_origin', 'account_origin_coverage');
  D.verifiedByOrigin = byOrigin('ph_builders_origin', 'builders_coverage');
  D.path = (p) => String(p || '(not set)').split('?')[0] || '/';
  // Persona = the pNN prefix of utm_content (p03, p03_video_a -> p03).
  D.persona = (v) => { const m = /^p(\d{1,2})(?!\d)/i.exec(String(v || '').trim()); return m ? `p${m[1].padStart(2, '0')}` : null; };
  D.formPersona = (e) => D.persona(e.first_utm_content) || D.persona(e.utm_content);
  D.formCampaign = (e) => e.first_utm_campaign || e.utm_campaign || '';
  D.countryUsers = (country, from = S.from, to = S.to) => {
    const s = D.snap('ga4', 'countries', from, to);
    if (!s || s.from !== from || s.to !== to) return null;
    const r = (s.rows || []).find((r) => r.country === country);
    return r ? Number(r.users) : 0;
  };
  D.periods = (from = S.from, to = S.to) => D.ticks(from, to).map((key) => {
    const span = U.bucketSpan(key);
    return { key, label: U.axisRange(key, from, to), from: span.start < from ? from : span.start, to: span.end > to ? to : span.end };
  });
  // Compare the last two complete buckets since launch, independent of the selected date range.
  // Daily facts have no intraday cut, so today's partial bucket is never compared with a full prior day.
  D.completeBucketComparison = (from = LAUNCH, to = U.today(), grain = D.grain(), today = U.today()) => {
    if (!from || !to || from > to) return null;
    const complete = U.ticks(from, to, grain, LAUNCH).map((key) => {
      const span = U.bucketSpan(key);
      return { key, from: span.start, to: span.end, label: U.axisRange(key, from, to) };
    }).filter((period) => period.from >= from && period.to <= to && period.to < today);
    if (complete.length < 2) return null;
    return { grain, previous: complete[complete.length - 2], current: complete[complete.length - 1] };
  };
  D.contactAttribution = (from = S.from, to = S.to) => {
    const out = { paid: 0, other: 0, unknown: 0, tests: 0, total: D.crmTotal(from, to) };
    for (const e of D.forms(from, to)) {
      const source = e.first_utm_source && e.first_utm_medium ? e.first_utm_source : e.utm_source;
      const medium = e.first_utm_source && e.first_utm_medium ? e.first_utm_medium : e.utm_medium;
      if (D.isTestForm(e)) out.tests++;
      else if (A.paid.platform(source, medium)) out.paid++;
      else if ((source && medium && !/^\(not set\)$|^unknown$/i.test(source) && !/^\(not set\)$|^unknown$/i.test(medium)) || e.original_source || e.channel) out.other++;
      else out.unknown++;
    }
    return out;
  };
  D.PAID = ['meta', 'linkedin', 'google_ads'];
  D.anyPaid = () => D.M().some((r) => (D.PAID.includes(r.source) || Object.values(D.AD_SOURCE).includes(r.source)) && /^ad_/.test(r.metric));
  D.paidSum = (metric, from = S.from, to = S.to, only) => (only ? [only] : D.PAID).reduce((s, k) => s + D.sum(k, metric, null, from, to), 0);
  D.paidStats = (key, from = S.from, to = S.to) => {
    const value = (metric) => D.has(key, metric) ? D.sum(key, metric, null, from, to) : null;
    const spend = value('ad_spend'), impressions = value('ad_impressions');
    // Older Meta loads contain all-clicks. Require a new sync rather than
    // relabelling those historical rows as link clicks.
    const clicks = value(key === 'meta' ? 'ad_link_clicks' : 'ad_clicks');
    const complete = (s) => s && s.from <= from && s.to >= to && s.rows && s.rows[0] && s.rows[0].available === true;
    const sessionsReady = complete(D.snapIn('ga4', 'paid_sessions', from, to));
    const sessions = sessionsReady ? D.sum('ga4', 'ga_paid_sessions', (r) => r.dim_value === key, from, to) : null;
    const touch = (e) => e.first_utm_source && e.first_utm_medium
      ? [e.first_utm_source, e.first_utm_medium] : [e.utm_source, e.utm_medium];
    const formsReady = complete(D.snapIn('hubspot', 'utm_capture', from, to)) || D.formsAll(from, to).some((e) => touch(e).every(Boolean));
    const forms = formsReady ? D.forms(from, to).filter((e) => A.paid.platform(...touch(e)) === key).length : null;
    return {
      key, spend, impressions, clicks, sessions, forms,
      ctr: impressions && clicks != null ? clicks / impressions : null,
      cpm: A.paid.cost(spend, impressions, 1000), cpc: A.paid.cost(spend, clicks),
      costSession: A.paid.cost(spend, sessions), costForm: A.paid.cost(spend, forms),
    };
  };
  D.paidTotals = (from = S.from, to = S.to) => {
    const rows = D.PAID.map((key) => D.paidStats(key, from, to));
    // A channel without an ad report must not contribute free conversions to
    // another channel's denominator. Unknown inputs remain unknown.
    const reporting = rows.filter((r) => ['spend', 'impressions', 'clicks'].some((key) => r[key] != null));
    const funded = reporting.filter((r) => r.spend > 0);
    const sum = (list, field) => list.length && list.every((r) => r[field] != null) ? list.reduce((n, r) => n + r[field], 0) : null;
    const spend = sum(reporting, 'spend'), impressions = sum(reporting, 'impressions'), clicks = sum(reporting, 'clicks');
    const sessions = sum(rows, 'sessions'), forms = sum(rows, 'forms');
    const fundedSessions = sum(funded, 'sessions'), fundedForms = sum(funded, 'forms');
    return { spend, impressions, clicks, sessions, forms,
      ctr: impressions && clicks != null ? clicks / impressions : null,
      cpm: A.paid.cost(spend, impressions, 1000), cpc: A.paid.cost(spend, clicks),
      costSession: A.paid.cost(spend, fundedSessions), costForm: A.paid.cost(spend, fundedForms) };
  };
  // Paid impressions from Meta, LinkedIn and Google Ads, plus organic LinkedIn post impressions.
  // Organic Meta and Google Search impressions are not connected, so they are never filled in.
  D.impressionParts = (from = S.from, to = S.to) => {
    const names = { linkedin: 'LinkedIn', meta: 'Meta', google_ads: 'Google' };
    return D.PAID.map((key) => ({
      key,
      name: names[key] || key,
      paid: D.sum(key, 'ad_impressions', null, from, to),
      organic: key === 'linkedin' ? D.sum('linkedin', 'post_impressions', null, from, to) : null,
      organicKnown: key === 'linkedin' && D.has('linkedin', 'post_impressions'),
    }));
  };
  D.impressions = (from = S.from, to = S.to) => {
    const parts = D.impressionParts(from, to);
    const known = parts.some((p) => D.has(p.key, 'ad_impressions') || p.organicKnown);
    if (!known) return null;
    return parts.reduce((s, p) => s + p.paid + (p.organicKnown ? p.organic : 0), 0);
  };
  D.funnel = (from = S.from, to = S.to) => {
    const gaF = D.ga(from, to);
    const fs = D.ga4Event('form_start', from, to), su = D.ga4Event('sign_up', from, to);
    const users = (e) => (e ? (e.users != null ? e.users : e.count) : null);
    return [
      { name: 'Site sessions', src: 'GA4 · configured hosts', n: gaF ? gaF.sessions : null, separate: true },
      { name: 'Engagement rate', src: 'GA4 · engaged sessions / GA4 sessions', n: gaF ? gaF.rate : null, kind: 'rate', bridge: 'Same-source quality metric, not a cohort conversion' },
      { name: 'Form starts (events)', src: 'GA4', n: users(fs), separate: true, bridge: 'Independent event count; repeat events are possible' },
      { name: 'Form submits (events)', src: 'GA4', n: users(su), separate: true, bridge: 'Independent event count; not deduplicated registrations' },
      { name: S.exInt ? 'CRM contacts (tests excluded)' : 'CRM contacts', src: 'HubSpot · contact creation date', n: D.crmTotal(from, to), separate: true, bridge: 'Contacts may overlap product users; never added together' },
      { name: 'New observed people', src: 'PostHog · not verified accounts', n: D.platform(from, to), separate: true, note: 'Sync PostHog for internal classification', bridge: 'Independent product population, not the next step after a contact' },
      { name: 'Project started (click proxy)', src: 'PostHog · first click since launch · test accounts excluded', n: D.proxy(from, to), note: 'Awaiting activation Action sync', separate: true, bridge: 'First create-project click per person; creation is not confirmed. This is not a sign-up cohort.' },
    ];
  };
  // Actual value of a targeted metric for a date range (used by the monthly goals).
  D.actual = (key, from, to) => {
    switch (key) {
      case 'landing_sessions': { const g = D.ga(from, to); return g ? g.sessions : null; }
      case 'unique_visitors': { const g = D.ga(from, to); return g ? g.users : null; }
      case 'engagement_rate': { const g = D.ga(from, to); return g ? g.rate : null; }
      case 'total_signups': return D.signups(from, to);
      case 'platform_signups': return D.accounts(from, to);
      case 'crm_contacts': return D.crmTotal(from, to);
      case 'new_people': return D.platform(from, to);
      case 'visit_to_signup_rate': return null; // Needs accounts linked to the measured session population.
      // Cost per external sign-up: the CEO efficiency question, target = the plan's paid_cps.
      case 'cps': return D.paidTotals(from, to).costForm;
      // Activation: share of new platform people whose first "Proyecto creado" action is in the window.
      case 'activation_7d': return null; // The Action has no linked signup/project dates or mature cohort.
      case 'total_impressions': return D.paidTotals(from, to).impressions;
      case 'ad_spend_budget': return D.paidTotals(from, to).spend;
      case 'clicks': return D.paidTotals(from, to).clicks;
      case 'ctr': return D.paidTotals(from, to).ctr;
      default: return null;
    }
  };

  // ---------- load and period
  A.load = async () => {
    S.loadedAt = Date.now();
    // Community links under their own campaign (channels.js separateCommunities), before any view reads the rows.
    try { const d = await A.api('api/data'); S.data = A.channels ? A.channels.separateCommunities(d) : d; A.render(); }
    catch (e) {
      if (e.message !== 'code') document.getElementById('view').innerHTML = `<section class="card">${U.empty('Could not load the data', `${U.esc(e.message)}. Reload the page; if it persists, check the app logs.`, 'triangle-exclamation')}</section>`;
    }
  };
  A.footer = () => {
    const last = ((S.data && S.data.sources) || []).filter((s) => s.last_sync).map((s) => s.last_sync).sort().pop();
    const mon = (A.months().find((m) => m.id === S.goalMonth) || {}).label || S.goalMonth;
    const dates = `${U.win(S.from, S.to)} (Month ${mon}${A.isMonthRange() ? '' : ', custom dates'})`;
    const tests = S.exInt ? 'Internal tests are left out of the HubSpot and PostHog numbers; GA4 traffic still includes them.' : 'Internal tests are included.';
    document.getElementById('foot').textContent = `Showing ${dates}, grouped ${D.grainName().toLowerCase()}. ${tests} Data last loaded ${last ? U.stamp(last) : 'never'}. Think4Ever Growth research.`;
    const ss = (S.data && S.data.sources) || [];
    document.getElementById('sources-foot').textContent = `${ss.filter((s) => s.state === 'connected').length} of ${ss.length} sources connected`;
  };
  A.setGrain = (v) => {
    const sel = document.getElementById('period');
    if (![...sel.options].some((o) => o.value === v)) v = 'week';
    sel.value = v;
    S.grain = v;
    // v2: the old key held 'day' for everyone, because boot saved the old default.
    A.store('t4e-growth-grain-v2', v);
    if (A.targets) A.targets.ensure(S.goalMonth);
    if (S.data) A.render();
  };
  // rerender=false lets the global Month set the range and render only once (from setGoalMonth).
  A.setRange = (from, to, persist = true, rerender = true) => {
    const valid = (s) => /^\d{4}-\d{2}-\d{2}$/.test(s || '') && !Number.isNaN(Date.parse(s));
    if (!valid(from) || !valid(to)) return;
    S.from = from < LAUNCH ? LAUNCH : from;
    S.to = to > U.today() ? U.today() : to < LAUNCH ? LAUNCH : to;
    if (S.from > S.to) S.from = S.to;
    document.getElementById('range-from').value = S.from;
    document.getElementById('range-to').value = S.to;
    if (persist) { A.store('t4e-growth-range-from', S.from); A.store('t4e-growth-range-to', S.to === U.today() ? 'today' : S.to); }
    if (!rerender) return;
    if (A.targets) A.targets.ensure(S.goalMonth);
    if (S.data) A.render();
  };

  // ---------- global Month (memory #141): one top-bar selector for the 500K goal, Executive, goal strips, Targets
  // AND the From/To range of every view: choosing a Month sets From/To to that calendar month (capped at
  // launch and today). From/To can still be narrowed by hand; the footer then says "Custom range".
  A.bogotaMonth = () => {
    const parts = Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone: 'America/Bogota', year: 'numeric', month: '2-digit' }).formatToParts(new Date()).map((p) => [p.type, p.value]));
    const month = `${parts.year}-${parts.month}`;
    return month < LAUNCH.slice(0, 7) ? LAUNCH.slice(0, 7) : month;
  };
  // Months from launch through the current Bogota month.
  A.months = () => {
    const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
    const end = A.bogotaMonth(), out = [];
    let ym = LAUNCH.slice(0, 7);
    while (ym <= end) {
      out.push({ id: ym, label: `${MON[Number(ym.slice(5)) - 1]} ${ym.slice(0, 4)}` });
      const [y, m] = ym.split('-').map(Number);
      ym = m === 12 ? `${y + 1}-01` : `${y}-${String(m + 1).padStart(2, '0')}`;
    }
    return out;
  };
  // Calendar range of a month 'YYYY-MM': day 1 to the last day, never before launch nor after today.
  A.monthRange = (month) => {
    const [y, m] = String(month).split('-').map(Number);
    const last = new Date(Date.UTC(y, m, 0)).getUTCDate();
    let from = `${month}-01`, to = `${month}-${String(last).padStart(2, '0')}`;
    if (from < LAUNCH) from = LAUNCH;
    if (to > U.today()) to = U.today();
    if (from > to) from = to;
    return { from, to };
  };
  A.isMonthRange = () => {
    if (!/^\d{4}-\d{2}$/.test(S.goalMonth || '')) return false;
    const r = A.monthRange(S.goalMonth);
    return S.from === r.from && S.to === r.to;
  };
  // Overview funnel window from the top-bar Group by, always ending at To (capped at launch and today):
  // Daily = the To day, Weekly = last 7 days, Bi-weekly = last 14 days, Monthly = the selected Month (From -> To),
  // Quarterly = last 3 months, Yearly = since launch. Other views keep using From/To as they are.
  A.grainWindow = (grain = D.grain(), from = S.from, to = S.to) => {
    let end = to > U.today() ? U.today() : to;
    if (end < LAUNCH) end = LAUNCH;
    const back = (days) => { const t = new Date(`${end}T00:00:00Z`); t.setUTCDate(t.getUTCDate() - days); return t.toISOString().slice(0, 10); };
    let start;
    if (grain === 'day') start = end;
    else if (grain === 'week') start = back(6);
    else if (grain === 'biweek') start = back(13);
    else if (grain === 'quarter') {
      const [y, m, d] = end.split('-').map(Number);
      start = new Date(Date.UTC(y, m - 1 - 3, d + 1)).toISOString().slice(0, 10);
    } else if (grain === 'year') start = LAUNCH;
    else start = from || end;
    if (start < LAUNCH) start = LAUNCH;
    if (start > end) start = end;
    return { grain, from: start, to: end };
  };
  // Overview window. Dates typed in From/To win (S.ovWin = 'range'): the window is exactly From -> To,
  // whatever Group by says. Picking a Group by option or a Month returns to the presets above.
  A.overviewWindow = () => {
    if (S.ovWin !== 'range') return { mode: 'grain', ...A.grainWindow() };
    let to = S.to > U.today() ? U.today() : S.to;
    if (to < LAUNCH) to = LAUNCH;
    let from = S.from < LAUNCH ? LAUNCH : S.from;
    if (from > to) from = to;
    return { mode: 'range', grain: D.grain(), from, to };
  };
  A.setGoalMonth = (month, persist = true) => {
    const list = A.months();
    if (!list.some((m) => m.id === month)) month = A.bogotaMonth();
    S.goalMonth = month;
    S.ovWin = 'grain';
    const sel = document.getElementById('month-pick');
    sel.innerHTML = list.map((m) => `<option value="${U.esc(m.id)}"${m.id === month ? ' selected' : ''}>${U.esc(m.label)}</option>`).join('');
    sel.value = month;
    if (persist) A.store('t4e-growth-month', month);
    const r = A.monthRange(month);
    A.setRange(r.from, r.to, persist, false);
    if (A.targets) A.targets.ensure(month, false, 'LATAM');
    if (S.data) A.render();
  };

  // The filters say their state in words (2026-12-07): dates that are not the whole Month read "Custom dates" with a
  // Whole month button, and the summary line says what the page shows (on a phone it is the button that opens the
  // filters). router.js calls this on every render. Executive hides the dates, Group by and tests, so it shows the Month.
  A.syncFilters = () => {
    const custom = !A.isMonthRange();
    const field = document.getElementById('range-field');
    if (field && field.classList) field.classList.toggle('is-custom', custom);
    const label = document.getElementById('range-label');
    if (label) label.textContent = custom ? 'Custom dates' : 'Dates';
    const reset = document.getElementById('range-reset');
    if (reset) reset.hidden = !custom;
    const summary = document.getElementById('filter-summary');
    if (!summary) return;
    const mon = (A.months().find((m) => m.id === S.goalMonth) || {}).label || S.goalMonth;
    summary.textContent = (A.route ? A.route(S.tab).base : S.tab) === 'executive' ? mon : `${U.win(S.from, S.to)} · ${D.grainName()} · tests ${S.exInt ? 'excluded' : 'included'}`;
  };

  // ---------- header controls
  document.getElementById('range-reset').addEventListener('click', () => A.setGoalMonth(S.goalMonth));
  document.getElementById('filter-toggle').addEventListener('click', (e) => {
    const btn = e.currentTarget, bar = btn.closest('.topbar');
    const open = !bar.classList.contains('filters-open');
    bar.classList.toggle('filters-open', open);
    btn.setAttribute('aria-expanded', String(open));
  });
  document.getElementById('period').addEventListener('change', (e) => { S.ovWin = 'grain'; A.setGrain(e.target.value); });
  document.getElementById('month-pick').addEventListener('change', (e) => A.setGoalMonth(e.target.value));
  for (const id of ['range-from', 'range-to']) document.getElementById(id).addEventListener('change', () => { S.ovWin = 'range'; A.setRange(document.getElementById('range-from').value, document.getElementById('range-to').value); });
  document.getElementById('ex-int').addEventListener('change', (e) => {
    S.exInt = e.target.checked; A.store('t4e-growth-exclude-internal', S.exInt ? '1' : '0');
    if (S.data) A.render();
  });
  document.getElementById('theme-btn').addEventListener('click', () => {
    const root = document.documentElement;
    root.dataset.theme = root.dataset.theme === 'light' ? 'dark' : 'light';
    A.store('t4e-growth-theme', root.dataset.theme);
  });
  document.getElementById('logout-btn').addEventListener('click', A.logout);

  // ---------- boot
  (() => {
    S.exInt = A.store('t4e-growth-exclude-internal') !== '0';
    document.getElementById('ex-int').checked = S.exInt;
    const hash = location.hash.slice(1);
    const storedTab = A.store('t4e-growth-tab');
    S.tab = A.resolve(hash || (storedTab && storedTab !== 'overview' ? storedTab : 'executive'));
    for (const id of ['range-from', 'range-to']) { document.getElementById(id).min = LAUNCH; document.getElementById(id).max = U.today(); }
    // On a computer the help line of each filter is its tooltip (app.css hides the line there; a phone shows it).
    if (document.querySelectorAll) document.querySelectorAll('.filter-field').forEach((f) => { const h = f.querySelector('.filter-help'); if (h) f.title = h.textContent; });
    // The saved Month decides the From/To range on boot (whole calendar month, capped at today).
    A.setGoalMonth(A.store('t4e-growth-month') || A.bogotaMonth(), false);
    A.setGrain(A.store('t4e-growth-grain-v2') || 'week');
    A.render();
    A.load();
    // The page reads api/data once when it opens, so a tab left open (a phone keeps one for hours) kept showing that
    // moment (2026-12-14: Google Ads read "No Google Ads configuration yet" long after the sync that had emptied it for a
    // few seconds). Coming back to the tab 10 minutes or more after the last load reads the data again.
    const refresh = () => { if (document.visibilityState === 'visible' && S.loadedAt && Date.now() - S.loadedAt >= 10 * 60 * 1000) A.load(); };
    if (typeof document.addEventListener === 'function') document.addEventListener('visibilitychange', refresh);
    if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') window.addEventListener('pageshow', (e) => { if (e && e.persisted) refresh(); });
    // The role decides which controls show; the server enforces the same rule on every write.
    A.api('api/me').then((me) => {
      S.me = me;
      document.body.dataset.role = me.role || 'admin';
      document.getElementById('user-name').textContent = me.user || 'Signed in';
      document.getElementById('user-role').textContent = { admin: 'Research · full access', read: 'View only · targets', ads: 'View · ad loader' }[me.role] || '';
      document.getElementById('user-avatar').textContent = String(me.user || '?').slice(0, 2);
    }).catch(() => {});
  })();
})(window.App);
