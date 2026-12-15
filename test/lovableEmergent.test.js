'use strict';
// Campaign 2 (Lovable and Emergent builders): the paid Google Search campaigns that launch on 2026-12-17 and the
// language pages of the /ready landing count in the Lovable tab, not in LATAM (2026-12-15).
const test = require('node:test');
const assert = require('node:assert/strict');
const { separateCampaigns } = require('../lib/latamScope');
const channels = require('../public/js/channels');

test('from-emergent campaigns are Lovable, like from-lovable (paid Google Search of campaign 2, 2026-12-15)', () => {
  for (const c of ['from-emergent-search-en', 'From_Emergent_Search_EN', 'from-emergent', 'from-lovable-search-en', 'from-lovable-search-es', 'from-lovable-search-pt']) {
    assert.equal(channels.campaignKey(c), 'lovable', c);
  }
  assert.equal(channels.campaignKey('from-emergentish'), 'latam');
  assert.equal(channels.isOtherCampaign('from-emergent-search-en'), true);
  assert.equal(channels.classify({ source: 'google', medium: 'cpc', campaign: 'from-emergent-search-en' }), 'lovable');
  assert.equal(channels.visitKey('from-emergent-search-en', '/ready'), 'lovable');
});

test('the readiness report links stay exact: ready-lovable is Lovable, a longer ready- name is not', () => {
  assert.equal(channels.campaignKey('ready-lovable'), 'lovable');
  assert.equal(channels.campaignKey('ready_emergent'), 'lovable');
  assert.equal(channels.campaignKey('ready-lovable-search-en'), 'latam');
});

test('Google Ads and Meta rows of from-emergent campaigns read as Lovable spend, never LATAM', () => {
  const rows = [
    { source: 'google_ads', metric: 'ad_spend', date: '2026-12-17', dim: 'campaign', dim_value: 'from-emergent-search-en', value: 12 },
    { source: 'google_ads', metric: 'ad_spend', date: '2026-12-17', dim: 'campaign', dim_value: 'from-lovable-search-pt', value: 5 },
    { source: 'meta', metric: 'ad_spend', date: '2026-12-17', dim: 'campaign', dim_value: 'from-emergent-meta', value: 3 },
    { source: 'google_ads', metric: 'ad_spend', date: '2026-12-17', dim: 'campaign', dim_value: 'launch_search_co_202612', value: 9 },
  ];
  assert.deepEqual(separateCampaigns(rows).map((r) => r.source), ['google_ads_lovable', 'google_ads_lovable', 'meta_lovable', 'google_ads']);
});

test('the /es and /pt pages of /ready and /ready/checklist are the Lovable landing', () => {
  for (const p of ['/ready', '/ready/es', '/ready/pt', '/ready/es/', '/ready/pt?utm_source=reddit', '/READY/PT', '/ready/checklist', '/ready/checklist/es', '/ready/checklist/pt', '/es/ready', '/lovable/es']) {
    assert.equal(channels.landingKey(p), 'lovable', p);
  }
  for (const p of ['/ready/fr', '/readyish', '/ready/es/extra', '/ready/checklist/br']) {
    assert.equal(channels.landingKey(p), 'latam', p);
  }
  assert.equal(channels.visitKey('', '/ready/pt'), 'lovable');
  assert.equal(channels.isEsPage('/ready/es'), true);
});

test('the Lovable tab and channel name the wider rule', () => {
  const c = channels.campaign('lovable');
  assert.equal(c.utmLabel, 'ready-, from-lovable or from-emergent');
  assert.match(c.landingLabel, /\/ready\/checklist \(with their \/es and \/pt pages\)/);
  assert.match(channels.label('lovable'), /from-emergent/);
});
