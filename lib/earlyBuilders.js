'use strict';
/* Early Builders (the Developer Network program) inside the Growth Dashboard, 2026-12-08. Ported from the Early
   Builders dashboard (think4ever project 290: lib/connectors.js and lib/dashboard-repo.js) so both count alike:
   - members: HubSpot contacts with t4e_dn_origin (builder_list, paid_media, own), minus the contacts on the list
     "T4E · Contactos internos y de prueba";
   - projects per member: PostHog verified people (account_verified), matched by email;
   - invitations: the stage-1 HubSpot marketing emails (HUBSPOT_INVITE_EMAIL_IDS), per recipient and in total;
   - the email journey: HubSpot's lifetime statistics of each email in lib/ebEmailCatalog.js.
   The counting rules are lib/ebCore.js, which is the Early Builders dashboard-core.js unchanged.
   Emails are matched in memory only. Nothing this module returns carries an address or a hash of one.
   A missing piece (a scope, a list, PostHog) never stops the others: each piece says why it is missing. */
const Core = require('./ebCore');
const emailCatalog = require('./ebEmailCatalog');
const internal = require('./internal');

// The Early Builders programs row: signup target 200 verified accounts, capacity 300, CEO target still pending.
const PROGRAM = Object.freeze({ name: 'Developer Program', signupTarget: 200, accountCapacity: 300, ceoTarget: null });
// Every step names its source and the step it is compared with (base), as in the Early Builders dashboard.
const FUNNEL = Object.freeze([
  { key: 'sessions', label: 'Landing sessions', source: 'hubspot', base: null },
  { key: 'formSignups', label: 'Form submissions', source: 'hubspot', base: 'sessions' },
  { key: 'dnSignedUp', label: 'Signed up', source: 'hubspot', base: null },
  { key: 'accountCreated', label: 'Account created', source: 'hubspot', base: 'dnSignedUp' },
  { key: 'accountVerified', label: 'Account verified', source: 'hubspot', base: 'accountCreated' },
  { key: 'creditsUsed', label: 'Used credits', source: 'hubspot', base: 'accountVerified' },
  { key: 'formToVerified', label: 'Form → verified account', source: 'cross', base: 'formSignups' },
]);
const DN_ORIGINS = ['builder_list', 'paid_media', 'own'];
const EXCLUSION_LIST = 'T4E · Contactos internos y de prueba';
const CONTENT_SCOPE_REASON = 'The HubSpot token is missing the content scope (403 on marketing/v3/emails).';
const LIST_SCOPE_REASON = 'The HubSpot private app is missing the crm.lists.read scope.';
const MEMBER_PROPS = [
  'email', 'company',
  't4e_user_id', 't4e_status', 't4e_locale', 't4e_region',
  't4e_signup_at', 't4e_verified_at', 't4e_onboarded_at',
  't4e_signup_source', 't4e_build_mode', 't4e_ref_key', 't4e_program',
  't4e_plan', 't4e_plan_name', 't4e_subscription_status',
  't4e_subscription_started_at', 't4e_subscription_cancelled_at',
  't4e_credits_remaining', 't4e_credits_used', 't4e_last_credit_used_at',
  't4e_dn_origin', 't4e_dn_channel', 't4e_dn_signup_date', 't4e_eb_referred_by',
];
const PAUSE_MS = 150;
const BUILDER_CHUNK = 1000, BUILDER_MAX_CHUNKS = 5;
const text = (v) => (v === null || v === undefined ? '' : String(v).trim());
const mail = (v) => { const s = text(v).toLowerCase(); return s.includes('@') ? s : ''; };
const count = (v) => { const n = Number(v); return Number.isFinite(n) && n > 0 ? Math.round(n) : 0; };

// GET/POST with two retries on 429 (HubSpot shares its rate limit with every app on the portal).
function reader(http, pause) {
  return async (url, opts = {}) => {
    for (let i = 0; ; i++) {
      try { return await http(url, opts); } catch (e) {
        if (!/^429 /.test(String(e && e.message)) || i >= 2) throw e;
        await pause(1500 * (i + 1));
      }
    }
  };
}

