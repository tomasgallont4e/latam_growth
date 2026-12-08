'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const channels = require('../public/js/channels.js');

test('readiness report campaigns are their own channel, from any source and medium', () => {
  const c = (source, medium, campaign) => channels.classify({ source, medium, campaign });
  assert.equal(c('reddit', 'post', 'ready-lovable'), 'ready');
  assert.equal(c('email', 'organizer', 'ready-emergent'), 'ready');
  assert.equal(c('linkedin', 'social', 'ready-checklist'), 'ready');
  assert.equal(c('', '', 'ready-report'), 'ready');
  assert.equal(c('email', 'email', 'READY-ROCKET'), 'ready');
  assert.equal(channels.label('ready'), 'Readiness report · communities');
});

test('readiness report rule leaves tests, Rocket and unrelated campaigns alone', () => {
  const c = (source, medium, campaign) => channels.classify({ source, medium, campaign });
  assert.equal(c('test', 'test', 'ready-test'), 'test');
  assert.equal(c('reddit', 'post', 'ready-set-go'), 'other');
  assert.equal(c('google', 'cpc', 'from-rocket-search-en'), 'rocket');
  assert.equal(channels.isReadyCampaign('already-lovable'), false);
});
