'use strict';
// What each network lets the dashboard do with ads, asked without creating or changing anything there:
// - LinkedIn: the token's permissions (token introspection), the role on the ad account (adAccountUsers), and two empty
//   create requests that LinkedIn refuses either for lack of permission (403) or because they are empty (400/422).
//   An empty request cannot create anything, and the refusal tells whether the write permission is there.
// - Meta: the token's permissions (/me/permissions), the tasks on the ad account and the linked Instagram accounts.
// - Google Ads: the token's scope (tokeninfo) and a budget validated with validateOnly, which Google checks and never creates.
// - X and Reddit: which service variables are missing; their live check comes with each connector.
// - Medium: whether an old integration token exists and still works.
// Tokens never leave the server: every text that comes back is scrubbed of the service's secret values.

const WRITE_ROLES = ['ACCOUNT_BILLING_ADMIN', 'ACCOUNT_MANAGER', 'CAMPAIGN_MANAGER', 'CREATIVE_MANAGER'];
const META_PERMS = { ads_management: 'Create and edit ads (ads_management)', ads_read: 'Read ads (ads_read)', business_management: 'Business Manager (business_management)', instagram_basic: 'Instagram account (instagram_basic)', pages_read_engagement: 'Facebook page (pages_read_engagement)', pages_show_list: 'List pages (pages_show_list)' };
const ENV = {
  x: ['X_ADS_ACCOUNT_ID', 'X_ADS_CONSUMER_KEY', 'X_ADS_CONSUMER_SECRET', 'X_ADS_ACCESS_TOKEN', 'X_ADS_ACCESS_SECRET'],
  reddit: ['REDDIT_ADS_ACCOUNT_ID', 'REDDIT_ADS_CLIENT_ID', 'REDDIT_ADS_CLIENT_SECRET', 'REDDIT_ADS_REFRESH_TOKEN'],
};
const NEXT = {
  x: 'Create a developer app in console.x.com, send the Ads API access form, and give a person with AD_MANAGER the ads account with a payment method.',
  reddit: 'Open a Reddit Ads business account with a payment method and have a business admin create a developer app.',
};

function scrubber(env, extra = []) {
  const secrets = Object.entries(env).filter(([k, v]) => /TOKEN|SECRET|KEY|PASSWORD/i.test(k) && v && String(v).length >= 8).map(([, v]) => String(v)).concat(extra.filter(Boolean));
  return (text) => secrets.reduce((t, s) => t.split(s).join('***'), String(text || '')).slice(0, 220);
}
const missing = (env, names) => names.filter((n) => !String(env[n] || '').trim());

// One check result per network: status, the items checked (ok true, false, or null when it could not be read) and the next step.
function result(net, items, next = '') {
  const known = items.filter((i) => i.ok !== null);
  const write = items.filter((i) => i.write);
  let status;
  if (items.some((i) => i.error)) status = 'error';
  else if (write.length && write.every((i) => i.ok)) status = known.every((i) => i.ok) ? 'ready' : 'partial';
  else status = items.some((i) => i.ok) ? 'partial' : 'missing';
  return { net, status, items: items.map(({ write: w, error, ...i }) => i), next };
}

