'use strict';
const path = require('path');
// The process manager can start Node from another working directory. Load the
// service's .env beside this file rather than resolving it from process.cwd().
require('dotenv').config({ path: path.join(__dirname, '.env') });
const express = require('express');
const store = require('./lib/store');
const seed = require('./lib/seed');
const ingest = require('./lib/ingest');
const CATALOG = require('./lib/sources');
const { connectors, configured, REQUIRED } = require('./lib/connectors');
const auth = require('./lib/auth');
// Sign in with Microsoft (Entra ID) is the gate when its four variables are set. Without them the
// dashboard falls back to the password login, so nobody is locked out by a missing variable.
const MS_VARS = ['AZURE_TENANT_ID', 'AZURE_CLIENT_ID', 'AZURE_CLIENT_SECRET', 'AUTH_REDIRECT_URI'];
const msauth = MS_VARS.every((k) => String(process.env[k] || '').trim()) ? require('./lib/msauth') : null;
const ads = require('./lib/adloader');
const media = require('./lib/media');
const adaccess = require('./lib/adaccess');
const executive = require('./lib/executive');
const targets = require('./lib/targets');
const funnels = require('./lib/funnels');
// Read-only readers (approved exceptions #143 / #149) and the Daily Landing Funnel (stored rows only).
const productMetrics = require('./lib/productMetrics');
const ga4Range = require('./lib/ga4Range');
const dailyFunnel = require('./lib/dailyFunnel');
const monthReview = require('./lib/monthReview');
const assistant = require('./lib/assistant');
const metaCapi = require('./lib/metaCapi');
const gadsConversions = require('./lib/googleAdsConversions');
const { separateRocket } = require('./lib/latamScope');
const adsSync = require('./lib/adsSync');
const campaignMap = require('./lib/campaignMap');
const allowAssistantQuestion = assistant.createLimiter({ max: 10, windowMs: 60 * 1000 });

const app = express();
app.set('trust proxy', true);
app.use(express.json({ limit: '2mb' }));

app.get(['/health', '/api/health'], async (req, res) => {
  try { await store.ping(); res.json({ status: 'ok', store: store.kind }); }
  catch (e) { res.status(503).json({ status: 'error', error: e.message }); }
});

// Login: every page and API route below needs a session. Microsoft when configured, else DASH_USERS.
if (msauth) msauth.mount(app); else auth.mount(app);
// The public dashboard is the application's active interface. The executive
// prototype stays available for comparison without replacing the live route.
app.use('/data', (req, res) => res.status(404).json({ error: 'not found' }));
app.use('/executive', express.static(path.join(__dirname, 'sample', 'executive'), { redirect: false }));
app.use(express.static(path.join(__dirname, 'public'), { redirect: false }));

// Optional team code: when TEAM_CODE is set, the API asks for it.
app.use('/api', (req, res, next) => {
  const code = process.env.TEAM_CODE;
  if (!code || req.get('x-team-code') === code) return next();
  res.status(401).json({ error: 'code' });
});

async function sourcesView() {
  const live = Object.fromEntries((await store.list('source')).map((s) => [s._k, s]));
  return CATALOG.map((c) => {
    const l = live[c.key] || {};
    return {
      key: c.key, name: c.name, area: c.area, provides: c.provides, connect: c.connect, env: c.env,
      state: l.state || c.state, note: l.note || c.note, last_sync: l.last_sync || '', window: l.window || '',
      auto: configured(c.key),
      ...(adsSync.ADS_SOURCES.includes(c.key) ? { ads: { ...adsSync.settings(), last_full: l.last_full || '', full_from: l.full_from || '', mode: l.sync_mode || '', delta_from: l.delta_from || '' } } : {}),
    };
  });
}

app.get('/api/data', async (req, res, next) => {
  try {
    const clean = (rows) => rows.map(({ _at, ...r }) => r);
    res.json({
      generated_at: new Date().toISOString(),
      metrics: clean(separateRocket(await store.list('metric'))),
      snapshots: clean(await store.list('snapshot')),
      events: clean(await store.list('event')),
      notes: clean(await store.list('note')),
      sources: await sourcesView(),
      synclog: clean(await store.list('synclog')).slice(-30).reverse(),
      goalPlan: await targets.getPlan(store),
    });
  } catch (e) { next(e); }
});

app.get('/api/funnels/posthog', funnels.route());

app.get('/api/assistant/status', (req, res) => res.json(assistant.status()));
app.post('/api/assistant/ask', async (req, res) => {
  if (!allowAssistantQuestion(req.user || req.ip || 'unknown')) return res.status(429).json({ error: 'Assistant request limit reached. Try again in a minute.' });
  try { res.json(await assistant.ask(req.body || {})); }
  catch (e) { res.status(Number(e.status) || 500).json({ error: e.message || 'Assistant request failed.' }); }
});

