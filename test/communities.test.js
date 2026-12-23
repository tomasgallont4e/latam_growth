'use strict';
// Communities (2026-12-22): posts and replies in communities are a campaign of their own, out of Global launch and LATAM.
const test = require('node:test');
const assert = require('node:assert/strict');
const channels = require('../public/js/channels');

test('launch_community campaigns are Communities in every country, never Global launch or LATAM', () => {
  for (const c of ['launch_community_glb_202612', 'launch_community_co_202701', 'launch_community_202612', 'Launch-Community-US']) {
    assert.equal(channels.campaignKey(c), 'communities', c);
    assert.equal(channels.isGlobalLaunch(c), false, c);
    assert.equal(channels.landingKey('/start', c), 'communities', c);
    assert.equal(channels.visitKey(c, '/es/start'), 'communities', c);
    assert.equal(channels.classify({ source: 'reddit', medium: 'community', campaign: c }), 'communities', c);
  }
  for (const c of ['community_mx', 'Community builders CO', 'communities']) assert.equal(channels.campaignKey(c), 'latam', c);
  for (const p of ['/blog/x', '', '(not set)']) assert.notEqual(channels.landingKey(p, 'launch_community_glb_202612'), 'communities', 'only a landing counts as one');
  assert.equal(channels.campaignKey('launch_organic_glb_202612'), 'global');
  assert.equal(channels.campaignKey('launch_organic_latam_202612'), 'latam');
  for (const p of ['', undefined, '(not set)', '/blog']) assert.notEqual(channels.pageKey(p), 'communities', 'a visit with no known page is not Communities');
});

test('links already published are told apart by medium community or a reply_ piece', () => {
  const key = (medium, campaign, content) => channels.campaignKey(channels.communityCampaign({ medium, campaign, content }));
  assert.equal(key('community', 'launch_organic_glb_202612', 'r-startupcolombia-post'), 'communities');
  assert.equal(key('social', 'launch_organic_us_202612', 'reply_dental_group_en'), 'communities');
  assert.equal(key('social', 'launch_organic_latam_202612', 'reply_dental_group_en'), 'communities');
  assert.equal(key('social', 'launch_organic_glb_202612', 'post_PM_1_en'), 'global', 'a company post stays');
  assert.equal(key('social', 'launch_organic_latam_202612', 'bio_latam_es'), 'latam', 'a bio link stays');
  assert.equal(key('community', 'from-lovable', 'r-lovable'), 'lovable', 'community links of another campaign stay in it');
  assert.equal(key('community', 'from-rocket', 'x'), 'rocket');
  assert.equal(key('community', 'developer_network_co_202611', 'x'), 'latam');
});

test('separateCommunities renames community rows once and keeps every total', () => {
  const data = {
    goalPlan: { a: 1 },
    metrics: [
      { metric: 'ph_accounts_utm', dim: 'utm', dim_value: 'reddit|community|launch_organic_glb_202612|r-mcp-post', value: 2 },
      { metric: 'ph_accounts_utm', dim: 'utm', dim_value: 'x|social|launch_organic_glb_202612|bio', value: 3 },
      { metric: 'ga_signup_start_users', dim: 'utm', dim_value: 'reddit|community|launch_organic_glb_202612', value: 1 },
      { metric: 'ad_spend', dim: 'campaign', dim_value: 'launch_meta_glb_202612', value: 9 },
    ],
    snapshots: [
      { source: 'ga4', key: 'utm_attribution', rows: [{ source: 'linkedin', medium: 'social', campaign: 'launch_organic_us_202612', content: 'reply_builders_en', landing_page: '/start', sessions: 4 }] },
      { source: 'ga4', key: 'hourly', rows: [{ campaign: 'launch_organic_us_202612', sessions: 4 }] },
      { source: 'x', key: 'empty' },
    ],
  };
  const before = JSON.stringify(data), out = channels.separateCommunities(data);
  assert.equal(JSON.stringify(data), before, 'the stored rows do not change');
  const key = (r) => channels.campaignKey(r.dim_value.split('|')[2]);
  assert.deepEqual(out.metrics.slice(0, 3).map(key), ['communities', 'global', 'communities']);
  assert.equal(out.metrics[2].dim_value.split('|').length, 3);
  assert.equal(out.metrics[3], data.metrics[3]);
  const row = out.snapshots[0].rows[0];
  assert.equal(channels.landingKey(row.landing_page, row.campaign), 'communities');
  assert.equal(row.sessions, 4);
  assert.deepEqual(out.snapshots.slice(1), data.snapshots.slice(1));
  assert.deepEqual(out.goalPlan, { a: 1 });
  assert.deepEqual(channels.separateCommunities(out), out, 'twice is the same as once');
});

test('an ad named like a community campaign keeps its spend in LATAM, never nowhere', () => {
  const { separateCampaigns } = require('../lib/latamScope');
  const [r] = separateCampaigns([{ source: 'linkedin_ads', metric: 'ad_spend', dim: 'campaign', dim_value: 'launch_community-boost · Post X', value: 50 }]);
  assert.equal(r.source, 'linkedin_ads');
});

test('customer path, retention and the hourly sign-ups count community people in Communities', () => {
  const cp = require('../lib/customerPath'), lr = require('../lib/launchReport');
  const at = { source: 'posthog', from: '2026-12-15', to: '2026-12-22', pulled_at: '2026-12-22' };
  const utm = 'reddit|community|launch_organic_glb_202612|r-mcp-post';
  const snapshots = [{ ...at, key: 'customer_path', rows: [{ available: true }] }, { ...at, key: 'customer_path_1', rows: [{ date: '2026-12-16', utm, accounts: 4 }] }];
  const n = (program) => cp.build({ snapshots, from: at.from, to: at.to, program }).totals.accounts;
  assert.deepEqual([n('communities'), n('global'), n('')], [4, 0, 4]);
  assert.equal(cp.retention({ snapshots, program: 'communities' }).total.accounts, 4);
  assert.equal(channels.separateCommunities({ snapshots }).snapshots[1].rows[0].utm.split('|')[2], 'community · launch_organic_glb_202612');
  const person = (medium, content) => ['p', '2026-12-16 10:00:00', '', 'External', 'Colombia', 'linkedin', medium, 'launch_organic_us_202612', 'a@b.co', 1, ['1|x|2026-12-16'], '', content];
  const key = (...a) => lr.projectsByCountry(lr.people([person(...a)]))[0].dim_value.split('|')[0];
  assert.deepEqual([key('community', ''), key('social', 'reply_x'), key('social', 'post_1')], ['communities', 'communities', 'global']);
});

test('Communities has no paid platform and the social tab is named Social', () => {
  const fs = require('node:fs'), path = require('node:path');
  assert.deepEqual(channels.campaign('communities').sources, {});
  const files = ['router.js', 'views/campaign.js', 'views/social.js', 'views/csv.js'].map((f) => fs.readFileSync(path.join(__dirname, '../public/js', f), 'utf8'));
  for (const t of files) assert.doesNotMatch(t, /Social and Paid/);
});