// HUBSPOT_INVITE_EMAIL_IDS overrides the invitation default: the three stage-1 emails of the catalog.
function inviteEmailIds() {
  const ids = String(process.env.HUBSPOT_INVITE_EMAIL_IDS || '').split(',').map((v) => v.trim()).filter((v) => /^\d{1,20}$/.test(v));
  return ids.length ? [...new Set(ids)] : emailCatalog.stageIds('invitation');
}

// One marketing/v3 read per id, with stats. Never throws: a failed id keeps its HTTP status.
async function readEmails(get, pause, H, ids) {
  const out = [];
  // A 401 or 403 (the token lacks the content scope) is the same answer for every id, so the rest are not asked.
  let denied = null;
  for (const id of ids) {
    if (denied) { out.push({ id, status: denied.status, error: denied.error }); continue; }
    if (out.length) await pause(PAUSE_MS);
    try {
      const email = await get(`https://api.hubapi.com/marketing/v3/emails/${id}?includeStats=true`, { headers: H });
      out.push({ id, email: email && typeof email === 'object' ? email : {} });
    } catch (e) {
      const msg = String((e && e.message) || e);
      const row = { id, status: Number(msg.split(' ')[0]) || 0, error: msg.slice(0, 200) };
      out.push(row);
      if (row.status === 401 || row.status === 403) denied = row;
    }
  }
  return out;
}

function readReason(read) {
  const failed = read.filter((r) => r.error);
  if (!failed.length) return '';
  if (failed.some((r) => r.status === 401 || r.status === 403)) return CONTENT_SCOPE_REASON;
  if (failed.every((r) => r.status === 404)) return `HubSpot did not find the invitation email id(s) ${failed.map((r) => r.id).join(', ')}. Check HUBSPOT_INVITE_EMAIL_IDS.`;
  return 'Could not read the invitation emails from HubSpot (marketing/v3/emails).';
}

// Invitation state per recipient: sent, delivered, opened (open or click), bounced (bounce or dropped), unsubscribed
// (unsubscribe or spam report) and replied (hs_sales_email_last_replied after the first send). In memory only.
async function readInvitations(get, pause, H, read, from) {
  const campaigns = new Set();
  for (const r of read) {
    const e = r.email;
    if (!e) continue;
    const listed = Array.isArray(e.allEmailCampaignIds) ? e.allEmailCampaignIds : [];
    for (const c of [...listed, e.primaryEmailCampaignId, e.emailCampaignId]) if (/^\d{1,20}$/.test(String(c || ''))) campaigns.add(String(c));
  }
  if (!campaigns.size) return { rows: [], reason: readReason(read) || 'The invitation emails have no send campaign yet (not sent).' };
  const byRecipient = new Map();
  const startTimestamp = String(Date.parse(`${from}T00:00:00Z`));
  for (const campaignId of campaigns) {
    let offset, pages = 0;
    do {
      const qs = new URLSearchParams({ campaignId, limit: '1000', startTimestamp });
      if (offset) qs.set('offset', offset);
      const res = await get(`https://api.hubapi.com/email/public/v1/events?${qs}`, { headers: H });
      for (const ev of res.events || []) {
        const email = mail(ev.recipient);
        if (!email) continue;
        const r = byRecipient.get(email) || { first: 0, sent: 0, delivered: 0, opened: 0, bounced: 0, unsubscribed: 0, replied: 0, company: '' };
        const type = String(ev.type || '').toUpperCase();
        const at = Number(ev.created) || 0;
        if (type === 'SENT') { r.sent = 1; if (at && (!r.first || at < r.first)) r.first = at; }
        else if (type === 'DELIVERED') r.delivered = 1;
        else if (type === 'OPEN' || type === 'CLICK') r.opened = 1;
        else if (type === 'BOUNCE' || type === 'DROPPED') r.bounced = 1;
        else if (type === 'SPAMREPORT') r.unsubscribed = 1;
        else if (type === 'STATUSCHANGE' && (String(ev.portalSubscriptionStatus || '').toUpperCase() === 'UNSUBSCRIBED' || /UNSUBSCRIBED/i.test(JSON.stringify(ev.subscriptions || [])))) r.unsubscribed = 1;
        byRecipient.set(email, r);
      }
      offset = res.hasMore && res.offset ? String(res.offset) : undefined;
      pages += 1;
      if (offset) await pause(PAUSE_MS);
    } while (offset && pages < 200);
  }
  const emails = [...byRecipient.keys()];
  for (let i = 0; i < emails.length; i += 100) {
    if (i) await pause(PAUSE_MS);
    const res = await get('https://api.hubapi.com/crm/v3/objects/contacts/batch/read', {
      method: 'POST', headers: H,
      body: JSON.stringify({ idProperty: 'email', properties: ['email', 'company', 'hs_sales_email_last_replied'], inputs: emails.slice(i, i + 100).map((id) => ({ id })) }),
    });
    for (const c of res.results || []) {
      const p = c.properties || {};
      const r = byRecipient.get(mail(p.email));
      if (!r) continue;
      const replied = Date.parse(p.hs_sales_email_last_replied || '');
      if (Number.isFinite(replied) && (!r.first || replied >= r.first)) r.replied = 1;
      r.company = text(p.company);
    }
  }
  const rows = emails.map((email) => {
    const r = byRecipient.get(email);
    return { email, internal: internal.isInternal({ email, company: r.company }), sent: r.sent, delivered: r.delivered, opened: r.opened, replied: r.replied, bounced: r.bounced, unsubscribed: r.unsubscribed };
  });
  return { rows, reason: '' };
}

