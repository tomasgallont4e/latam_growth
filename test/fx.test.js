'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { convertSpendToUsd, rateOn, fixedRates } = require('../lib/fx');

const rows = [
  { metric: 'ad_spend', date: '2026-11-13', dim: 'campaign', dim_value: 'Gmail', value: 185 },
  { metric: 'ad_spend', date: '2026-11-15', dim: 'campaign', dim_value: 'Gmail', value: 10 },
  { metric: 'ad_spend_geo', date: '2026-11-13', dim: 'country', dim_value: 'Colombia', value: 185 },
  { metric: 'ad_clicks', date: '2026-11-13', dim: 'campaign', dim_value: 'Gmail', value: 275 },
];
const ecb = { rates: { '2026-11-12': { USD: 0.71 }, '2026-11-13': { USD: 0.72 }, '2026-11-14': { USD: 0.73 } } };

test('CAD spend is stored in USD at the rate of each day; clicks are untouched', async () => {
  let asked = '';
  const http = async (url) => { asked = url; return ecb; };
  const out = await convertSpendToUsd({ metrics: rows, currency: 'cad', from: '2026-11-10', to: '2026-11-17', http, env: {} });
  assert.match(asked, /^https:\/\/api\.frankfurter\.dev\/v1\/2026-11-03\.\.2026-11-17\?from=CAD&to=USD$/);
  assert.equal(out.metrics[0].value, 133.2); // 185 x 0.72
  assert.equal(out.metrics[1].value, 7.3); // Sunday 15-nov uses Friday 14-nov
  assert.equal(out.metrics[2].value, 133.2); // country rows too
  assert.equal(out.metrics[3].value, 275);
  assert.equal(out.snapshot.key, 'spend_currency');
  assert.equal(out.snapshot.rows[0].currency, 'CAD');
  assert.equal(out.snapshot.rows[0].method, 'ecb_daily');
  assert.equal(rows[0].value, 185, 'input rows are not mutated');
});

test('USD accounts pass through without calling the rate API', async () => {
  const http = async () => { throw new Error('should not be called'); };
  const out = await convertSpendToUsd({ metrics: rows, currency: 'USD', from: '2026-11-10', to: '2026-11-17', http, env: {} });
  assert.equal(out.metrics, rows);
  assert.equal(out.snapshot.rows[0].method, 'none');
});

test('When the rate API fails, FX_RATES_USD is used; without it the sync fails instead of mislabelling', async () => {
  let calls = 0;
  const http = async () => { calls++; throw new Error('503 down'); };
  const env = { FX_RETRY_MS: '0' };
  const out = await convertSpendToUsd({ metrics: rows, currency: 'CAD', from: '2026-11-10', to: '2026-11-17', http, env: { ...env, FX_RATES_USD: 'CAD:0.7, EUR:1.1' }, cache: new Map() });
  assert.equal(out.metrics[0].value, 129.5);
  assert.equal(out.snapshot.rows[0].method, 'fixed_env');
  assert.equal(calls, 3, 'tried 3 times before the fallback');
  await assert.rejects(
    convertSpendToUsd({ metrics: rows, currency: 'CAD', from: '2026-11-10', to: '2026-11-17', http, env, cache: new Map() }),
    /no CAD to USD rate \(503 down\)/,
  );
  await assert.rejects(
    convertSpendToUsd({ metrics: rows, currency: '', from: '2026-11-10', to: '2026-11-17', http, env: {} }),
    /currency unknown/,
  );
});

test('A 520 from the rate API is tried again; when every try fails, the last rates read are used', async () => {
  // 2026-12-13: one 520 after 16 s stopped the Google Ads sync on the Global launch day.
  const cache = new Map(), env = { FX_RETRY_MS: '0' };
  let calls = 0;
  const flaky = async () => { calls++; if (calls === 1) throw new Error('520 <!DOCTYPE html>'); return ecb; };
  const first = await convertSpendToUsd({ metrics: rows, currency: 'CAD', from: '2026-11-10', to: '2026-11-17', http: flaky, env, cache });
  assert.equal(calls, 2);
  assert.equal(first.metrics[0].value, 133.2);
  assert.equal(first.snapshot.rows[0].method, 'ecb_daily');
  const down = async () => { throw new Error('520 <!DOCTYPE html>'); };
  const later = [{ metric: 'ad_spend', date: '2026-11-20', dim: 'campaign', dim_value: 'Gmail', value: 100 }];
  const out = await convertSpendToUsd({ metrics: later, currency: 'CAD', from: '2026-11-13', to: '2026-11-20', http: down, env: { ...env, FX_RATES_USD: 'CAD:0.5' }, cache });
  assert.equal(out.metrics[0].value, 73, 'the last ECB rate (0.73) wins over the fixed fallback');
  assert.equal(out.snapshot.rows[0].method, 'ecb_last_known');
  assert.match(out.snapshot.note, /last ECB daily rates read/);
});

test('rateOn and fixedRates helpers', () => {
  const s = [['2026-11-12', 0.71], ['2026-11-13', 0.72]];
  assert.equal(rateOn(s, '2026-11-01'), 0.71);
  assert.equal(rateOn(s, '2026-11-13'), 0.72);
  assert.equal(rateOn(s, '2026-11-30'), 0.72);
  assert.deepEqual(fixedRates({ FX_RATES_USD: 'cad:0.7,bad,COP:x' }), { CAD: 0.7 });
});

test('Google Ads and Meta connectors convert spend before returning it', () => {
  const src = fs.readFileSync(path.join(__dirname, '..', 'lib', 'connectors.js'), 'utf8');
  assert.match(src, /customer\.currency_code/);
  assert.match(src, /fields=currency/);
  // Google Ads, Meta, the Meta ad accounts read only for their Rocket campaigns (metaRocketAccounts, 2026-12-05) and
  // Reddit Ads (redditAds, 2026-12-08).
  assert.equal((src.match(/fx\.convertSpendToUsd\(/g) || []).length, 4);
  assert.match(src, /source: 'google_ads', from, to, metrics: usd\.metrics/);
  assert.match(src, /source: 'meta', from, to, metrics: usd\.metrics/);
});
