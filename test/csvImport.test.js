'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

function csvView() {
  const App = { views: {} };
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, '../public/js/views/csv.js'), 'utf8'), { window: { App } }, { filename: 'csv.js' });
  return App.views.csv;
}
const byKey = (metrics) => Object.fromEntries(metrics.map((m) => [`${m.date}|${m.dim_value}|${m.metric}`, m.value]));

test('the Campaign Manager export loads as LinkedIn Ads impressions, landing page clicks and spend by day and campaign', () => {
  const text = [
    'Campaign Performance Report (in UTC)',
    'Report Start: 11/20/2026, 12:00 AM',
    'Account Name\tThink4Ever\'s Ad Account',
    'Start Date (in UTC)\tCampaign Name\tTotal Spent\tImpressions\tClicks\tLanding Page Clicks',
    '11/20/2026\tBoost infografia\t$41.20\t48,113\t402\t356',
    '11/20/2026\tBoost infografia\t$1.00\t1,000\t10\t9',
    '11/24/2026\tBoost cruzar dedos\t12.5\t9,876\t130\t126',
  ].join('\n');
  const r = csvView().toMetrics(text);
  assert.equal(r.kind, 'linkedin_ads');
  assert.equal(r.clicksFrom, 'landing page clicks');
  const m = byKey(r.metrics);
  assert.equal(m['2026-11-20|Boost infografia|ad_impressions'], 49113, 'two rows of the same day and campaign add up, 48,113 read as a thousand separator');
  assert.equal(m['2026-11-20|Boost infografia|ad_clicks'], 365, 'landing page clicks, not all clicks');
  assert.equal(m['2026-11-20|Boost infografia|ad_spend'], 42.2);
  assert.equal(m['2026-11-24|Boost cruzar dedos|ad_impressions'], 9876);
  assert.ok(r.metrics.every((x) => x.dim === 'campaign'));
});

test('the real Ad Set Performance Report header reads Clicks to Landing Page as the landing clicks', () => {
  const text = [
    'Ad Set Performance Report (in UTC)',
    '"Report Start: October 1, 2026, 12:00 AM"',
    '',
    'Start Date (in UTC)\tAccount Name\tCurrency\tCampaign ID\tCampaign Name\tTotal Spent\tImpressions\tClicks\tClick Through Rate\tClicks to Landing Page\tClicks to LinkedIn Page',
    '11/23/2026\tThink4Ever\'s Ad Account\tUSD\t1257855604\t"Boost_Post_Website Visits_Nov 20, 2026"\t19.44\t48638\t327\t0.672%\t327\t0',
    '11/23/2026\tThink4Ever\'s Ad Account\tUSD\t1257962594\t"Boost_Post_Website Visits_Nov 20, 2026"\t19.57\t50131\t337\t0.672%\t300\t0',
  ].join('\n');
  const r = csvView().toMetrics(text);
  assert.equal(r.clicksFrom, 'landing page clicks');
  const m = byKey(r.metrics);
  assert.equal(m['2026-11-23|Boost_Post_Website Visits_Nov 20, 2026|ad_impressions'], 98769, 'two campaigns with the same name add up');
  assert.equal(m['2026-11-23|Boost_Post_Website Visits_Nov 20, 2026|ad_clicks'], 627);
  assert.equal(m['2026-11-23|Boost_Post_Website Visits_Nov 20, 2026|ad_spend'], 39.01);
});

test('the Ad Performance Report keeps each row whole when the quoted ad text has line breaks', () => {
  const text = [
    'Ad Performance Report (in UTC)',
    '',
    'Start Date (in UTC)\tCampaign Name\tAd Introduction Text\tClick URL\tTotal Spent\tImpressions\tClicks\tClicks to Landing Page',
    '11/24/2026\t"Boost_Post_Website Visits_Nov 20, 2026"\t"Según un estudio, la confianza en la IA.',
    '',
    'Crea tu cuenta ➡️  https://lnkd.in/eSS7MY3K"\thttps://lnkd.in/eSS7MY3K\t13.06\t28666\t220\t220',
  ].join('\n');
  const r = csvView().toMetrics(text);
  assert.equal(r.bad, 0, 'the second and third lines of the ad text are not rows of their own');
  const m = byKey(r.metrics);
  assert.equal(m['2026-11-24|Boost_Post_Website Visits_Nov 20, 2026|ad_impressions'], 28666, 'never 0 from a broken row');
  assert.equal(m['2026-11-24|Boost_Post_Website Visits_Nov 20, 2026|ad_clicks'], 220);
});

test('a Spanish export with day-first dates and comma decimals loads too, and the simple format is unchanged', () => {
  const text = [
    'Informe de rendimiento de campañas',
    'Fecha de inicio;Nombre de la campaña;Importe gastado;Impresiones;Clics',
    '24/11/2026;Boost;12,50;1.234;20',
    '05/11/2026;Boost;3,00;100;2',
  ].join('\n');
  const r = csvView().toMetrics(text);
  const m = byKey(r.metrics);
  assert.equal(m['2026-11-24|Boost|ad_impressions'], 1234);
  assert.equal(m['2026-11-24|Boost|ad_spend'], 12.5);
  assert.equal(m['2026-11-05|Boost|ad_clicks'], 2, 'day-first because 24 cannot be a month; without landing page clicks, all clicks');
  const plain = csvView().toMetrics('date,metric,value,dim,dim_value\n2026-10-20,ad_spend,35.5,campaign,LATAM launch');
  assert.equal(plain.kind, undefined);
  assert.deepEqual(JSON.parse(JSON.stringify(plain.metrics)), [{ date: '2026-10-20', metric: 'ad_spend', value: 35.5, dim: 'campaign', dim_value: 'LATAM launch' }]);
});
