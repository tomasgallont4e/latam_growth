'use strict';
const test = require('node:test');
const assert = require('node:assert');
const ads = require('../lib/adloader');

const NOW = '2026-12-01T10:00:00.000Z';
const piece = (extra = {}) => ({
  name: 'Developers · Tu IA', persona: 'p01', language: 'es', landing_url: 'https://go.think4ever.com/latam',
  utm_campaign: 'latam_co_launch', utm_content: 'p01', countries: 'CO', budget_daily_usd: 20, start: '2026-12-10', end: '2026-12-24',
  created_by: 'loader', log: [], ...extra,
});
// A file as the server describes it after measuring it.
const file = (id, extra = {}) => ({ id: `${id.padEnd(16, '0')}.jpg`, name: `${id}.jpg`, kind: 'image', mime: 'image/jpeg', bytes: 300000, width: 1200, height: 628, ...extra });
const linkedin = { format: 'single_image', headline: 'Tu IA no vuelve a perder el objetivo', primary_text: 'Diseña en Think4Ever y construye con tu IA.', cta: 'SIGN_UP' };
const withVersion = (net, v, extra, files = [file('a1')]) => {
  let p = ads.applyVariantEdit(piece(extra), net, v, 'loader', NOW).piece;
  for (const f of files) p = ads.addMedia(p, net, f, 'loader', NOW).piece;
  return p;
};
const seeBoth = (p, net, user) => ['desktop', 'mobile'].reduce((acc, d) => ads.recordView(acc, net, user, d, NOW).piece, p);
const approve = (p, net, user, role) => ads.applyApproval(seeBoth(p, net, user), net, { user, role, action: 'approve' }, NOW);
const check = (p, net) => ads.validateVariant(p, net, p.variants[net]);
const failing = (c) => c.checks.filter((x) => !x.ok && x.kind !== 'warn');

test('finalUrl appends the utm fields, and a version uses its network UTM by default', () => {
  const u = ads.finalUrl({ landing_url: 'https://go.think4ever.com/latam', utm_source: 'linkedin', utm_medium: 'paid_social', utm_campaign: 'latam_co_launch', utm_content: 'p01' });
  assert.strictEqual(u, 'https://go.think4ever.com/latam?utm_source=linkedin&utm_medium=paid_social&utm_campaign=latam_co_launch&utm_content=p01');
  assert.strictEqual(ads.finalUrl(piece(), {}, 'reddit'), 'https://go.think4ever.com/latam?utm_source=reddit&utm_medium=paid_social&utm_campaign=latam_co_launch&utm_content=p01');
});

test('an empty version fails with a fix for every failed item', () => {
  const v = ads.validateVariant(piece(), 'linkedin', {});
  assert.strictEqual(v.ok, false);
  assert.ok(v.checks.every((c) => typeof c.item === 'string' && (c.ok || c.fix.length > 0)));
});

test('a complete LinkedIn version is ready, and approved only with three approvals on its current content', () => {
  let p = withVersion('linkedin', linkedin);
  let c = check(p, 'linkedin');
  assert.strictEqual(c.content_ok, true, JSON.stringify(failing(c)));
  assert.strictEqual(ads.variantStatus(c), 'ready');
  for (const [user, role] of [['ana', 'community'], ['beto', 'advertising'], ['carla', 'management']]) p = approve(p, 'linkedin', user, role).piece;
  c = check(p, 'linkedin');
  assert.strictEqual(ads.variantStatus(c), 'approved');
  assert.strictEqual(c.passed, c.total);
});

test('approving needs both previews seen on this content, a person other than the loader, and one role per person', () => {
  const p = withVersion('linkedin', linkedin);
  assert.match(ads.applyApproval(p, 'linkedin', { user: 'ana', role: 'community', action: 'approve' }, NOW).error, /desktop and the mobile preview/);
  const desktopOnly = ads.recordView(p, 'linkedin', 'ana', 'desktop', NOW).piece;
  assert.match(ads.applyApproval(desktopOnly, 'linkedin', { user: 'ana', role: 'community', action: 'approve' }, NOW).error, /desktop and the mobile preview/);
  assert.strictEqual(approve(p, 'linkedin', 'loader', 'community').status, 403);
  const once = approve(p, 'linkedin', 'ana', 'community').piece;
  assert.match(approve(once, 'linkedin', 'ana', 'advertising').error, /already gave one approval/);
  const incomplete = withVersion('linkedin', { ...linkedin, headline: '' });
  assert.match(approve(incomplete, 'linkedin', 'ana', 'community').error, /checklist/);
});