// HubSpot's own lifetime counters of the invitation emails, summed. Counts only.
function readInviteStats(read) {
  const picked = (read || []).map((r) => r.email && r.email.stats && r.email.stats.counters).filter((c) => c && typeof c === 'object');
  const sum = { sent: 0, delivered: 0, bounced: 0, opened: 0 };
  for (const c of picked) {
    sum.sent += count(c.sent);
    sum.delivered += count(c.delivered);
    sum.bounced += c.bounce !== undefined ? count(c.bounce) : count(c.hardbounced) + count(c.softbounced);
    sum.opened += count(c.open);
  }
  sum.opened = Math.min(sum.opened, sum.delivered);
  const out = { available: picked.length > 0, emails: picked.length, ...sum };
  if (!picked.length) out.reason = readReason(read || []) || 'HubSpot returned no statistics for the invitation emails.';
  return out;
}

// Lifetime counters of each journey email, one row per catalog id. Counts only.
function emailStatsRows(read) {
  return (read || []).map((r) => {
    if (r.error) {
      const reason = r.status === 401 || r.status === 403 ? CONTENT_SCOPE_REASON
        : r.status === 404 ? `HubSpot did not find the email id ${r.id}.` : 'Could not read this email from HubSpot (marketing/v3/emails).';
      return { id: r.id, available: false, status: r.status, reason };
    }
    const e = r.email || {};
    const c = e.stats && e.stats.counters && typeof e.stats.counters === 'object' ? e.stats.counters : {};
    const delivered = count(c.delivered);
    const published = String(e.publishDate || e.publishedAt || '').slice(0, 10);
    return {
      id: r.id, available: true, state: String(e.state || '').slice(0, 40),
      published_at: /^\d{4}-\d{2}-\d{2}$/.test(published) ? published : '',
      sent: count(c.sent), delivered,
      opened: Math.min(count(c.open), delivered), clicked: Math.min(count(c.click), delivered),
      bounced: c.bounce !== undefined ? count(c.bounce) : count(c.hardbounced) + count(c.softbounced),
      unsubscribed: count(c.unsubscribed),
    };
  });
}

