'use strict';
/* Where a campaign is serving (2026-12-08), in each campaign's Acquisition tab. One row per country, from the campaign ×
   country rows of the connectors (lib/geo.js, dim campaign_country, dim_value "<campaign key>|<country>"):
   - ads: Google Ads by the location of the people who saw the ad (user_location_view) and Meta by the country Meta
     reports for the impression, both in US dollars; Meta clicks are link clicks. LinkedIn Ads is not split by country.
   - sessions: GA4 sessions whose UTM campaign is the campaign's (LATAM: every other campaign and visits with no UTM),
     by the visitor's country, tests left out.
   - accounts: External PostHog people whose first-touch campaign is the campaign's, by the country of their first
     sign-in ($identify GeoIP); people who never signed in have no country (Unknown).
   A source that has not sent these rows yet says so instead of reading as zero. */
(function (A) {
  const DIM = 'campaign_country';
  const SOURCES = [
    { key: 'google_ads', name: 'Google Ads', metric: 'ad_impressions_campaign_geo' },
    { key: 'meta', name: 'Meta', metric: 'ad_impressions_campaign_geo' },
    { key: 'ga4', name: 'GA4', metric: 'ga_campaign_geo_sessions' },
    { key: 'posthog', name: 'PostHog', metric: 'ph_accounts_campaign_geo' },
  ];
  const AD = { ad_impressions_campaign_geo: 'impressions', ad_clicks_campaign_geo: 'clicks', ad_spend_campaign_geo: 'spend' };
  const TOP = 15;

  // Totals per country for one campaign and dates, and which sources have sent campaign × country rows at all.
  function countries(key, from, to) {
    const rows = new Map(), ready = new Set();
    const at = (country) => {
      if (!rows.has(country)) rows.set(country, { country, impressions: 0, clicks: 0, spend: 0, google: 0, meta: 0, sessions: 0, accounts: 0 });
      return rows.get(country);
    };
    for (const r of A.D.M()) {
      if (r.dim !== DIM) continue;
      const src = SOURCES.find((s) => s.key === r.source && s.metric === r.metric);
      if (src) ready.add(src.key);
      if (r.date < from || r.date > to) continue;
      const [camp, country = 'Unknown'] = String(r.dim_value || '').split('|');
      if (camp !== key) continue;
      const v = Number(r.value) || 0, row = at(country);
      if (AD[r.metric] && (r.source === 'google_ads' || r.source === 'meta')) {
        row[AD[r.metric]] += v;
        if (r.metric === 'ad_impressions_campaign_geo') row[r.source === 'google_ads' ? 'google' : 'meta'] += v;
      } else if (r.source === 'ga4' && r.metric === 'ga_campaign_geo_sessions') row.sessions += v;
      else if (r.source === 'posthog' && r.metric === 'ph_accounts_campaign_geo') row.accounts += v;
    }
    const list = [...rows.values()].filter((r) => r.impressions || r.clicks || r.spend || r.sessions || r.accounts);
    // Most served first: impressions, then sessions, then accounts. Unknown always last.
    list.sort((a, b) => (a.country === 'Unknown') - (b.country === 'Unknown') || b.impressions - a.impressions || b.sessions - a.sessions || b.accounts - a.accounts || a.country.localeCompare(b.country));
    return { list, ready };
  }

  const add = (rows, f) => rows.reduce((n, r) => n + (r[f] || 0), 0);
  function sumRow(name, rows, total = false) {
    const out = { country: name, total };
    for (const f of ['impressions', 'clicks', 'spend', 'google', 'meta', 'sessions', 'accounts']) out[f] = add(rows, f);
    return out;
  }

  A.campaignGeo = (c, from = A.S.from, to = A.S.to) => {
    const U = A.ui, C = A.charts;
    const { list, ready } = countries(c.key, from, to);
    const missing = SOURCES.filter((s) => !ready.has(s.key)).map((s) => s.name);
    if (missing.length === SOURCES.length) {
      return U.card({ title: 'Countries', body: U.empty('Waiting for the next sync', 'The country of each campaign arrives with the next sync of Google Ads, Meta, GA4 and PostHog.', 'earth-americas') });
    }
    const who = c.key === 'latam' ? 'LATAM campaigns (not Rocket, Lovable or Anything.com) and visits with no UTM' : `campaigns starting ${U.esc(c.prefix)}`;
    const pending = missing.length ? ` ${U.esc(missing.join(' and '))} ${missing.length > 1 ? 'have' : 'has'} not sent countries yet, so ${missing.length > 1 ? 'their columns read' : 'its column reads'} 0 until the next sync.` : '';
    const note = `<p class="card-note">Ads: Google Ads counts where the people who saw the ad were; Meta counts the country it reports for each impression. LinkedIn Ads is not split by country, so its ads are not in these columns. Spend in US dollars; Meta clicks are link clicks. Sessions: GA4 sessions of ${who}, by the visitor's country, tests left out. Accounts: External people whose first-touch campaign is ${c.key === 'latam' ? 'LATAM' : U.esc(c.name)}, by the country of their first sign-in; people who never signed in are Unknown.${pending}</p>`;
    if (!list.length) {
      const startNote = to < c.start ? ` The ${U.esc(c.name)} campaign starts on ${U.esc(U.dshort(c.start))}.` : '';
      return U.card({ title: 'Countries', sub: U.win(from, to), body: U.empty(`No ${U.esc(c.name)} countries in these dates`, `No impressions, sessions or accounts of ${who} in these dates.${startNote}`, 'earth-americas') + note });
    }
    const total = sumRow('Total', list, true);
    // Unknown keeps its own row after the countries, so "Other countries" holds only known countries.
    const known = list.filter((r) => r.country !== 'Unknown'), unknown = list.filter((r) => r.country === 'Unknown');
    const top = known.slice(0, TOP), rest = known.slice(TOP);
    const rows = [...top, ...(rest.length ? [sumRow(`Other ${rest.length} countries`, rest)] : []), ...unknown.map((r) => ({ ...r, country: 'Unknown (no location)' })), total];
    const share = (v, t) => (t ? `<small> · ${U.pct(v / t, 0)}</small>` : '');
    const table = U.table([
      { t: 'Country', f: (r) => (r.total ? `<b>${U.esc(r.country)}</b>` : U.esc(r.country)) },
      { t: 'Ad impressions', num: true, f: (r) => `${U.fmt(r.impressions)}${r.total ? '' : share(r.impressions, total.impressions)}` },
      { t: 'Google · Meta', num: true, f: (r) => `${U.fmt(r.google)} · ${U.fmt(r.meta)}` },
      { t: 'Ad clicks', num: true, f: (r) => U.fmt(r.clicks) },
      { t: 'Ad spend', num: true, f: (r) => U.money(r.spend) },
      { t: 'Sessions', num: true, f: (r) => `${U.fmt(r.sessions)}${r.total ? '' : share(r.sessions, total.sessions)}` },
      { t: 'Accounts', num: true, f: (r) => `${U.fmt(r.accounts)}${r.total ? '' : share(r.accounts, total.accounts)}` },
    ], rows);
    // Bars: where the ads were seen, or where the visits came from when the campaign had no ads in these dates.
    const by = total.impressions ? 'impressions' : total.sessions ? 'sessions' : 'accounts';
    const byName = { impressions: 'Ad impressions', sessions: 'Sessions', accounts: 'Accounts' }[by];
    const ranked = list.filter((r) => r[by] > 0 && r.country !== 'Unknown').sort((a, b) => b[by] - a[by]);
    const bars = ranked.slice(0, 8), others = ranked.slice(8).reduce((n, r) => n + r[by], 0);
    const barRows = [...bars.map((r) => ({ name: r.country, value: r[by], color: 'var(--series-a)' })), ...(others ? [{ name: `Other ${ranked.length - 8}`, value: others, color: 'var(--series-a)' }] : [])];
    const served = list.filter((r) => r.impressions > 0 && r.country !== 'Unknown').length;
    const sub = `${U.win(from, to)} · ${total.impressions ? `ads seen in ${U.fmt(served)} ${served === 1 ? 'country' : 'countries'}` : 'no ad impressions in these dates'} · ${U.fmt(total.sessions)} sessions · ${U.fmt(total.accounts)} accounts`;
    return `<div class="grid-2-1">${U.card({ title: 'By country', sub, right: U.srcPill('google_ads', 'user location') + U.srcPill('ga4', 'country'), body: table + note })}`
      + `${U.card({ title: `${byName} by country`, sub: `Top ${Math.min(8, ranked.length)} · Unknown left out`, body: barRows.length ? C.hbars(barRows, add(ranked, by)) : U.empty('No country known yet') })}</div>`;
  };
  A.campaignGeo.countries = countries;
})(window.App);
