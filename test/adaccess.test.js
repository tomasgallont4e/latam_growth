'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { checkAll } = require('../lib/adaccess');

const ENV = {
  LINKEDIN_AD_ACCOUNT_ID: '558716366', LINKEDIN_ADS_REFRESH_TOKEN: 'li-refresh-secret-123', LINKEDIN_ADS_CLIENT_ID: 'li-client', LINKEDIN_ADS_CLIENT_SECRET: 'li-client-secret-456',
  META_TOKEN: 'meta-token-secret-789', META_AD_ACCOUNT_ID: 'act_111',
  GOOGLE_ADS_REFRESH_TOKEN: 'g-refresh-secret-000', GOOGLE_ADS_CLIENT_ID: 'g-client', GOOGLE_ADS_CLIENT_SECRET: 'g-client-secret-111', GOOGLE_ADS_DEVELOPER_TOKEN: 'g-dev-token-222', GOOGLE_ADS_CUSTOMER_ID: '123-456-7890',
};
// A fake network: each test says what every endpoint answers. Unknown calls fail the test.
function fakeFetch(routes, calls = []) {
  return async (url, opts = {}) => {
    calls.push({ url, method: opts.method || 'GET', body: opts.body });
    const hit = Object.entries(routes).find(([k]) => (k.endsWith('$') ? url.endsWith(k.slice(0, -1)) : url.includes(k)));
    if (!hit) throw new Error(`unexpected call ${url}`);
    const v = typeof hit[1] === 'function' ? hit[1](url, opts) : hit[1];
    if (v instanceof Error) throw v;
    return v;
  };
}
const base = {
  'linkedin.com/oauth/v2/accessToken': { access_token: 'li-access-fresh-999' },
  'introspectToken': { active: true, scope: 'r_ads,r_ads_reporting,rw_ads,w_organization_social', expires_at: 1798761600 },
  'adAccountUsers': { elements: [{ account: 'urn:li:sponsoredAccount:558716366', role: 'CAMPAIGN_MANAGER' }] },
  'adCampaignGroups': new Error('400 {"message":"Missing required field account"}'),
  'rest/posts': new Error('422 {"message":"author is required"}'),
  '/me/permissions': { data: ['ads_management', 'ads_read', 'business_management', 'instagram_basic', 'pages_read_engagement', 'pages_show_list'].map((permission) => ({ permission, status: 'granted' })) },
  'act_111?fields': { account_status: 1, user_tasks: ['MANAGE', 'ADVERTISE', 'ANALYZE'] },
  'instagram_accounts': { data: [{ id: '17841' }] },
  'oauth2.googleapis.com/token$': { access_token: 'g-access-fresh-888' },
  'tokeninfo': { scope: 'https://www.googleapis.com/auth/adwords' },
  'campaignBudgets:mutate': {},
};
const byNet = (r) => Object.fromEntries(r.networks.map((n) => [n.net, n]));

test('every network gets a status, and the ones without access say what is missing', async () => {
  const r = byNet(await checkAll({ env: { ...ENV, META_PAGE_ID: '1', META_IG_USER_ID: '2', YOUTUBE_CHANNEL_ID: 'UC1' }, fetchJson: fakeFetch(base) }));
  assert.deepStrictEqual(Object.keys(r), ['linkedin', 'instagram', 'youtube', 'x', 'reddit', 'medium']);
  assert.deepStrictEqual([r.linkedin.status, r.instagram.status, r.youtube.status], ['ready', 'ready', 'ready']);
  assert.strictEqual(r.x.status, 'missing');
  assert.match(r.x.items[0].detail, /X_ADS_ACCOUNT_ID/);
  assert.strictEqual(r.reddit.status, 'missing');
  assert.strictEqual(r.medium.status, 'manual');
});