// Executive view: built only from real rows (connectors, CSV loads, daily routine).
app.get('/api/executive', async (req, res, next) => {
  try {
    const month = req.query.month == null ? null : String(req.query.month);
    if (month != null && !executive.monthOk(month)) return res.status(400).json({ error: 'month must be a valid calendar month in YYYY-MM format' });
    const goalMonth = req.query.goalMonth == null ? null : String(req.query.goalMonth);
    if (goalMonth != null && !executive.monthOk(goalMonth)) return res.status(400).json({ error: 'goalMonth must be a valid calendar month in YYYY-MM format' });
    const clean = (rows) => rows.map(({ _at, ...r }) => r);
    const data = await executive.build(store, month);
    data.goalMonth = goalMonth || data.month || month;
    data.sources = await sourcesView();
    data.synclog = clean(await store.list('synclog')).slice(-30).reverse().map((r) => ({
      ...r, rows: r.rows != null ? r.rows : (Number(r.metrics) || 0) + (Number(r.events) || 0) + (Number(r.snapshots) || 0),
    }));
    res.json(data);
  } catch (e) { next(e); }
});

// Product usage (read-only PostHog, no writes, no identifiers). cutoff defaults to yesterday in Bogota.
app.get('/api/product/metrics', async (req, res) => {
  try { res.json(await productMetrics.metrics(req.query.cutoff == null ? null : String(req.query.cutoff))); }
  catch (e) { res.status(Number(e.status) || 500).json({ error: e.status ? e.message : 'Product metrics failed.' }); if (!e.status) console.error('product metrics', e.message); }
});

// GA4 totals for an exact From/To range (read-only, cached 30 minutes).
app.get('/api/ga4/range-totals', async (req, res) => {
  try { res.json(await ga4Range.rangeTotals(String(req.query.from || ''), String(req.query.to || ''))); }
  catch (e) { res.status(Number(e.status) || 500).json({ error: e.status ? e.message : 'GA4 range request failed.' }); if (!e.status) console.error('ga4 range', e.message); }
});

// Daily Landing Funnel Report: built only from rows the connectors already stored.
app.get('/api/daily-funnel', async (req, res, next) => {
  try {
    const month = req.query.month == null ? null : String(req.query.month);
    if (month != null && !dailyFunnel.monthOk(month)) return res.status(400).json({ error: 'month must be a valid calendar month in YYYY-MM format' });
    res.json(dailyFunnel.build({
      month, now: new Date(), launch: process.env.LAUNCH_DATE,
      metricRows: separateRocket(await store.list('metric')), eventRows: await store.list('event'),
      snapshots: await store.list('snapshot'), sources: await sourcesView(),
    }));
  } catch (e) { next(e); }
});

// Executive month review: this month against the previous one, from the same daily reports.
app.get('/api/month-review', async (req, res, next) => {
  try {
    const month = String(req.query.month || '');
    if (!dailyFunnel.monthOk(month)) return res.status(400).json({ error: 'month must be a valid calendar month in YYYY-MM format' });
    const input = {
      now: new Date(), launch: process.env.LAUNCH_DATE,
      metricRows: separateRocket(await store.list('metric')), eventRows: await store.list('event'),
      snapshots: await store.list('snapshot'), sources: await sourcesView(),
    };
    res.json(monthReview.build({ cur: dailyFunnel.build({ ...input, month }), prev: dailyFunnel.build({ ...input, month: monthReview.prevMonth(month) }) }));
  } catch (e) { next(e); }
});

// The scale plan is persisted separately from monthly operating targets. The
// UI reads this endpoint through api/data, so editing Targets updates Overview
// without changing source code or redeploying a different goal value.
app.get('/api/goal-plan', async (req, res, next) => {
  try { res.json(await targets.getPlan(store)); } catch (e) { next(e); }
});
app.put('/api/goal-plan', async (req, res, next) => {
  try { res.json(await targets.savePlan(store, req.body || {}, req.user)); }
  catch (e) { e.status ? res.status(e.status).json({ error: e.message }) : next(e); }
});

// Shared monthly operating targets, at the LATAM level or per country. They back the existing
// Target cards and the CSV workflow in the active dashboard.
app.get('/api/targets', async (req, res, next) => {
  try {
    const month = String(req.query.month || '');
    const country = String(req.query.country || 'LATAM');
    if (!targets.monthOk(month)) return res.status(400).json({ error: 'month must be YYYY-MM' });
    if (!targets.countryOk(country)) return res.status(400).json({ error: 'country must be LATAM or a country name' });
    res.json({ metrics: targets.METRICS, targets: await targets.monthly(store, month, country) });
  } catch (e) { next(e); }
});
app.get('/api/targets/template', (req, res) => {
  const month = targets.monthOk(req.query.month) ? req.query.month : new Date().toISOString().slice(0, 7);
  const lines = Object.keys(targets.METRICS).map((key) => `${month},LATAM,${key},`);
  res.type('text/csv').send(`month,country,metric_key,target_value\n${lines.join('\n')}\n`);
});
app.post('/api/targets/import', async (req, res, next) => {
  try {
    const csv = req.body && req.body.csv;
    if (typeof csv !== 'string' || csv.length > 500000) return res.status(400).json({ error: 'CSV is required' });
    res.json(req.body.confirm ? await targets.applyImport(store, csv, req.user) : await targets.previewImport(store, csv));
  } catch (e) { next(e); }
});
app.put('/api/targets/:id', async (req, res, next) => {
  try {
    const { month, country, metric } = targets.parseId(req.params.id);
    const value = targets.validateTarget(month, metric, req.body && req.body.target_value);
    if (value == null || !targets.countryOk(country)) return res.status(400).json({ error: 'Invalid target' });
    const id = targets.targetId(month, country, metric);
    const row = { month, country, metric_key: metric, target_value: value, updated_by: req.user, updated_at: new Date().toISOString() };
    await store.upsert('target', id, row);
    res.json({ id, ...row });
  } catch (e) { next(e); }
});
app.delete('/api/targets/:id', async (req, res, next) => {
  try {
    const { month, country, metric } = targets.parseId(req.params.id);
    if (!targets.monthOk(month) || !targets.METRICS[metric] || !targets.countryOk(country)) return res.status(400).json({ error: 'Invalid target' });
    await store.remove('target', targets.targetId(month, country, metric));
    res.json({ ok: true });
  } catch (e) { next(e); }
});

