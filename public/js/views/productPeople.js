'use strict';
/* What each user did and how far they got, at the top of Product usage (asked 2026-12-16: "no estoy viendo qué hace
   cada usuario, ni hasta dónde llegó"). Read live from PostHog through api/product/people (lib/productPeople.js, cached
   5 minutes, today included); a row opens that user's events from api/product/person. One campaign at a time: the
   user's first-touch campaign, as everywhere in Product usage. Times are Bogota. */
(function (A) {
  const STEP_MAX = 8;
  const PP = { days: 7, who: 'new', stop: 'all', q: '', sort: 'last', show: 100, open: new Set(), key: null, status: 'idle', data: null, error: '', tl: new Map() };
  const WINDOWS = [[1, 'Last 24 hours'], [7, 'Last 7 days'], [30, 'Last 30 days'], [90, 'Last 90 days']];
  const SORTS = { last: 'Last seen first', created: 'Newest sign-up first', step: 'Furthest step first', credits: 'Most credits first' };
  const PAGE = 100;

  const S = () => A.productPeopleSteps;
  const iso = (t) => (t ? new Date(t * 1000).toISOString() : '');
  const at = (t) => (t ? A.ui.bogota(iso(t)) : '–');
  function ago(t) {
    if (!t) return '';
    const m = Math.max(0, Math.round(Date.now() / 1000 - t) / 60);
    if (m < 1) return 'just now';
    if (m < 60) return `${Math.round(m)} min ago`;
    if (m < 48 * 60) return `${Math.round(m / 60)} h ago`;
    return `${Math.round(m / 1440)} days ago`;
  }
  const plural = (n, one, many) => `${A.ui.fmt(n)} ${n === 1 ? one : many}`;

  function load() {
    if (PP.key === PP.days && PP.status !== 'idle') return;
    const days = PP.days;
    PP.key = days; PP.status = 'loading'; PP.data = null; PP.error = '';
    A.api(`api/product/people?days=${days}`).then((d) => {
      if (PP.key !== days) return;
      PP.status = 'loaded'; PP.data = d || {};
      (A.renderSoon || A.render)();
    }).catch((e) => {
      if (PP.key !== days) return;
      PP.status = 'error'; PP.error = (e && e.message) || 'request failed';
      (A.renderSoon || A.render)();
    });
  }

  // The campaign's people: first-touch campaign of the section (LATAM = no other campaign, untagged included).
  function scoped() {
    const key = A.S.campaign || 'latam';
    const all = (PP.data && PP.data.people) || [];
    const since = (PP.data && PP.data.since) || 0;
    const mine = all.filter((r) => A.channels.campaignKey(r.campaign) === key);
    const rows = PP.who === 'new' ? mine.filter((r) => r.created && r.created >= since) : mine;
    return { key, rows, mine, since };
  }
  function filtered(rows) {
    const st = S(), q = PP.q.trim().toLowerCase();
    let f = rows.filter((r) => {
      const i = st.stepIndex(r);
      if (PP.stop === 'builders' && !st.isBuilder(r)) return false;
      if (PP.stop === 'not_builders' && st.isBuilder(r)) return false;
      if (/^\d+$/.test(PP.stop) && i !== Number(PP.stop)) return false;
      if (PP.stop === 'none' && i !== -1) return false;
      if (PP.stop === 'problems' && !Object.values(r.problems || {}).some((n) => n > 0)) return false;
      return !q || [r.email, r.uid, r.campaign, r.source, r.medium, r.content, r.country, r.choice, r.plan].some((v) => String(v || '').toLowerCase().includes(q));
    });
    const by = {
      last: (a, b) => (b.last_seen || 0) - (a.last_seen || 0),
      created: (a, b) => (b.created || 0) - (a.created || 0),
      step: (a, b) => st.stepIndex(b) - st.stepIndex(a) || (b.last_seen || 0) - (a.last_seen || 0),
      credits: (a, b) => (b.credits || 0) - (a.credits || 0) || (b.last_seen || 0) - (a.last_seen || 0),
    };
    f = f.slice().sort(by[PP.sort] || by.last);
    return f;
  }

  function stepCell(r) {
    const U = A.ui, st = S(), i = st.stepIndex(r);
    if (i < 0) return `<span class="pill pill-neutral">Signed in only</span><div class="pp-next">Next: ${U.esc(st.STEPS[0].label)}</div>`;
    const kind = i >= 5 ? 'success' : i === 4 ? 'info' : 'neutral';
    const next = st.STEPS[i + 1];
    return `<span class="pill pill-${kind}"><b class="pp-n">${i + 1}/${STEP_MAX}</b> ${U.esc(st.STEPS[i].label)}</span>${next ? `<div class="pp-next">Next: ${U.esc(next.label)}</div>` : '<div class="pp-next">Went through every step</div>'}`;
  }
  function didCell(r) {
    const U = A.ui, n = r.n || {}, st = S(), parts = [];
    if (n.signin) parts.push(plural(n.signin, 'sign-in', 'sign-ins'));
    if (n.project) parts.push(plural(n.project, 'project', 'projects'));
    if (r.choice) parts.push(`chose ${U.esc((st.CHOICE[r.choice] || r.choice).toLowerCase())}`);
    if (n.idea) parts.push(plural(n.idea, 'idea', 'ideas'));
    if (n.imported) parts.push(`${plural(n.imported, 'import', 'imports')}${r.import_source ? ` (${U.esc(r.import_source)})` : ''}`);
    if (n.analysis) parts.push(plural(n.analysis, 'analysis', 'analyses'));
    if (n.ui) parts.push(plural(n.ui, 'UI build', 'UI builds'));
    if (n.deploy) parts.push(plural(n.deploy, 'deploy', 'deploys'));
    else if (n.deploy_started) parts.push('deploy started, not finished');
    return parts.length ? parts.join(' · ') : '<span class="text-muted">Nothing after signing up</span>';
  }
  function problemsCell(r) {
    const U = A.ui, p = r.problems || {};
    const out = S().PROBLEMS.filter(([k]) => p[k] > 0).map(([k, , label]) => `<span class="pill pill-warning">${U.esc(label)}${p[k] > 1 ? ` ×${U.fmt(p[k])}` : ''}</span>`);
    return out.length ? `<div class="pp-pills">${out.join('')}</div>` : '<span class="text-muted">–</span>';
  }
  function userCell(r) {
    const U = A.ui, st = S();
    const tags = [];
    if (st.isBuilder(r)) tags.push('<span class="pill pill-success">Builder</span>');
    if (r.t && r.t.paid && !(r.t.cancelled && r.t.cancelled > r.t.paid)) tags.push(`<span class="pill pill-success">Paid${r.paid_plan ? ` · ${U.esc(r.paid_plan)}` : ''}</span>`);
    else if (r.t && r.t.cancelled) tags.push('<span class="pill pill-error">Cancelled</span>');
    if (r.early_builder) tags.push('<span class="pill pill-warning">Early Builder</span>');
    return `<div class="pp-user">${r.email ? U.esc(r.email) : '<span class="text-muted">No email in PostHog</span>'}</div><div class="pp-sub">${r.uid ? `portal user ${U.esc(r.uid)}` : 'no portal user id'}${r.country ? ` · ${U.esc(r.country)}` : ''}${r.locale ? ` · ${U.esc(r.locale)}` : ''}</div>${tags.length ? `<div class="pp-pills">${tags.join('')}</div>` : ''}`;
  }

  // One user's events, consecutive repeats in one line.
  function detail(e) {
    const U = A.ui, p = e.p || {}, st = S(), bits = [];
    if (e.e === 'first_step_chosen' && p.choice) bits.push(`Chose ${U.esc(st.CHOICE[p.choice] || p.choice)}`);
    if (p.import_source) bits.push(`from ${U.esc(p.import_source)}`);
    if (e.e === 'idea_submitted' && p.length != null) bits.push(`${U.fmt(p.length)} characters`);
    if (p.build_mode) bits.push(`mode ${U.esc(p.build_mode)}`);
    if (e.e === 'analysis_ready' && p.seconds != null) bits.push(`took ${p.seconds >= 60 ? `${Math.floor(p.seconds / 60)} min ${p.seconds % 60} s` : `${p.seconds} s`}`);
    if (e.e === 'credits_used') {
      bits.push(`${U.fmt(Math.round(e.amount))} credits${e.n > 1 ? ` in ${e.n} uses` : ''}`);
      if (e.left != null) bits.push(`${U.fmt(Math.round(e.left))} left`);
      if (p.reason === 'project_monthly') bits.push('monthly project charge');
    } else if (e.n > 1) bits.push(`×${e.n}`);
    if (p.plan) bits.push(U.esc(p.plan));
    if (p.exception) bits.push(U.esc(p.exception));
    if (p.path) bits.push(`<span class="pp-path">${U.esc(p.path)}</span>`);
    if (p.project && e.e !== '$pageview') bits.push(`project ${U.esc(p.project)}`);
    return bits.join(' · ');
  }
  function timelineHtml(pid) {
    const U = A.ui, st = S(), t = PP.tl.get(pid);
    if (!t || t.status === 'loading') return '<div class="pp-tl-box text-muted">Loading this user\'s events from PostHog…</div>';
    if (t.status === 'error') return `<div class="pp-tl-box text-muted">The events did not load: ${U.esc(t.error)}</div>`;
    const lines = st.groupTimeline(t.data.events || []);
    if (!lines.length) return '<div class="pp-tl-box text-muted">No events for this user since launch.</div>';
    const stepEvents = new Set(st.STEPS.flatMap((s) => s.events));
    const bad = new Set(st.PROBLEMS.map((p) => p[1]).concat(['$exception', 'subscription_cancelled']));
    const rows = lines.map((e) => {
      const cls = stepEvents.has(e.e) ? 'pp-ev-step' : bad.has(e.e) ? 'pp-ev-bad' : e.e === '$pageview' ? 'pp-ev-page' : '';
      const time = e.from === e.to ? at(e.from) : `${at(e.from)} – ${at(e.to).split(', ').pop()}`;
      return `<li class="${cls}"><span class="pp-ev-time">${U.esc(time)}</span><span class="pp-ev-name">${U.esc(st.EVENT_LABEL[e.e] || e.e)}</span><span class="pp-ev-detail">${detail(e)}</span></li>`;
    }).join('');
    return `<div class="pp-tl-box"><div class="pp-tl-head">${U.fmt((t.data.events || []).length)} events, oldest first${t.data.truncated ? ' (the newest 400)' : ''} · times in Bogota · clicks, vitals and page leaves left out · read ${U.esc(U.when(t.data.pulled_at))}</div><ol class="pp-tl">${rows}</ol></div>`;
  }
  function openTimeline(pid) {
    const t = PP.tl.get(pid);
    if (t && (t.status === 'loaded' || t.status === 'loading')) return;
    PP.tl.set(pid, { status: 'loading' });
    A.api(`api/product/person?pid=${encodeURIComponent(pid)}`).then((d) => {
      PP.tl.set(pid, { status: 'loaded', data: d || {} });
      redraw();
    }).catch((e) => { PP.tl.set(pid, { status: 'error', error: (e && e.message) || 'request failed' }); redraw(); });
  }

  function table(list) {
    const U = A.ui;
    if (!list.length) return U.empty('No user matches', 'Change the window, the step or the search.', 'magnifying-glass');
    const shown = list.slice(0, PP.show);
    const head = ['User', 'How far they got', 'What they did', 'Credits', 'Signed up', 'Last seen', 'First-touch campaign', 'Problems', ''];
    const body = shown.map((r) => {
      const open = PP.open.has(r.pid);
      const row = `<tr class="pp-row${open ? ' is-open' : ''}" data-pid="${U.esc(r.pid)}" tabindex="0" title="Show this user's events">
        <td>${userCell(r)}</td>
        <td>${stepCell(r)}</td>
        <td class="pp-did">${didCell(r)}</td>
        <td class="td-num">${r.n && r.n.credit ? `${U.fmt(r.credits)}${r.credits_left != null ? `<div class="pp-sub">${U.fmt(Math.round(r.credits_left))} left</div>` : ''}` : '<span class="text-muted">–</span>'}</td>
        <td>${U.esc(at(r.created))}</td>
        <td>${U.esc(ago(r.last_seen))}<div class="pp-sub">${U.esc(at(r.last_seen))}</div></td>
        <td>${r.campaign ? U.esc(r.campaign) : '<span class="text-muted">No UTM</span>'}<div class="pp-sub">${U.esc([r.source && r.medium ? `${r.source}/${r.medium}` : r.source || r.medium, r.content].filter(Boolean).join(' · ') || (r.signup ? `sign-up ${r.signup}` : ''))}</div></td>
        <td>${problemsCell(r)}</td>
        <td class="pp-caret">${U.icon(open ? 'chevron-down' : 'chevron-right')}</td></tr>`;
      return open ? `${row}<tr class="pp-tl-row"><td colspan="${head.length}">${timelineHtml(r.pid)}</td></tr>` : row;
    }).join('');
    const th = head.map((h, i) => `<th>${U.esc(h)}${i === 4 || i === 5 ? ' <span class="tz-tag" title="Times in America/Bogota">Bogota</span>' : ''}</th>`).join('');
    const more = list.length > shown.length ? `<div class="pp-more"><button type="button" class="btn btn-secondary btn-sm pp-show-more">Show ${U.fmt(Math.min(PAGE, list.length - shown.length))} more</button> <span class="text-muted">${U.fmt(shown.length)} of ${U.fmt(list.length)} shown · the CSV has all of them</span></div>` : '';
    return `<div class="tbl-wrap"><table class="pp-table"><thead><tr>${th}</tr></thead><tbody>${body}</tbody></table></div>${more}`;
  }

  function funnelCard(rows) {
    const U = A.ui, st = S(), f = st.funnel(rows);
    const total = f.total;
    if (!total) return '';
    const builders = rows.filter(st.isBuilder).length;
    const lines = f.steps.map((s) => {
      const pct = total ? s.reached / total : 0;
      return `<div class="pp-fn-row">
        <span class="pp-fn-label">${s.index + 1}. ${U.esc(s.label)}</span>
        <span class="pp-fn-bar"><span style="width:${(pct * 100).toFixed(1)}%"></span></span>
        <span class="pp-fn-n" title="Got to this step or further">${U.fmt(s.reached)} <span class="text-muted">${U.pct(pct, 0)}</span></span>
        <button type="button" class="pp-fn-stop${PP.stop === String(s.index) ? ' is-on' : ''}" data-stop="${s.index}" title="Show the users whose furthest step is this one">${U.fmt(s.stopped)} stopped here</button>
      </div>`;
    }).join('');
    const none = f.none ? `<p class="card-note">${U.fmt(f.none)} signed in without any step event (accounts made before the portal sent account_created on Oct 29). <button type="button" class="pp-fn-stop" data-stop="none">Show them</button></p>` : '';
    return U.card({
      title: 'Where users stop', sub: `${U.fmt(total)} users · ${U.fmt(builders)} builders (${U.pct(total ? builders / total : 0, 0)}) · "stopped here" = their furthest step so far`,
      right: PP.stop !== 'all' ? '<button type="button" class="btn btn-secondary btn-sm pp-fn-stop" data-stop="all">Show every user</button>' : '',
      body: `<div class="pp-fn">${lines}</div>${none}`,
    });
  }

  // Idea to analysis ready by device (asked 2026-12-19), same users as "Where users stop".
  function deviceCard(rows) {
    const U = A.ui, s = S().deviceSplit(rows);
    if (!s.total) return '';
    const pct = (c) => (c.people ? U.pct(c.reached / c.people, 0) : '–');
    const cols = s.devices.filter((d) => d.people);
    const main = cols.map((d) => `<tr><td>${U.esc(d.label)}</td><td class="td-num">${U.fmt(d.people)} <span class="text-muted">${U.pct(d.people / s.total, 0)}</span></td><td class="td-num">${U.fmt(d.reached)}</td><td class="td-num"><b>${pct(d)}</b></td></tr>`).join('');
    const byTraffic = s.traffic.filter((g) => g.devices.some((d) => d.people)).map((g) => `<tr><td>${U.esc(g.label)}</td>${cols.map((c) => {
      const x = g.devices.find((d) => d.key === c.key);
      return `<td class="td-num">${x.people ? `<b>${pct(x)}</b> <span class="text-muted">${U.fmt(x.reached)} of ${U.fmt(x.people)}</span>` : '<span class="text-muted">–</span>'}</td>`;
    }).join('')}</tr>`).join('');
    // One row per first-touch utm_campaign of this section (asked 2026-12-20), the 15 with most users.
    const CAMP_MAX = 15, camps = s.campaigns.slice(0, CAMP_MAX);
    const byCampaign = camps.map((g) => `<tr><td>${g.key ? U.esc(g.name) : '<span class="text-muted">No utm_campaign</span>'}</td><td class="td-num">${U.fmt(g.people)}</td><td class="td-num"><b>${pct(g)}</b></td>${cols.map((c) => {
      const x = g.devices.find((d) => d.key === c.key);
      return `<td class="td-num">${x.people ? `<b>${pct(x)}</b> <span class="text-muted">${U.fmt(x.reached)} of ${U.fmt(x.people)}</span>` : '<span class="text-muted">–</span>'}</td>`;
    }).join('')}</tr>`).join('');
    const campNote = s.campaigns.length > CAMP_MAX ? ` The table shows the ${CAMP_MAX} campaigns with most users of ${U.fmt(s.campaigns.length)}; the CSV has every user with utm_campaign and device.` : '';
    const sw = s.switched.people ? `Started on a phone and ended on a computer: ${U.fmt(s.switched.people)} ${s.switched.people === 1 ? 'user' : 'users'} (${U.fmt(s.switched.reached)} reached the analysis).` : 'Nobody started on a phone and ended on a computer.';
    const note = `<p class="card-note">Users who sent an idea; reached = Analysis ready (the concept) after their first idea. Device = the last one their browser showed in PostHog: the idea and the analysis are sent by the portal server and carry no device. Compare the %, not the number of analyses: when most users are on a phone, phones can have more analyses with a lower %. ${sw} Traffic and campaign = first touch: Meta Audience Network is utm_source an, Google Search is google / cpc.${campNote}</p>`;
    return U.card({
      title: 'Idea to analysis ready, by device',
      sub: `${U.fmt(s.total)} ${s.total === 1 ? 'user' : 'users'} sent an idea · ${U.fmt(s.reached)} reached the analysis (${U.pct(s.reached / s.total, 0)})`,
      body: `<div class="tbl-wrap"><table><thead><tr><th>Device</th><th class="td-num">Users with an idea</th><th class="td-num">Reached the analysis</th><th class="td-num">%</th></tr></thead><tbody>${main}</tbody></table></div>
        <div class="tbl-wrap"><table><thead><tr><th>Same, by first-touch campaign</th><th class="td-num">Users with an idea</th><th class="td-num">All devices</th>${cols.map((c) => `<th class="td-num">${U.esc(c.label)}</th>`).join('')}</tr></thead><tbody>${byCampaign}</tbody></table></div>
        <div class="tbl-wrap"><table><thead><tr><th>Same, by first-touch traffic</th>${cols.map((c) => `<th class="td-num">${U.esc(c.label)}</th>`).join('')}</tr></thead><tbody>${byTraffic}</tbody></table></div>${note}`,
    });
  }

  function body() {
    const U = A.ui;
    if (PP.status === 'loading' || PP.status === 'idle') return U.card({ title: 'Users', body: U.empty('Loading from PostHog…', 'Each user since launch with activity in the window. Takes a few seconds.', 'spinner') });
    if (PP.status === 'error') return U.card({ title: 'Users', body: U.empty('Users did not load', U.esc(PP.error), 'triangle-exclamation') });
    const sc = scoped(), list = filtered(sc.rows);
    const d = PP.data;
    const win = (WINDOWS.find((w) => w[0] === PP.days) || [0, ''])[1].toLowerCase();
    const whoText = PP.who === 'new' ? `signed up in the ${win}` : `active in the ${win}`;
    const note = `<p class="card-note">PostHog people with portal events, ${U.esc(whoText)}, first-touch campaign of this section${sc.key === 'latam' ? ' (LATAM = no other campaign, untagged included)' : ''}. Internal and test accounts left out (${U.esc((d.internal_patterns || []).join(', '))} and the team's own emails). Email and portal user id as PostHog has them. Builder = analysis ready, app imported, UI built or deployed, as in the rest of the dashboard. Read from PostHog ${U.esc(U.when(d.pulled_at))}, today included; it reloads every 5 minutes.${d.truncated ? ' <b>Partial: the row limit was reached.</b>' : ''}</p>`;
    const head = `${U.fmt(list.length)} ${list.length === 1 ? 'user' : 'users'}${list.length !== sc.rows.length ? ` of ${U.fmt(sc.rows.length)}` : ''}`;
    return funnelCard(sc.rows) + deviceCard(sc.rows) + U.card({ cls: 'pp-card', title: head, sub: 'Click a user to see everything they did, in order', body: table(list) + note });
  }

  function section() {
    const U = A.ui;
    load();
    const name = (A.channels.campaign(A.S.campaign || 'latam') || A.channels.campaign('latam')).name;
    const tools = `<div class="pp-tools">
      <select class="pp-days" aria-label="Window">${WINDOWS.map(([d, t]) => `<option value="${d}"${PP.days === d ? ' selected' : ''}>${t}</option>`).join('')}</select>
      <select class="pp-who" aria-label="Which users"><option value="new"${PP.who === 'new' ? ' selected' : ''}>Signed up in the window</option><option value="active"${PP.who === 'active' ? ' selected' : ''}>Active in the window (any sign-up date)</option></select>
      <select class="pp-stop" aria-label="How far they got"><option value="all">Any step</option>${S().STEPS.map((s, i) => `<option value="${i}"${PP.stop === String(i) ? ' selected' : ''}>Stopped at ${i + 1}. ${U.esc(s.label)}</option>`).join('')}<option value="none"${PP.stop === 'none' ? ' selected' : ''}>Signed in only, no step</option><option value="builders"${PP.stop === 'builders' ? ' selected' : ''}>Builders</option><option value="not_builders"${PP.stop === 'not_builders' ? ' selected' : ''}>Not builders yet</option><option value="problems"${PP.stop === 'problems' ? ' selected' : ''}>Hit a problem</option></select>
      <select class="pp-sort" aria-label="Order">${Object.entries(SORTS).map(([k, t]) => `<option value="${k}"${PP.sort === k ? ' selected' : ''}>${t}</option>`).join('')}</select>
      <input type="search" class="pp-q" placeholder="Search email, user id, campaign, country" value="${U.esc(PP.q)}" aria-label="Search users">
      <button type="button" class="btn btn-secondary btn-sm pp-csv">${U.icon('download')} CSV</button></div>`;
    return U.section(`What each user did · ${name}`, 'PostHog, live · one row per user · how far they got in the portal and what they did there', `<div class="pp">${tools}<div class="pp-body">${body()}</div></div>`);
  }

  let host = null;
  function redraw() {
    if (!host || !host.isConnected) return;
    const box = host.querySelector('.pp-body');
    if (box) box.innerHTML = body();
    const stop = host.querySelector('.pp-stop');
    if (stop) stop.value = PP.stop;
  }
  function csv() {
    const st = S(), list = filtered(scoped().rows);
    const cell = (v) => { const t = String(v == null ? '' : v); return /[",\n]/.test(t) ? `"${t.replace(/"/g, '""')}"` : t; };
    const head = ['email', 'portal_user_id', 'country', 'furthest_step', 'next_step', 'builder', 'signed_up_bogota', 'last_seen_bogota', 'sign_ins', 'projects', 'first_choice', 'ideas', 'imports', 'analyses', 'ui_builds', 'deploys', 'credits_used', 'credits_left', 'paid_plan', 'early_builder', 'utm_source', 'utm_medium', 'utm_campaign', 'utm_content', 'slow_loads', 'failed_loads', 'sign_in_failures', 'import_failures', 'rage_clicks', 'first_device', 'last_device'];
    const lines = list.map((r) => {
      const i = st.stepIndex(r), n = r.n || {}, p = r.problems || {};
      return [r.email, r.uid, r.country, i < 0 ? 'signed in only' : `${i + 1}. ${st.STEPS[i].label}`, st.STEPS[i + 1] ? st.STEPS[i + 1].label : '', st.isBuilder(r) ? 'yes' : 'no',
        r.created ? at(r.created) : '', r.last_seen ? at(r.last_seen) : '', n.signin, n.project, r.choice, n.idea, n.imported, n.analysis, n.ui, n.deploy,
        n.credit ? r.credits : '', r.credits_left, r.t && r.t.paid ? r.paid_plan || 'yes' : '', r.early_builder ? 'yes' : 'no',
        r.source, r.medium, r.campaign, r.content, p.slow, p.failed, p.signin, p.import, p.rage, r.device ? r.device.first : '', r.device ? r.device.last : ''].map(cell).join(',');
    });
    A.ui.download(`users-${scoped().key}-${PP.days}d-${A.ui.today()}.csv`, [head.join(','), ...lines].join('\n'));
  }
  function mount(el) {
    host = el.querySelector('.pp');
    if (!host) return;
    const on = (sel, ev, fn) => { const x = host.querySelector(sel); if (x) x.addEventListener(ev, fn); };
    on('.pp-days', 'change', (e) => { PP.days = Number(e.target.value) || 7; PP.show = PAGE; load(); redraw(); });
    on('.pp-who', 'change', (e) => { PP.who = e.target.value; PP.show = PAGE; redraw(); });
    on('.pp-stop', 'change', (e) => { PP.stop = e.target.value; PP.show = PAGE; redraw(); });
    on('.pp-sort', 'change', (e) => { PP.sort = e.target.value; redraw(); });
    on('.pp-q', 'input', (e) => { PP.q = e.target.value; PP.show = PAGE; redraw(); });
    on('.pp-csv', 'click', () => { if (PP.status === 'loaded') csv(); });
    host.addEventListener('click', (e) => {
      const stop = e.target.closest('.pp-fn-stop');
      if (stop) { PP.stop = PP.stop === stop.dataset.stop ? 'all' : stop.dataset.stop; PP.show = PAGE; redraw(); return; }
      if (e.target.closest('.pp-show-more')) { PP.show += PAGE; redraw(); return; }
      const row = e.target.closest('.pp-row');
      if (row && !e.target.closest('a')) toggle(row.dataset.pid);
    });
    host.addEventListener('keydown', (e) => {
      const row = e.target.closest && e.target.closest('.pp-row');
      if (row && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); toggle(row.dataset.pid); }
    });
  }
  function toggle(pid) {
    if (!pid) return;
    if (PP.open.has(pid)) PP.open.delete(pid);
    else { PP.open.add(pid); openTimeline(pid); }
    redraw();
  }

  A.productPeople = { section, mount, PP, scoped, filtered };
})(window.App);