async function linkedin({ env, fetchJson, scrub, addSecret }) {
  const creds = !!env.LINKEDIN_AD_ACCOUNT_ID && (!!env.LINKEDIN_ADS_TOKEN || missing(env, ['LINKEDIN_ADS_REFRESH_TOKEN', 'LINKEDIN_ADS_CLIENT_ID', 'LINKEDIN_ADS_CLIENT_SECRET']).length === 0);
  if (!creds) return result('linkedin', [{ ok: false, label: 'LinkedIn Ads credentials set', detail: 'Missing LINKEDIN_AD_ACCOUNT_ID or the LinkedIn Ads token.' }], 'Connect the LinkedIn Ads app first.');
  const items = [];
  try {
    let token = env.LINKEDIN_ADS_TOKEN;
    if (env.LINKEDIN_ADS_REFRESH_TOKEN) {
      const t = await fetchJson('https://www.linkedin.com/oauth/v2/accessToken', { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ grant_type: 'refresh_token', refresh_token: env.LINKEDIN_ADS_REFRESH_TOKEN, client_id: env.LINKEDIN_ADS_CLIENT_ID || '', client_secret: env.LINKEDIN_ADS_CLIENT_SECRET || '' }).toString() });
      token = t.access_token;
      addSecret(token);
    }
    let scopes = [];
    if (env.LINKEDIN_ADS_CLIENT_ID && env.LINKEDIN_ADS_CLIENT_SECRET) {
      const info = await fetchJson('https://www.linkedin.com/oauth/v2/introspectToken', { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ client_id: env.LINKEDIN_ADS_CLIENT_ID, client_secret: env.LINKEDIN_ADS_CLIENT_SECRET, token }).toString() });
      scopes = info.active === true ? String(info.scope || '').split(/[,\s]+/).filter(Boolean) : [];
      const expiry = info.expires_at ? `Expires ${new Date(info.expires_at * 1000).toISOString().slice(0, 10)}.` : '';
      items.push(scopes.length ? { ok: true, label: 'Permissions the token has', detail: `${scopes.join(', ')}. ${expiry}`.trim() }
        : { ok: null, label: 'Permissions the token has', detail: `LinkedIn did not list them (status ${info.status || 'none'}, active ${info.active}, ${info.auth_type || 'no auth type'}). ${expiry} The empty requests below answer instead.`.trim() });
    } else items.push({ ok: null, label: 'Permissions the token has', detail: 'LINKEDIN_ADS_CLIENT_ID and LINKEDIN_ADS_CLIENT_SECRET are needed to list them. The empty requests below answer instead.' });
    const H = { Authorization: `Bearer ${token}`, 'LinkedIn-Version': env.LINKEDIN_API_VERSION || versionMonthsAgo(3), 'X-Restli-Protocol-Version': '2.0.0' };
    const account = String(env.LINKEDIN_AD_ACCOUNT_ID).replace(/\D/g, '');
    const probe = async (url) => {
      try {
        await fetchJson(url, { method: 'POST', headers: { ...H, 'Content-Type': 'application/json' }, body: '{}' });
        return { ok: null, detail: 'LinkedIn accepted an empty request, which it should not. Check it by hand.' };
      } catch (e) {
        const m = scrub(e.message);
        if (/^403/.test(m) || /ACCESS_DENIED|not enough permissions/i.test(m)) return { ok: false, detail: 'LinkedIn refused it for lack of permission.' };
        if (/^(400|422)/.test(m)) return { ok: true, detail: 'LinkedIn accepted the permission and refused the empty request. Nothing was created.' };
        return { ok: null, detail: m };
      }
    };
    const ads = await probe(`https://api.linkedin.com/rest/adAccounts/${account}/adCampaignGroups`);
    items.push({ ok: ads.ok, write: true, label: 'Write ads (rw_ads), empty request test', detail: ads.ok === false ? `${ads.detail} The app needs the Advertising API product with rw_ads, then a person re-authorizes.` : ads.detail });
    const post = await probe('https://api.linkedin.com/rest/posts');
    items.push({ ok: post.ok, write: true, label: 'Post as the company page (w_organization_social), empty request test', detail: post.ok === false ? `${post.detail} Needed to create the post the ad uses.` : post.detail });
    const users = await fetchJson('https://api.linkedin.com/rest/adAccountUsers?q=authenticatedUser', { headers: H });
    const mine = (users.elements || []).find((e) => String(e.account || '').endsWith(`:${account}`));
    const role = mine ? mine.role : '';
    items.push({ ok: WRITE_ROLES.includes(role), write: true, label: `Role on ad account ${account}`, detail: role ? `${role}${WRITE_ROLES.includes(role) ? '' : ' cannot create ads; it needs ACCOUNT_MANAGER, CAMPAIGN_MANAGER or CREATIVE_MANAGER'}` : 'The person who authorized the token has no role on this account.' });
  } catch (e) { items.push({ ok: false, error: true, label: 'LinkedIn answered with an error', detail: scrub(e.message) }); }
  const r = result('linkedin', items);
  r.next = r.status === 'ready' ? 'Ready for the connector.' : 'Request the Advertising API product for the LinkedIn Ads app, then have a person with a manager role re-authorize with rw_ads and w_organization_social.';
  return r;
}

