'use strict';
// Communities (2026-12-22): posts and replies in communities are a campaign of their own, out of Global launch and LATAM.
const test = require('node:test');
const assert = require('node:assert/strict');
const channels = require('../public/js/channels');

test('launch_community campaigns are Communities in every country, never Global launch or LATAM', () => {
  for (const c of ['launch_community_glb_202612', 'launch_community_co_202701', 'launch_community_202612', 'Launch-Community-US', 'communities_mx']) {
    assert.equal(channels.campaignKey(c), 'communities', c);
    assert.equal(channels.isGlobalLaunch(c), false, c);
    assert.equal(channels.landingKey('/start', c), 'communities', c);
    assert.equal(channels.visitKey(c, '/es/start'), 'communities', c);
    assert.equal(channels.classify({ source: 'reddit', medium: 'community', campaign: c }), 'communities', c);
  }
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

test('Communities has no paid platform and the social tab is named Social', () => {
  const fs = require('node:fs'), path = require('node:path');
  assert.deepEqual(channels.campaign('communities').sources, {});
  const files = ['router.js', 'views/campaign.js', 'views/social.js', 'views/csv.js'].map((f) => fs.readFileSync(path.join(__dirname, '../public/js', f), 'utf8'));
  for (const t of files) assert.doesNotMatch(t, /Social and Paid/);
});