test('a preview seen before an edit stops counting, and edits clear the approvals they change', () => {
  let p = approve(withVersion('linkedin', linkedin), 'linkedin', 'ana', 'community').piece;
  assert.ok(p.variants.linkedin.signoffs.community);
  const edited = ads.applyVariantEdit(p, 'linkedin', { headline: 'Otro título' }, 'loader', NOW);
  assert.strictEqual(edited.cleared, true);
  assert.deepStrictEqual(edited.piece.variants.linkedin.signoffs, {});
  assert.match(ads.applyApproval(edited.piece, 'linkedin', { user: 'ana', role: 'community', action: 'approve' }, NOW).error, /preview/, 'the old preview view was on another hash');
  p = approve(p, 'linkedin', 'beto', 'advertising').piece;
  const notes = ads.applyPieceEdit(p, { notes: 'only a note' }, 'loader', NOW);
  assert.deepStrictEqual(notes.cleared, []);
  assert.strictEqual(Object.keys(notes.piece.variants.linkedin.signoffs).length, 2);
  const budget = ads.applyPieceEdit(p, { budget_daily_usd: 30 }, 'loader', NOW);
  assert.deepStrictEqual(budget.cleared, ['linkedin']);
  assert.match(budget.piece.log.at(-1).action, /approvals cleared/);
});

test('asking for changes needs a comment and clears the approvals of that version only', () => {
  let p = withVersion('linkedin', linkedin);
  p = ads.applyVariantEdit(p, 'instagram', { format: 'feed_image', primary_text: 'Texto', cta: 'SIGN_UP' }, 'loader', NOW).piece;
  p = ads.addMedia(p, 'instagram', file('b2', { width: 1080, height: 1350 }), 'loader', NOW).piece;
  p = approve(p, 'linkedin', 'ana', 'community').piece;
  p = approve(p, 'instagram', 'ana', 'community').piece;
  assert.match(ads.applyApproval(p, 'linkedin', { user: 'beto', role: 'advertising', action: 'changes', comment: ' ' }, NOW).error, /what to change/);
  const r = ads.applyApproval(p, 'linkedin', { user: 'beto', role: 'advertising', action: 'changes', comment: 'Cambiar la imagen' }, NOW).piece;
  assert.deepStrictEqual(r.variants.linkedin.signoffs, {});
  assert.ok(r.variants.instagram.signoffs.community);
  assert.match(r.log.at(-1).action, /Cambiar la imagen/);
});

test('a piece saved before versions existed becomes one version and keeps its approvals until it changes', () => {
  const legacy = { ...piece(), platform: 'linkedin', format: 'single image', headline: 'Tu IA', primary_text: 'Texto', cta: 'SIGN_UP', creative_url: 'https://cdn.example.com/a.png', utm_source: 'linkedin', utm_medium: 'paid_social', signoffs: { community: true, advertising: false, management: false }, signed_by: { community: 'ana' } };
  const v = ads.variantsOf(legacy).linkedin;
  assert.strictEqual(v.format, 'single_image');
  assert.deepStrictEqual(Object.keys(ads.validSignoffs(v, ads.contentHash(legacy, 'linkedin', v), legacy.created_by)), ['community']);
  assert.match(failing(ads.validateVariant(legacy, 'linkedin', v)).map((c) => c.fix).join(' '), /a link cannot be checked/, 'a link alone asks for the file');
  const saved = ads.applyVariantEdit(legacy, 'linkedin', { creative_size: '1200x628' }, 'loader', NOW).piece;
  assert.strictEqual(saved.platform, undefined, 'single-network fields are dropped once versions are saved');
  assert.deepStrictEqual(saved.variants.linkedin.signoffs, {}, 'the size changed what goes out');
});

test('network rules: YouTube video on YouTube, Medium organic with an optional image, recommended limits only warn', () => {
  const yt = { format: 'demand_gen_video', headline: 'Tu IA', description: 'Diseña y construye', business_name: 'Think4Ever', creative_url: 'https://cdn.example.com/v.mp4', creative_size: '1920x1080' };
  const ytCheck = ads.validateVariant(piece(), 'youtube', yt);
  assert.ok(ytCheck.checks.some((c) => !c.ok && /YouTube/.test(c.item)));
  assert.ok(ads.validateVariant(piece(), 'youtube', { ...yt, creative_url: 'https://youtu.be/abcdefgh123' }).content_ok);
  const medium = ads.validateVariant(piece({ budget_daily_usd: '', countries: '' }), 'medium', { format: 'article', headline: 'Título', primary_text: 'Cuerpo', tags: 'ia, diseño' });
  assert.strictEqual(medium.content_ok, true, 'the cover image is optional');
  assert.ok(!medium.checks.some((c) => /budget|country/i.test(c.item)));
  const long = check(withVersion('linkedin', { ...linkedin, primary_text: 'x'.repeat(200) }), 'linkedin');
  assert.strictEqual(long.content_ok, true, 'over the recommended length still passes');
  assert.strictEqual(long.warnings, 1);
  assert.strictEqual(ads.validateVariant(piece(), 'x', { format: 'image', primary_text: 'x'.repeat(281), headline: 'T', media: [file('c3', { width: 1080, height: 1080 })] }).content_ok, false, 'X refuses more than 280');
});

