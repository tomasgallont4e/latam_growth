'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const W = require('../lib/warnings');
const H = require('../lib/hourly');

const NOW = Date.UTC(2026, 11, 17, 1, 30); // Dec 16, 8:30 pm Bogota
const arr = (pairs) => { const a = Array(24).fill(0); for (const [h, v] of pairs) a[h] = v; return a; };
const find = (r, kind) => r.items.filter((i) => i.kind === kind);

test('warnings: cleanError hides tokens and cuts the text', () => {
  const e = W.cleanError('GET https://x/y?access_token=EAAB123&fields=a failed; Authorization: Bearer abc.def-ghi; api_key=zzz');
  assert.ok(!/EAAB123|abc\.def|zzz/.test(e));
  assert.match(e, /access_token=\*\*\*/);
  assert.equal(W.cleanError('x'.repeat(500)).length, 200);
  assert.equal(W.cleanError(undefined), 'Load failed.');
});

test('warnings: failed loads and late data', () => {
  const r = W.build({ nowMs: NOW,
    fails: [{ source: 'clarity', at: '2026-12-16T20:00:00Z', error: 'HTTP 429' }],
    sources: [
      { key: 'ga4', auto: true, last_sync: '2026-12-16T22:00:00Z' },
      { key: 'meta', auto: true, last_sync: '2026-12-15T22:00:00Z' },
      { key: 'clarity', auto: true, last_sync: '2026-12-16T00:00:00Z' },
      { key: 'gtm', auto: true, last_sync: '2026-11-01T00:00:00Z' },
      { key: 'linkedin', auto: false, last_sync: '2026-11-01T00:00:00Z' },
      { key: 'reddit_ads', auto: true },
    ],
    synclog: [{ source: 'meta', at: '2026-12-16T21:00:00Z' }] });
  const failed = find(r, 'failed_load');
  assert.equal(failed.length, 1);
  assert.equal(failed[0].level, 'error');
  assert.match(failed[0].text, /HTTP 429/);
  const late = find(r, 'late_data').map((i) => i.source).sort();
  assert.deepEqual(late, ['reddit_ads'], 'meta loaded 4.5 h ago (synclog), clarity has 30 h, gtm is loaded by hand');
  assert.equal(r.items[0].level, 'error', 'problems first');
  assert.equal(r.counts.error, 1);
});

test('warnings: site with no visits, campaign losing its visits, spend stopped', () => {
  const at = new Date(NOW).toISOString();
  const gaOf = (rows) => ({ source: 'ga4', key: H.KEY, pulled_at: at, rows: [{ available: true, time_zone: 'America/Bogota' }, ...rows] });
  // The pull is at 20:30 Bogota, so the last whole hour read is 19:00. GA4's last visit at 13:00: six hours, reported.
  const quiet6 = W.build({ nowMs: NOW, snapshots: [gaOf([{ date: '2026-12-16', campaign: '(not set)', sessions: arr([[9, 5], [13, 2]]) }])] });
  const q = quiet6.items.find((i) => i.id === 'site_quiet');
  assert.ok(q, 'no visit 14:00-19:00 after visits earlier');
  assert.equal(q.level, 'error');
  assert.match(q.title, /6 hours/);
  const lag3 = W.build({ nowMs: NOW, snapshots: [gaOf([{ date: '2026-12-16', campaign: '(not set)', sessions: arr([[9, 5], [16, 2]]) }])] });
  assert.equal(lag3.items.find((i) => i.id === 'site_quiet'), undefined, 'three hours is GA4\'s usual delay');
  // The rest of the site still has visits up to 19:00; the Lovable campaign has none since 16:00.
  const ga = gaOf([{ date: '2026-12-16', campaign: 'from-lovable-search-en', sessions: arr([[9, 5], [10, 4], [11, 0], [12, 0], [13, 0], [14, 0], [15, 6]]) },
    { date: '2026-12-16', campaign: '(not set)', sessions: arr([[9, 2], [12, 1], [19, 3]]) }]);
  const ads = { source: 'google_ads', key: H.KEY, pulled_at: at, rows: [{ available: true, time_zone: 'America/Bogota' },
    { date: '2026-12-16', campaign: 'from-lovable-search-en', spend: arr([[9, 1], [10, 1], [11, 1], [12, 1], [13, 1], [14, 1], [15, 1], [16, 1], [17, 1], [18, 1], [19, 1]]),
      clicks: arr([[9, 2], [10, 2], [11, 2], [12, 2], [13, 2], [14, 2], [15, 2], [16, 3], [17, 3], [18, 3], [19, 3]]), impressions: arr([]) }] };
  const r = W.build({ nowMs: NOW, snapshots: [ga, ads] });
  assert.equal(r.items.find((i) => i.id === 'site_quiet'), undefined);
  const lost = r.items.filter((i) => i.id.startsWith('lost|'));
  assert.equal(lost.length, 1, 'only the run still open at the last hour read');
  assert.match(lost[0].title, /4 hours/);
  assert.equal(lost[0].program, 'lovable');
  const ga2 = { ...ga, rows: [ga.rows[0], { ...ga.rows[1], sessions: arr([[9, 5], [19, 1]]) }, ga.rows[2]] };
  const stopAds = { ...ads, pulled_at: new Date(NOW + 8 * 3600e3).toISOString() };
  const r2 = W.build({ nowMs: NOW + 8 * 3600e3, snapshots: [ga2, { ...stopAds, rows: [ads.rows[0], { ...ads.rows[1], spend: arr([[9, 1], [10, 1]]) }] }] });
  assert.equal(find(r2, 'spend_stopped').length, 1);
});