// Data loads (Research, CSV import, connectors). INGEST_KEY, when set, protects this route.
app.post('/api/ingest', async (req, res, next) => {
  try {
    const key = process.env.INGEST_KEY;
    if (key && !req.user && req.get('x-ingest-key') !== key) return res.status(401).json({ error: 'ingest key' });
    res.json(await ingest(req.body, req.get('x-load-how') === 'csv' ? 'csv' : 'api'));
  } catch (e) { e.status ? res.status(e.status).json({ error: e.message }) : next(e); }
});

// One sync at a time across ALL sources, shared by "Sync now" and the automatic sync. A sync
// requested while another one runs waits its turn in a global queue instead of writing
// gd_items at the same time (concurrent writes caused MySQL deadlocks). The same source still
// cannot be queued twice (the route answers 409 and autoSync skips it).
const syncing = new Set();
let syncQueue = Promise.resolve();
// The ad platforms read their whole history only in a full load and the last days in a delta (lib/adsSync.js);
// { full: true } asks for a full load. Every other source reads its whole window as before.
async function loadSource(k, { full = false } = {}) {
  const status = (await store.list('source')).find((s) => s._k === k) || {};
  const p = adsSync.plan(k, status, { full });
  if (!p) return ingest(await connectors[k](), 'connector');
  const load = await connectors[k](p.mode === 'delta' ? { from: p.from } : {});
  if (p.mode === 'delta') {
    const stored = (await store.list('snapshot')).filter((s) => s.source === k);
    load.snapshots = adsSync.mergeDelta(load.snapshots, stored, p.from);
    load.range = { from: p.from };
    load.from = status.full_from || load.from;
  }
  load.sync = p;
  const r = await ingest(load, 'connector');
  console.log(adsSync.logLine(k, p, load, r));
  return r;
}
function runSync(k, opts = {}) {
  syncing.add(k);
  const job = syncQueue.then(() => loadSource(k, opts));
  syncQueue = job.catch(() => {});
  return job.finally(() => syncing.delete(k));
}

// Meta Conversions API (CompleteRegistration per new account). Admin only (POST). {"dry": true} previews
// what would be sent without sending; otherwise the mode comes from the service variables (lib/metaCapi.js).
let capiRunning = false;
async function runCapi(opts = {}) {
  if (capiRunning) throw Object.assign(new Error('Conversions API job already running'), { status: 409 });
  capiRunning = true;
  try { return await metaCapi.run({ store, ...opts }); }
  finally { capiRunning = false; }
}
app.post('/api/capi/run', async (req, res) => {
  const missing = metaCapi.REQUIRED.filter((name) => !String(process.env[name] || '').trim());
  if (missing.length) return res.status(409).json({ error: `Service variables not set: ${missing.join(', ')}` });
  try { res.json(await runCapi({ forceDry: req.body && req.body.dry === true })); }
  catch (e) { console.error('capi', e.message); res.status(e.status || 502).json({ error: String(e.message).slice(0, 300) }); }
});

// Google Ads offline conversions (account_created per new account with a Google click id). Admin only (POST).
// {"dry": true} previews what would be uploaded, {"validate": true} has Google check the uploads (validateOnly) without
// storing them; otherwise the mode is GOOGLE_ADS_CONVERSIONS (lib/googleAdsConversions.js).
let gadsConversionsRunning = false;
async function runGoogleAdsConversions(opts = {}) {
  if (gadsConversionsRunning) throw Object.assign(new Error('Google Ads conversions job already running'), { status: 409 });
  gadsConversionsRunning = true;
  try { return await gadsConversions.run({ store, ...opts }); }
  finally { gadsConversionsRunning = false; }
}
app.post('/api/gads-conversions/run', async (req, res) => {
  const dry = !!(req.body && req.body.dry === true);
  const validate = !dry && !!(req.body && req.body.validate === true);
  const need = dry ? ['POSTHOG_HOST', 'POSTHOG_PROJECT_ID', 'POSTHOG_API_KEY'] : gadsConversions.REQUIRED;
  const missing = need.filter((name) => !String(process.env[name] || '').trim());
  if (missing.length) return res.status(409).json({ error: `Service variables not set: ${missing.join(', ')}` });
  if (!dry && !validate && gadsConversions.mode() === 'off') return res.status(409).json({ error: 'GOOGLE_ADS_CONVERSIONS is off; send {"dry": true} or {"validate": true}' });
  try { const r = await runGoogleAdsConversions({ forceDry: dry, forceTest: validate }); console.log(gadsConversions.logLine(r)); res.json(r); }
  catch (e) { console.error('gads conversions', e.message); res.status(e.status || 502).json({ error: String(e.message).slice(0, 300) }); }
});

