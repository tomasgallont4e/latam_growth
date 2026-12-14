'use strict';
// Brand accounts of the Social Media library (lib/socialAccounts.js, 2026-12-14): the Meta sync reads each one with the
// Meta token, then the page token, and keeps the accounts neither can read with Meta's reason, never the token.
const test = require('node:test');
const assert = require('node:assert/strict');

const response = (data) => ({ ok: true, text: async () => JSON.stringify(data) });
const failure = (status, text) => ({ ok: false, status, text: async () => text });
function env(t, values) {
  for (const [key, value] of Object.entries(values)) {
    const before = process.env[key];
    if (value === undefined) delete process.env[key]; else process.env[key] = value;
    t.after(() => { if (before === undefined) delete process.env[key]; else process.env[key] = before; });
  }
}
const accounts = [
  { platform: 'Instagram', id: '111', name: 'Think4Ever.Latam', language: 'Spanish (Latam)', campaign: 'latam' },
  { platform: 'Instagram', id: '222', name: 'Think4Ever.PT', language: 'Portuguese', campaign: 'global' },
  { platform: 'Facebook', id: '333', name: 'Think4ever.Global', language: 'English', campaign: 'global' },
];
function graph(calls) {
  return async (url) => {
    calls.push(String(url));
    const u = new URL(url), token = u.searchParams.get('access_token'), id = u.pathname.split('/')[2];
    const insights = /\/insights$/.test(u.pathname);
    if (id === '222') return failure(400, `{"error":{"message":"Unsupported get request. Object with ID '222' does not exist, cannot be loaded due to missing permissions","type":"GraphMethodException","code":100}} ${token}`);
    if (id === '333' && token === 'ads-token-123') return failure(400, '{"error":{"message":"(#10) This endpoint requires the pages_read_engagement permission","code":10}}');
    if (!insights) return response(id === '111' ? { id, username: 'think4ever.latam', followers_count: 420, media_count: 12 } : { id, name: 'Think4ever.Global', followers_count: 900 });
    const metric = u.searchParams.get('metric');
    if (metric === 'page_media_view') return failure(400, '{"error":{"message":"(#100) The value must be a valid insights metric","code":100}}');
    const value = { views: 50, reach: 30, page_impressions: 70 }[metric];
    return response({ data: [{ name: metric, values: [{ value, end_time: '2026-12-13T08:00:00+0000' }, { value, end_time: '2026-12-14T08:00:00+0000' }] }] });
  };
}