async function instagram({ env, fetchJson, scrub }) {
  const need = missing(env, ['META_TOKEN', 'META_AD_ACCOUNT_ID']);
  if (need.length) return result('instagram', [{ ok: false, label: 'Meta credentials set', detail: `Missing ${need.join(', ')}.` }], 'Get access to the Meta ad account and a system user token.');
  const v = env.META_API_VERSION || 'v23.0', tok = encodeURIComponent(env.META_TOKEN), act = String(env.META_AD_ACCOUNT_ID).replace(/^act_/, '');
  const items = [];
  try {
    const perms = await fetchJson(`https://graph.facebook.com/${v}/me/permissions?access_token=${tok}`);
    const granted = new Set((perms.data || []).filter((p) => p.status === 'granted').map((p) => p.permission));
    for (const [p, label] of Object.entries(META_PERMS)) items.push({ ok: granted.has(p), write: p === 'ads_management', label, detail: '' });
    const acc = await fetchJson(`https://graph.facebook.com/${v}/act_${act}?fields=account_status,user_tasks&access_token=${tok}`);
    const tasks = acc.user_tasks || [];
    items.push({ ok: tasks.includes('ADVERTISE') || tasks.includes('MANAGE'), write: true, label: 'Can advertise on the ad account', detail: tasks.length ? `Tasks: ${tasks.join(', ')}` : 'No tasks returned for this token.' });
    items.push({ ok: acc.account_status === 1, label: 'Ad account active', detail: acc.account_status === 1 ? '' : `Status ${acc.account_status}` });
    try {
      const ig = await fetchJson(`https://graph.facebook.com/${v}/act_${act}/instagram_accounts?fields=id&access_token=${tok}`);
      items.push({ ok: (ig.data || []).length > 0, write: true, label: 'Instagram account linked to the ad account', detail: `${(ig.data || []).length} linked` });
    } catch (e) { items.push({ ok: false, write: true, label: 'Instagram account linked to the ad account', detail: scrub(e.message) }); }
  } catch (e) { items.push({ ok: false, error: true, label: 'Meta answered with an error', detail: scrub(e.message) }); }
  for (const k of ['META_PAGE_ID', 'META_IG_USER_ID']) items.push({ ok: !!env[k], write: true, label: `${k} set`, detail: env[k] ? '' : 'Needed to create the ad.' });
  const r = result('instagram', items);
  r.next = r.status === 'ready' ? 'Ready for the connector.' : 'A Business Manager admin gives the ad account and a system user with ads_management; assign the Instagram business account and the Facebook page to the ad account.';
  return r;
}

async function youtube({ env, fetchJson, scrub, addSecret }) {
  const need = missing(env, ['GOOGLE_ADS_REFRESH_TOKEN', 'GOOGLE_ADS_CLIENT_ID', 'GOOGLE_ADS_CLIENT_SECRET', 'GOOGLE_ADS_DEVELOPER_TOKEN', 'GOOGLE_ADS_CUSTOMER_ID']);
  if (need.length) return result('youtube', [{ ok: false, label: 'Google Ads credentials set', detail: `Missing ${need.join(', ')}.` }], 'Connect Google Ads first.');
  const items = [];
  try {
    const t = await fetchJson('https://oauth2.googleapis.com/token', { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ grant_type: 'refresh_token', refresh_token: env.GOOGLE_ADS_REFRESH_TOKEN, client_id: env.GOOGLE_ADS_CLIENT_ID, client_secret: env.GOOGLE_ADS_CLIENT_SECRET }).toString() });
    addSecret(t.access_token);
    const info = await fetchJson(`https://oauth2.googleapis.com/tokeninfo?access_token=${encodeURIComponent(t.access_token)}`);
    items.push({ ok: String(info.scope || '').includes('https://www.googleapis.com/auth/adwords'), label: 'Token with the Google Ads scope (adwords)', detail: '' });
    const cid = String(env.GOOGLE_ADS_CUSTOMER_ID).replace(/-/g, '');
    const H = { Authorization: `Bearer ${t.access_token}`, 'developer-token': env.GOOGLE_ADS_DEVELOPER_TOKEN, 'Content-Type': 'application/json' };
    if (env.GOOGLE_ADS_LOGIN_CUSTOMER_ID) H['login-customer-id'] = String(env.GOOGLE_ADS_LOGIN_CUSTOMER_ID).replace(/-/g, '');
    try {
      await fetchJson(`https://googleads.googleapis.com/${env.GOOGLE_ADS_API_VERSION || 'v21'}/customers/${cid}/campaignBudgets:mutate`, { method: 'POST', headers: H, body: JSON.stringify({ validateOnly: true, operations: [{ create: { name: `Access check ${Date.now()}`, amountMicros: '1000000', deliveryMethod: 'STANDARD', explicitlyShared: false } }] }) });
      items.push({ ok: true, write: true, label: 'Can create campaigns (validate-only test, nothing created)', detail: '' });
    } catch (e) {
      const m = scrub(e.message);
      const why = /USER_PERMISSION_DENIED|ACTION_NOT_PERMITTED|PERMISSION_DENIED/.test(m) ? 'The authorized user cannot edit this account; it needs Standard or Admin access.'
        : /DEVELOPER_TOKEN_NOT_APPROVED|DEVELOPER_TOKEN_PROHIBITED/.test(m) ? 'The developer token or the Google Cloud project only has test access.' : m;
      items.push({ ok: false, write: true, label: 'Can create campaigns (validate-only test, nothing created)', detail: why });
    }
  } catch (e) { items.push({ ok: false, error: true, label: 'Google answered with an error', detail: scrub(e.message) }); }
  items.push({ ok: !!env.YOUTUBE_CHANNEL_ID, write: true, label: 'YOUTUBE_CHANNEL_ID set', detail: env.YOUTUBE_CHANNEL_ID ? '' : 'The brand channel where the videos are uploaded.' });
  const r = result('youtube', items);
  r.next = r.status === 'ready' ? 'Ready for the connector.' : 'Give the Google Ads user Standard or Admin access, check the Google Cloud project access level, and set the brand YouTube channel.';
  return r;
}