app.post('/api/sync/:source', async (req, res) => {
  const k = req.params.source;
  if (!connectors[k]) return res.status(404).json({ error: 'No automatic connector for this source' });
  if (!configured(k)) return res.status(409).json({ error: 'Service variables for this source are not set yet' });
  if (syncing.has(k)) return res.status(409).json({ error: 'sync en curso' });
  // ?mode=full: the whole history of an ad platform ("Full reload" in Data sources); otherwise lib/adsSync.js decides.
  try { res.json(await runSync(k, { full: req.query.mode === 'full' })); }
  catch (e) {
    console.error('sync', k, e.message);
    await store.upsert('synclog', `${new Date().toISOString()}|${k}`, { source: k, at: new Date().toISOString(), how: 'connector', error: e.message.slice(0, 300) });
    res.status(502).json({ error: e.message.slice(0, 300) });
  }
});

app.put('/api/sources/:key', async (req, res, next) => {
  try {
    if (!CATALOG.some((c) => c.key === req.params.key)) return res.status(404).json({ error: 'source' });
    const prev = (await store.list('source')).find((s) => s._k === req.params.key) || {};
    const { _k, _at, ...rest } = prev;
    const next_ = { ...rest };
    if (['connected', 'pending', 'not_started'].includes(req.body.state)) next_.state = req.body.state;
    if (typeof req.body.note === 'string') next_.note = req.body.note.slice(0, 300);
    await store.upsert('source', req.params.key, next_);
    res.json(next_);
  } catch (e) { next(e); }
});

// Notes on the timeline (campaign launches, posts, fixes).
app.post('/api/notes', async (req, res, next) => {
  try {
    const { date, label, kind } = req.body || {};
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date || '') || !label) return res.status(400).json({ error: 'date and label are required' });
    const note = { date, label: String(label).slice(0, 140), kind: ['launch', 'content', 'fix', 'test', 'other'].includes(kind) ? kind : 'other', id: `${date}-${Date.now()}` };
    await store.upsert('note', note.id, note);
    res.status(201).json(note);
  } catch (e) { next(e); }
});
app.delete('/api/notes/:id', async (req, res, next) => {
  try { (await store.remove('note', req.params.id)) ? res.json({ ok: true }) : res.status(404).json({ error: 'not found' }); }
  catch (e) { next(e); }
});

// Ad loader (task 124, multi-network spec 2026-11-30): pieces with one version per network, checklist, previews seen,
// approvals tied to the content hash, payloads and the manual package. Test mode unless AD_LOADER_LIVE=1.
const adNow = () => new Date().toISOString();
// One version as the page needs it: its checklist, status, hash, final URL, the approvals that still count and which
// previews the person asking has seen on this content.
function variantView(p, net, v, user) {
  const hash = ads.contentHash(p, net, v);
  const check = ads.validateVariant(p, net, v);
  const mine = (v.viewed || {})[user] || {};
  return {
    ...v, network: net, hash, check, status: ads.variantStatus(check), final_url: ads.finalUrl(p, v, net),
    signoffs: ads.validSignoffs(v, hash, p.created_by), viewed: undefined, prune_on: ads.pruneOn(p, v),
    seen: Object.fromEntries(ads.DEVICES.map((d) => [d, mine[d] === hash])), live: ads.liveReady(net),
  };
}
const view = (a, user) => {
  const { _at, ...p } = a;
  const variants = ads.variantsOf(p);
  const out = {};
  for (const net of ads.NETWORK_ORDER) if (variants[net]) out[net] = variantView(p, net, variants[net], user);
  const piece = { ...p };
  for (const k of ['platform', 'format', 'headline', 'primary_text', 'description', 'cta', 'creative_url', 'utm_source', 'utm_medium', 'keywords', 'interests', 'age_min', 'age_max', 'signoffs', 'signed_by']) delete piece[k];
  return { ...piece, id: a._k, updated: _at, variants: out };
};
async function adList() {
  if (!(await store.count('adseed'))) {
    for (const [i, ex] of ads.EXAMPLES.entries()) await store.upsert('ad', `ex-${i + 1}`, { ...ex, status: 'draft', created_by: 'example', created_at: adNow() });
    await store.upsert('adseed', 'done', { at: adNow() });
  }
  return store.list('ad');
}
async function adGet(id) { return (await store.list('ad')).find((a) => a._k === id); }
const adSave = async (id, piece) => { const { _k, _at, ...rest } = piece; await store.upsert('ad', id, rest); return adGet(id); };
const NETWORK_INFO = Object.fromEntries(ads.NETWORK_ORDER.map((k) => {
  const N = ads.NETWORKS[k];
  const formats = Object.fromEntries(Object.entries(N.formats).map(([f, F]) => [f, { ...F, requirements: ads.mediaRequirements(k, f) }]));
  return [k, { label: N.label, kind: N.kind, legacy: !!N.legacy, utm: N.utm, formats, texts: N.texts, cta: N.cta, preview: N.preview, access: N.access }];
}));
// Deletes from disk the files no piece points to any more.
async function sweepMedia(ids) {
  if (!ids || !ids.length) return;
  const used = ads.mediaInUse(await store.list('ad'));
  for (const id of ids) if (!used.has(id)) media.remove(id);
}

