'use strict';
// Early Builders inside the Growth Dashboard (lib/earlyBuilders.js, 2026-12-08): members, projects, invitations and the
// email journey counted with the Early Builders rules (lib/ebCore.js), with no email or contact id in the output.
const test = require('node:test');
const assert = require('node:assert/strict');
const eb = require('../lib/earlyBuilders');

const H = { Authorization: 'Bearer x' };
const pause = async () => {};
const from = '2026-10-01', to = '2026-12-08';

function fakeHubspot({ listScope = true, contentScope = true } = {}) {
  const calls = [];
  const http = async (url, opts = {}) => {
    calls.push(url);
    if (url.includes('/crm/v3/lists/search')) {
      if (!listScope) throw new Error('403 missing scope');
      return { lists: [{ name: 'T4E · Contactos internos y de prueba', listId: 7 }] };
    }
    if (url.includes('/crm/v3/lists/7/memberships')) return { results: [{ recordId: '3' }] };
    if (url.includes('/marketing/v3/emails/')) {
      if (!contentScope) throw new Error('403 missing scopes');
      const id = url.match(/emails\/(\d+)/)[1];
      return { state: 'PUBLISHED', publishDate: '2026-11-26T10:00:00Z', primaryEmailCampaignId: id === '414696860607' ? 99 : null, stats: { counters: { sent: 10, delivered: 9, open: 5, click: 2, bounce: 1 } } };
    }
    if (url.includes('/email/public/v1/events')) {
      return { events: [
        { recipient: 'Ana@Example.com', type: 'SENT', created: Date.parse('2026-11-26T10:00:00Z') },
        { recipient: 'ana@example.com', type: 'DELIVERED' },
        { recipient: 'ana@example.com', type: 'OPEN' },
        { recipient: 'bo@example.com', type: 'SENT', created: Date.parse('2026-11-26T10:00:00Z') },
        { recipient: 'bo@example.com', type: 'BOUNCE' },
        { recipient: 'qa@think4ever.com', type: 'SENT', created: Date.parse('2026-11-26T10:00:00Z') },
      ] };
    }
    if (url.includes('/contacts/batch/read')) return { results: [{ properties: { email: 'ana@example.com', hs_sales_email_last_replied: '2026-11-27T00:00:00Z' } }] };
    if (url.includes('/query/')) return { results: [['ana@example.com', 'External', 2], ['cy@example.com', 'External', 0], ['dev@think4ever.com', 'Internal', 9]] };
    throw new Error(`404 unexpected ${url}`);
  };
  const searchPaced = async () => ({ results: [
    { id: '1', properties: { email: 'ana@example.com', t4e_dn_origin: 'paid_media', t4e_dn_channel: 'paid_media', t4e_user_id: 'u1', t4e_signup_at: '2026-11-27T15:00:00Z', t4e_verified_at: '2026-11-27T16:00:00Z', t4e_credits_used: '120', t4e_credits_remaining: '1380' } },
    { id: '2', properties: { email: 'cy@example.com', t4e_dn_origin: 'own', t4e_dn_channel: 'whatsapp', t4e_user_id: 'u2', t4e_dn_signup_date: '2026-11-28' } },
    { id: '3', properties: { email: 'test@example.com', t4e_dn_origin: 'own', t4e_user_id: 'u3' } },
  ] });
  return { http, searchPaced, calls };
}

const metrics = [
  { metric: 'sessions', date: '2026-11-27', dim: 'source', dim_value: 'Direct', value: 40 },
  { metric: 'contacts', date: '2026-11-27', dim: 'source', dim_value: 'Direct', value: 3 },
  { metric: 'sessions', date: '2026-11-28', dim: 'source', dim_value: 'Paid social', value: 60 },
];
const events = [{ kind: 'form_signup', internal: false }, { kind: 'form_signup', internal: false }, { kind: 'form_signup', internal: true }];
const formEmails = new Map([['ana@example.com', false], ['zed@example.com', false], ['qa@think4ever.com', true]]);

