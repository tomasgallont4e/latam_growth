'use strict';
// Change log of the ad platforms (lib/changeLog.js) and "Data complete through" (lib/freshness.js), added 2026-12-16.
const test = require('node:test');
const assert = require('node:assert/strict');
const cl = require('../lib/changeLog');
const fr = require('../lib/freshness');

test('Google Ads change times are read in the account time zone and stored in UTC', () => {
  assert.equal(cl.zonedToUtc('2026-12-16 10:23:45.123456', 'America/Toronto'), '2026-12-16T15:23:45.123Z');
  assert.equal(cl.zonedToUtc('2026-07-01 10:00:00', 'America/Toronto'), '2026-07-01T14:00:00.000Z', 'daylight saving time');
  assert.equal(cl.zonedToUtc('2026-12-16 10:00:00', 'Bad/Zone'), '2026-12-16T10:00:00.000Z');
  assert.equal(cl.zonedToUtc('not a date', 'UTC'), null);
});

test('a Google Ads change keeps who, from where, the object and the old and new value of each field', () => {
  const [budget, status, ad] = cl.googleAdsChanges([
    { changeEvent: { changeDateTime: '2026-12-16 09:00:01.5', changeResourceType: 'CAMPAIGN_BUDGET', changeResourceName: 'customers/1/campaignBudgets/9', clientType: 'GOOGLE_ADS_WEB_CLIENT', userEmail: 'a@example.com', resourceChangeOperation: 'UPDATE', changedFields: 'amountMicros', oldResource: { campaignBudget: { amountMicros: '35000000' } }, newResource: { campaignBudget: { amountMicros: '50000000' } }, campaign: 'customers/1/campaigns/5' } },
    { changeEvent: { changeDateTime: '2026-12-16 09:05:00', changeResourceType: 'CAMPAIGN', changeResourceName: 'customers/1/campaigns/5', clientType: 'GOOGLE_ADS_SCRIPTS', userEmail: 'b@example.com', resourceChangeOperation: 'UPDATE', changedFields: { paths: ['status', 'name'] }, oldResource: { campaign: { status: 'PAUSED', name: 'c5' } }, newResource: { campaign: { status: 'ENABLED', name: 'c5' } } } },
    { changeEvent: { changeDateTime: '2026-12-16 09:06:00', changeResourceType: 'AD_GROUP_AD', changeResourceName: 'customers/1/adGroupAds/7~88', clientType: 'GOOGLE_ADS_API', resourceChangeOperation: 'CREATE', changedFields: 'status,ad.finalUrls', newResource: { adGroupAd: { status: 'PAUSED', ad: { finalUrls: ['https://go.example.com/a'] } } }, campaign: 'customers/1/campaigns/5', adGroup: 'customers/1/adGroups/7' } },
  ], { names: { 'customers/1/campaigns/5': 'launch_yt_en', 'customers/1/adGroups/7': 'AG7' }, timeZone: 'America/Toronto', currency: 'CAD', customer: '1' });
  assert.equal(budget.at, '2026-12-16T14:00:01.500Z');
  assert.deepEqual([budget.who, budget.via, budget.action, budget.campaign], ['a@example.com', 'Google Ads (web)', 'Changed', 'launch_yt_en']);
  assert.deepEqual(budget.changes, [{ field: 'Amount', from: '35 CAD', to: '50 CAD' }]);
  assert.deepEqual(status.changes, [{ field: 'Status', from: 'PAUSED', to: 'ENABLED' }], 'a field that did not change is left out');
  assert.equal(status.via, 'Google Ads script');
  assert.deepEqual([ad.action, ad.object, ad.ad_group, ad.who], ['Created', 'Ad 88', 'AG7', '']);
  assert.notEqual(budget.id, status.id);
});

test('the Google Ads query asks for at most the last 29 days and 10,000 changes', () => {
  const q = cl.googleAdsQuery(Date.parse('2026-12-16T12:00:00Z'));
  assert.match(q, /change_date_time >= '2026-11-17' AND change_event\.change_date_time <= '2026-12-17'/);
  assert.match(q, /LIMIT 10000$/);
});

test('Meta activities keep who and the values, and billing events never keep their details', () => {
  const [budget, bill] = cl.metaActivities([
    { actor_name: 'Ana', application_name: 'Ads Manager', event_time: '2026-12-16T15:20:11+0000', event_type: 'update_campaign_budget', translated_event_type: 'Ad set budget updated', object_name: 'adset 1', object_type: 'CAMPAIGN', extra_data: '{"old_value":{"value":2000,"currency":"USD"},"new_value":{"value":3000,"currency":"USD"}}' },
    { actor_name: 'Bob', event_time: '2026-12-16T16:00:00+0000', event_type: 'ad_account_billing_charge', translated_event_type: 'Billing charge', object_type: 'AD_ACCOUNT', extra_data: '{"old_value":"card 1234","new_value":"x"}' },
  ], 'act_1');
  assert.deepEqual([budget.at, budget.who, budget.via, budget.object_type], ['2026-12-16T15:20:11.000Z', 'Ana', 'Ads Manager', 'Ad set']);
  assert.deepEqual(budget.changes, [{ field: '', from: '2000 USD', to: '3000 USD' }]);
  assert.deepEqual([bill.who, bill.changes, bill.detail], ['Bob', [], undefined]);
});

test('the page gets the newest changes first, without store fields', () => {
  const v = cl.forView([{ at: '2026-12-01T00:00:00Z', _k: 'a' }, { at: '2026-12-10T00:00:00Z', _k: 'b' }, { at: '2026-01-01T00:00:00Z' }], { now: Date.parse('2026-12-16T00:00:00Z') });
  assert.deepEqual(v, [{ at: '2026-12-10T00:00:00Z' }, { at: '2026-12-01T00:00:00Z' }]);
});

test('data complete through: the day before the last load, in the day of each source', () => {
  const g = fr.completeThrough('google_ads', { last_sync: '2026-12-16T15:44:29Z', window: '2026-10-01 to 2026-12-16', day_tz: 'America/Toronto' });
  assert.deepEqual([g.through, g.partial, g.tz_known], ['2026-12-15', '2026-12-16', true]);
  const p = fr.completeThrough('posthog', { last_sync: '2026-12-17T01:00:00Z', window: '2026-10-01 to 2026-12-17' });
  assert.deepEqual([p.through, p.tz], ['2026-12-16', 'UTC'], 'PostHog days are UTC days');
  const l = fr.completeThrough('linkedin_ads', { last_sync: '2026-12-16T15:00:00Z', window: '2026-11-01 to 2026-12-10' });
  assert.deepEqual([l.through, l.partial], ['2026-12-10', null], 'a load that stops earlier ends there');
  const h = fr.completeThrough('hubspot', { last_sync: '2026-12-16T03:00:00Z', window: '2026-10-01 to 2026-12-16' });
  assert.deepEqual([h.through, h.tz_known], ['2026-12-14', false], 'unknown time zone: Bogota days, said so');
  assert.equal(fr.completeThrough('clarity', { last_sync: '2026-12-16T03:00:00Z' }), null);
  assert.equal(fr.completeThrough('meta', {}), null);
});