// Contacts on the internal and test list are dropped even when a workflow set t4e_dn_origin.
async function readExclusionIds(get, pause, H) {
  const found = await get('https://api.hubapi.com/crm/v3/lists/search', { method: 'POST', headers: H, body: JSON.stringify({ query: EXCLUSION_LIST, count: 20 }) });
  const list = (Array.isArray(found.lists) ? found.lists : []).find((row) => String((row && row.name) || '') === EXCLUSION_LIST);
  const listId = list && (list.listId || list.list_id);
  if (!listId) return { ids: new Set(), available: false, reason: 'The exclusion list was not found.' };
  const ids = new Set();
  let after, pages = 0;
  do {
    const qs = new URLSearchParams({ limit: '250' });
    if (after) qs.set('after', after);
    const page = await get(`https://api.hubapi.com/crm/v3/lists/${encodeURIComponent(listId)}/memberships?${qs}`, { headers: H });
    for (const row of page.results || []) { const id = String((row && (row.recordId || row.vid)) || ''); if (id) ids.add(id); }
    after = page.paging && page.paging.next && page.paging.next.after;
    pages += 1;
    if (after) await pause(PAUSE_MS);
  } while (after && pages < 40);
  return { ids, available: true };
}

// Developer Network members, shaped the Early Builders way (Core.shapeMember reads these attribute names).
async function readMembers(searchPaced, H, excluded) {
  const out = [];
  let after;
  do {
    const res = await searchPaced(H, { filterGroups: [{ filters: [{ propertyName: 't4e_dn_origin', operator: 'IN', values: DN_ORIGINS }] }], properties: MEMBER_PROPS, limit: 100, after });
    for (const c of res.results || []) {
      const id = String(c.id || '');
      if (!id || excluded.has(id)) continue;
      const p = c.properties || {};
      const origin = text(p.t4e_dn_origin);
      if (!DN_ORIGINS.includes(origin)) continue;
      // DN · Sign-up date is a calendar date (kept as it is). Only the portal timestamp t4e_signup_at (UTC) moves to Colombia time.
      const dnSignup = text(p.t4e_dn_signup_date);
      out.push({
        id, email: mail(p.email), channel: text(p.t4e_dn_channel),
        date: dnSignup ? Core.calendarDay(dnSignup) : Core.bogotaDay(text(p.t4e_signup_at)),
        attributes: {
          user_id: text(p.t4e_user_id), status: text(p.t4e_status), signup_at: text(p.t4e_signup_at), verified_at: text(p.t4e_verified_at),
          plan: text(p.t4e_plan), plan_name: text(p.t4e_plan_name), subscription_status: text(p.t4e_subscription_status),
          credits_remaining: text(p.t4e_credits_remaining), credits_used: text(p.t4e_credits_used), last_credit_used_at: text(p.t4e_last_credit_used_at),
          dn_origin: origin, dn_channel: text(p.t4e_dn_channel), dn_signup_at: dnSignup,
        },
      });
    }
    after = res.paging && res.paging.next && res.paging.next.after;
  } while (after);
  return out;
}