test('each network refuses the files its specs refuse: type, weight, shape, size, length and codec', () => {
  const P = (net, format, m) => ads.mediaProblems(net, format, { kind: 'image', mime: 'image/jpeg', bytes: 300000, ...m });
  assert.deepStrictEqual(P('linkedin', 'single_image', { width: 1200, height: 628 }).problems, []);
  assert.match(P('linkedin', 'single_image', { bytes: 6 * 1048576, width: 1200, height: 628 }).problems.join(), /5 MB or less/);
  assert.match(P('linkedin', 'single_image', { width: 1500, height: 1000 }).problems.join(), /1\.91:1, 1:1 or 4:5; this file is 1500×1000 \(3:2\)/);
  assert.match(P('linkedin', 'single_image', { width: 600, height: 314 }).problems.join(), /at least 640×360/);
  assert.match(P('linkedin', 'carousel', { mime: 'image/gif', width: 1080, height: 1080 }).problems.join(), /JPG or PNG/);
  assert.match(P('linkedin', 'single_image', { kind: 'video', mime: 'video/mp4', width: 1920, height: 1080 }).problems.join(), /images only/);
  assert.match(P('instagram', 'story', { width: 1080, height: 1350 }).problems.join(), /9:16/);
  assert.deepStrictEqual(P('instagram', 'story', { width: 1080, height: 1920 }).problems, []);
  assert.match(P('instagram', 'feed_image', { width: 1080, height: 1920 }).problems.join(), /between 4:5 and 1\.91:1/);
  assert.match(P('youtube', 'demand_gen_image', { width: 500, height: 262 }).problems.join(), /at least 600×314/);
  const vid = (net, format, m) => ads.mediaProblems(net, format, { kind: 'video', mime: 'video/mp4', bytes: 50 * 1048576, width: 1920, height: 1080, duration_s: 20, codec: 'avc1', fps: 30, ...m });
  assert.deepStrictEqual(vid('linkedin', 'video', {}).problems, []);
  assert.match(vid('linkedin', 'video', { fps: 60 }).problems.join(), /30 frames per second/);
  assert.match(vid('linkedin', 'video', { duration_s: 2 }).problems.join(), /at least 3 s/);
  assert.match(vid('x', 'video', { duration_s: 600, codec: 'hvc1' }).problems.join(), /2 min 20 s or less.*H\.264/);
  assert.match(vid('instagram', 'reels', { width: 1080, height: 1920, duration_s: 16 * 60 }).problems.join(), /15 min or less/);
  assert.match(vid('x', 'video', { duration_s: 40 }).warnings.join(), /recommends/);
  const reddit = P('reddit', 'image', { bytes: 1048576, width: 1500, height: 1000 });
  assert.deepStrictEqual(reddit.problems, [], 'Reddit takes any shape');
  assert.match(reddit.warnings.join(), /bars/);
  assert.match(P('reddit', 'carousel', { mime: 'image/gif', bytes: 4 * 1048576, width: 1200, height: 1200 }).problems.join(), /3 MB or less/);
  assert.match(P('instagram', 'story', { width: 1080 }).problems.join() + 'none', /none/, 'a missing fact is not checked, so the browser can ask before sending');
});