test('Early Builders: members, funnel, invitations and journey, with no emails in the output', async () => {
  const { http, searchPaced } = fakeHubspot();
  process.env.POSTHOG_HOST = 'https://ph.test'; process.env.POSTHOG_PROJECT_ID = '1'; process.env.POSTHOG_API_KEY = 'k';
  const snaps = await eb.collect({ H, http, searchPaced, pause, metrics, events, formEmails, from, to });
  const summary = snaps.find((s) => s.key === 'eb_summary').rows[0];
  const builders = snaps.find((s) => s.key === 'eb_builders').rows;
  // Contact 3 is on the internal and test list.
  assert.equal(builders.length, 2);
  assert.equal(summary.members.signedUp, 2);
  assert.equal(summary.members.verified, 1);
  assert.equal(summary.members.signedUpPaid, 1);
  const step = (k) => summary.funnel.find((f) => f.key === k);
  assert.equal(step('sessions').value, 100);
  assert.equal(step('formSignups').value, 2);
  assert.equal(step('accountVerified').value, 1);
  assert.equal(step('creditsUsed').value, 1);
  // Forms by person: ana and zed are external, ana verified in PostHog.
  assert.equal(step('formToVerified').value, 1);
  assert.equal(step('formToVerified').baseValue, 2);
  // Projects come from PostHog by email; cy verified with 0 projects.
  assert.equal(builders.find((b) => b.id === 'u1').projects, 2);
  assert.equal(builders.find((b) => b.id === 'u2').projects, 0);
  // Invitations: the internal recipient is left out; ana replied, accepted (form) and enrolled (verified); bo bounced.
  assert.deepEqual({ ...summary.invitations }, { available: true, reason: '', invited: 2, sent: 2, delivered: 1, opened: 1, replied: 1, closed: 1, accepted: 1, enrolled: 1 });
  assert.equal(summary.inviteStats.available, true);
  assert.ok(summary.emails && Array.isArray(summary.emails.stages) && summary.emails.stages.length >= 4);
  assert.deepEqual(summary.channels.map((c) => c.channel), ['Paid social', 'Direct']);
  // Nothing stored carries an email or a contact id.
  const all = JSON.stringify(snaps);
  assert.ok(!/@example\.com|@think4ever\.com/.test(all), 'no email address in the snapshots');
  assert.ok(builders.every((b) => !('recordId' in b) && !('email' in b)));
});

test('Early Builders: a missing scope leaves its piece empty and says why, the rest still loads', async () => {
  const { http, searchPaced, calls } = fakeHubspot({ listScope: false, contentScope: false });
  const snaps = await eb.collect({ H, http, searchPaced, pause, metrics, events, formEmails, from, to });
  const summary = snaps.find((s) => s.key === 'eb_summary').rows[0];
  // The first 403 on a marketing email answers for every id: the other 31 are not asked (2026-12-09).
  assert.equal(calls.filter((u) => u.includes('/marketing/v3/emails/')).length, 1);
  assert.equal(summary.coverage.members.available, true);
  assert.equal(summary.coverage.members.list, false);
  assert.match(summary.coverage.members.list_reason, /crm\.lists\.read/);
  // Without the list, contact 3 counts.
  assert.equal(summary.members.signedUp, 3);
  assert.equal(summary.invitations.available, false);
  assert.match(summary.invitations.reason, /content scope/);
  assert.equal(summary.inviteStats.available, false);
});

// The four tabs (public/js/views/earlyBuilders.js) drawn from the snapshots above, in the same harness as test/rocket.test.js.
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const FILES = ['paid.js', 'clickSplit.js', 'channels.js', 'measurement.js', 'ui.js', 'charts.js', 'funnels.js', 'aggregate.js', 'views/earlyBuilders.js', 'app.js'];
function dashboard() {
  const elements = new Map();
  const App = { views: {}, render() {}, store: () => undefined, resolve: (x) => x, api: () => new Promise(() => {}), targets: { ensure() {}, strip: () => '' } };
  const context = vm.createContext({ window: { App }, location: { hash: '' }, document: {
    getElementById(id) {
      if (!elements.has(id)) elements.set(id, { options: [{ value: 'day' }], addEventListener() {} });
      return elements.get(id);
    },
  } });
  for (const file of FILES) vm.runInContext(fs.readFileSync(path.join(__dirname, '../public/js', file), 'utf8'), context, { filename: file });
  App.S.from = '2026-11-01'; App.S.to = '2026-11-30'; App.S.exInt = true;
  App.S.data = { metrics: [], snapshots: [], events: [], sources: [] };
  return App;
}

test('Early Builders tabs: every tab draws, and says so while the data has not arrived', async () => {
  const A = dashboard();
  for (const key of ['eb-overview', 'eb-enrollment', 'eb-emails', 'eb-builders']) assert.match(A.views[key].render(), /Waiting for the HubSpot sync/, key);
  const { http, searchPaced } = fakeHubspot();
  const snaps = await eb.collect({ H, http, searchPaced, pause, metrics, events, formEmails, from, to });
  A.S.data.snapshots = snaps.map((s) => ({ source: 'hubspot', ...s }));
  const overview = A.views['eb-overview'].render();
  assert.match(overview, /Close target · 200 verified accounts/);
  assert.match(overview, /1 <small>of 200<\/small>/);
  assert.match(overview, /Paid media 1 · other channels 1 · 2 in these dates/);
  const enrollment = A.views['eb-enrollment'].render();
  assert.match(enrollment, /Signed up to the program/);
  assert.match(enrollment, /Invitation funnel/);
  assert.match(enrollment, /Form → verified account/);
  const emails = A.views['eb-emails'].render();
  assert.match(emails, /Builder email journey/);
  assert.match(emails, /1\. Invitation/);
  const list = A.views['eb-builders'].render();
  assert.match(list, /2 builders/);
  assert.match(list, /<code>u1<\/code>/);
  assert.ok(!/example\.com/.test(overview + enrollment + emails + list));
  // The search narrows the list.
  A.earlyBuilders.ST.q = 'u2';
  assert.equal(A.earlyBuilders.filtered(A.earlyBuilders.builders()).length, 1);
});