// PostHog verified people (external only): email -> projects. The emails stay in this map, in memory.
async function readRoster(get, from, to) {
  if (!process.env.POSTHOG_HOST || !process.env.POSTHOG_PROJECT_ID || !process.env.POSTHOG_API_KEY) return { people: new Map(), available: false, reason: 'PostHog is not configured.' };
  const host = process.env.POSTHOG_HOST.replace(/\/$/, '');
  const configured = String(process.env.POSTHOG_PROJECT_CREATED_EVENT || 'project_created');
  const projectEvent = /^[A-Za-z0-9_.$:-]{1,120}$/.test(configured) ? configured : 'project_created';
  const emailExpr = "lower(coalesce(toString(person.properties.email), ''))";
  const companyExpr = "lower(coalesce(toString(person.properties.company), ''))";
  const nameExpr = "lower(coalesce(toString(person.properties.name), ''))";
  const accountType = `CASE WHEN ${internal.hogql({ email: emailExpr, company: companyExpr, name: nameExpr })} THEN 'Internal' WHEN ${emailExpr} != '' OR ${companyExpr} != '' THEN 'External' ELSE 'Unknown' END`;
  const sql = `SELECT any(${emailExpr}) AS email, argMax(${accountType}, tuple(timestamp, uuid)) AS account_type, countIf(event = '${projectEvent}') AS projects
    FROM events
    WHERE event IN ('account_verified', '${projectEvent}')
      AND timestamp >= toDate('${from}') AND timestamp < addDays(toDate('${to}'), 1)
      AND coalesce(toString(properties.qa_probe), '') NOT IN ('true', '1') AND {filters}
    GROUP BY person_id
    HAVING countIf(event = 'account_verified') > 0
    LIMIT 5001`;
  const res = await get(`${host}/api/projects/${process.env.POSTHOG_PROJECT_ID}/query/`, {
    method: 'POST', headers: { Authorization: `Bearer ${process.env.POSTHOG_API_KEY}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ query: { kind: 'HogQLQuery', query: sql, filters: { filterTestAccounts: true, dateRange: { date_from: from, date_to: to } } } }),
  });
  const rows = Array.isArray(res.results) ? res.results : [];
  if (res.hasMore === true || rows.length >= 5000) throw new Error('builder roster reached its result safety limit');
  const people = new Map();
  for (const [email, type, projects] of rows) {
    const e = mail(email);
    if (String(type) === 'Internal' || !e) continue;
    people.set(e, Math.max(people.get(e) || 0, Number(projects) || 0));
  }
  return { people, available: true, project_event: projectEvent };
}

const warn = (what, e) => console.warn(`early builders: ${what} skipped:`, String((e && e.message) || e).slice(0, 200));

// The load of the HubSpot connector calls this with what it already read: the traffic metrics, the form submissions
// (events) and the email of each submission (formEmails: email -> internal, in memory only). Returns snapshots.
async function collect({ H, http, searchPaced, pause, metrics = [], events = [], formEmails = new Map(), from, to }) {
  const get = reader(http, pause);
  const snapshotAt = new Date().toISOString();

  // Members (the close target, the cards, the daily chart, the channels and the product path count this list).
  const memberCoverage = { available: false, excluded: 0 };
  let members = [];
  try {
    let excluded = new Set();
    try {
      const list = await readExclusionIds(get, pause, H);
      excluded = list.ids;
      memberCoverage.list = list.available;
      memberCoverage.excluded = excluded.size;
      if (!list.available) memberCoverage.list_reason = list.reason;
    } catch (e) {
      memberCoverage.list = false;
      memberCoverage.list_reason = /^403\b/.test(String(e && e.message)) ? LIST_SCOPE_REASON : 'Could not read the internal and test list.';
      warn('exclusion list', e);
    }
    members = await readMembers(searchPaced, H, excluded);
    memberCoverage.available = true;
    memberCoverage.members = members.length;
  } catch (e) {
    memberCoverage.reason = 'Could not read the Developer Network contacts (check t4e_dn_origin and the contact properties).';
    warn('members', e);
  }

  // PostHog verified people, for the projects of each member and the person-level crosses.
  let roster = { people: new Map(), available: false };
  try { roster = await readRoster(get, from, to); } catch (e) { roster = { people: new Map(), available: false, reason: 'The PostHog verified-people query failed.' }; warn('posthog roster', e); }

  // Marketing emails: each id is read once and reused for the invitation states, their totals and the journey.
  const inviteIds = inviteEmailIds(), journeyIds = emailCatalog.allIds();
  const read = await readEmails(get, pause, H, [...new Set([...inviteIds, ...journeyIds])]);
  const failed = read.filter((r) => r.error);
  if (failed.length) console.warn(`early builders: ${failed.length} of ${read.length} marketing email ids skipped (first ${failed[0].id}):`, failed[0].error);
  const inviteRead = read.filter((r) => inviteIds.includes(r.id));
  let invites = { rows: [], reason: '' };
  try { invites = await readInvitations(get, pause, H, inviteRead, from); } catch (e) { invites = { rows: [], reason: 'Could not read the invitation email events (check the content scope and the email ids).' }; warn('invitations', e); }
  const external = invites.rows.filter((r) => !r.internal);
  const invitations = { available: !invites.reason, reason: invites.reason || '', invited: 0, sent: 0, delivered: 0, opened: 0, replied: 0, closed: 0, accepted: 0, enrolled: 0 };
  if (invitations.available) {
    invitations.invited = external.length;
    for (const k of ['sent', 'delivered', 'opened', 'replied']) invitations[k] = external.filter((r) => r[k]).length;
    invitations.closed = external.filter((r) => !r.replied && (r.bounced || r.unsubscribed)).length;
    invitations.accepted = external.filter((r) => formEmails.has(r.email)).length;
    invitations.enrolled = roster.available ? external.filter((r) => roster.people.has(r.email)).length : 0;
  }

  // The builders list: one row per member, with PostHog projects when the same email verified an account there.
  const builders = members.map((m) => {
    const shaped = Core.shapeMember({ id: m.id, domain: '', channel: m.channel, eventOn: m.date, attributes: m.attributes, projects: roster.available && roster.people.has(m.email) ? roster.people.get(m.email) : null });
    const { recordId, email, ...row } = shaped; // no contact id, no email
    return row;
  });

  // Funnel totals: HubSpot traffic and form submissions, the member steps, and form → verified account by email.
  const sum = (metric) => metrics.filter((r) => r.metric === metric && r.dim === 'source').reduce((n, r) => n + (Number(r.value) || 0), 0);
  const forms = events.filter((e) => e && e.kind === 'form_signup' && !e.internal);
  const formPeople = [...formEmails.entries()].filter(([, isInt]) => !isInt).map(([e]) => e);
  const memberSteps = Core.memberFunnel(builders);
  const totals = { sessions: sum('sessions'), formSignups: forms.length };
  const funnel = FUNNEL.map((step) => {
    const value = Object.prototype.hasOwnProperty.call(memberSteps, step.key) ? memberSteps[step.key] : Math.round(totals[step.key] || 0);
    if (step.key !== 'formToVerified') return { ...step, value };
    return { ...step, value: roster.available ? formPeople.filter((e) => roster.people.has(e)).length : 0, baseValue: formPeople.length, pending: !roster.available };
  });
  const channels = new Map();
  for (const r of metrics) {
    if (r.dim !== 'source' || (r.metric !== 'sessions' && r.metric !== 'contacts')) continue;
    const c = channels.get(r.dim_value) || { channel: r.dim_value || '—', sessions: 0, contacts: 0 };
    c[r.metric] += Number(r.value) || 0;
    channels.set(r.dim_value, c);
  }

  const summary = {
    available: true, snapshotAt, program: PROGRAM, funnel,
    members: Core.memberCards(builders),
    signupDays: Core.signupDays(builders, snapshotAt),
    signupChannels: Core.signupChannels(builders),
    invitations,
    inviteStats: Core.inviteSummary(readInviteStats(inviteRead)),
    emails: Core.emailJourney(emailCatalog.STAGES, emailStatsRows(read.filter((r) => journeyIds.includes(r.id)))),
    channels: [...channels.values()].map((c) => ({ ...c, sessions: Math.round(c.sessions), contacts: Math.round(c.contacts) }))
      .sort((a, b) => b.sessions - a.sessions || b.contacts - a.contacts || (a.channel < b.channel ? -1 : 1)),
    builders: builders.length,
    coverage: {
      members: memberCoverage,
      roster: { available: roster.available, reason: roster.reason || '', people: roster.people.size, project_event: roster.project_event || '' },
      invitations: { available: invitations.available, reason: invitations.reason, emails: inviteIds.length, recipients: invites.rows.length },
      emails: { ids: read.length, failed: failed.length },
    },
  };
  const out = [{ key: 'eb_summary', from, to, rows: [summary], note: 'Early Builders (Developer Network): members with t4e_dn_origin, invitations, journey emails and PostHog projects. Counting rules of the Early Builders dashboard.' }];
  for (let i = 0; i < builders.length && out.length <= BUILDER_MAX_CHUNKS; i += BUILDER_CHUNK) {
    out.push({ key: i ? `eb_builders_${i / BUILDER_CHUNK + 1}` : 'eb_builders', from, to, rows: builders.slice(i, i + BUILDER_CHUNK), note: 'Early Builders list: one row per Developer Network member. No email or contact id.' });
  }
  if (!builders.length) out.push({ key: 'eb_builders', from, to, rows: [], note: 'Early Builders list: no members read.' });
  return out;
}

module.exports = { collect, FUNNEL, PROGRAM, inviteEmailIds, readInviteStats, emailStatsRows };
