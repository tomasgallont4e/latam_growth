'use strict';
// Shared by the browser (App.productPeopleSteps) and Node (lib/productPeople.js), like productUsage.js.
// What each portal user did and how far they got (asked 2026-12-16: "no estoy viendo qué hace cada usuario, ni hasta
// dónde llegó"). One row per PostHog person with portal events; the steps below are the portal's own events in the
// order a user meets them. Times are epoch seconds (UTC); the view writes them in Bogota.
(function (root) {
  // The furthest step is the highest one with its event, even when an earlier event is missing (an import can skip
  // the first-step choice). "Builder" follows the dashboard's builder rule: analysis_ready, project_imported, ui_built
  // or deploy_completed.
  const STEPS = [
    { key: 'account', label: 'Account created', events: ['account_created'] },
    { key: 'onboarding', label: 'Onboarding done', events: ['onboarding_completed'] },
    { key: 'project', label: 'Project created', events: ['project_created'] },
    { key: 'choice', label: 'First step chosen', events: ['first_step_chosen'] },
    { key: 'idea', label: 'Idea sent or app imported', events: ['idea_submitted', 'project_imported'] },
    { key: 'analysis', label: 'Analysis ready', events: ['analysis_ready'] },
    { key: 'ui', label: 'UI built', events: ['ui_built'] },
    { key: 'deploy', label: 'Deployed', events: ['deploy_completed'] },
  ];
  const CHOICE = { design: 'Design', analyze: 'Analyze', harden: 'Harden' };
  // Events read for each person (the step events, activity, credits, payments and the problems users hit).
  const EVENTS = ['account_created', 'signed_in', 'onboarding_completed', 'project_created', 'first_step_chosen', 'idea_submitted',
    'project_imported', 'analysis_ready', 'ui_built', 'deploy_started', 'deploy_completed', 'credits_used', 'subscription_started',
    'subscription_cancelled', 'workspace_load_slow', 'workspace_load_failed', 'sign_in_failed', 'import_failed', '$rageclick', '$pageview'];
  const PROBLEMS = [
    ['slow', 'workspace_load_slow', 'Slow workspace load'],
    ['failed', 'workspace_load_failed', 'Workspace did not load'],
    ['signin', 'sign_in_failed', 'Sign-in failed'],
    ['import', 'import_failed', 'Import failed'],
    ['rage', '$rageclick', 'Rage clicks'],
  ];
  // Plain names for the timeline.
  const EVENT_LABEL = {
    account_created: 'Account created', signed_in: 'Signed in', onboarding_completed: 'Onboarding done', project_created: 'Project created',
    first_step_chosen: 'First step chosen', idea_submitted: 'Idea sent', project_imported: 'App imported', analysis_ready: 'Analysis ready',
    ui_built: 'UI built', deploy_started: 'Deploy started', deploy_completed: 'Deployed', credits_used: 'Credits used',
    subscription_started: 'Subscription started', subscription_cancelled: 'Subscription cancelled', workspace_load_slow: 'Slow workspace load',
    workspace_load_failed: 'Workspace did not load', sign_in_failed: 'Sign-in failed', import_failed: 'Import failed', $rageclick: 'Rage click',
    $pageview: 'Page view', $exception: 'Error in the page', account_verified: 'Email verified', registration_started: 'Registration started',
    marketing_page_viewed: 'Marketing page viewed', marketing_cta_clicked: 'Marketing button clicked', build_finished: 'Build finished',
    launch_banner_viewed: 'Launch banner viewed', workspace_load_ok: 'Workspace loaded',
  };

  const num = (v) => (Number.isFinite(Number(v)) ? Number(v) : 0);
  // PostHog gives 1970 (0 or a few hours around it) for "no such event": anything before 2001 is no time.
  const when = (v) => (num(v) > 1e9 ? num(v) : null);

  // Index of the furthest step (0 = account created … 7 = deployed), -1 when no step event is known.
  function stepIndex(row) {
    const t = (row && row.t) || {};
    for (let i = STEPS.length - 1; i >= 0; i--) if (when(t[STEPS[i].key])) return i;
    return -1;
  }
  const isBuilder = (row) => {
    const t = (row && row.t) || {};
    return !!(when(t.analysis) || when(t.imported) || when(t.ui) || when(t.deploy));
  };

  // People per furthest step: reached = got to the step or further; stopped = the step is their furthest.
  function funnel(rows) {
    const list = rows || [];
    const at = STEPS.map(() => 0);
    let none = 0;
    for (const r of list) { const i = stepIndex(r); if (i < 0) none++; else at[i]++; }
    let further = 0;
    const out = STEPS.map((s, i) => ({ ...s, index: i, stopped: at[i], reached: 0 }));
    for (let i = STEPS.length - 1; i >= 0; i--) { further += at[i]; out[i].reached = further; }
    return { total: list.length, none, steps: out };
  }

  // Consecutive events of one kind become one line (40 credits_used in a row are one line with the sum).
  function groupTimeline(events) {
    const out = [];
    for (const e of events || []) {
      const last = out[out.length - 1];
      const key = e.e === '$pageview' ? `${e.e}|${(e.p && e.p.path) || ''}` : e.e;
      if (last && last.key === key && (e.e === 'credits_used' || e.e === 'signed_in' || e.e === '$pageview' || e.e === '$rageclick' || e.e === 'workspace_load_slow')) {
        last.n++;
        last.to = e.t;
        if (e.e === 'credits_used') last.amount += num(e.p && e.p.amount);
        if (e.p && e.p.left != null) last.left = e.p.left;
        continue;
      }
      out.push({ key, e: e.e, from: e.t, to: e.t, n: 1, p: e.p || {}, amount: e.e === 'credits_used' ? num(e.p && e.p.amount) : 0, left: e.p && e.p.left != null ? e.p.left : null });
    }
    return out;
  }

  // Idea to analysis ready by device (asked 2026-12-19: "how come they complete the concept more from the phone than the
  // desktop?"). Users with idea_submitted; reached = an analysis_ready at or after their first idea. Device = the last
  // device their browser showed, because the idea and the analysis are server events with no device. Traffic groups as
  // in the idea funnel check: Meta Audience Network (utm_source an) and Google Search (google / cpc), first touch.
  // By campaign (asked 2026-12-20: "lo de devices quiero que quede por campaña para cada campaña"): the same split for
  // each first-touch utm_campaign of the section, most users first; utm_campaign is grouped without regard to case.
  const DEVICES = [['Mobile', 'Phone'], ['Desktop', 'Computer'], ['Tablet', 'Tablet'], ['', 'No device data']];
  const TRAFFIC = [['meta_an', 'Meta Audience Network'], ['google_cpc', 'Google Search'], ['other', 'Everything else']];
  function traffic(row) {
    const s = String((row && row.source) || '').toLowerCase(), m = String((row && row.medium) || '').toLowerCase();
    return s === 'an' ? 'meta_an' : s === 'google' && m === 'cpc' ? 'google_cpc' : 'other';
  }
  function deviceSplit(rows) {
    const cell = () => ({ people: 0, reached: 0 });
    const by = new Map(DEVICES.map(([k]) => [k, cell()]));
    const grid = new Map(TRAFFIC.map(([k]) => [k, new Map(DEVICES.map(([d]) => [d, cell()]))]));
    const switched = cell();
    const camps = new Map();
    let total = 0, reached = 0;
    for (const r of rows || []) {
      const t = (r && r.t) || {}, idea = when(t.ideasent);
      if (!idea) continue;
      const last = when(t.analysis_last) || when(t.analysis);
      const ok = !!(last && last >= idea);
      const dev = (r.device && r.device.last) || '', d = by.has(dev) ? dev : '';
      const add = (c) => { c.people++; if (ok) c.reached++; };
      total++; if (ok) reached++;
      add(by.get(d));
      add(grid.get(traffic(r)).get(d));
      if (r.device && r.device.first === 'Mobile' && d === 'Desktop') add(switched);
      const ck = String(r.campaign || '').trim().toLowerCase();
      if (!camps.has(ck)) camps.set(ck, { key: ck, name: String(r.campaign || '').trim(), all: cell(), by: new Map(DEVICES.map(([k]) => [k, cell()])) });
      const cg = camps.get(ck);
      add(cg.all); add(cg.by.get(d));
    }
    return {
      total, reached, switched,
      devices: DEVICES.map(([key, label]) => ({ key, label, ...by.get(key) })),
      traffic: TRAFFIC.map(([key, label]) => ({ key, label, devices: DEVICES.map(([d, dl]) => ({ key: d, label: dl, ...grid.get(key).get(d) })) })),
      campaigns: [...camps.values()]
        .sort((a, b) => b.all.people - a.all.people || b.all.reached - a.all.reached || a.key.localeCompare(b.key))
        .map((c) => ({ key: c.key, name: c.name, ...c.all, devices: DEVICES.map(([d, dl]) => ({ key: d, label: dl, ...c.by.get(d) })) })),
    };
  }

  const api = { STEPS, CHOICE, EVENTS, PROBLEMS, EVENT_LABEL, DEVICES, TRAFFIC, stepIndex, isBuilder, funnel, groupTimeline, traffic, deviceSplit };
  if (typeof module === 'object' && module.exports) module.exports = api;
  else if (root && root.App) root.App.productPeopleSteps = api;
})(typeof window !== 'undefined' ? window : this);
