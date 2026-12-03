'use strict';
const test = require('node:test');
const assert = require('node:assert');
const ads = require('../lib/adloader');

const T0 = '2026-12-01T10:00:00.000Z';
const day = (n) => new Date(Date.parse(T0) + n * 864e5).toISOString();
const file = (id, extra = {}) => ({ id: `${id.padEnd(16, '0')}.jpg`, name: `${id}.jpg`, kind: 'image', mime: 'image/jpeg', bytes: 300000, width: 1200, height: 628, ...extra });
const base = (key, extra = {}) => ({
  _k: key, name: 'Developers · Tu IA', persona: 'p01', language: 'es', landing_url: 'https://go.think4ever.com/latam', utm_campaign: 'latam_co_launch',
  utm_content: 'p01', countries: 'CO', budget_daily_usd: 20, start: '2026-12-10', end: '2026-12-24', created_by: 'loader', log: [], ...extra,
});
function approved(key, files = [file('a1')]) {
  let p = ads.applyVariantEdit(base(key), 'linkedin', { format: 'single_image', headline: 'Tu IA', primary_text: 'Texto', cta: 'SIGN_UP' }, 'loader', T0).piece;
  for (const f of files) p = ads.addMedia(p, 'linkedin', f, 'loader', T0).piece;
  for (const [user, role] of [['ana', 'community'], ['beto', 'advertising'], ['carla', 'management']]) {
    for (const d of ['desktop', 'mobile']) p = ads.recordView(p, 'linkedin', user, d, T0).piece;
    p = ads.applyApproval(p, 'linkedin', { user, role, action: 'approve' }, T0).piece;
  }
  return { ...p, _k: key };
}

test('only an approved version is marked as loaded, with the ad id and the content it had', () => {
  const draft = ads.applyVariantEdit(base('d'), 'linkedin', { format: 'single_image' }, 'loader', T0).piece;
  assert.strictEqual(ads.markLoaded(draft, 'linkedin', { user: 'beto', ad_id: '123' }, T0).status, 409);
  const p = approved('p');
  assert.strictEqual(ads.markLoaded(p, 'linkedin', { user: 'beto', ad_id: ' ' }, T0).status, 400);
  const r = ads.markLoaded(p, 'linkedin', { user: 'beto', ad_id: 'urn:li:sponsoredCreative:987' }, T0).piece;
  const v = r.variants.linkedin;
  assert.deepStrictEqual([v.loaded.ad_id, v.loaded.hash], ['urn:li:sponsoredCreative:987', ads.contentHash(r, 'linkedin', v)]);
  assert.match(r.log.at(-1).action, /deleted on 2026-12-31/);
  assert.strictEqual(ads.pruneOn(r, v), day(30));
  assert.strictEqual(ads.unmarkLoaded(r, 'linkedin', 'beto', T0).piece.variants.linkedin.loaded, undefined);
});

test('originals are due 30 days after loading or archiving, never while another version still uses the file', () => {
  const shared = file('s1');
  const loaded = ads.markLoaded(approved('L', [shared]), 'linkedin', { user: 'beto', ad_id: '1' }, T0).piece;
  assert.deepStrictEqual(ads.mediaToPrune([loaded], day(29)), []);
  assert.deepStrictEqual(ads.mediaToPrune([loaded], day(30)), [shared.id]);
  const inProgress = approved('W', [shared]);
  assert.deepStrictEqual(ads.mediaToPrune([loaded, inProgress], day(60)), [], 'the same file is still needed by a version in progress');
  const archived = { ...approved('A', [file('z9')]), status: 'archived', archived_at: T0 };
  assert.deepStrictEqual(ads.mediaToPrune([archived], day(31)), [file('z9').id]);
  assert.deepStrictEqual(ads.mediaToPrune([{ ...archived, status: 'draft' }], day(31)), [], 'a restored piece keeps its files');
});

test('a deleted original keeps its preview, facts and approvals, and frees the disk', () => {
  let p = approved('P');
  p = ads.setThumb(p, 'linkedin', file('a1').id, 'ffffffffffffffff.jpg').piece;
  p = ads.markLoaded(p, 'linkedin', { user: 'beto', ad_id: '1' }, T0).piece;
  const hash = ads.contentHash(p, 'linkedin', p.variants.linkedin);
  const pruned = ads.markPruned(p, ads.mediaToPrune([p], day(31)), day(31));
  const m = pruned.variants.linkedin.media[0];
  assert.deepStrictEqual([m.pruned, m.thumb, m.width], [day(31), 'ffffffffffffffff.jpg', 1200]);
  assert.strictEqual(ads.contentHash(pruned, 'linkedin', pruned.variants.linkedin), hash, 'the approvals stay valid');
  assert.strictEqual(ads.variantStatus(ads.validateVariant(pruned, 'linkedin', pruned.variants.linkedin)), 'approved');
  assert.deepStrictEqual([...ads.mediaInUse([pruned])], ['ffffffffffffffff.jpg'], 'only the preview still needs the disk');
  assert.strictEqual(ads.markPruned(pruned, [file('a1').id], day(32)), null, 'nothing left to mark');
  assert.strictEqual(ads.manualPackage(pruned, 'linkedin', pruned.variants.linkedin).files[0].deleted, day(31));
});