app.get('/ad-media/:mid', (req, res) => {
  const f = media.fileOf(req.params.mid);
  if (!f || !media.exists(req.params.mid)) return res.status(404).json({ error: 'not found' });
  if (req.query.download) res.attachment(String(req.query.name || req.params.mid).replace(/[^\p{L}\p{N} ._()-]+/gu, '_').slice(0, 120) || req.params.mid);
  res.sendFile(f, { headers: { 'Cache-Control': 'private, max-age=31536000, immutable', 'X-Content-Type-Options': 'nosniff' } });
});
// What each network lets the dashboard do with ads, asked read-only (Google with validateOnly): nothing is created.
// Kept for a minute so repeated clicks do not call the networks again.
let accessCache = { at: 0, data: null };
app.get('/api/ads/access', async (req, res, next) => {
  try {
    if (!accessCache.data || Date.now() - accessCache.at > 60e3) accessCache = { at: Date.now(), data: await adaccess.checkAll() };
    res.json(accessCache.data);
  } catch (e) { next(e); }
});
app.get('/api/ads', async (req, res, next) => {
  try {
    res.json({
      pieces: (await adList()).map((a) => view(a, req.user)), personas: ads.PERSONAS, networks: NETWORK_INFO, order: ads.NETWORK_ORDER,
      signoffs: ads.SIGNOFF_NAMES, budget_cap: Number(process.env.AD_BUDGET_CAP_USD || 50), me: req.user, keep_days: ads.keepDays(),
      live: Object.fromEntries(ads.NETWORK_ORDER.map((k) => [k, ads.liveReady(k)])), mode: process.env.AD_LOADER_LIVE === '1' ? 'live' : 'test',
    });
  } catch (e) { next(e); }
});
// A new piece: the shared fields plus, optionally, the networks to prepare a version for.
app.post('/api/ads', async (req, res, next) => {
  try {
    const p = ads.cleanPiece(req.body || {});
    if (!p.name) return res.status(400).json({ error: 'The piece needs a name' });
    const id = `ad-${Date.now().toString(36)}`;
    const now = adNow();
    let piece = { ...p, variants: {}, example: false, status: 'draft', created_by: req.user, created_at: now, log: [{ at: now, user: req.user, action: 'loaded' }] };
    for (const net of (Array.isArray(req.body.networks) ? req.body.networks : []).filter((n) => ads.NETWORKS[n])) piece = ads.applyVariantEdit(piece, net, {}, req.user, now).piece;
    res.status(201).json(view(await adSave(id, piece), req.user));
  } catch (e) { next(e); }
});
// Shared fields, archive and restore.
app.put('/api/ads/:id', async (req, res, next) => {
  try {
    const prev = await adGet(req.params.id);
    if (!prev) return res.status(404).json({ error: 'not found' });
    if (prev.example) return res.status(409).json({ error: 'Example pieces are not edited; use one as a starting point.' });
    const now = adNow();
    const { piece, cleared } = ads.applyPieceEdit(prev, req.body || {}, req.user, now);
    const status = ['draft', 'archived'].includes((req.body || {}).status) ? req.body.status : prev.status;
    if (status !== prev.status) piece.log = [...piece.log, { at: now, user: req.user, action: status === 'archived' ? 'archived' : 'restored' }];
    if (status === 'archived' && prev.status !== 'archived') piece.archived_at = now;
    if (status !== 'archived') delete piece.archived_at;
    piece.status = status; piece.updated_by = req.user;
    res.json({ ...view(await adSave(req.params.id, piece), req.user), cleared });
  } catch (e) { next(e); }
});
// One network version: create or edit (PUT), remove (DELETE).
app.put('/api/ads/:id/variants/:net', async (req, res, next) => {
  try {
    const prev = await adGet(req.params.id);
    if (!prev) return res.status(404).json({ error: 'not found' });
    if (prev.example) return res.status(409).json({ error: 'Example pieces are not edited; use one as a starting point.' });
    const r = ads.applyVariantEdit(prev, req.params.net, req.body || {}, req.user, adNow());
    if (r.error) return res.status(r.status).json({ error: r.error });
    res.json({ ...view(await adSave(req.params.id, r.piece), req.user), cleared: r.cleared });
  } catch (e) { next(e); }
});
app.delete('/api/ads/:id/variants/:net', async (req, res, next) => {
  try {
    const prev = await adGet(req.params.id);
    if (!prev) return res.status(404).json({ error: 'not found' });
    if (prev.example) return res.status(409).json({ error: 'Example pieces are not edited.' });
    const r = ads.removeVariant(prev, req.params.net, req.user, adNow());
    if (r.error) return res.status(r.status).json({ error: r.error });
    const saved = await adSave(req.params.id, r.piece);
    await sweepMedia(((ads.variantsOf(prev)[req.params.net] || {}).media || []).map((m) => m.id));
    res.json(view(saved, req.user));
  } catch (e) { next(e); }
});
// Creative files. The browser asks first with what it measured, so a file that does not fit is not sent at all; then
// the file is streamed to data/media (MEDIA_DIR), measured from its bytes and refused if it does not fit the format.
const factsOf = (b) => ({ kind: String(b.mime || '').startsWith('video/') ? 'video' : 'image', mime: String(b.mime || ''), bytes: Number(b.bytes) || 0, width: Number(b.width) || 0, height: Number(b.height) || 0, duration_s: Number(b.duration_s) || 0 });
app.post('/api/ads/:id/variants/:net/media/check', async (req, res, next) => {
  try {
    const a = await adGet(req.params.id);
    const v = a && ads.variantsOf(a)[req.params.net];
    if (!v) return res.status(404).json({ error: 'not found' });
    res.json(ads.mediaProblems(req.params.net, v.format, factsOf(req.body || {})));
  } catch (e) { next(e); }
});
app.post('/api/ads/:id/variants/:net/media', async (req, res, next) => {
  let up = null;
  try {
    const prev = await adGet(req.params.id);
    const v = prev && ads.variantsOf(prev)[req.params.net];
    if (!v) return res.status(404).json({ error: 'not found' });
    if (prev.example) return res.status(409).json({ error: 'Example pieces are not edited; use one as a starting point.' });
    const limit = ads.mediaMaxBytes(req.params.net, v.format);
    if (!limit) return res.status(409).json({ error: (ads.mediaProblems(req.params.net, v.format, {}).problems[0]) || 'This format takes no file.' });
    const declared = Number(req.get('content-length') || 0);
    if (declared > limit) { res.set('Connection', 'close'); return res.status(413).json({ error: `The file weighs ${Math.round(declared / 1048576)} MB; this format takes up to ${Math.round(limit / 1048576)} MB.` }); }
    up = await media.receive(req, limit);
    const m = media.measure(up.tmp);
    if (m.error) { media.discard(up.tmp); return res.status(422).json({ error: m.error, problems: [m.error] }); }
    let name = 'creative';
    try { name = decodeURIComponent(req.get('x-file-name') || 'creative'); } catch (e) { /* keep the default name */ }
    name = name.replace(/[^\p{L}\p{N} ._()-]+/gu, '_').slice(0, 120) || 'creative';
    const meta = { id: `${up.sha256.slice(0, 16)}.${m.ext}`, name };
    for (const k of ['kind', 'mime', 'bytes', 'width', 'height', 'duration_s', 'fps', 'codec', 'audio', 'animated']) if (m[k] !== undefined) meta[k] = m[k];
    Object.assign(meta, { at: adNow(), by: req.user });
    const fresh = await adGet(req.params.id); // the upload can take minutes; apply it to the piece as it is now
    const r = ads.addMedia(fresh, req.params.net, meta, req.user, adNow());
    if (r.error) { media.discard(up.tmp); return res.status(r.status).json({ error: r.error, problems: r.problems || [] }); }
    media.commit(up.tmp, up.sha256, m.ext);
    up = null;
    const saved = await adSave(req.params.id, r.piece);
    await sweepMedia(r.removed);
    res.status(201).json({ ...view(saved, req.user), cleared: r.cleared, uploaded: meta.id });
  } catch (e) {
    if (up) { try { media.discard(up.tmp); } catch (err) { /* already gone */ } }
    if (e.status) return res.status(e.status).json({ error: e.message });
    next(e);
  }
});
// The preview image the browser made of a file: a small JPG or PNG kept after the original is deleted.
app.post('/api/ads/:id/variants/:net/media/:mid/thumb', async (req, res, next) => {
  let up = null;
  try {
    const prev = await adGet(req.params.id);
    if (!prev) return res.status(404).json({ error: 'not found' });
    up = await media.receive(req, 300 * 1024);
    const m = media.measure(up.tmp);
    if (m.error || !['png', 'jpg'].includes(m.ext) || m.width > 1024 || m.height > 1024) { media.discard(up.tmp); up = null; return res.status(422).json({ error: 'The preview must be a JPG or PNG of 1024 px or less.' }); }
    const thumb = `${up.sha256.slice(0, 16)}.${m.ext}`;
    const r = ads.setThumb(await adGet(req.params.id), req.params.net, req.params.mid, thumb);
    if (r.error) { media.discard(up.tmp); up = null; return res.status(r.status).json({ error: r.error }); }
    media.commit(up.tmp, up.sha256, m.ext);
    up = null;
    const saved = await adSave(req.params.id, r.piece);
    await sweepMedia(r.removed);
    res.json(view(saved, req.user));
  } catch (e) {
    if (up) { try { media.discard(up.tmp); } catch (err) { /* already gone */ } }
    if (e.status) return res.status(e.status).json({ error: e.message });
    next(e);
  }
});
// Loaded in the network by hand: the ad id it got. From then the originals are deleted after keep_days.
app.put('/api/ads/:id/variants/:net/loaded', async (req, res, next) => {
  try {
    const prev = await adGet(req.params.id);
    if (!prev) return res.status(404).json({ error: 'not found' });
    const r = ads.markLoaded(prev, req.params.net, { user: req.user, ad_id: (req.body || {}).ad_id }, adNow());
    if (r.error) return res.status(r.status).json({ error: r.error });
    res.json(view(await adSave(req.params.id, r.piece), req.user));
  } catch (e) { next(e); }
});
app.delete('/api/ads/:id/variants/:net/loaded', async (req, res, next) => {
  try {
    const prev = await adGet(req.params.id);
    if (!prev) return res.status(404).json({ error: 'not found' });
    const r = ads.unmarkLoaded(prev, req.params.net, req.user, adNow());
    if (r.error) return res.status(r.status).json({ error: r.error });
    res.json(view(await adSave(req.params.id, r.piece), req.user));
  } catch (e) { next(e); }
});
// Deletes the originals that are due: the record is saved first, then the file goes, so a failure leaves a spare file
// and never a version pointing to a missing one.
async function pruneMedia() {
  try {
    const pieces = await store.list('ad');
    const ids = ads.mediaToPrune(pieces, adNow());
    if (!ids.length) return;
    for (const p of pieces) { const next = ads.markPruned(p, ids, adNow()); if (next) await adSave(p._k, next); }
    for (const id of ids) media.remove(id);
    console.log(`Ad loader: deleted ${ids.length} original file(s) loaded or archived more than ${ads.keepDays()} days ago`);
  } catch (e) { console.error('Ad loader media cleanup failed:', e.message); }
}
app.delete('/api/ads/:id/variants/:net/media/:mid', async (req, res, next) => {
  try {
    const prev = await adGet(req.params.id);
    if (!prev) return res.status(404).json({ error: 'not found' });
    if (prev.example) return res.status(409).json({ error: 'Example pieces are not edited.' });
    const r = ads.removeMedia(prev, req.params.net, req.params.mid, req.user, adNow());
    if (r.error) return res.status(r.status).json({ error: r.error });
    const saved = await adSave(req.params.id, r.piece);
    await sweepMedia(r.removed);
    res.json({ ...view(saved, req.user), cleared: r.cleared });
  } catch (e) { next(e); }
});
// The person opened the desktop or mobile preview at full size: needed before they can approve that content.
app.put('/api/ads/:id/variants/:net/viewed', async (req, res, next) => {
  try {
    const prev = await adGet(req.params.id);
    if (!prev) return res.status(404).json({ error: 'not found' });
    const r = ads.recordView(prev, req.params.net, req.user, (req.body || {}).device, adNow());
    if (r.error) return res.status(r.status).json({ error: r.error });
    res.json(view(await adSave(req.params.id, r.piece), req.user));
  } catch (e) { next(e); }
});
// approve | withdraw | changes, for one role on one version.
app.put('/api/ads/:id/variants/:net/approval', async (req, res, next) => {
  try {
    const prev = await adGet(req.params.id);
    if (!prev) return res.status(404).json({ error: 'not found' });
    const { role, action, comment } = req.body || {};
    const r = ads.applyApproval(prev, req.params.net, { user: req.user, role, action, comment }, adNow());
    if (r.error) return res.status(r.status).json({ error: r.error });
    res.json(view(await adSave(req.params.id, r.piece), req.user));
  } catch (e) { next(e); }
});
// What to load by hand: texts, creative, final URL, targeting, budget, the steps in the network and the payload.
app.get('/api/ads/:id/variants/:net/manual', async (req, res, next) => {
  try {
    const a = await adGet(req.params.id);
    if (!a) return res.status(404).json({ error: 'not found' });
    const v = ads.variantsOf(a)[req.params.net];
    if (!v) return res.status(404).json({ error: 'not found' });
    res.json({ ...ads.manualPackage(a, req.params.net, v), check: ads.validateVariant(a, req.params.net, v), exported_at: adNow() });
  } catch (e) { next(e); }
});
// Every active version with its checklist and package, for loading by hand while the API access is pending.
app.get('/api/ads/export', async (req, res, next) => {
  try {
    const out = [];
    for (const a of await adList()) {
      if (a.status === 'archived' || a.example) continue;
      for (const [net, v] of Object.entries(ads.variantsOf(a))) {
        const check = ads.validateVariant(a, net, v);
        out.push({ ...ads.manualPackage(a, net, v), ready: check.ok, to_fix: check.checks.filter((c) => !c.ok && c.kind !== 'warn').map((c) => c.fix) });
      }
    }
    res.json({ exported_at: adNow(), mode: 'test', versions: out });
  } catch (e) { next(e); }
});
// Sending: refused in test mode, for examples and for versions without a full checklist and three approvals. Live
// connectors are switched on per network when its access and tokens exist; until then this route explains what is missing.
app.post('/api/ads/:id/variants/:net/send', async (req, res, next) => {
  try {
    const a = await adGet(req.params.id);
    if (!a) return res.status(404).json({ error: 'not found' });
    if (a.example) return res.status(409).json({ error: 'Example pieces are never sent.' });
    const v = ads.variantsOf(a)[req.params.net];
    if (!v) return res.status(404).json({ error: 'not found' });
    const check = ads.validateVariant(a, req.params.net, v);
    if (!check.ok) return res.status(409).json({ error: `Checklist incomplete: ${check.total - check.passed} item(s) to fix.` });
    const live = ads.liveReady(req.params.net);
    if (!live.ready) return res.status(409).json({ error: live.why });
    res.status(501).json({ error: 'Live sending for this network is enabled once its connector is tested with the real account. Load it by hand with the package meanwhile.' });
  } catch (e) { next(e); }
});