// X and Reddit have no access yet: the check says which variables are missing. The live check is written with each
// connector, against the real account.
function pending(net, env) {
  const need = missing(env, ENV[net]);
  if (need.length) return result(net, [{ ok: false, label: 'Service variables set', detail: `Missing ${need.join(', ')}.` }], NEXT[net]);
  return { net, status: 'unchecked', items: [{ ok: true, label: 'Service variables set', detail: 'The live check comes with the connector.' }], next: 'Ready to build the connector.' };
}

async function medium({ env, fetchJson, scrub }) {
  if (!env.MEDIUM_TOKEN) return { net: 'medium', status: 'manual', items: [{ ok: null, label: 'Integration token', detail: 'Medium gives no new tokens; publish by hand with the package.' }], next: 'Ask whether someone has an old Medium integration token.' };
  try {
    await fetchJson('https://api.medium.com/v1/me', { headers: { Authorization: `Bearer ${env.MEDIUM_TOKEN}`, Accept: 'application/json' } });
    return { net: 'medium', status: 'ready', items: [{ ok: true, label: 'Integration token works', detail: '' }], next: 'Drafts can be created through the API.' };
  } catch (e) { return result('medium', [{ ok: false, error: true, label: 'Medium answered with an error', detail: scrub(e.message) }], 'The token no longer works; publish by hand.'); }
}

function versionMonthsAgo(n) {
  const d = new Date(); d.setUTCMonth(d.getUTCMonth() - n);
  return `${d.getUTCFullYear()}${String(d.getUTCMonth() + 1).padStart(2, '0')}`;
}

async function defaultFetchJson(url, opts = {}) {
  const r = await fetch(url, { ...opts, signal: AbortSignal.timeout(12000) });
  const text = await r.text();
  if (!r.ok) throw new Error(`${r.status} ${text.slice(0, 300)}`);
  return text ? JSON.parse(text) : {};
}

// Runs every network's check in parallel. fetchJson and env can be replaced in tests.
async function checkAll({ env = process.env, fetchJson = defaultFetchJson, now = new Date().toISOString() } = {}) {
  const extra = [];
  const ctx = { env, fetchJson, addSecret: (s) => extra.push(String(s || '')), scrub: (t) => scrubber(env, extra)(t) };
  const results = await Promise.all([linkedin(ctx), instagram(ctx), youtube(ctx), pending('x', env), pending('reddit', env), medium(ctx)]);
  return { checked_at: now, networks: results };
}

module.exports = { checkAll, scrubber, WRITE_ROLES, ENV };