test('nothing is created: Google is asked with validateOnly and LinkedIn only gets empty requests', async () => {
  const calls = [];
  await checkAll({ env: ENV, fetchJson: fakeFetch(base, calls) });
  const writes = calls.filter((c) => c.method === 'POST' && !/accessToken|introspectToken|oauth2\.googleapis\.com\/token/.test(c.url));
  assert.deepStrictEqual(writes.map((c) => c.url.replace(/^https:\/\/[^/]+/, '').replace(/\d+/g, 'N')).sort(), ['/rest/adAccounts/N/adCampaignGroups', '/rest/posts', '/vN/customers/N/campaignBudgets:mutate']);
  assert.deepStrictEqual(writes.filter((c) => c.url.includes('linkedin')).map((c) => c.body), ['{}', '{}']);
  assert.strictEqual(JSON.parse(writes.find((c) => c.url.includes('googleads')).body).validateOnly, true);
});

test('LinkedIn: when introspection lists nothing, the empty requests still answer', async () => {
  const r = byNet(await checkAll({ env: ENV, fetchJson: fakeFetch({ ...base, introspectToken: { active: false, expires_at: 1798761600 } }) }));
  const perms = r.linkedin.items.find((i) => i.label === 'Permissions the token has');
  assert.strictEqual(perms.ok, null);
  assert.match(perms.detail, /did not list them/);
  assert.strictEqual(r.linkedin.status, 'ready', 'the empty requests passed the permission check');
});

test('LinkedIn without rw_ads or with a viewer role reads but cannot create, with the next step', async () => {
  const r = byNet(await checkAll({ env: ENV, fetchJson: fakeFetch({ ...base, introspectToken: { active: true, scope: 'r_ads,r_ads_reporting', expires_at: 1798761600 }, adAccountUsers: { elements: [{ account: 'urn:li:sponsoredAccount:558716366', role: 'VIEWER' }] }, adCampaignGroups: new Error('403 {"message":"Not enough permissions to access: adCampaignGroups.CREATE"}') }) }));
  assert.strictEqual(r.linkedin.status, 'partial');
  const bad = r.linkedin.items.filter((i) => i.ok === false).map((i) => i.label).join(' | ');
  assert.match(bad, /rw_ads/);
  assert.match(bad, /Role on ad account 558716366/);
  assert.match(r.linkedin.next, /Advertising API product/);
});

test('Meta without ads_management and Google with a read-only user are partial, with the reason', async () => {
  const perms = { data: [{ permission: 'ads_read', status: 'granted' }, { permission: 'ads_management', status: 'declined' }] };
  const denied = new Error('403 {"error":{"details":[{"errors":[{"errorCode":{"authorizationError":"USER_PERMISSION_DENIED"}}]}]}}');
  const r = byNet(await checkAll({ env: ENV, fetchJson: fakeFetch({ ...base, '/me/permissions': perms, 'campaignBudgets:mutate': denied }) }));
  assert.strictEqual(r.instagram.status, 'partial');
  assert.ok(r.instagram.items.some((i) => /ads_management/.test(i.label) && i.ok === false));
  assert.strictEqual(r.youtube.status, 'partial');
  assert.match(r.youtube.items.find((i) => /validate-only/.test(i.label)).detail, /Standard or Admin/);
});

test('errors never carry a token, the service secrets or the fresh access tokens', async () => {
  const leak = new Error('401 invalid token li-access-fresh-999 for client li-client-secret-456');
  const r = await checkAll({ env: ENV, fetchJson: fakeFetch({ ...base, adAccountUsers: leak, '/me/permissions': new Error('400 bad meta-token-secret-789') }) });
  const text = JSON.stringify(r);
  for (const s of ['li-access-fresh-999', 'li-client-secret-456', 'meta-token-secret-789', 'g-access-fresh-888', 'g-refresh-secret-000']) assert.ok(!text.includes(s), `leaked ${s}`);
  assert.strictEqual(byNet(r).linkedin.status, 'error');
});
