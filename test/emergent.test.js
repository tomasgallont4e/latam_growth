'use strict';
// Emergent (2026-12-16): its own campaign for from-emergent…; ready-emergent stays in Lovable; /ready is shared and the
// visit's campaign decides.
const test = require('node:test');
const assert = require('node:assert/strict');
const channels = require('../public/js/channels');

test('from-emergent campaigns are Emergent; ready-emergent and untagged /ready visits stay Lovable', () => {
  for (const c of ['from-emergent', 'from-emergent-search-en', 'From_Emergent_Search_PT']) assert.equal(channels.campaignKey(c), 'emergent', c);
  assert.equal(channels.campaignKey('ready-emergent'), 'lovable');
  assert.equal(channels.campaignKey('from-lovable-search-pricing'), 'lovable');
  assert.equal(channels.landingKey('/ready'), 'lovable');
  assert.equal(channels.landingKey('/ready?from=emergent', 'from-emergent-search-en'), 'emergent');
  assert.equal(channels.landingKey('/ready/es', 'from-emergent-search-es'), 'emergent');
  assert.equal(channels.landingKey('/ready/checklist', 'from-emergent'), 'lovable');
  assert.equal(channels.visitKey('from-emergent', '/ready'), 'emergent');
  assert.equal(channels.pageKey('/ready'), 'lovable');
  assert.equal(channels.classify({ source: 'linkedin', medium: 'social', campaign: 'from-emergent' }), 'emergent');
  assert.equal(channels.isCampaign('latam', 'from-emergent'), false);
});

test('the Dec 17 links are listed as pieces of Lovable and Emergent', () => {
  const lov = channels.campaign('lovable').pieces, em = channels.campaign('emergent').pieces;
  assert.equal(lov.length, 23);
  assert.equal(em.length, 11);
  assert.ok(lov.some((p) => p.content === 'rsa-en-lov-host-credits' && p.campaign === 'from-lovable-search-pricing'));
  assert.ok(em.some((p) => p.content === 'rsa-pt-emg-price-free' && p.campaign === 'from-emergent-search-pt'));
  assert.equal(new Set(lov.concat(em).map((p) => `${p.campaign}|${p.content}`)).size, 34, 'no piece twice');
  assert.ok(em.every((p) => channels.campaignKey(p.campaign) === 'emergent'));
  assert.ok(lov.every((p) => channels.campaignKey(p.campaign) === 'lovable'));
});
