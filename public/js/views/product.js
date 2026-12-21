
'use strict';
/* Product usage (handoff WBS 6.4.20). Separate from the LATAM Growth acquisition funnel and from
   the Early Builders board: same PostHog events, different metrics and cohorts.
   Every count is unique portal accounts or distinct projects, never raw events. Data is
   consolidated through yesterday (America/Bogota). Internal/test accounts are excluded.
   Source: the synced product_usage snapshot when present, otherwise the read-only
   api/product/metrics reader (memory #149). A missing event shows "Waiting for event", never zero. */
(function (A) {
  const api = { key: null, status: 'idle', data: null, error: '' };

  function snaps(key) {
    return ((A.S.data && A.S.data.snapshots) || []).filter((s) => s.source === 'posthog' && s.key === key)
      .sort((a, b) => String(b.pulled_at || b._at || '').localeCompare(String(a.pulled_at || a._at || '')));
  }
  function load() {
    const head = snaps('product_usage')[0];
    const cov = head && head.rows && head.rows[0];
    if (!cov || cov.available !== true) return { ok: false, missing: !head, reason: (cov && cov.reason) || 'PostHog product usage has not synced yet.' };
    const accounts = ((A.S.data && A.S.data.snapshots) || [])
      .filter((s) => s.source === 'posthog' && /^product_usage_\d+$/.test(String(s.key || '')) && s.from === head.from && s.to === head.to)
      .sort((a, b) => Number(String(a.key).slice(14)) - Number(String(b.key).slice(14)))
      .flatMap((s) => s.rows || []);
    const projects = (snaps('product_projects').find((s) => s.from === head.from && s.to === head.to) || { rows: [] }).rows || [];
    return { ok: true, head, cov, accounts, projects };
  }
  // Read-only PostHog reader, one request per cutoff (the server caches it for 30 minutes).
  function fromApi(cutoff) {
    if (api.key !== cutoff) {
      api.key = cutoff; api.status = 'loading'; api.data = null; api.error = '';
      A.api(`api/product/metrics?cutoff=${encodeURIComponent(cutoff)}`).then((d) => {
        if (api.key !== cutoff) return;
        api.status = 'loaded'; api.data = d || {};
        (A.renderSoon || A.render)();
      }).catch((e) => {
        if (api.key !== cutoff) return;
        api.status = 'error'; api.error = (e && e.message) || 'request failed';
        (A.renderSoon || A.render)();
      });
    }
    if (api.status === 'loading') return { ok: false, reason: 'Loading from PostHog…' };
    if (api.status === 'error') return { ok: false, reason: `Product metrics did not load: ${api.error}` };
    const d = api.data || {};
    if (!Array.isArray(d.accounts)) return { ok: false, reason: (d.warnings && d.warnings[0]) || 'The PostHog accounts query returned no rows.' };
    return {
      ok: true,
      head: { to: d.cutoff, pulled_at: d.pulled_at },
      cov: { internal_patterns: d.internal_patterns, truncated: !!(d.truncated && d.truncated.accounts) },
      accounts: d.accounts, projects: d.projectDays || [], events: d.events || {}, extra: d,
    };
  }
  function kpi(label, value, sub) {
    const U = A.ui;
    return U.card({ title: label, body: `<div class="overview-metric-value">${value == null ? '<span class="kpi-awaiting">Pending</span>' : typeof value === 'string' ? U.esc(value) : U.fmt(value)}</div><p class="card-note">${U.esc(sub)}</p>` });
  }
  function pending(label, why) {
    return A.ui.card({ title: label, body: `<div class="overview-metric-value"><span class="kpi-awaiting">No data · Product event pending</span></div><p class="card-note">${A.ui.esc(why)}</p>` });
  }
  function waiting(label, name, why) {
    return A.ui.card({ title: label, body: `<div class="overview-metric-value"><span class="kpi-awaiting">Waiting for event · ${A.ui.esc(name)}</span></div><p class="card-note">${A.ui.esc(why)}</p>` });
  }
  // Plans and credits from the HubSpot t4e_* contact properties (aggregate stored by the connector).
  function hubspotPlans() {
    const head = ((A.S.data && A.S.data.snapshots) || []).filter((s) => s.source === 'hubspot' && s.key === 'plan_credits')
      .sort((a, b) => String(b.pulled_at || b._at || '').localeCompare(String(a.pulled_at || a._at || '')))[0];
    const row = head && head.rows && head.rows[0];
    if (!row) return { ok: false, reason: 'Waiting for the next HubSpot sync to read the t4e_ plan and credit properties.' };
    if (row.available !== true) return { ok: false, reason: row.reason || 'HubSpot plan and credits did not load.' };
    if (!row.contacts) return { ok: false, reason: `No external contact carries a t4e_ plan, subscription status or credit count yet${row.internal_excluded ? ` (${row.internal_excluded} internal or test excluded)` : ''}.` };
    return { ok: true, row, pulled: head.pulled_at || head._at || '' };
  }
  function plansSection(hp) {
    const U = A.ui;
    const sub = 'HubSpot contact properties t4e_* · external contacts · credit totals are the current balance per contact';
    if (!hp.ok) return U.section('Plans and credits', sub, U.card({ title: 'Plans and credits', body: U.empty('No data yet', U.esc(hp.reason), 'credit-card') }));
    const r = hp.row;
    const n = (v) => (v == null ? '–' : U.fmt(v));
    const kpis = [
      kpi('Credits used', r.credits_used, `Sum of t4e_credits_used over ${U.fmt(r.contacts)} contacts · ${U.fmt(r.using_credits)} have used at least one credit.`),
      kpi('Credits remaining', r.credits_remaining, 'Sum of t4e_credits_remaining. What accounts still hold, not what was granted.'),
      kpi('Used credits in the last 7 days', r.used_last_7d, 'Contacts whose t4e_last_credit_used_at falls in the last 7 days.'),
      kpi('Active subscriptions', r.active, `Started and not cancelled after the start · ${U.fmt(r.cancelled)} cancelled.`),
    ];
    const plans = U.table([
      { t: 'Plan', f: (x) => (x.plan ? U.esc(x.plan) : '<span class="text-muted">No plan set</span>') },
      { t: 'Contacts', num: 1, f: (x) => U.fmt(x.contacts) },
      { t: 'Active subscriptions', num: 1, f: (x) => U.fmt(x.active) },
      { t: 'Credits used', num: 1, f: (x) => n(x.credits_used) },
      { t: 'Credits remaining', num: 1, f: (x) => n(x.credits_remaining) },
    ], r.by_plan || []);
    const months = (r.months || []).length ? U.table([
      { t: 'Month', f: (x) => U.esc(U.monthName(x.month)) },
      { t: 'Subscriptions started', num: 1, f: (x) => U.fmt(x.started) },
      { t: 'Cancelled', num: 1, f: (x) => U.fmt(x.cancelled) },
    ], r.months.slice().reverse()) : U.empty('No subscription dates yet', 'No contact has t4e_subscription_started_at or t4e_subscription_cancelled_at.', 'calendar');
    const status = (r.by_status || []).map((x) => `${U.esc(x.status || 'no status')} ${U.fmt(x.contacts)}`).join(' · ');
    const note = `<p class="card-note">Status as written by the platform: ${status}. Last HubSpot sync ${U.esc(U.stamp(hp.pulled))}${r.internal_excluded ? ` · ${U.fmt(r.internal_excluded)} internal or test contact${r.internal_excluded === 1 ? '' : 's'} excluded` : ''}${r.truncated ? ' · <b>Partial: 10,000 contact limit reached</b>' : ''}.</p>`;
    return U.section('Plans and credits', sub, `<div class="grid-2">${kpis.join('')}</div>`
      + `<div class="grid-2">${U.card({ title: 'By plan', body: plans + note })}${U.card({ title: 'Subscriptions by month', body: months })}</div>`);
  }
  // Return of users (asked 2026-12-16, analyst list item 19): the customer_path rows of the PostHog load
  // (lib/customerPath.js), accounts created since launch up to the cut, by the section's first-touch campaign.
  // Came back = an action 24 hours (or 7 × 24 hours) or more after the account was created.
  function retentionCards(cutoff) {
    const U = A.ui, S = A.S;
    const snaps = ((S.data && S.data.snapshots) || []).filter((s) => s.source === 'posthog' && /^customer_path(_\d+)?$/.test(String(s.key || '')));
    const head = snaps.filter((s) => s.key === 'customer_path').sort((a, b) => String(b.pulled_at || '').localeCompare(String(a.pulled_at || '')))[0];
    const cov = head && head.rows && head.rows[0];
    if (!cov || !cov.available) return [A.ui.card({ title: 'Back after 1 and 7 days', body: '<div class="overview-metric-value"><span class="kpi-awaiting">Fills in after the next PostHog load</span></div><p class="card-note">The PostHog load runs every 6 hours.</p>' })];
    const section = S.campaign || 'latam';
    const rows = snaps.filter((s) => s.key !== 'customer_path' && s.from === head.from && s.to === head.to).flatMap((s) => s.rows || [])
      .filter((r) => r && r.date >= A.LAUNCH && (!cutoff || r.date <= cutoff) && A.channels.campaignKey(String(r.utm || '').split('|')[2] || '') === section);
    const sum = (f) => rows.reduce((n, r) => n + (Number(r[f]) || 0), 0);
    const d1e = sum('d1_eligible'), d1b = sum('d1_back'), d7e = sum('d7_eligible'), d7b = sum('d7_back');
    const by = new Map();
    for (const r of rows) {
      const c = String(r.utm || '').split('|')[2] || '(not set)';
      const x = by.get(c) || { campaign: c, accounts: 0, d1e: 0, d1b: 0, d7e: 0, d7b: 0 };
      x.accounts += Number(r.accounts) || 0; x.d1e += Number(r.d1_eligible) || 0; x.d1b += Number(r.d1_back) || 0; x.d7e += Number(r.d7_eligible) || 0; x.d7b += Number(r.d7_back) || 0;
      by.set(c, x);
    }
    const top = [...by.values()].sort((a, b) => b.accounts - a.accounts).slice(0, 8);
    const rate = (b, e) => (e ? `${U.pct(b / e, 0)} (${U.fmt(b)}/${U.fmt(e)})` : '–');
    const how = 'Came back = signed_in, credits_used, project_created, idea_submitted, first_step_chosen, project_imported or deploy_started at least 24 hours (7 days: 7 × 24 hours) after the account was created. Only accounts old enough count. Internal and tests left out.';
    const stale = cov.stale ? ' The last PostHog load failed; this is the previous one.' : '';
    return [
      kpi('Back after 1 day', d1e ? U.pct(d1b / d1e, 0) : null, `${U.fmt(d1b)} of ${U.fmt(d1e)} accounts created since ${U.dshort(A.LAUNCH)} through ${U.dshort(cutoff)}. ${how}${stale}`),
      kpi('Back after 7 days', d7e ? U.pct(d7b / d7e, 0) : null, `${U.fmt(d7b)} of ${U.fmt(d7e)} accounts at least 7 days old. Same rule. By campaign and step: Customer path page.`),
      top.length ? U.card({ title: 'Back by first-touch campaign', body: U.table([
        { t: 'Campaign', f: (x) => `<span class="mono">${U.esc(x.campaign)}</span>` },
        { t: 'Accounts', num: 1, f: (x) => U.fmt(x.accounts) },
        { t: 'After 1 day', num: 1, f: (x) => rate(x.d1b, x.d1e) },
        { t: 'After 7 days', num: 1, f: (x) => rate(x.d7b, x.d7e) },
      ], top) }) : '',
    ].filter(Boolean);
  }
  // Credits, churn and retention. With the live reader they turn on by themselves once the event exists.
  function later(data, cutoff, hubspot) {
    const U = A.ui, P = A.productUsage;
    const retention = retentionCards(cutoff).join('');
    if (hubspot) return [retention];
    const ev = data && data.events;
    if (!ev) {
      return [
        pending('Credits consumed', 'Needs backend credits_granted / credits_consumed events with account, amount and timestamp.'),
        pending('Time to first credit use', 'Needs the same credit events.'),
        pending('Cancellations and monthly churn', 'Needs subscription_started / subscription_cancelled and an agreed denominator. Inactivity is never treated as churn.'),
        retention,
      ];
    }
    const extra = data.extra || {};
    const has = (k) => !!(ev[k] && ev[k].available);
    const name = (k) => (ev[k] && ev[k].name) || k;
    const out = [];
    if (has('credits_consumed') && extra.credits) {
      const c = P.creditUsage({ days: extra.credits.days, people: extra.credits.people, from: extra.from, cutoff });
      out.push(kpi('Credits consumed', c.total, `Since launch · ${U.fmt(c.last_7d)} in the last 7 days · ${U.fmt(c.accounts_using)} accounts used credits.`));
      out.push(kpi('Time to first credit use', c.median_days_to_first == null ? null : `${c.median_days_to_first} days`, 'Median days from account creation to the first credits_consumed.'));
    } else {
      out.push(waiting('Credits consumed', name('credits_consumed'), 'Turns on by itself when Product sends this backend event with the amount.'));
      out.push(waiting('Time to first credit use', name('credits_consumed'), 'Needs the same credit events.'));
    }
    if (has('subscription_cancelled') && extra.subscriptions) {
      const months = P.monthlyChurn({ subscriptions: extra.subscriptions, from: extra.from, cutoff }).months;
      const cur = months[months.length - 1];
      out.push(kpi('Monthly churn (provisional)', cur && cur.churn != null ? U.pct(cur.churn, 1) : null,
        cur ? `${U.fmt(cur.cancelled)} of ${U.fmt(cur.active_start)} subscriptions active on ${U.monthName(cur.month)} 1 cancelled${cur.partial ? ' (month in progress)' : ''}. Inactivity is never treated as churn.` : 'No subscription data yet.'));
    } else {
      out.push(waiting('Cancellations and monthly churn', `${name('subscription_started')} / ${name('subscription_cancelled')}`, 'Needs subscription_started / subscription_cancelled and an agreed denominator. Inactivity is never treated as churn.'));
    }
    out.push(retention);
    return out;
  }
  // New accounts since Nov 1 that started a paid subscription (PostHog subscription_started per
  // portal account, from the synced product_usage rows). HubSpot is shown only as a cross-check.
  const PAID_SINCE = '2026-11-01';
  function paidSection(data, cutoff, hp) {
    const U = A.ui;
    const title = 'New accounts that moved to paid';
    const sub = `PostHog subscription_started · external accounts created since ${U.dshort(PAID_SINCE)}`;
    const cardTitle = 'From account to paid subscription';
    if (!data.cov || !data.cov.paid_event) return U.section(title, sub, U.card({ title: cardTitle, body: U.empty('No data yet', 'Shows after the next PostHog sync.', 'credit-card') }));
    const r = A.productUsage.paidConversion({ accounts: data.accounts, since: PAID_SINCE, cutoff });
    const more = r.paid ? ` ${U.fmt(r.active)} still paying · median ${U.fmt(r.median_days_to_paid)} days from account to payment.` : '';
    const body = `<div class="overview-metric-value">${U.fmt(r.paid)} of ${U.fmt(r.accounts)}</div>`
      + `<p class="card-note">${U.esc(`${r.share == null ? '–' : U.pct(r.share, 1)} of the external accounts created from ${U.dshort(PAID_SINCE)} to ${U.dshort(cutoff)} started a paid subscription after creating the account.${more}`)}</p>`;
    const plans = r.paid ? U.table([
      { t: 'Plan', f: (x) => (x.plan ? U.esc(x.plan) : '<span class="text-muted">No plan name</span>') },
      { t: 'Moved to paid', num: 1, f: (x) => U.fmt(x.accounts) },
      { t: 'Still paying', num: 1, f: (x) => U.fmt(x.active) },
    ], r.by_plan) : '';
    const live = data.cov.paid_live_events === 0 ? ' No live subscription_started has arrived yet. The events so far are the history loaded on Nov 12, so a 0 can also mean the live event is not sent.' : '';
    const hsStarted = hp.ok ? (hp.row.months || []).filter((m) => m.month >= PAID_SINCE.slice(0, 7)).reduce((n, m) => n + (m.started || 0), 0) : null;
    const check = hp.ok ? ` Cross-check in HubSpot: ${U.fmt(hsStarted)} subscription${hsStarted === 1 ? '' : 's'} started since ${U.dshort(PAID_SINCE)} across all accounts, ${U.fmt(hp.row.active)} active in total.` : '';
    const note = `<p class="card-note">Matched by portal account inside PostHog; internal accounts excluded.${U.esc(live + check)}</p>`;
    return U.section(title, sub, U.card({ title: cardTitle, body: body + plans + note }));
  }
  // Who is using credits (asked 2026-12-13): one row per external account with credits used in HubSpot, free or paid, of
  // this section's campaign (the contact's utm_campaign; LATAM = no other campaign, untagged included), with the portal
  // user id and the email (asked the same day). HubSpot is read on every sync, so unlike the PostHog part this includes today.
  // min = credits used above this number ("más de 500 créditos"); eb = Early Builders kept, left out or alone (2026-12-13).
  const CU = { q: '', tier: 'all', min: 0, eb: 'all' };
  const TIER = { free: 'Free', paid: 'Paid', '': 'No plan' };
  const CU_MIN = [0, 100, 500, 1000, 10000];
  const EB = { all: 'Early Builders included', exclude: 'Without Early Builders', only: 'Only Early Builders' };
  const CU_SHOW = 200;
  function creditUsers() {
    const all = ((A.S.data && A.S.data.snapshots) || []).filter((s) => s.source === 'hubspot' && /^credit_users(_\d+)?$/.test(String(s.key || '')));
    const head = all.filter((s) => s.key === 'credit_users').sort((a, b) => String(b.pulled_at || b._at || '').localeCompare(String(a.pulled_at || a._at || '')))[0];
    const cov = head && head.rows && head.rows[0];
    if (!cov) return { ok: false, reason: 'Waiting for the next HubSpot sync to read which accounts have used credits.' };
    if (cov.available !== true) return { ok: false, reason: cov.reason || 'HubSpot credits did not load.' };
    const part = (s) => Number(String(s.key).slice(13));
    const rows = all.filter((s) => s.key !== 'credit_users' && s.from === head.from && s.to === head.to && part(s) <= (Number(cov.parts) || 0))
      .sort((a, b) => part(a) - part(b)).flatMap((s) => s.rows || []);
    const key = A.S.campaign || 'latam';
    return { ok: true, cov, key, pulled: head.pulled_at || head._at || '', rows: rows.filter((r) => A.channels.campaignKey(r.campaign) === key) };
  }
  function creditFiltered(list) {
    const q = CU.q.trim().toLowerCase();
    return list.filter((r) => (CU.tier === 'all' || (r.tier || '') === CU.tier)
      && (Number(r.used) || 0) > (Number(CU.min) || 0)
      && (CU.eb === 'all' || (CU.eb === 'only') === !!r.early_builder)
      && (!q || [r.user_id, r.email, r.plan, r.campaign, TIER[r.tier || ''], r.early_builder ? 'early builder' : ''].some((v) => String(v || '').toLowerCase().includes(q))));
  }
  function creditTable(list) {
    const U = A.ui, f = creditFiltered(list);
    if (!f.length) return U.empty('No account matches', list.length ? 'Change the search or the filters.' : 'No account of this campaign has used credits yet.', 'magnifying-glass');
    const shown = f.length < list.length ? `<p class="card-note" style="margin:0 0 6px">${U.fmt(f.length)} of ${U.fmt(list.length)} accounts match the filters.</p>` : '';
    const pill = (t) => `<span class="pill ${t === 'paid' ? 'pill-success' : t === 'free' ? 'pill-info' : 'pill-neutral'}">${TIER[t || '']}</span>`;
    return shown + U.table([
      { t: 'Email', f: (r) => `${r.email ? U.esc(r.email) : '<span class="text-muted">No email</span>'}${r.early_builder ? ' <span class="pill pill-warning">Early Builder</span>' : ''}` },
      { t: 'Portal user id', f: (r) => U.esc(r.user_id || '–') },
      { t: 'Plan', f: (r) => `${pill(r.tier)}${r.plan && r.tier !== 'free' ? ` <span class="text-muted">${U.esc(r.plan)}</span>` : ''}` },
      { t: 'Credits used', num: 1, f: (r) => U.fmt(r.used) },
      { t: 'Credits left', num: 1, f: (r) => (r.remaining == null ? '–' : U.fmt(r.remaining)) },
      { t: 'Last credit use', f: (r) => (r.last_used ? U.esc(U.dshort(r.last_used)) : '–') },
      { t: 'Signed up', f: (r) => (r.signed_up ? U.esc(U.dshort(r.signed_up)) : '–') },
      { t: 'Campaign', f: (r) => (r.campaign ? U.esc(r.campaign) : '<span class="text-muted">No UTM</span>') },
    ], f.slice(0, CU_SHOW)) + (f.length > CU_SHOW ? `<p class="card-note">Showing the ${CU_SHOW} most recent of ${U.fmt(f.length)}. The CSV has all of them.</p>` : '');
  }
  function creditSection(name) {
    const U = A.ui, P = A.productUsage, cu = creditUsers();
    const title = `Who is using credits · ${name}`;
    const sub = 'HubSpot t4e_* properties written by the portal · free and paid accounts · read on every HubSpot sync, today included';
    if (!cu.ok) return U.section(title, sub, U.card({ title: 'Accounts using credits', body: U.empty('No data yet', U.esc(cu.reason), 'coins') }));
    const list = cu.rows, today = P.addDays(P.bogotaYesterday(), 1), weekAgo = P.addDays(today, -6);
    const free = list.filter((r) => r.tier === 'free').length, paid = list.filter((r) => r.tier === 'paid').length, none = list.length - free - paid;
    const used = list.reduce((n, r) => n + (Number(r.used) || 0), 0);
    const week = list.filter((r) => r.last_used && r.last_used >= weekAgo).length, onDay = list.filter((r) => r.last_used === today).length;
    const eb = list.filter((r) => r.early_builder).length, over500 = list.filter((r) => (Number(r.used) || 0) > 500).length;
    const kpis = [
      kpi('Accounts using credits', list.length, `${U.fmt(free)} on the free plan · ${U.fmt(paid)} paid${none ? ` · ${U.fmt(none)} with no active plan` : ''} · ${U.fmt(eb)} Early Builders.`),
      kpi('Credits used', used, list.length ? `${U.fmt(Math.round(used / list.length))} per account on average · ${U.fmt(over500)} accounts used more than 500.` : 'No account of this campaign has used credits yet.'),
      kpi('Used credits in the last 7 days', week, `${U.fmt(onDay)} used credits today (${U.dshort(today)}).`),
    ];
    const tools = `<div class="cu-tools" style="display:flex;gap:8px;flex-wrap:wrap;align-items:center;margin-bottom:8px">
      <input type="search" class="cu-q" placeholder="Search email, user id, plan, campaign" value="${U.esc(CU.q)}" aria-label="Search accounts using credits" style="min-width:240px">
      <select class="cu-min" aria-label="Credits used">${CU_MIN.map((n) => `<option value="${n}"${Number(CU.min) === n ? ' selected' : ''}>${n ? `More than ${U.fmt(n)} credits` : 'Any credits used'}</option>`).join('')}</select>
      <select class="cu-eb" aria-label="Early Builders">${Object.entries(EB).map(([k, t]) => `<option value="${k}"${CU.eb === k ? ' selected' : ''}>${t}</option>`).join('')}</select>
      <select class="cu-tier" aria-label="Plan">${['all', 'free', 'paid', ''].map((t) => `<option value="${t}"${CU.tier === t ? ' selected' : ''}>${t === 'all' ? 'Every plan' : TIER[t]}</option>`).join('')}</select>
      <button type="button" class="btn btn-secondary btn-sm cu-csv">${U.icon('download')} CSV</button></div>`;
    const note = `<p class="card-note">One row per account with at least one credit used (t4e_credits_used), most recent use first. Email and portal user id as HubSpot has them (t4e_user_id); no name is stored. Campaign = the contact's utm_campaign in HubSpot. Early Builder = the Developer Network program in HubSpot (tag early_builders, program developer_network, a Developer Program origin or an early_builders_* campaign). Internal and test accounts are left out. Last HubSpot sync ${U.esc(U.stamp(cu.pulled))}.${cu.cov.truncated ? ' <b>Partial: the contact limit was reached.</b>' : ''}</p>`;
    return U.section(title, sub, `<div class="grid-3">${kpis.join('')}</div>`
      + U.card({ cls: 'credit-users', title: `${U.fmt(list.length)} accounts`, sub: 'Free and paid, newest credit use first', body: `${tools}<div class="cu-table">${creditTable(list)}</div>${note}` }));
  }
  // What each user did comes first (asked 2026-12-16); the totals and cohorts below it are folded and stay as they were.
  const TOT = { open: false };
  const people = () => (A.productPeople ? A.productPeople.section() : '');
  const totals = (html) => `<details class="pp-totals"${TOT.open ? ' open' : ''}><summary>Totals and cohorts: active users, activation, paid accounts, who used credits, plans, daily trend</summary>${html}</details>`;
  function mount(el) {
    if (A.productPeople) A.productPeople.mount(el);
    const fold = el.querySelector('.pp-totals');
    if (fold) fold.addEventListener('toggle', () => { TOT.open = fold.open; });
    const box = el.querySelector('.cu-table');
    if (!box) return;
    const cu = creditUsers();
    if (!cu.ok) return;
    const q = el.querySelector('.cu-q'), tier = el.querySelector('.cu-tier'), csv = el.querySelector('.cu-csv');
    const min = el.querySelector('.cu-min'), eb = el.querySelector('.cu-eb');
    if (min) min.addEventListener('change', () => { CU.min = Number(min.value) || 0; redraw(); });
    if (eb) eb.addEventListener('change', () => { CU.eb = eb.value; redraw(); });
    const redraw = () => { box.innerHTML = creditTable(cu.rows); };
    if (q) q.addEventListener('input', () => { CU.q = q.value; redraw(); });
    if (tier) tier.addEventListener('change', () => { CU.tier = tier.value; redraw(); });
    if (csv) csv.addEventListener('click', () => {
      const cell = (v) => { const t = String(v == null ? '' : v); return /[",\n]/.test(t) ? `"${t.replace(/"/g, '""')}"` : t; };
      const head = ['email', 'user_id', 'early_builder', 'plan_tier', 'plan', 'credits_used', 'credits_left', 'last_credit_use', 'signed_up', 'utm_campaign'];
      const lines = creditFiltered(cu.rows).map((r) => [r.email, r.user_id, r.early_builder ? 'yes' : 'no', TIER[r.tier || ''], r.plan, r.used, r.remaining, r.last_used, r.signed_up, r.campaign].map(cell).join(','));
      A.ui.download(`credit-users-${cu.key}-${A.ui.today()}.csv`, [head.join(','), ...lines].join('\n'));
    });
  }
  // The section's campaign (router: #rocket/product…). split = the rows carry the first-touch campaign.
  function campaignScope(data) {
    const CH = A.channels, key = A.S.campaign || 'latam', c = CH.campaign(key) || CH.campaign('latam');
    const hasCampaign = !!(data.cov && data.cov.first_touch_campaign === true);
    if (!hasCampaign) return { split: false, name: c.name, note: key === 'latam' ? 'Every portal account: this sync does not carry the first-touch campaign yet, so Rocket, Lovable, Anything.com and Global launch accounts are included.' : `Waiting for the next PostHog sync to tell ${c.name} accounts apart; nothing is shown as ${c.name} yet.` };
    const byDay = (keep) => {
      const out = new Map();
      for (const r of A.D.M()) {
        if (r.source !== 'posthog' || r.metric !== 'ph_projects_utm' || r.dim !== 'utm') continue;
        const [source, medium, campaign] = String(r.dim_value || '').split('|');
        if (CH.isTest({ source, medium, campaign }) || !keep(CH.campaignKey(campaign))) continue;
        out.set(r.date, (out.get(r.date) || 0) + (Number(r.value) || 0));
      }
      return out;
    };
    const accounts = data.accounts.filter((r) => CH.campaignKey(r.campaign) === key);
    let projects;
    if (data.cov.projects_by_campaign === true) projects = data.projects.filter((r) => r.campaign_key === key);
    // A reading synced before 2026-12-11 has no campaign on its projects: LATAM is every project minus the other campaigns'.
    else if (key === 'latam') {
      const other = byDay((k) => k !== 'latam');
      projects = data.projects.map((r) => (r.internal ? r : { ...r, projects: Math.max(0, (Number(r.projects) || 0) - (other.get(r.date) || 0)) }));
    } else projects = [...byDay((k) => k === key)].map(([date, n]) => ({ date, internal: false, projects: n }));
    const note = key === 'latam'
      ? 'LATAM accounts: first-touch campaign of no other campaign (untagged included). Rocket, Lovable, Anything.com and Global launch accounts are in their own Product usage.'
      : `${c.name} accounts: first-touch campaign starting ${c.utmLabel || c.prefix}. Projects are those of the accounts with that campaign (from Nov 6, when first-touch UTMs reach PostHog).`;
    return { split: true, name: c.name, accounts, projects, note };
  }
  // One number for accounts (2026-12-11): the campaign's accounts as Overview counts them in Cumulative since launch
  // (step 5 of its funnel, through the last synced day, today included). The rest of this page reads portal accounts and
  // closes yesterday, so with hundreds of sign-ups a day the two used to look like different counts. null = not synced.
  function overviewAccounts(key) {
    if (!A.campaignFunnel) return null;
    const g = A.D.goalAccounts(A.ui.today().slice(0, 7));
    if (g.status !== 'loaded' || g.cumulative == null) return null;
    const step = A.campaignFunnel(key, A.LAUNCH, g.to)[4];
    return step && step.n != null && !(key === 'latam' && step.rocketOut == null) ? { n: step.n, to: g.to } : null;
  }
  function render() {
    const U = A.ui, P = A.productUsage;
    const from = A.LAUNCH;
    // Yesterday in America/Bogota, never later than yesterday on the app clock: today is never consolidated.
    const cutoffWanted = [P.bogotaYesterday(), U.addDays(U.today(), -1)].sort()[0];
    const hp = hubspotPlans();
    let data = load();
    if (!data.ok && data.missing) data = fromApi(cutoffWanted);
    if (!data.ok) {
      return people() + totals(U.section('Product usage', 'PostHog · unique portal accounts · America/Bogota', U.card({ title: 'Product usage', body: U.empty('No data yet', U.esc(data.reason), 'chart-line') }))
        + creditSection((A.channels.campaign(A.S.campaign || 'latam') || A.channels.campaign('latam')).name)
        + plansSection(hp)
        + U.section('Waiting on Product', 'Shown as no data, never as zero.', `<div class="grid-2">${later(null, cutoffWanted, hp.ok).join('')}</div>`));
    }
    // When the latest sync failed, the server keeps the last good reading (cov.stale): its last complete day is the cut.
    const goodAt = data.cov.stale === true ? data.cov.last_good_pulled_at : null;
    const cutoff = [cutoffWanted, data.head.to, goodAt && P.bogotaYesterday(new Date(goodAt))].filter(Boolean).sort()[0];
    // One campaign at a time (2026-12-08): the accounts whose first-touch campaign is the section's (LATAM = no other
    // campaign), and the projects of those accounts.
    const scope = campaignScope(data);
    if (scope.split) data = { ...data, accounts: scope.accounts, projects: scope.projects };
    const s = P.summarize({ accounts: data.accounts, projectDays: data.projects, from, cutoff });
    const last = s.daily[s.daily.length - 1] || {};
    const sum = (f) => s.daily.reduce((n, r) => n + r[f], 0);
    const mature = s.cohorts.filter((c) => !c.open);
    const matureAccounts = mature.reduce((n, c) => n + c.accounts, 0);
    const matureActivated = mature.reduce((n, c) => n + c.activated_7d, 0);
    const activation = matureAccounts ? `${U.pct(matureActivated / matureAccounts, 0)}` : null;
    const projects = sum('projects_created'), created = sum('accounts_created');
    const all = scope.split ? overviewAccounts(A.S.campaign || 'latam') : null;
    // Days before the first product event are absent, not zero: the events went live on Oct 29.
    const firstData = [...data.accounts.flatMap((r) => [r.created, r.first_project, ...(r.signin_days || [])]), ...data.projects.map((r) => r.date)]
      .filter((d) => /^\d{4}-\d{2}-\d{2}$/.test(String(d || ''))).sort()[0] || null;
    const header = `<div class="card exec-header"><span class="text-muted">Data through ${U.esc(U.dshort(cutoff))} · America/Bogota · ${goodAt ? `<b>the latest sync failed; showing the last good one, ${U.esc(U.stamp(goodAt))}</b>` : `last sync ${U.esc(U.stamp(data.head.pulled_at || data.head._at || ''))}`} · ${U.fmt(s.internalAccounts)} internal or test account${s.internalAccounts === 1 ? '' : 's'} excluded (${U.esc((data.cov.internal_patterns || ['think4ever', 'moadbus', 't4e']).join(', '))})${data.cov.truncated ? ' · <b>Partial: query row limit reached</b>' : ''}</span></div>`;
    const kpis = [
      kpi('Active users (7 days)', last.active_7d, `Unique accounts with signed_in from ${U.dshort(P.addDays(cutoff, -6))} to ${U.dshort(cutoff)}. Login only; meaningful product activity is not defined yet.`),
      kpi('7-day activation', activation, matureAccounts ? `${matureActivated} of ${matureAccounts} mature accounts created a first project within 7 days. Not the 14-day campaign activation.` : 'No account has completed its 7-day window yet. Not the 14-day campaign activation.'),
      kpi('Accounts with a project', last.accounts_with_project, 'Unique accounts with at least one project_created since launch.'),
      kpi('Projects created', projects, `Unique projects per account since ${U.dshort(from)}. Includes accounts created before account_created existed.`),
      all ? kpi('Accounts created', all.n, `${U.dshort(from)} to ${U.dshort(all.to)}, the same number as Overview (Cumulative since launch, ${scope.name}). The rest of this page closes on ${U.dshort(cutoff)} and uses the ${U.fmt(created)} accounts created by then.`)
        : kpi('Accounts created', created, `Unique accounts with account_created through ${U.dshort(cutoff)} (event live since Oct 29; backfilled rows keep their original date).`),
      kpi('Avg projects per active user', last.active_7d ? (projects && s.daily.length ? (s.daily.slice(-7).reduce((n, r) => n + r.projects_created, 0) / last.active_7d).toFixed(2) : '0.00') : null, 'Distinct projects in the last 7 days ÷ active users in the same 7 days.'),
    ];
    const trend = U.table([
      { t: 'Day', tz: U.tzFor(['posthog']), f: (r) => U.esc(U.dshort(r.date)) },
      { t: 'Signed in', num: 1, f: (r) => U.fmt(r.signed_in) },
      { t: 'Active 7d', num: 1, f: (r) => U.fmt(r.active_7d) },
      { t: 'Projects created', num: 1, f: (r) => U.fmt(r.projects_created) },
      { t: 'Accounts created', num: 1, f: (r) => U.fmt(r.accounts_created) },
    ], s.daily.filter((r) => r.date >= P.addDays(cutoff, -13) && firstData && r.date >= firstData).reverse());
    const cohorts = s.cohorts.length ? U.table([
      { t: 'Account created', f: (c) => `${U.esc(U.dshort(c.cohort))}${c.open ? ' <span class="pill pill-neutral">Open cohort</span>' : ''}` },
      { t: 'Cohort size', num: 1, f: (c) => U.fmt(c.accounts) },
      { t: 'Project within 7 days', num: 1, f: (c) => U.fmt(c.activated_7d) },
      { t: '7-day activation', num: 1, f: (c) => (c.open ? '–' : U.pct(c.activated_7d / c.accounts, 0)) },
    ], s.cohorts.slice().reverse()) : U.empty('No cohorts yet', 'No external account_created in this period.', 'users');
    const note = '<p class="card-note">Unique accounts are keyed by portal_user_id inside PostHog; no identifier is stored here. Open cohort = created less than 7 days before the cut, so it can still activate. Small cohorts move the rate a lot; read it with its n.</p>';
    const scopeNote = `<p class="card-note">${U.esc(scope.note)} This page closes on ${U.esc(U.dshort(cutoff))}, the last complete day in Bogotá; Overview and the campaign tables also count today.</p>`;
    return people() + totals(U.section(`Product usage · ${scope.name}`, 'PostHog · unique portal accounts and distinct projects · separate from the acquisition funnel', header + scopeNote + `<div class="grid-3">${kpis.join('')}</div>`)
      + paidSection(data, cutoff, hp)
      + creditSection(scope.name)
      + plansSection(hp)
      + U.section('Daily trend', 'Last 14 consolidated days. Units differ per column; nothing is added across them.', U.card({ title: 'Daily activity and projects', body: trend }))
      + U.section('Cohorts by account creation day', '7-day activation = first project_created on day 0 to 6 after account_created.', U.card({ title: 'Activation cohorts', body: cohorts + note }))
      + U.section('Waiting on Product', 'Shown as no data, never as zero.', `<div class="grid-2">${later(data, cutoff, hp.ok).join('')}</div>`));
  }
  A.views.product = { title: 'Product usage', render, mount };
  // For tests.
  A.productCredits = { creditUsers, creditFiltered, CU };
})(window.App);
