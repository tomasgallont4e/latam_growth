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
const { separateRocket } = require('./lib/latamScope');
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
function runSync(k) {
  syncing.add(k);
  const job = syncQueue.then(async () => ingest(await connectors[k](), 'connector'));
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

app.post('/api/sync/:source', async (req, res) => {
  const k = req.params.source;
  if (!connectors[k]) return res.status(404).json({ error: 'No automatic connector for this source' });
  if (!configured(k)) return res.status(409).json({ error: 'Service variables for this source are not set yet' });
  if (syncing.has(k)) return res.status(409).json({ error: 'sync en curso' });
  try { res.json(await runSync(k)); }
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

// Ad loader (task 124): pieces, checklist and API payloads. Test mode unless AD_LOADER_LIVE=1.
const view = (a) => { const { _at, ...p } = a; return { ...p, id: a._k, updated: _at, check: ads.validate(p) }; };
async function adList() {
  if (!(await store.count('adseed'))) {
    for (const [i, ex] of ads.EXAMPLES.entries()) await store.upsert('ad', `ex-${i + 1}`, { ...ex, status: 'draft', created_by: 'example', created_at: new Date().toISOString() });
    await store.upsert('adseed', 'done', { at: new Date().toISOString() });
  }
  return (await store.list('ad')).map(view);
}
async function adGet(id) { return (await store.list('ad')).find((a) => a._k === id); }

app.get('/api/ads', async (req, res, next) => {
  try {
    res.json({
      pieces: await adList(), personas: ads.PERSONAS, limits: ads.LIMITS, budget_cap: Number(process.env.AD_BUDGET_CAP_USD || 50),
      live: Object.fromEntries(ads.PLATFORMS.map((p) => [p, ads.liveReady(p)])), mode: process.env.AD_LOADER_LIVE === '1' ? 'live' : 'test',
    });
  } catch (e) { next(e); }
});
app.post('/api/ads', async (req, res, next) => {
  try {
    const p = ads.clean(req.body || {});
    if (!p.name) return res.status(400).json({ error: 'The piece needs a name' });
    const id = `ad-${Date.now().toString(36)}`;
    const now = new Date().toISOString();
    // A new piece starts without approvals: whoever loads it does not approve it.
    const signoffs = Object.fromEntries(ads.SIGNOFFS.map((s) => [s, false]));
    await store.upsert('ad', id, { ...p, signoffs, signed_by: {}, example: false, status: 'draft', created_by: req.user, created_at: now, log: [{ at: now, user: req.user, action: 'loaded' }] });
    res.status(201).json(view({ ...(await adGet(id)) }));
  } catch (e) { next(e); }
});
app.put('/api/ads/:id', async (req, res, next) => {
  try {
    const prev = await adGet(req.params.id);
    if (!prev) return res.status(404).json({ error: 'not found' });
    const { _k, _at, ...rest } = prev;
    const { signoffs: asked, ...p } = ads.clean(req.body || {});
    const now = new Date().toISOString();
    const log = [...(rest.log || [])];
    const norm = (v) => (v == null ? '' : String(v));
    const changed = ads.CONTENT.filter((k) => k in p && norm(p[k]) !== norm(rest[k]));
    let signoffs = { ...(rest.signoffs || {}) }, signed_by = { ...(rest.signed_by || {}) };
    if (changed.length) {
      // Anything that changes what goes out clears the approvals, so they always refer to the final version.
      if (ads.SIGNOFFS.some((s) => signoffs[s])) log.push({ at: now, user: req.user, action: `edited ${changed.join(', ')}; approvals cleared` });
      else log.push({ at: now, user: req.user, action: `edited ${changed.join(', ')}` });
      signoffs = Object.fromEntries(ads.SIGNOFFS.map((s) => [s, false])); signed_by = {};
    } else if (asked) {
      for (const s of ads.SIGNOFFS) {
        if (asked[s] && !signoffs[s]) {
          if (req.user === rest.created_by) return res.status(403).json({ error: 'Whoever loads a piece does not approve it. Ask another person.' });
          if (Object.values(signed_by).includes(req.user)) return res.status(403).json({ error: 'You already gave one approval on this piece; each approval comes from a different person.' });
          signoffs[s] = true; signed_by[s] = req.user; log.push({ at: now, user: req.user, action: `approved as ${ads.SIGNOFF_NAMES[s]}` });
        } else if (!asked[s] && signoffs[s]) {
          signoffs[s] = false; delete signed_by[s]; log.push({ at: now, user: req.user, action: `withdrew the ${ads.SIGNOFF_NAMES[s]} approval` });
        }
      }
    }
    const status = ['draft', 'archived'].includes(req.body.status) ? req.body.status : rest.status;
    if (status !== rest.status) log.push({ at: now, user: req.user, action: status === 'archived' ? 'archived' : 'restored' });
    if (!changed.length && p.notes !== undefined && norm(p.notes) !== norm(rest.notes)) log.push({ at: now, user: req.user, action: 'edited notes' });
    await store.upsert('ad', req.params.id, { ...rest, ...p, signoffs, signed_by, status, example: !!rest.example, updated_by: req.user, log: log.slice(-100) });
    res.json(view(await adGet(req.params.id)));
  } catch (e) { next(e); }
});
// Every active piece with its checklist and payload, for loading by hand while the API access is pending.
app.get('/api/ads/export', async (req, res, next) => {
  try {
    const out = (await adList()).filter((v) => v.status !== 'archived' && !v.example)
      .map((v) => ({ name: v.name, persona: v.persona, platform: v.platform, ready: v.check.ok, to_fix: v.check.checks.filter((c) => !c.ok).map((c) => c.fix), final_url: ads.finalUrl(v), payload: ads.payloads(v) }));
    res.json({ exported_at: new Date().toISOString(), mode: 'test', pieces: out });
  } catch (e) { next(e); }
});
app.get('/api/ads/:id/payload', async (req, res, next) => {
  try {
    const a = await adGet(req.params.id);
    if (!a) return res.status(404).json({ error: 'not found' });
    const v = view(a);
    res.json({ id: v.id, name: v.name, platform: v.platform, final_url: ads.finalUrl(v), check: v.check, live: ads.liveReady(v.platform), payload: ads.payloads(v) });
  } catch (e) { next(e); }
});
// Sending: refused in test mode, refused for examples and for pieces that fail the checklist. Live connectors are
// switched on when the platform access and tokens exist; until then this route only explains what is missing.
app.post('/api/ads/:id/send', async (req, res, next) => {
  try {
    const a = await adGet(req.params.id);
    if (!a) return res.status(404).json({ error: 'not found' });
    const v = view(a);
    if (v.example) return res.status(409).json({ error: 'Example pieces are never sent.' });
    if (!v.check.ok) return res.status(409).json({ error: `Checklist incomplete: ${v.check.total - v.check.passed} item(s) to fix.` });
    const live = ads.liveReady(v.platform);
    if (!live.ready) return res.status(409).json({ error: live.why });
    res.status(501).json({ error: 'Live sending for this platform is enabled once the connector is tested with the real account. Load it by hand with the payload meanwhile.' });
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
    try { const r = await runCapi(); console.log('capi', r.mode, 'eligible', r.eligible, 'sent', r.sent, 'received', r.events_received || 0, JSON.stringify(r.skipped)); }
    catch (e) { console.error('capi', e.message); }
  }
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
  app.listen(PORT, () => console.log(`Growth dashboard (${store.kind}) listening on ${PORT}${msauth ? ` (Sign in with Microsoft)${msauth.describe()}` : auth.configured() ? '' : ' (locked: DASH_USERS not set)'}`));
  if (process.env.AUTO_SYNC === '0') {
    console.log('Automatic connector sync disabled; use Sync now to refresh data.');
    return;
  }
  void autoSync();
  setInterval(autoSync, Math.max(1, Number(process.env.SYNC_EVERY_HOURS || 6)) * 3600e3);
})().catch((e) => { console.error('Boot failed:', e); process.exit(1); });
