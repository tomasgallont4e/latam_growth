'use strict';
// Meta results (2026-12-14): one count per sign-up, whatever action types Meta lists it under.
const test = require('node:test');
const assert = require('node:assert/strict');
const { metaResults } = require('../lib/connectors');

const a = (action_type, value) => ({ action_type, value: String(value) });

test('a sign-up Meta lists under several action types counts once', () => {
  assert.equal(metaResults([
    a('complete_registration', 5), a('offsite_conversion.fb_pixel_complete_registration', 5), a('omni_complete_registration', 5),
    a('offsite_complete_registration_add_meta_leads', 5), a('lead', 3), a('offsite_conversion.fb_pixel_lead', 3), a('landing_page_view', 40),
  ]), 5);
});

test('a campaign with no registration counts its leads once', () => {
  assert.equal(metaResults([a('lead', 3), a('offsite_conversion.fb_pixel_lead', 3), a('leadgen_grouped', 1)]), 3);
});

test('no sign-up or lead action means no result', () => {
  assert.equal(metaResults([a('landing_page_view', 40), a('link_click', 12)]), 0);
  assert.equal(metaResults(undefined), 0);
});