app.use((err, req, res, next) => { console.error(err); res.status(500).json({ error: 'internal error' }); });

const PORT = process.env.PORT;
if (!PORT) { console.error('PORT env var not set; the runtime must inject it.'); process.exit(1); }

async function autoSync() {
  for (const k of Object.keys(connectors)) {
    if (!configured(k)) continue;
    if (syncing.has(k)) { console.log('sync', k, 'skipped: already running'); continue; }
    try { const r = await runSync(k); console.log('sync', k, r.metrics, r.events); }
    catch (e) { console.error('sync', k, e.message); }
  }
  // After the connectors: new accounts to Meta (dry unless META_CAPI_TEST_CODE or META_CAPI_LIVE=1).
  if (metaCapi.configured()) {
    try { const r = await runCapi(); console.log(metaCapi.logLine(r)); }
    catch (e) { console.error('capi', e.message); }
  }
  // Then: new accounts with a Google click id to Google Ads (only in test or live mode, see GOOGLE_ADS_CONVERSIONS).
  if (gadsConversions.due()) {
    try { const r = await runGoogleAdsConversions(); console.log(gadsConversions.logLine(r)); }
    catch (e) { console.error('gads conversions', e.message); }
  }
  // Last: which campaign each section read in the last 3 days (lib/campaignMap.js), names and sums only.
  try {
    const map = campaignMap.campaignMap({ metrics: await store.list('metric'), snapshots: await store.list('snapshot') });
    for (const line of campaignMap.logLines(map)) console.log(line);
  } catch (e) { console.warn('campaign map skipped:', e.message); }
}

