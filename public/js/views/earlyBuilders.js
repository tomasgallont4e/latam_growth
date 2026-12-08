'use strict';
/* Developer Program (2026-12-08; shown as Early Builders until the same day): the Developer Network program, brought in from its own dashboard (think4ever project
   290) as a sidebar group with four tabs: Overview (the close target of 200 verified accounts), Enrollment (the funnel
   and the invitation emails), Emails (the builder email journey) and Builders (one row per member).
   lib/earlyBuilders.js reads the data in the HubSpot sync and counts it with the Early Builders rules (lib/ebCore.js):
   the snapshots eb_summary (totals) and eb_builders (the list, with no email or contact id). The numbers are program
   to date, since Oct 1, 2026. Where a number has a day (sign-up, verification), the dates at the top also apply. */
(function (A) {
  const TODAY = () => A.ui.today();
  // The newest snapshot of a key (each HubSpot sync replaces them).
  const latest = (key) => ((A.S.data && A.S.data.snapshots) || [])
    .filter((s) => s.source === 'hubspot' && s.key === key)
    .sort((a, b) => (b.to > a.to ? 1 : b.to < a.to ? -1 : String(b.pulled_at || '') > String(a.pulled_at || '') ? 1 : -1))[0] || null;
  const summary = () => { const s = latest('eb_summary'); return s && s.rows && s.rows[0] ? s.rows[0] : null; };
  const builders = () => {
    const out = [];
    const first = latest('eb_builders');
    if (first) out.push(...(first.rows || []));
    for (let i = 2; i <= 6; i++) { const s = latest(`eb_builders_${i}`); if (!s) break; out.push(...(s.rows || [])); }
    return out;
  };
  const inDates = (d) => !!d && d >= A.S.from && d <= A.S.to;
  const step = (s, key) => (s.funnel || []).find((f) => f.key === key) || { value: null };
  const rate = (part, whole) => (whole > 0 ? part / whole : null);
  const pctOr = (r, d = 0) => (r == null ? '–' : A.ui.pct(r, d));
  const en = (o) => (o && typeof o === 'object' ? o.en || o.es || '' : String(o || ''));
  const PAID = 'var(--pf-google)', OTHER = 'var(--ch-direct)';
  const CHANNEL_COLOR = { paid_media: PAID, whatsapp: 'var(--ch-organic-social)', team_referral: 'var(--ch-referral)', social: 'var(--ch-paid-social)', email: 'var(--ch-email)', direct: OTHER };

  // The program-to-date line every tab starts with.
  function head(s, what) {
    const U = A.ui;
    const at = s && s.snapshotAt ? ` Last read ${U.esc(U.stamp(s.snapshotAt))} UTC.` : '';
    return `${U.esc(what)} Program to date, since Oct 1, 2026 (HubSpot and PostHog).${at}`;
  }
  function waiting() {
    const U = A.ui;
    const s = summary();
    const why = s && s.available === false ? s.reason : 'The Developer Program was added on Dec 8, 2026. Its numbers arrive with the next HubSpot sync.';
    return U.section('Developer Program', 'The Developer Network program, brought in from its own dashboard.', U.card({ title: 'No Developer Program data yet', body: U.empty('Waiting for the HubSpot sync', U.esc(why), 'seedling') }));
  }
  // Why a piece is missing, in plain words, for the notes under a card.
  function coverageNotes(s) {
    const c = s.coverage || {}, out = [];
    if (c.members && c.members.available === false) out.push(c.members.reason || 'The Developer Network contacts could not be read.');
    if (c.members && c.members.list === false) out.push(`The internal and test list was not applied: ${String(c.members.list_reason || 'it could not be read').replace(/\.$/, '')}. Members still need t4e_dn_origin, which HubSpot leaves empty for internal and test contacts.`);
    if (c.roster && !c.roster.available) out.push(`Projects per builder and the form → verified match need PostHog: ${c.roster.reason || 'not read'}.`);
    return out;
  }
  const notes = (list) => list.map((t) => `<p class="card-note">${A.ui.esc(t)}</p>`).join('');

  // ---------- Overview: the close target ----------
  function overview() {
    const U = A.ui, C = A.charts, S = A.S;
    const s = summary();
    if (!s || s.available === false) return waiting();
    const list = builders(), m = s.members || {};
    const target = (s.program && s.program.signupTarget) || 200;
    const verified = m.verified || 0;
    const today = TODAY(), week = U.addDays(today, -6);
    const credits = list.filter((b) => Number(b.creditsUsed) > 0 || b.lastCreditUsedAt).length;
    const projectsKnown = !!(s.coverage && s.coverage.roster && s.coverage.roster.available);
    const withProject = list.filter((b) => Number(b.projects) > 0).length;
    const active = list.filter((b) => b.verifiedAt && b.lastCreditUsedAt && b.lastCreditUsedAt >= week).length;
    const tiles = U.kpiRow([
      U.kpi({ label: 'Verified accounts', source: 'HubSpot', hero: true, value: `${U.fmt(verified)} <small>of ${U.fmt(target)}</small>`,
        compare: `${U.pct(rate(verified, target) || 0)} of the close target · ${U.fmt(Math.max(0, target - verified))} to go · ${U.fmt(list.filter((b) => inDates(b.verifiedAt)).length)} in these dates` }),
      U.kpi({ label: 'Signed up', source: 'HubSpot', value: U.fmt(m.signedUp || 0),
        compare: `Paid media ${U.fmt(m.signedUpPaid || 0)} · other channels ${U.fmt(m.signedUpOther || 0)} · ${U.fmt(list.filter((b) => inDates(b.dnSignupAt)).length)} in these dates` }),
      U.kpi({ label: 'Verified by channel', source: 'HubSpot', value: `${U.fmt(m.verifiedPaid || 0)} <small>paid</small> · ${U.fmt(m.verifiedOther || 0)} <small>other</small>`, small: true,
        compare: `${pctOr(rate(m.verified || 0, m.signedUp || 0))} of the people who signed up verified their account` }),
      U.kpi({ label: 'Used credits', source: 'HubSpot', value: U.fmt(credits), compare: `${pctOr(rate(credits, verified))} of the verified accounts · ${U.fmt(active)} in the last 7 days` }),
      projectsKnown
        ? U.kpi({ label: 'With a project', source: 'PostHog', value: U.fmt(withProject), compare: `${pctOr(rate(withProject, verified))} of the verified accounts · matched by email with PostHog` })
        : U.kpi({ label: 'With a project', source: 'PostHog', awaiting: 'PostHog', compare: 'Projects per builder need the PostHog verified-people query.' }),
    ], 5);

    // Verified accounts per day, from the first sign-up to today, toward the target.
    const first = list.map((b) => b.dnSignupAt || b.verifiedAt).filter(Boolean).sort()[0] || '2026-10-01';
    const days = U.days(first < '2026-10-01' ? '2026-10-01' : first, today);
    const perDay = new Map();
    for (const b of list) if (b.verifiedAt) perDay.set(b.verifiedAt, (perDay.get(b.verifiedAt) || 0) + 1);
    const progress = U.card({ title: `Verified accounts toward ${U.fmt(target)}`, sub: `${U.dshort(days[0])} to ${U.dshort(today)} · ${U.fmt(verified)} verified, counted on the day HubSpot records the verification`,
      body: C.goalShare({ dates: days, daily: days.map((d) => perDay.get(d) || 0), goal: target, label: `Verified accounts toward ${target}` }) });

    // Sign-ups per day in the dates at the top, paid media apart.
    const range = U.days(S.from, S.to);
    const by = new Map();
    for (const b of list) {
      if (!inDates(b.dnSignupAt)) continue;
      const k = `${b.dnSignupAt}|${b.channelKey === 'paid_media' ? 0 : 1}`;
      by.set(k, (by.get(k) || 0) + 1);
    }
    const signups = U.card({ title: 'Sign-ups by day', sub: `${U.win(S.from, S.to)} · DN sign-up date of each member`,
      body: C.stacked({ dates: range, keys: [{ name: 'Paid media (Gmail Ads)', color: PAID }, { name: 'Other channels', color: OTHER }], value: (d, i) => by.get(`${d}|${i}`) || 0, label: 'Developer Program sign-ups by day' }) });
    const total = (s.signupChannels || []).reduce((n, c) => n + c.count, 0);
    const channels = U.card({ title: 'Sign-ups by channel', sub: `${U.fmt(total)} members with a DN channel · program to date`,
      body: C.hbars((s.signupChannels || []).map((c) => ({ name: c.label, value: c.count, color: CHANNEL_COLOR[c.key] || 'var(--ch-other)' })), total) });

    const st = s.inviteStats || {};
    const invite = U.card({ title: 'Invitation emails', sub: 'HubSpot lifetime statistics of the stage-1 invitation emails', right: U.srcPill('hubspot', 'marketing emails'),
      body: st.available
        ? U.kpiRow([
          U.kpi({ label: 'Sent', source: 'HubSpot', value: U.fmt(st.sent), compare: `${U.fmt(st.emails)} invitation emails` }),
          U.kpi({ label: 'Delivered', source: 'HubSpot', value: U.fmt(st.delivered), compare: `${pctOr(st.deliveryRate == null ? null : st.deliveryRate / 100, 1)} of sent` }),
          U.kpi({ label: 'Opened', source: 'HubSpot', value: U.fmt(st.opened), compare: `${pctOr(st.openRate == null ? null : st.openRate / 100, 1)} of delivered` }),
          U.kpi({ label: 'Bounced', source: 'HubSpot', value: U.fmt(st.bounced), compare: `${pctOr(st.bounceRate == null ? null : st.bounceRate / 100, 1)} of sent` }),
        ], 4)
        : U.empty('No invitation statistics', U.esc(st.reason && st.reason !== 'not_synced' ? st.reason : 'They arrive with the next HubSpot sync.'), 'envelope') });

    return U.section(`Close target · ${U.fmt(target)} verified accounts`, head(s, 'Developer Network members: HubSpot contacts with t4e_dn_origin, without the internal and test list.'), tiles)
      + `<section class="section">${progress}</section>`
      + `<section class="section grid-2">${signups}${channels}</section>`
      + `<section class="section">${invite}</section>`
      + (coverageNotes(s).length ? `<section class="section">${U.card({ title: 'What is missing', body: notes(coverageNotes(s)) })}</section>` : '');
  }

  // ---------- Enrollment: the funnel and the invitations ----------
  function enrollment() {
    const U = A.ui, C = A.charts;
    const s = summary();
    if (!s || s.available === false) return waiting();
    const n = (k) => step(s, k).value;
    const funnel = C.funnel([
      { name: 'Landing sessions', n: n('sessions'), src: 'HubSpot · whole site' },
      { name: 'Form submissions', n: n('formSignups'), src: 'HubSpot' },
      { name: 'Signed up to the program', n: n('dnSignedUp'), src: 'HubSpot members', separate: true, bridge: 'A different group from here: Developer Network members (t4e_dn_origin), not only form submissions' },
      { name: 'Account created', n: n('accountCreated'), src: 'HubSpot members' },
      { name: 'Account verified', n: n('accountVerified'), src: 'HubSpot members' },
      { name: 'Used credits', n: n('creditsUsed'), src: 'HubSpot members' },
    ], 'Developer Program funnel');
    const cross = step(s, 'formToVerified');
    const crossTile = U.kpiRow([
      cross.pending
        ? U.kpi({ label: 'Form → verified account', source: 'HubSpot + PostHog', awaiting: 'PostHog', compare: 'Needs the PostHog verified-people query.' })
        : U.kpi({ label: 'Form → verified account', source: 'HubSpot + PostHog', value: U.fmt(cross.value), compare: `${pctOr(rate(cross.value, cross.baseValue))} of ${U.fmt(cross.baseValue)} external people who sent the form · matched by email` }),
    ], 1);

    const inv = s.invitations || {}, st = s.inviteStats || {};
    let invite;
    if (inv.available) {
      invite = C.funnel([
        { name: 'Invited', n: inv.invited, src: 'HubSpot · recipients' },
        { name: 'Email sent', n: inv.sent, src: 'HubSpot' },
        { name: 'Delivered', n: inv.delivered, src: 'HubSpot' },
        { name: 'Opened', n: inv.opened, src: 'HubSpot' },
        { name: 'Sent the form', n: inv.accepted, src: 'HubSpot · same email' },
        { name: 'Verified account', n: inv.enrolled, src: 'PostHog · same email' },
      ], 'Invitation funnel') + U.kpiRow([
        U.kpi({ label: 'Replied', source: 'HubSpot', value: U.fmt(inv.replied), compare: 'hs_sales_email_last_replied after the first send' }),
        U.kpi({ label: 'Closed', source: 'HubSpot', value: U.fmt(inv.closed), compare: 'Bounced or unsubscribed, without a reply' }),
      ], 2);
    } else if (st.available) {
      invite = U.kpiRow([
        U.kpi({ label: 'Sent', source: 'HubSpot', value: U.fmt(st.sent) }),
        U.kpi({ label: 'Delivered', source: 'HubSpot', value: U.fmt(st.delivered), compare: `${pctOr(st.deliveryRate == null ? null : st.deliveryRate / 100, 1)} of sent` }),
        U.kpi({ label: 'Opened', source: 'HubSpot', value: U.fmt(st.opened), compare: `${pctOr(st.openRate == null ? null : st.openRate / 100, 1)} of delivered` }),
      ], 3) + notes([`Per-person states are missing (${inv.reason || 'not read'}), so these are HubSpot's totals and the invitee sign-ups stay pending.`]);
    } else {
      invite = U.empty('No invitation data', U.esc(inv.reason || st.reason || 'It arrives with the next HubSpot sync.'), 'envelope');
    }

    const chCols = [
      { t: 'Source', f: (r) => U.esc(r.channel) },
      { t: 'Sessions', num: true, f: (r) => U.fmt(r.sessions) },
      { t: 'New contacts', num: true, f: (r) => U.fmt(r.contacts) },
    ];
    const traffic = U.card({ title: 'Site traffic by source', sub: 'HubSpot sources report, whole site (HubSpot has no domain filter) · since Oct 1', body: (s.channels || []).length ? U.table(chCols, s.channels) : U.empty('No HubSpot traffic yet') });

    return U.section('Enrollment funnel', head(s, 'Each step names its source. The steps from "Signed up" on count Developer Network members.'), U.card({ title: 'From the landing to credits', body: funnel }) + crossTile)
      + U.section('Invitations', 'The stage-1 invitation emails sent from HubSpot (HUBSPOT_INVITE_EMAIL_IDS). Internal recipients are left out.', U.card({ title: 'Invitation funnel', right: U.srcPill('hubspot', 'marketing emails'), body: invite }))
      + `<section class="section">${traffic}</section>`;
  }

  // ---------- Emails: the builder journey ----------
  function emails() {
    const U = A.ui;
    const s = summary();
    if (!s || s.available === false) return waiting();
    const j = s.emails || {};
    if (!j.available) {
      return U.section('Builder email journey', head(s, 'The HubSpot marketing emails of the builder journey.'), U.card({ title: 'No email statistics', body: U.empty('HubSpot did not return the journey emails', U.esc(j.reason && !/^not_/.test(j.reason) ? j.reason : 'They arrive with the next HubSpot sync.'), 'envelope') }));
    }
    const t = j.totals || {};
    const tiles = U.kpiRow([
      U.kpi({ label: 'Emails in the journey', source: 'HubSpot', value: U.fmt(j.emails), compare: `${U.fmt(j.withSends)} already sent · ${U.fmt(j.ids)} HubSpot ids (ES and EN versions)` }),
      U.kpi({ label: 'Sent', source: 'HubSpot', value: U.fmt(t.sent), compare: 'Every journey email, lifetime' }),
      U.kpi({ label: 'Open rate', source: 'HubSpot', value: pctOr(rate(t.opened, t.delivered), 1), compare: `${U.fmt(t.opened)} opened of ${U.fmt(t.delivered)} delivered` }),
      U.kpi({ label: 'Click rate', source: 'HubSpot', value: pctOr(rate(t.clicked, t.delivered), 1), compare: `${U.fmt(t.clicked)} clicked of ${U.fmt(t.delivered)} delivered` }),
    ], 4);
    const cols = [
      { t: 'Email', f: (e) => `${U.esc(en(e.name))}${en(e.when) ? `<small class="text-muted"> · ${U.esc(en(e.when))}</small>` : ''}` },
      { t: 'Sent', num: true, f: (e) => (e.status === 'unavailable' ? '–' : U.fmt(e.sent)) },
      { t: 'Delivered', num: true, f: (e) => (e.status === 'ok' ? pctOr(e.deliveryRate == null ? null : e.deliveryRate / 100, 1) : '–') },
      { t: 'Opened', num: true, f: (e) => (e.status === 'ok' ? pctOr(e.openRate == null ? null : e.openRate / 100, 1) : '–') },
      { t: 'Clicked', num: true, f: (e) => (e.status === 'ok' ? pctOr(e.clickRate == null ? null : e.clickRate / 100, 1) : '–') },
      { t: 'Bounced', num: true, f: (e) => (e.status === 'ok' ? pctOr(e.bounceRate == null ? null : e.bounceRate / 100, 1) : '–') },
      { t: 'State', f: (e) => (e.status === 'ok' ? U.pill('success', 'Sending') : e.status === 'no_sends' ? U.pill('neutral', 'No sends yet') : U.pill('warning', 'Not read')) },
    ];
    const stages = (j.stages || []).slice().sort((a, b) => a.order - b.order).map((g) => U.card({
      title: `${g.order}. ${en(g.title)}`, sub: `${U.esc(en(g.goal))} · ${U.fmt((g.emails || []).length)} emails · ${U.fmt(g.sent)} sent${g.lane === 'side' ? ' · runs in parallel' : g.lane === 'branch' ? ' · the alternative to using credits' : ''}`,
      body: U.table(cols, g.emails || []),
    })).join('');
    return U.section('Builder email journey', head(s, 'HubSpot lifetime statistics of each email, ES and EN versions summed. Rates stay inside one email.'), tiles)
      + `<section class="section">${stages}</section>`
      + (j.failed ? `<section class="section">${U.card({ title: 'Emails HubSpot did not return', body: notes([`${j.failed} of ${j.ids} email ids could not be read: ${j.reason || 'see the service log'}.`]) })}</section>` : '');
  }

  // ---------- Builders: one row per member ----------
  const ST = { q: '', plan: 'all' };
  const PLAN = { free: 'Free', premium: 'Premium', '': 'No plan yet' };
  function filtered(list) {
    const q = ST.q.trim().toLowerCase();
    return list.filter((b) => (ST.plan === 'all' || (b.plan || '') === ST.plan)
      && (!q || [b.id, b.planName, b.channel, b.origin].some((v) => String(v || '').toLowerCase().includes(q))))
      .sort((a, b) => String(b.dnSignupAt || b.signedUpAt || '').localeCompare(String(a.dnSignupAt || a.signedUpAt || '')) || String(a.id).localeCompare(String(b.id)));
  }
  const COLS = () => {
    const U = A.ui, d = (v) => (v ? U.dshort(v) : '–');
    return [
      { t: 'User id', f: (b) => (b.id ? `<code>${U.esc(b.id)}</code>` : '<span class="text-muted">no account</span>') },
      { t: 'Plan', f: (b) => U.esc(b.planName || PLAN[b.plan || ''] || b.plan) },
      { t: 'Signed up', f: (b) => d(b.dnSignupAt || b.signedUpAt) },
      { t: 'Verified', f: (b) => d(b.verifiedAt) },
      { t: 'Credits used', num: true, f: (b) => (b.creditsUsed == null ? '–' : `${U.fmt(b.creditsUsed)}${b.credits != null ? ` <small class="text-muted">of ${U.fmt(b.credits)} granted</small>` : ''}`) },
      { t: 'Projects', num: true, f: (b) => (b.projects == null ? '–' : U.fmt(b.projects)) },
      { t: 'Last credit use', f: (b) => d(b.lastCreditUsedAt) },
      { t: 'Channel', f: (b) => U.esc(b.channel || '–') },
      { t: 'Origin', f: (b) => U.esc(b.origin || '–') },
    ];
  };
  function tableHtml(list) {
    const U = A.ui, rows = filtered(list);
    return rows.length ? `<p class="card-note">${U.fmt(rows.length)} of ${U.fmt(list.length)} builders</p>${U.table(COLS(), rows)}` : U.empty('No builder matches', 'Clear the search or pick another plan.', 'magnifying-glass');
  }
  function buildersView() {
    const U = A.ui;
    const s = summary();
    if (!s || s.available === false) return waiting();
    const list = builders();
    const plans = ['all', 'free', 'premium', ''];
    const tools = `<div class="eb-tools" style="display:flex;gap:8px;flex-wrap:wrap;align-items:center">
      <input type="search" class="eb-q" placeholder="Search user id, plan, channel" value="${U.esc(ST.q)}" aria-label="Search builders" style="min-width:240px">
      <select class="eb-plan" aria-label="Plan">${plans.map((p) => `<option value="${p}"${ST.plan === p ? ' selected' : ''}>${p === 'all' ? 'Every plan' : PLAN[p]}</option>`).join('')}</select>
      <button type="button" class="btn btn-secondary btn-sm eb-csv">${U.icon('download')} CSV</button></div>`;
    const projectsNote = s.coverage && s.coverage.roster && s.coverage.roster.available ? 'Projects come from PostHog, matched by email; "–" means no verified PostHog person has that email.' : 'Projects need PostHog, which was not read in the last sync.';
    return U.section('Builders', head(s, 'One row per Developer Network member. No email or name is stored here.'), U.card({ cls: 'eb-builders', title: `${U.fmt(list.length)} builders`, sub: `${U.fmt(list.filter((b) => b.verifiedAt).length)} verified · ${U.fmt(list.filter((b) => Number(b.creditsUsed) > 0).length)} used credits`, right: tools,
      body: `<div class="eb-table">${tableHtml(list)}</div>${notes([projectsNote, 'Credits granted are provisional: some program accounts do not show the 1,500 extra credits yet, and HubSpot has no per-account flag for them.'])}` }));
  }
  function mountBuilders(el) {
    const list = builders();
    const box = el.querySelector('.eb-table');
    if (!box) return;
    const redraw = () => { box.innerHTML = tableHtml(list); };
    const q = el.querySelector('.eb-q'), plan = el.querySelector('.eb-plan'), csv = el.querySelector('.eb-csv');
    if (q) q.addEventListener('input', () => { ST.q = q.value; redraw(); });
    if (plan) plan.addEventListener('change', () => { ST.plan = plan.value; redraw(); });
    if (csv) csv.addEventListener('click', () => {
      const cell = (v) => { const t = String(v == null ? '' : v); return /[",\n]/.test(t) ? `"${t.replace(/"/g, '""')}"` : t; };
      const head = ['user_id', 'plan', 'plan_name', 'signed_up', 'verified', 'credits_used', 'credits_granted', 'projects', 'last_credit_use', 'channel', 'origin'];
      const lines = filtered(list).map((b) => [b.id, b.plan, b.planName, b.dnSignupAt || b.signedUpAt, b.verifiedAt, b.creditsUsed, b.credits, b.projects, b.lastCreditUsedAt, b.channel, b.origin].map(cell).join(','));
      A.ui.download(`early-builders-${TODAY()}.csv`, [head.join(','), ...lines].join('\n'));
    });
  }

  A.views['eb-overview'] = { title: 'Developer Program · Overview', render: overview };
  A.views['eb-enrollment'] = { title: 'Developer Program · Enrollment', render: enrollment };
  A.views['eb-emails'] = { title: 'Developer Program · Emails', render: emails };
  A.views['eb-builders'] = { title: 'Developer Program · Builders', render: buildersView, mount: mountBuilders };
  // For tests.
  A.earlyBuilders = { summary, builders, filtered, ST };
})(window.App);
