'use strict';
(function (A) {
  const state = { ready: null, model: '', statusRequested: false, statusError: '', question: '', answer: '', answerPeriod: null, error: '', loading: false, insightKey: '', insightStatus: 'idle', insightText: '', insightData: null, insightError: '', insightPeriod: '', insightSeq: 0, insightPreparing: false, tab: 'all' };
  const finite = (value) => value == null || value === '' || !Number.isFinite(Number(value)) ? null : Number(value);
  // Every campaign and all of Think4Ever (2026-12-09), read for the Overview funnel window (A.campaignBrief,
  // views/campaign.js). Built once per data load, window, goal month and test filter: the page asks for it on every render.
  let briefsKey = '', briefsValue = [];
  const tabs = () => [{ key: 'all', name: 'All of Think4Ever' }, ...((A.channels && A.channels.CAMPAIGNS) || []).map((c) => ({ key: c.key, name: c.name }))];
  function campaignBriefs() {
    if (!A.campaignBrief || !A.overviewWindow || !A.channels) return [];
    const S = A.S, w = A.overviewWindow();
    const key = JSON.stringify([S.data && S.data.generated_at, w.from, w.to, S.goalMonth, !!S.exInt]);
    if (key === briefsKey) return briefsValue;
    const out = [];
    for (const t of tabs()) {
      try { out.push(A.campaignBrief(t.key, w.from, w.to)); } catch (e) { out.push({ key: t.key, name: t.name, status: 'live', from: w.from, to: w.to, funnel: [], error: 'Could not be read' }); }
    }
    briefsKey = key; briefsValue = out;
    return out;
  }
  function context() {
    const S = A.S, D = A.D, ga = D.ga() || {}, paid = D.paidTotals() || {};
    const countries = new Map();
    for (const row of D.gaCountries() || []) {
      const name = String(row.country || '').trim();
      if (name) countries.set(name, { country: name, sessions: finite(row.sessions), signups: null, accounts_created: null });
    }
    for (const [country, count] of Object.entries(D.accountsCountries() || {})) {
      const name = String(country || '').trim();
      if (!name) continue;
      const row = countries.get(name) || { country: name, sessions: null, signups: null, accounts_created: null };
      row.signups = finite(count); countries.set(name, row);
    }
    const funnel = A.platformFunnels && A.platformFunnels.summary ? A.platformFunnels.summary() : null;
    const executiveSummary = A.aggregateFunnel && A.aggregateFunnel.summary ? A.aggregateFunnel.summary() : null;
    const accountOutcome = D.outcome('accounts_created');
    const projectOutcome = D.outcome('projects_created');
    const hubspotTotals = D.channels() || [];
    const hubspotChannels = (A.charts.CHANNELS || []).map((channel, i) => ({ channel: channel.name, sessions: finite(hubspotTotals[i]) })).filter((row) => row.sessions > 0);
    return {
      period: { from: S.from, to: S.to, grouping: D.grainName(), cutoff: executiveSummary && executiveSummary.period.cutoff },
      internal_tests_excluded: !!S.exInt,
      previous_period_available: typeof D.prev === 'function' && !!D.prev(),
      funnel_name: funnel ? funnel.name : null,
      kpis: {
        ga4_sessions: finite(ga.sessions), ga4_users: finite(ga.users),
        ga4_engaged_sessions: finite(ga.engaged), ga4_engagement_rate: finite(ga.rate),
        hubspot_sessions: finite(D.sessions()), hubspot_contacts: finite(D.crmTotal()),
        posthog_accounts_created: accountOutcome && accountOutcome.status === 'loaded' ? finite(accountOutcome.value) : null,
        posthog_accounts_created_since_launch: accountOutcome && accountOutcome.status === 'loaded' ? finite(D.outcome('accounts_created', A.LAUNCH || S.from, S.to)?.value) : null,
        posthog_signups: finite(D.signups()),
        posthog_projects_created: projectOutcome && projectOutcome.status === 'loaded' ? finite(projectOutcome.value) : null,
        posthog_accounts_with_project: null,
        posthog_project_activation_14d: null,
        posthog_registration_starts: finite(D.registrations()),
        posthog_project_create_clicks: finite(D.proxy()),
        posthog_new_observed_people: finite(D.platform()),
        goal_500k_target: finite(S.data && S.data.goalPlan && S.data.goalPlan.verified_users),
        paid_spend: finite(paid.spend), paid_clicks: finite(paid.clicks),
        paid_sessions: finite(paid.sessions), paid_contacts: finite(paid.forms),
      },
      ga4_channels: (D.gaChannels() || []).slice(0, 10).map((row) => ({ channel: row.channel, sessions: finite(row.sessions), engaged_sessions: finite(row.engaged_sessions) })),
      hubspot_channels: hubspotChannels,
      countries: [...countries.values()].sort((a, b) => ((b.sessions || 0) + (b.signups || 0) + (b.accounts_created || 0)) - ((a.sessions || 0) + (a.signups || 0) + (a.accounts_created || 0))).slice(0, 10),
      posthog_funnel: funnel ? (funnel.steps || []).slice(0, 10).map((step) => ({ step: step.name, persons: finite(step.n), median_seconds: finite(step.median_seconds) })) : [],
      executive_funnel: executiveSummary,
      // The 7-step funnel exactly as the Overview draws it (same window and numbers the reader sees).
      overview_funnel: A.overviewFunnel ? A.overviewFunnel() : null,
      campaigns: campaignBriefs(),
    };
  }
  function inlineMarkdown(value) {
    return A.ui.esc(value).replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>').replace(/`([^`]+)`/g, '<code>$1</code>');
  }
  function richText(value) {
    const out = []; let list = false;
    const closeList = () => { if (list) { out.push('</ul>'); list = false; } };
    for (const raw of String(value || '').split(/\r?\n/)) {
      const line = raw.trim();
      if (!line) { closeList(); continue; }
      const h2 = /^##\s+(.+)$/.exec(line), h3 = /^###\s+(.+)$/.exec(line), item = /^[-*]\s+(.+)$/.exec(line);
      if (h2) { closeList(); out.push(`<h3>${inlineMarkdown(h2[1])}</h3>`); }
      else if (h3) { closeList(); out.push(`<h4>${inlineMarkdown(h3[1])}</h4>`); }
      else if (item) { if (!list) { out.push('<ul>'); list = true; } out.push(`<li>${inlineMarkdown(item[1])}</li>`); }
      else { closeList(); out.push(`<p>${inlineMarkdown(line)}</p>`); }
    }
    closeList();
    return out.join('');
  }
  function cardStatus() {
    // The findings name their own model under the panel; this one answers the follow-up questions.
    if (state.ready === true) return `Ready · follow-ups on ${A.ui.esc(state.model || 'Anthropic')}`;
    if (state.ready === false) return 'Not configured · set ANTHROPIC_API_KEY in the Think4Ever service variables.';
    return state.statusError ? 'Assistant setup could not be checked.' : 'Checking assistant setup…';
  }
  // The decision goes first and stands out; then one tab per campaign (all of Think4Ever first) with what works, what
  // does not and what to do next. The tab picked is also what follow-up questions are about (focus).
  const VERDICT = { working: ['good', 'Working'], mixed: ['warn', 'Mixed'], not_working: ['bad', 'Not working'], too_early: ['neutral', 'Too early'] };
  const tabName = (key) => (tabs().find((t) => t.key === key) || { name: key }).name;
  function insightReport(x) {
    const e = A.ui.esc;
    const keys = x.sections.map((sec) => sec.campaign);
    const pick = keys.includes(state.tab) ? state.tab : keys[0];
    const sec = x.sections.find((s) => s.campaign === pick);
    const pill = (v) => { const [cls, word] = VERDICT[v] || VERDICT.mixed; return `<span class="insight-verdict v-${cls}">${e(word)}</span>`; };
    const list = (cls, title, items, empty) => `<div class="insight-col ${cls}"><h4>${e(title)}</h4>${items.length ? `<ul>${items.map((t) => `<li>${e(t)}</li>`).join('')}</ul>` : `<p class="insight-none">${e(empty)}</p>`}</div>`;
    const tabsHtml = `<div class="insight-tabs" role="tablist" aria-label="Campaign">${x.sections.map((s) => `<button type="button" role="tab" class="insight-tab${s.campaign === pick ? ' on' : ''}" aria-selected="${s.campaign === pick}" data-insight-tab="${e(s.campaign)}">${e(tabName(s.campaign))} ${pill(s.verdict)}</button>`).join('')}</div>`;
    return `<div class="insight-suggestion" role="note"><span class="insight-kicker">Decision for this week</span><p>${e(x.decision)}</p></div>${tabsHtml}`
      + `<div class="insight-section" role="tabpanel"><p class="insight-headline">${pill(sec.verdict)} <b>${e(sec.headline)}</b></p><div class="insight-cols">`
      + list('c-good', "What's working", sec.working, 'Nothing clear yet.') + list('c-bad', "What's not working", sec.not_working, 'Nothing clear yet.') + list('c-next', 'Next steps', sec.next_steps, 'No action yet.')
      + '</div></div>';
  }
  function insightPanel() {
    if (state.ready === false) return '<div class="growth-insight-state">Overview insights need the server-side ANTHROPIC_API_KEY.</div>';
    if (state.insightStatus === 'loading' || state.insightPreparing) return '<div class="growth-insight-state" role="status">Reviewing every campaign… about a minute.</div>';
    if (state.insightStatus === 'error') return `<div class="growth-insight-state growth-assistant-error" role="alert">${A.ui.esc(state.insightError || 'Insights could not be generated.')}</div><button class="btn btn-secondary btn-sm" type="button" data-insights-retry>Retry insights</button>`;
    if (state.insightStatus === 'ready' && state.insightText) return `${state.insightData ? insightReport(state.insightData) : `<div class="growth-assistant-report">${richText(state.insightText)}</div>`}<div class="growth-insight-meta">Funnel window · ${A.ui.esc(state.insightPeriod)}${state.insightModel ? ` · ${A.ui.esc(state.insightModel)}` : ''}</div><button class="btn btn-ghost btn-sm" type="button" data-insights-retry>Refresh insights</button>`;
    return '<div class="growth-insight-state">Insights will be generated automatically for this Overview period.</div>';
  }
  function render() {
    const U = A.ui;
    const answer = state.answer
      ? `<div class="growth-assistant-answer" aria-live="polite"><b>Follow-up · ${U.esc(state.answerPeriod || '')}</b><div>${richText(state.answer)}</div></div>`
      : state.error ? `<div class="growth-assistant-error" role="alert">${U.esc(state.error)}</div>`
        : state.loading ? '<div class="growth-assistant-answer" aria-live="polite">Thinking about your question…</div>' : '';
    const disabled = state.loading || state.ready === false ? ' disabled' : '';
    const body = `<div class="growth-assistant-status" role="status">${U.esc(cardStatus())}</div>
      <section class="growth-insights" aria-label="Automatic Overview insights"><div class="growth-insights-heading"><div><b>Campaign review</b><span>What is working, what is not and what to do next, for each campaign and all of Think4Ever</span></div>${state.insightStatus === 'loading' ? '<span class="insight-pulse">Analyzing</span>' : ''}</div>
        ${insightPanel()}</section>
      <form id="growth-assistant-form" class="growth-assistant-form">
        <div class="growth-assistant-ask"><label for="growth-assistant-question">Ask a follow-up</label>
          <label class="field growth-assistant-focus"><span>About</span><select id="growth-assistant-focus" name="focus" aria-label="Campaign the question is about">${tabs().map((t) => `<option value="${U.esc(t.key)}"${t.key === state.tab ? ' selected' : ''}>${U.esc(t.name)}</option>`).join('')}</select></label></div>
        <textarea id="growth-assistant-question" name="question" maxlength="800" rows="2" placeholder="Which platform should get more budget, and which piece should we stop?" required>${U.esc(state.question)}</textarea>
        <div class="growth-assistant-actions"><button class="btn btn-primary" type="submit"${disabled}>Ask assistant</button>
          <button class="btn btn-secondary" type="button" data-assistant-prompt="Where should the next dollar go? Compare cost per account by platform, piece and country for this campaign, and say what to scale and what to stop.">Where to spend</button>
          <button class="btn btn-secondary" type="button" data-assistant-prompt="Compare this window with the one before: which funnel steps and costs moved, and what explains it from the data?">What changed</button>
          <button class="btn btn-secondary" type="button" data-assistant-prompt="Review the 7-step funnel of this campaign: which step loses the most versus the previous one, what explains it from the data, and what to verify next.">Review funnel</button></div>
      </form>
      ${answer}<p class="growth-assistant-note">The review runs automatically when the data or the funnel window changes, and reads every campaign: funnel, ad platforms, channels, pieces, countries, Google Ads campaigns and the month goal, against the window just before. It sends aggregated data to Anthropic, not raw person records. This app does not save the conversation; 10 requests per minute. Do not include personal data or API keys in follow-up questions.</p>`;
    return U.card({ cls: 'chart-card growth-assistant-card', title: 'Growth assistant', sub: 'Follows each campaign and all of Think4Ever in the funnel window.', body });
  }
  async function ask(question, focus = state.tab) {
    const snapshot = context();
    const w = snapshot.overview_funnel || snapshot.period;
    state.question = String(question || '').trim(); state.loading = true; state.answer = ''; state.error = ''; state.answerPeriod = `${tabName(focus)} · ${w.window || `${snapshot.period.from} to ${snapshot.period.to}`}`;
    try {
      const result = await A.api('api/assistant/ask', { method: 'POST', body: JSON.stringify({ mode: 'question', question: state.question, focus, context: snapshot }) });
      state.answer = String(result.answer || '');
      return result;
    } catch (error) {
      state.error = error.message || 'The assistant could not answer.';
      throw error;
    } finally { state.loading = false; }
  }
  function rerender() { if (A.S.tab === 'overview' && typeof A.render === 'function') A.render(); }
  async function generateInsights(force = false) {
    if (state.ready !== true || state.insightPreparing || (!force && state.insightStatus === 'loading')) return;
    state.insightPreparing = true;
    try { if (A.platformFunnels && A.platformFunnels.ensureSummary) await A.platformFunnels.ensureSummary(); } catch { /* Overview metrics can still be analyzed without the funnel */ }
    try { if (A.aggregateFunnel && A.aggregateFunnel.ensure) await A.aggregateFunnel.ensure(); } catch { /* the all-channel funnel keeps its unavailable steps */ }
    const snapshot = context(), key = JSON.stringify(snapshot);
    state.insightPreparing = false;
    if (!force && key === state.insightKey && ['loading', 'ready', 'error'].includes(state.insightStatus)) return;
    state.insightKey = key; state.insightStatus = 'loading'; state.insightText = ''; state.insightData = null; state.insightError = '';
    // The findings describe the funnel card, so they carry its window and country, not From/To.
    const of = snapshot.overview_funnel;
    state.insightPeriod = of ? `${of.window} · ${of.country} · ${of.set_by}` : `${snapshot.period.from} to ${snapshot.period.to}`;
    const sequence = ++state.insightSeq;
    rerender();
    try {
      const result = await A.api('api/assistant/ask', { method: 'POST', body: JSON.stringify({
        mode: 'insights', question: 'Review each campaign and all of Think4Ever for the team: the one decision for this week, then for each campaign what is working, what is not and what to do next.', context: snapshot,
      }) });
      if (sequence !== state.insightSeq) return;
      if (JSON.stringify(context()) !== key) {
        state.insightKey = ''; state.insightStatus = 'idle'; rerender(); return;
      }
      state.insightText = String(result.answer || '');
      state.insightModel = String(result.model || '');
      state.insightData = result.insights && result.insights.decision && Array.isArray(result.insights.sections) && result.insights.sections.length ? result.insights : null;
      state.insightStatus = state.insightText ? 'ready' : 'error';
      if (!state.insightText) state.insightError = 'The model returned no findings.';
    } catch (error) {
      if (sequence !== state.insightSeq) return;
      state.insightStatus = 'error'; state.insightError = error.message || 'Insights could not be generated.';
    } finally { if (sequence === state.insightSeq) rerender(); }
  }
  function mount(el) {
    el.addEventListener('submit', async (event) => {
      if (event.target.id !== 'growth-assistant-form') return;
      event.preventDefault();
      const form = new FormData(event.target);
      const question = String(form.get('question') || '').trim();
      if (!question || state.loading || state.ready === false) return;
      if (tabs().some((t) => t.key === form.get('focus'))) state.tab = form.get('focus');
      const pending = ask(question, state.tab);
      if (A.S.tab === 'overview') A.render();
      try { await pending; } catch { /* the safe message is kept in state */ }
      if (A.S.tab === 'overview') A.render();
    });
    el.addEventListener('change', (event) => {
      if (event.target.id !== 'growth-assistant-focus') return;
      state.question = String((document.getElementById('growth-assistant-question') || {}).value || state.question);
      state.tab = event.target.value; rerender();
    });
    el.addEventListener('click', (event) => {
      if (event.target.closest('[data-insights-retry]')) { state.insightStatus = 'idle'; state.insightKey = ''; void generateInsights(true); return; }
      const tab = event.target.closest('[data-insight-tab]');
      if (tab) { state.question = String((document.getElementById('growth-assistant-question') || {}).value || state.question); state.tab = tab.dataset.insightTab; rerender(); return; }
      const button = event.target.closest('[data-assistant-prompt]');
      if (!button) return;
      state.question = button.dataset.assistantPrompt || '';
      rerender();
      document.getElementById('growth-assistant-question')?.focus();
    });
    if (!state.statusRequested) {
      state.statusRequested = true;
      A.api('api/assistant/status').then((info) => {
        state.ready = !!info.ready; state.model = String(info.model || '');
        if (state.ready) void generateInsights();
      }).catch((error) => { state.statusError = error.message || 'unavailable'; })
        .finally(() => rerender());
    } else if (state.ready === true) void generateInsights();
  }
  A.assistant = { context, render, ask, generateInsights, mount, state, richText, campaignBriefs };
})(window.App);