(async () => {
  await store.init();
  const liveSources = new Set(Object.keys(connectors).filter(configured));
  console.log('connector configuration:', Object.fromEntries(
    Object.keys(connectors).map((key) => [key, configured(key)])
  ));
  // Safe setup diagnostic: names only, never the values of tokens or secrets.
  // This makes a missing service variable actionable in deployment logs.
  for (const key of Object.keys(connectors)) {
    const missing = (REQUIRED[key] || []).filter((name) => !String(process.env[name] || '').trim());
    if (missing.length) console.warn(`connector ${key} missing variables: ${missing.join(', ')}`);
  }
  const n = await seed(liveSources);
  if (n) console.log(`Seed loaded for ${n} source(s)`);
  const server = app.listen(PORT, () => console.log(`Growth dashboard (${store.kind}) listening on ${PORT}${msauth ? ` (Sign in with Microsoft)${msauth.describe()}` : auth.configured() ? '' : ' (locked: DASH_USERS not set)'}`));
  server.requestTimeout = 30 * 60 * 1000; // a 200 MB video over a slow connection takes several minutes
  setTimeout(pruneMedia, 60 * 1000);
  setInterval(pruneMedia, 6 * 3600e3);
  if (process.env.AUTO_SYNC === '0') {
    console.log('Automatic connector sync disabled; use Sync now to refresh data.');
    return;
  }
  void autoSync();
  setInterval(autoSync, Math.max(1, Number(process.env.SYNC_EVERY_HOURS || 6)) * 3600e3);
  // The global launch reads (lib/launchReads.js): PostHog synced 3 minutes after each read time.
  if (configured('posthog')) require('./lib/launchReads').schedule({ run: () => runSync('posthog'), busy: () => syncing.has('posthog') });
  // New accounts to Meta on their own timer too (CAPI_EVERY_MINUTES, default 30), so they arrive within
  // about half an hour instead of in 6-hour batches. One run at a time; capi_sent prevents resends.
  metaCapi.startSchedule({ runJob: () => runCapi() });
  // New accounts with a Google click id to Google Ads on their own timer (GOOGLE_ADS_CONVERSIONS_EVERY_MINUTES,
  // default 60). One run at a time; gads_conv_sent prevents resends.
  gadsConversions.startSchedule({ runJob: () => runGoogleAdsConversions() });
})().catch((e) => { console.error('Boot failed:', e); process.exit(1); });