test('a file joins the version: replaces in a single format, adds cards to a carousel, and clears the approvals', () => {
  let p = approve(withVersion('linkedin', linkedin), 'linkedin', 'ana', 'community').piece;
  const before = ads.contentHash(p, 'linkedin', p.variants.linkedin);
  const r = ads.addMedia(p, 'linkedin', file('d4', { width: 1200, height: 1200 }), 'loader', NOW);
  assert.deepStrictEqual(r.removed, [file('a1').id], 'the replaced file can be deleted if nothing else uses it');
  assert.strictEqual(r.cleared, true);
  assert.deepStrictEqual(r.piece.variants.linkedin.signoffs, {});
  assert.notStrictEqual(ads.contentHash(r.piece, 'linkedin', r.piece.variants.linkedin), before, 'another file is other content');
  assert.match(r.piece.log.at(-1).action, /uploaded d4\.jpg \(1200×1200 · 1:1 · JPG · 293 KB\); approvals cleared/);
  assert.strictEqual(ads.addMedia(p, 'linkedin', file('e5', { width: 1500, height: 1000 }), 'loader', NOW).status, 422);

  p = ads.applyVariantEdit(piece(), 'linkedin', { ...linkedin, format: 'carousel' }, 'loader', NOW).piece;
  const sq = (id) => file(id, { width: 1080, height: 1080 });
  p = ads.addMedia(p, 'linkedin', sq('f6'), 'loader', NOW).piece;
  assert.match(failing(check(p, 'linkedin')).map((c) => c.fix).join(), /Upload 1 more card/);
  p = ads.addMedia(p, 'linkedin', sq('g7'), 'loader', NOW).piece;
  assert.strictEqual(check(p, 'linkedin').content_ok, true);
  assert.strictEqual(ads.addMedia(p, 'linkedin', sq('g7'), 'loader', NOW).status, 409, 'the same file is not two cards');
  const removed = ads.removeMedia(p, 'linkedin', sq('f6').id, 'loader', NOW);
  assert.deepStrictEqual(removed.removed, [sq('f6').id]);
  assert.deepStrictEqual([...ads.mediaInUse([removed.piece])], [sq('g7').id]);
  assert.strictEqual(ads.addMedia(ads.applyVariantEdit(piece(), 'linkedin', {}, 'loader', NOW).piece, 'linkedin', sq('h8'), 'loader', NOW).status, 409, 'no format, no file');
});

test('changing the format re-checks the files already uploaded, and carousel cards share one shape', () => {
  let p = withVersion('instagram', { format: 'feed_image', primary_text: 'Texto', cta: 'SIGN_UP' }, {}, [file('i9', { width: 1080, height: 1350 })]);
  assert.strictEqual(check(p, 'instagram').content_ok, true);
  p = ads.applyVariantEdit(p, 'instagram', { format: 'story' }, 'loader', NOW).piece;
  assert.match(failing(check(p, 'instagram')).map((c) => c.fix).join(), /9:16/);
  p = ads.applyVariantEdit(piece(), 'instagram', { format: 'carousel', primary_text: 'Texto', cta: 'SIGN_UP' }, 'loader', NOW).piece;
  p = ads.addMedia(p, 'instagram', file('j1', { width: 1080, height: 1350 }), 'loader', NOW).piece;
  p = ads.addMedia(p, 'instagram', file('k2', { width: 1080, height: 1080 }), 'loader', NOW).piece;
  assert.match(failing(check(p, 'instagram')).map((c) => c.fix).join(), /one shape/);
});

test('the manual package carries the steps, the rules, the files, the final URL and a payload where one is drafted', () => {
  const p = withVersion('instagram', { format: 'story', primary_text: 'Texto', cta: 'SIGN_UP' }, {}, [file('l3', { width: 1080, height: 1920 })]);
  const pkg = ads.manualPackage(p, 'instagram', p.variants.instagram);
  assert.strictEqual(pkg.steps.length, 4);
  assert.match(pkg.fields['Final URL'], /utm_source=instagram&utm_medium=paid_social/);
  assert.match(pkg.fields.Creative, /l3\.jpg \(1080×1920 · 9:16 · JPG/);
  assert.deepStrictEqual(pkg.files.map((f) => f.download), [`ad-media/${file('l3').id}?download=1`]);
  assert.ok(pkg.creative_rules.some((x) => /top 14%/.test(x)));
  const adset = pkg.payload.steps[1].body.targeting;
  assert.deepStrictEqual([adset.publisher_platforms, adset.instagram_positions], [['instagram'], ['story']]);
  const spec = pkg.payload.steps[2].body.object_story_spec;
  assert.ok('instagram_user_id' in spec);
  assert.match(spec.link_data.image_hash, /adimages with l3\.jpg/);
  const reddit = withVersion('reddit', { format: 'image', headline: 'Tu IA', cta: 'SIGN_UP' }, {}, [file('m4', { width: 1080, height: 1080 })]);
  assert.strictEqual(ads.manualPackage(reddit, 'reddit', reddit.variants.reddit).payload, null);
});

test('sending stays off in test mode, and Medium always goes out by hand without a token', () => {
  const live = process.env.AD_LOADER_LIVE;
  delete process.env.AD_LOADER_LIVE;
  assert.match(ads.liveReady('linkedin').why, /Test mode/);
  assert.match(ads.liveReady('medium').why, /by hand/);
  if (live !== undefined) process.env.AD_LOADER_LIVE = live;
});