test('each brand account is read with the Meta token, then the page token; the others keep the reason without the token', async (t) => {
  env(t, { META_TOKEN: 'ads-token-123', META_PAGE_TOKEN: 'page-token-456' });
  const calls = [];
  t.mock.method(global, 'fetch', graph(calls));
  delete require.cache[require.resolve('../lib/connectors')];
  const { metaSocialAccounts, socialAccountsLog } = require('../lib/connectors');
  const r = await metaSocialAccounts({ to: '2026-12-13', base: 'https://graph.facebook.com/v23.0', accounts });
  const byId = Object.fromEntries(r.snapshot.rows.map((row) => [row.id, row]));
  assert.equal(r.snapshot.key, 'social_accounts');
  assert.equal(r.snapshot.to, '2026-12-13');
  assert.equal(r.snapshot.from, '2026-10-15', 'the last 60 days');
  assert.deepEqual([byId['111'].read, byId['111'].token, byId['111'].followers, byId['111'].posts, byId['111'].views, byId['111'].reach], [true, 'META_TOKEN', 420, 12, 100, 60]);
  assert.deepEqual([byId['333'].read, byId['333'].token, byId['333'].views, byId['333'].views_metric], [true, 'META_PAGE_TOKEN', 140, 'page_impressions']);
  assert.equal(byId['222'].read, false);
  assert.match(byId['222'].reason, /^META_PAGE_TOKEN: \(#100\) Unsupported get request/);
  assert.doesNotMatch(JSON.stringify(r) + socialAccountsLog(r.snapshot), /ads-token-123|page-token-456/);
  const views = r.metrics.filter((m) => m.metric === 'social_views' && m.dim_value === '111');
  assert.deepEqual(views.map((m) => [m.date, m.value, m.dim]), [['2026-12-12', 50, 'account'], ['2026-12-13', 50, 'account']]);
  const line = socialAccountsLog(r.snapshot);
  assert.match(line, /read 2 of 3/);
  assert.match(line, /not read 1: Instagram Think4Ever.PT: META_PAGE_TOKEN: \(#100\)/);
  assert.match(line, /\(tokens META_TOKEN, META_PAGE_TOKEN\)/);
});

test('insights come from the token that has the permission, even when another token sees the account', async (t) => {
  env(t, { META_TOKEN: 'ads-token-123', META_PAGE_TOKEN: 'page-token-456' });
  t.mock.method(global, 'fetch', async (url) => {
    const u = new URL(url), token = u.searchParams.get('access_token');
    if (!/\/insights$/.test(u.pathname)) return response({ id: '111', username: 'think4ever.latam', followers_count: 420 });
    // A cut error body, as http() keeps only its first 200 characters.
    if (token === 'ads-token-123') return failure(400, '{"error":{"message":"(#10) Application does not have permission for this action","type":"OAuthException","code":10,"fbtrace_id":"AbC');
    return response({ data: [{ name: u.searchParams.get('metric'), values: [{ value: 7, end_time: '2026-12-14T08:00:00+0000' }] }] });
  });
  delete require.cache[require.resolve('../lib/connectors')];
  const { metaSocialAccounts } = require('../lib/connectors');
  const r = await metaSocialAccounts({ to: '2026-12-13', base: 'https://graph.facebook.com/v23.0', accounts: accounts.slice(0, 1) });
  const row = r.snapshot.rows[0];
  assert.deepEqual([row.read, row.token, row.views, row.views_token, row.reach, row.reason], [true, 'META_TOKEN', 7, 'META_PAGE_TOKEN', 7, undefined]);
});

test('a token without the insights permission leaves the followers and says why, once', async (t) => {
  env(t, { META_TOKEN: 'ads-token-123', META_PAGE_TOKEN: undefined });
  t.mock.method(global, 'fetch', async (url) => {
    const u = new URL(url);
    if (!/\/insights$/.test(u.pathname)) return response({ id: '111', username: 'think4ever.latam', followers_count: 102 });
    return failure(400, '{"error":{"message":"(#10) Application does not have permission for this action","type":"OAuthException","code":10,"fbtrace_id":"AbC');
  });
  delete require.cache[require.resolve('../lib/connectors')];
  const { metaSocialAccounts } = require('../lib/connectors');
  const r = await metaSocialAccounts({ to: '2026-12-13', base: 'https://graph.facebook.com/v23.0', accounts: accounts.slice(0, 1) });
  const row = r.snapshot.rows[0];
  assert.equal(row.followers, 102);
  assert.equal(row.reason, 'views: META_TOKEN: (#10) Application does not have permission for this action; reach: META_TOKEN: (#10) Application does not have permission for this action');
});

test('without any Meta token no account is called and each one says so', async (t) => {
  env(t, { META_TOKEN: undefined, META_PAGE_TOKEN: undefined });
  const calls = [];
  t.mock.method(global, 'fetch', graph(calls));
  delete require.cache[require.resolve('../lib/connectors')];
  const { metaSocialAccounts } = require('../lib/connectors');
  const r = await metaSocialAccounts({ to: '2026-12-13', base: 'https://graph.facebook.com/v23.0', accounts });
  assert.equal(calls.length, 0);
  assert.ok(r.snapshot.rows.every((row) => !row.read && row.reason === 'No Meta token is configured.'));
});

test('the list has the Facebook page and the 16 Instagram accounts of the sheet, each in a campaign of the dashboard', () => {
  const { SOCIAL_ACCOUNTS } = require('../lib/socialAccounts');
  const channels = require('../public/js/channels');
  assert.equal(SOCIAL_ACCOUNTS.length, 17);
  assert.equal(SOCIAL_ACCOUNTS.filter((a) => a.platform === 'Instagram').length, 16);
  assert.equal(new Set(SOCIAL_ACCOUNTS.map((a) => a.id)).size, 17);
  const keys = new Set(channels.CAMPAIGNS.map((c) => c.key));
  assert.ok(SOCIAL_ACCOUNTS.every((a) => keys.has(a.campaign) && /^\d+$/.test(a.id)));
  assert.equal(SOCIAL_ACCOUNTS.find((a) => a.name === 'Think4Ever.Latam').campaign, 'latam');
});

test('posts, likes and comments of the window are read with instagram_basic, and each token says which organic permissions it lacks', async (t) => {
  env(t, { META_TOKEN: 'ads-token-123', META_PAGE_TOKEN: undefined });
  const calls = [];
  t.mock.method(global, 'fetch', async (url) => {
    calls.push(String(url));
    const u = new URL(url);
    if (u.pathname.endsWith('/debug_token')) return response({ data: { type: 'SYSTEM_USER', app_id: 987, is_valid: true, expires_at: 0, scopes: ['ads_read', 'instagram_basic', 'pages_show_list'] } });
    if (u.pathname.endsWith('/media')) {
      if (!u.searchParams.get('after')) return response({ data: [{ timestamp: '2026-12-13T20:00:00+0000', like_count: 5, comments_count: 1 }, { timestamp: '2026-12-13T09:00:00+0000', like_count: 2, comments_count: 0 }], paging: { next: `${u.origin}${u.pathname}?after=x&access_token=ads-token-123` } });
      return response({ data: [{ timestamp: '2026-12-01T09:00:00+0000', like_count: 7, comments_count: 3 }, { timestamp: '2026-09-01T09:00:00+0000', like_count: 100 }], paging: { next: `${u.origin}${u.pathname}?after=y&access_token=ads-token-123` } });
    }
    if (/\/insights$/.test(u.pathname)) return failure(400, '{"error":{"message":"(#10) Application does not have permission for this action","code":10}}');
    return response({ id: '111', username: 'think4ever.latam', followers_count: 420 });
  });
  delete require.cache[require.resolve('../lib/connectors')];
  const { metaSocialAccounts, socialAccountsLog } = require('../lib/connectors');
  const r = await metaSocialAccounts({ to: '2026-12-13', base: 'https://graph.facebook.com/v23.0', accounts: accounts.slice(0, 1) });
  const row = r.snapshot.rows[0];
  assert.deepEqual([row.recent_posts, row.likes, row.comments], [3, 14, 4], 'the September post is before the 60 days');
  assert.equal(calls.filter((c) => c.includes('after=y')).length, 0, 'stops at the first older post');
  assert.deepEqual(r.metrics.filter((m) => m.metric === 'social_likes').map((m) => `${m.date} ${m.value}`), ['2026-12-13 7', '2026-12-01 7']);
  assert.deepEqual(r.snapshot.token_check, [{ token: 'META_TOKEN', type: 'SYSTEM_USER', app_id: '987', valid: true, expires: 'never', missing: ['instagram_manage_insights', 'pages_read_engagement', 'read_insights'] }]);
  const line = socialAccountsLog(r.snapshot);
  assert.match(line, /token check: META_TOKEN SYSTEM_USER app 987 expires never, missing instagram_manage_insights, pages_read_engagement, read_insights/);
  assert.match(line, /posts 3, likes 14, comments 4, views -, reach -/);
  assert.doesNotMatch(JSON.stringify(r) + line, /ads-token-123/);
});