test('warnings: spend without sign-ups over the last whole days', () => {
  const metrics = [
    { source: 'reddit_ads', metric: 'ad_spend', dim: 'campaign', dim_value: 'launch_reddit_glb_202612', date: '2026-12-14', value: 100 },
    { source: 'reddit_ads', metric: 'ad_spend', dim: 'campaign', dim_value: 'launch_reddit_glb_202612', date: '2026-12-16', value: 500 },
    { source: 'reddit_ads', metric: 'ad_clicks', dim: 'campaign', dim_value: 'launch_reddit_glb_202612', date: '2026-12-14', value: 1200 },
    { source: 'meta', metric: 'ad_spend', dim: 'campaign', dim_value: 'launch_meta_mx_202612', date: '2026-12-15', value: 300 },
    { source: 'posthog', metric: 'ph_accounts_utm', dim_value: 'meta|paid_social|launch_meta_mx_202612|feed_01', date: '2026-12-15', value: 4 },
    { source: 'meta_rocket', metric: 'ad_spend', dim: 'campaign', dim_value: 'from-rocket-meta-lead', date: '2026-12-15', value: 20 },
    { source: 'linkedin_ads', metric: 'ad_spend', dim: 'campaign', dim_value: 'li-old', date: '2026-12-01', value: 900 },
  ];
  const r = W.build({ nowMs: NOW, metrics });
  const w = find(r, 'spend_no_signups');
  assert.deepEqual(w.map((i) => i.campaign), ['launch_reddit_glb_202612'], 'today not counted, under US$30 left out, old days left out');
  assert.match(w[0].title, /US\$100 spent/);
  assert.match(w[0].text, /2026-12-13 to 2026-12-15/);
  assert.match(w[0].text, /1,200 clicks/);
});

test('warnings: running plan line almost spent', () => {
  const metrics = [{ source: 'meta', metric: 'ad_spend', dim: 'campaign', dim_value: 'launch_meta_mx_202612', date: '2026-12-12', value: 95 }];
  const plans = [
    { id: 'p1', platform: 'meta', section: 'all', campaign: '', from: '2026-12-10', to: '2026-12-20', amount_usd: 100 },
    { id: 'p2', platform: 'meta', section: 'all', campaign: '', from: '2026-12-01', to: '2026-12-05', amount_usd: 10 },
    { id: 'p3', platform: 'meta', section: 'all', campaign: '', from: '2026-12-10', to: '2026-12-20', amount_usd: 1000 },
  ];
  const r = W.build({ nowMs: NOW, metrics, plans });
  const b = find(r, 'budget');
  assert.deepEqual(b.map((i) => i.id), ['plan|p1'], 'the ended line and the line at 9.5% are not reported');
  assert.equal(b[0].level, 'warning');
  assert.match(b[0].title, /95% used/);
  assert.match(b[0].text, /4 days before the line ends/);
});
