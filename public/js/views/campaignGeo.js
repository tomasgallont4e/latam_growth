'use strict';
/* Where a campaign is serving (2026-12-08), in each campaign's Acquisition tab. One row per country, from the campaign ×
   country rows of the connectors (lib/geo.js, dim campaign_country, dim_value "<campaign key>|<country>"):
   - ads: Google Ads by the location of the people who saw the ad (user_location_view), Meta by the country Meta reports
     for the impression and LinkedIn Ads by the country of the member (MEMBER_COUNTRY_V2, approximate), in US dollars;
     Meta clicks are link clicks and LinkedIn clicks are landing page clicks.
   - sessions: GA4 sessions whose UTM campaign is the campaign's (LATAM: every other campaign and visits with no UTM),
     by the visitor's country, tests left out.
   - accounts: External PostHog people whose first-touch campaign is the campaign's, by the country of their first
     sign-in ($identify GeoIP); people who never signed in have no country (Unknown).
   A layer picks the measure (impressions, clicks, spend, sessions, accounts): the world map, the ranked bars and the
   table order follow it, and the choice is kept in the browser. The map shapes are Natural Earth 1:110m (world-atlas on
   jsDelivr), read once per page; if they cannot load, the bars and the table still show every country.
   A source that has not sent these rows yet says so instead of reading as zero. */
(function (A) {
  const DIM = 'campaign_country';
  const AD_SOURCES = ['google_ads', 'meta', 'linkedin_ads'];
  const SOURCES = [
    { key: 'google_ads', name: 'Google Ads', metric: 'ad_impressions_campaign_geo' },
    { key: 'meta', name: 'Meta', metric: 'ad_impressions_campaign_geo' },
    { key: 'linkedin_ads', name: 'LinkedIn Ads', metric: 'ad_impressions_campaign_geo' },
    { key: 'ga4', name: 'GA4', metric: 'ga_campaign_geo_sessions' },
    { key: 'posthog', name: 'PostHog', metric: 'ph_accounts_campaign_geo' },
  ];
  const AD = { ad_impressions_campaign_geo: 'impressions', ad_clicks_campaign_geo: 'clicks', ad_spend_campaign_geo: 'spend' };
  const SHORT = { google_ads: 'Google', meta: 'Meta', linkedin_ads: 'LinkedIn' };
  const LAYERS = [
    { key: 'impressions', name: 'Ad impressions', short: 'Impressions', ad: true, what: 'where the people who saw the ads were', srcs: ['google_ads', 'meta', 'linkedin_ads'] },
    { key: 'clicks', name: 'Ad clicks', short: 'Clicks', ad: true, what: 'where the people who clicked to the landing were', srcs: ['google_ads', 'meta', 'linkedin_ads'] },
    { key: 'spend', name: 'Ad spend', short: 'Spend', ad: true, money: true, what: 'where the ad money went, in US dollars', srcs: ['google_ads', 'meta', 'linkedin_ads'] },
    { key: 'sessions', name: 'Sessions', short: 'Sessions', what: 'where the landing visits came from', srcs: ['ga4'] },
    { key: 'accounts', name: 'Accounts', short: 'Accounts', what: 'where the accounts signed up', srcs: ['posthog'] },
  ];
  const STORE = 't4e-growth-geo-layer';
  const TOP = 15, BARS = 8;
  const UNKNOWN = 'Unknown';
  const layerOf = () => LAYERS.find((l) => l.key === A.store(STORE)) || LAYERS[0];
  const fmtOf = (layer, v) => (layer.money ? A.ui.money(v) : A.ui.fmt(v));

  // Totals per country for one campaign and dates, and which sources have sent campaign × country rows at all.
  // by: the ad measures of each platform, for the split column and the map tooltip.
  function countries(key, from, to) {
    const rows = new Map(), ready = new Set();
    const at = (country) => {
      if (!rows.has(country)) {
        const by = {};
        for (const s of AD_SOURCES) by[s] = { impressions: 0, clicks: 0, spend: 0 };
        rows.set(country, { country, impressions: 0, clicks: 0, spend: 0, google: 0, meta: 0, linkedin: 0, sessions: 0, accounts: 0, by });
      }
      return rows.get(country);
    };
    for (const r of A.D.M()) {
      if (r.dim !== DIM) continue;
      const src = SOURCES.find((s) => s.key === r.source && s.metric === r.metric);
      if (src) ready.add(src.key);
      if (r.date < from || r.date > to) continue;
      const [camp, country = UNKNOWN] = String(r.dim_value || '').split('|');
      if (camp !== key) continue;
      const v = Number(r.value) || 0, row = at(country);
      if (AD[r.metric] && AD_SOURCES.includes(r.source)) {
        row[AD[r.metric]] += v;
        row.by[r.source][AD[r.metric]] += v;
        if (r.metric === 'ad_impressions_campaign_geo') row[{ google_ads: 'google', meta: 'meta', linkedin_ads: 'linkedin' }[r.source]] += v;
      } else if (r.source === 'ga4' && r.metric === 'ga_campaign_geo_sessions') row.sessions += v;
      else if (r.source === 'posthog' && r.metric === 'ph_accounts_campaign_geo') row.accounts += v;
    }
    const list = [...rows.values()].filter((r) => r.impressions || r.clicks || r.spend || r.sessions || r.accounts);
    // Most served first: impressions, then sessions, then accounts. Unknown always last.
    list.sort((a, b) => (a.country === UNKNOWN) - (b.country === UNKNOWN) || b.impressions - a.impressions || b.sessions - a.sessions || b.accounts - a.accounts || a.country.localeCompare(b.country));
    return { list, ready };
  }

  const add = (rows, f) => rows.reduce((n, r) => n + (r[f] || 0), 0);
  function sumRow(name, rows, total = false) {
    const out = { country: name, total, by: {} };
    for (const f of ['impressions', 'clicks', 'spend', 'google', 'meta', 'linkedin', 'sessions', 'accounts']) out[f] = add(rows, f);
    for (const s of AD_SOURCES) out.by[s] = { impressions: 0, clicks: 0, spend: 0 };
    for (const r of rows) for (const s of AD_SOURCES) for (const f of ['impressions', 'clicks', 'spend']) out.by[s][f] += (r.by && r.by[s] ? r.by[s][f] : 0);
    return out;
  }

  // The wrapper keeps the campaign and dates, so a layer click redraws this block only (bind, below).
  const wrap = (c, from, to, layer, body) => `<div class="geo" data-geo="${A.ui.esc(c.key)}" data-from="${A.ui.esc(from)}" data-to="${A.ui.esc(to)}" data-layer="${layer.key}">${body}</div>`;

  A.campaignGeo = (c, from = A.S.from, to = A.S.to) => {
    const U = A.ui, C = A.charts;
    const layer = layerOf();
    const { list, ready } = countries(c.key, from, to);
    const missing = SOURCES.filter((s) => !ready.has(s.key)).map((s) => s.name);
    if (missing.length === SOURCES.length) {
      return wrap(c, from, to, layer, U.card({ title: 'Countries', body: U.empty('Waiting for the next sync', 'The country of each campaign arrives with the next sync of Google Ads, Meta, LinkedIn Ads, GA4 and PostHog.', 'earth-americas') }));
    }
    const who = c.key === 'latam' ? 'LATAM campaigns (not Rocket, Lovable, Anything.com or Global launch) and visits with no UTM' : `campaigns starting ${U.esc(c.utmLabel || c.prefix)}`;
    const pending = missing.length ? ` ${U.esc(missing.join(', '))} ${missing.length > 1 ? 'have' : 'has'} not sent countries yet, so ${missing.length > 1 ? 'their numbers read' : 'its numbers read'} 0 until the next sync.` : '';
    const note = `<p class="card-note">Ads: Google Ads counts where the people who saw the ad were; Meta counts the country it reports for each impression; LinkedIn Ads counts the country of the member, approximate, leaves out very small counts and sends it a day or two late, so its last days read lower than its campaign totals. Spend in US dollars; Meta clicks are link clicks and LinkedIn clicks are landing page clicks. Sessions: GA4 sessions of ${who}, by the visitor's country, tests left out. Accounts: External people whose first-touch campaign is ${c.key === 'latam' ? 'LATAM' : U.esc(c.name)}, by the country of their first sign-in; people who never signed in are Unknown.${pending}</p>`;
    if (!list.length) {
      const startNote = to < c.start ? ` The ${U.esc(c.name)} campaign starts on ${U.esc(U.dshort(c.start))}.` : '';
      return wrap(c, from, to, layer, U.card({ title: 'Countries', sub: U.win(from, to), body: U.empty(`No ${U.esc(c.name)} countries in these dates`, `No impressions, sessions or accounts of ${who} in these dates.${startNote}`, 'earth-americas') + note }));
    }
    const total = sumRow('Total', list, true);
    const L = layer.key;

    // Layer picker: one button per measure, with its total so an empty layer reads as empty before it is picked.
    const picker = `<div class="geo-toolbar"><span class="geo-label">Map layer</span><div class="seg" role="group" aria-label="Map layer">${LAYERS.map((l) => `<button type="button" class="btn btn-ghost btn-sm" data-geo-layer="${l.key}" aria-pressed="${l.key === L}">${U.esc(l.short)} <small>${U.esc(fmtOf(l, total[l.key]))}</small></button>`).join('')}</div><span class="geo-hint">${U.esc(layer.name)}: ${U.esc(layer.what)}.</span></div>`;

    // Map: drawn after the page mounts (draw, below), from the same rows.
    const known = list.filter((r) => r.country !== UNKNOWN), unknown = list.filter((r) => r.country === UNKNOWN);
    const unknownV = add(unknown, L);
    const onMap = known.filter((r) => r[L] > 0).length;
    const srcPills = layer.srcs.map((s) => U.srcPill(s)).join('');
    const mapCard = U.card({ title: `${layer.name} by country`, sub: `${U.win(from, to)} · ${U.esc(layer.what)} · ${U.fmt(onMap)} ${onMap === 1 ? 'country' : 'countries'}${unknownV ? ` · ${U.esc(fmtOf(layer, unknownV))} with no location, not on the map` : ''}`, right: srcPills,
      body: total[L] ? `<div class="geo-map" data-geo-map data-geo-key="${U.esc(c.key)}" data-from="${U.esc(from)}" data-to="${U.esc(to)}" data-layer="${L}"><p class="card-note">Loading the map…</p></div>` : U.empty(`No ${layer.name.toLowerCase()} in these dates`, layer.ad ? 'The ad platforms reported no rows with a country for this campaign in these dates.' : `${layer.srcs.map((s) => SOURCES.find((x) => x.key === s).name).join(', ')} reported no rows with a country for this campaign in these dates.`, 'earth-americas') });

    // Ranked bars of the layer, Unknown left out.
    const ranked = known.filter((r) => r[L] > 0).sort((a, b) => b[L] - a[L]);
    const bars = ranked.slice(0, BARS), others = ranked.slice(BARS).reduce((n, r) => n + r[L], 0);
    const barRows = [...bars.map((r) => ({ name: r.country, value: r[L], label: fmtOf(layer, r[L]), color: 'var(--series-a)' })), ...(others ? [{ name: `Other ${ranked.length - BARS}`, value: others, label: fmtOf(layer, others), color: 'var(--series-a)' }] : [])];
    const barsCard = U.card({ title: `Top countries · ${layer.short}`, sub: `Top ${Math.min(BARS, ranked.length)} · Unknown left out`, body: barRows.length ? C.hbars(barRows, add(ranked, L)) : U.empty('No country known yet') });

    // Table, ordered by the layer. Unknown keeps its own row after the countries, so "Other countries" holds only known ones.
    const sorted = [...known].sort((a, b) => b[L] - a[L] || b.impressions - a.impressions || b.sessions - a.sessions || b.accounts - a.accounts || a.country.localeCompare(b.country));
    const top = sorted.slice(0, TOP), rest = sorted.slice(TOP);
    const rows = [...top, ...(rest.length ? [sumRow(`Other ${rest.length} countries`, rest)] : []), ...unknown.map((r) => ({ ...r, country: 'Unknown (no location)' })), total];
    const share = (v, t) => (t ? `<small> · ${U.pct(v / t, 0)}</small>` : '');
    const cell = (f, money) => (r) => `${money ? U.money(r[f]) : U.fmt(r[f])}${!r.total && f === L ? share(r[f], total[f]) : ''}`;
    const head = (l) => `${l.name}${l.key === L ? ' ↓' : ''}`;
    const splitOf = LAYERS.find((l) => l.key === L && l.ad) || LAYERS[0];
    const table = U.table([
      { t: 'Country', f: (r) => (r.total ? `<b>${U.esc(r.country)}</b>` : U.esc(r.country)) },
      ...LAYERS.map((l) => ({ t: head(l), num: true, f: cell(l.key, l.money) })),
      { t: `Google · Meta · LinkedIn (${splitOf.short.toLowerCase()})`, num: true, f: (r) => AD_SOURCES.map((s) => fmtOf(splitOf, r.by[s][splitOf.key])).join(' · ') },
    ], rows);
    const served = known.filter((r) => r.impressions > 0).length;
    const sub = `${U.win(from, to)} · ${total.impressions ? `ads seen in ${U.fmt(served)} ${served === 1 ? 'country' : 'countries'}` : 'no ad impressions in these dates'} · ${U.fmt(total.sessions)} sessions · ${U.fmt(total.accounts)} accounts · ordered by ${U.esc(layer.name.toLowerCase())}`;
    const tableCard = U.card({ title: 'By country', sub, right: U.srcPill('google_ads', 'user location') + U.srcPill('ga4', 'country'), body: table + note });
    return wrap(c, from, to, layer, `${picker}<div class="grid-2-1">${mapCard}${barsCard}</div>${tableCard}`);
  };
  A.campaignGeo.countries = countries;
  A.campaignGeo.LAYERS = LAYERS;

  /* ---------- World map ---------- */
  const ATLAS = 'https://cdn.jsdelivr.net/npm/world-atlas@2/countries-110m.json';
  // Natural Earth names the browser's English region names do not match, as two-letter codes.
  const NE_ALIAS = {
    'W. Sahara': 'EH', 'United States of America': 'US', 'Dem. Rep. Congo': 'CD', 'Dominican Rep.': 'DO', 'Falkland Is.': 'FK',
    'Fr. S. Antarctic Lands': 'TF', "Côte d'Ivoire": 'CI', 'Central African Rep.': 'CF', Congo: 'CG', 'Eq. Guinea': 'GQ',
    Myanmar: 'MM', Turkey: 'TR', 'Solomon Is.': 'SB', 'N. Cyprus': 'CY', Somaliland: 'SO', 'Bosnia and Herz.': 'BA',
    Macedonia: 'MK', 'Trinidad and Tobago': 'TT', 'S. Sudan': 'SS', Palestine: 'PS', eSwatini: 'SZ', Kosovo: 'XK',
  };
  // Country names of the rows that a browser may write differently from the server (ICU versions differ).
  const ROW_ALIAS = { turkey: 'TR', 'türkiye': 'TR', 'myanmar (burma)': 'MM', myanmar: 'MM', 'czech republic': 'CZ', czechia: 'CZ', 'hong kong': 'HK', 'hong kong sar china': 'HK', macao: 'MO', macau: 'MO', 'macao sar china': 'MO', 'côte d’ivoire': 'CI', "côte d'ivoire": 'CI', 'congo - kinshasa': 'CD', 'congo - brazzaville': 'CG' };
  // Name to code through the browser's English region names. Old codes share a name with the current one (ZR and CD are
  // both Congo - Kinshasa), so every code, aliases included, goes through its name: both sides of the join get the same one.
  let reverse = null, dn = null;
  const viaName = (code) => { try { return (dn && reverse.get(String(dn.of(code)).toLowerCase())) || code; } catch (e) { return code; } };
  const codeOfName = (name) => {
    if (!reverse) {
      reverse = new Map();
      try {
        dn = new Intl.DisplayNames(['en'], { type: 'region' });
        for (let a = 65; a <= 90; a++) for (let b = 65; b <= 90; b++) {
          const code = String.fromCharCode(a, b);
          try { const n = dn.of(code); if (n && n !== code && n !== 'Unknown Region') reverse.set(n.toLowerCase(), code); } catch (e) { /* not a region */ }
        }
      } catch (e) { dn = null; /* no Intl.DisplayNames: aliases only */ }
    }
    const s = String(name || '').trim();
    const alias = NE_ALIAS[s] || ROW_ALIAS[s.toLowerCase()];
    return alias ? viaName(alias) : reverse.get(s.toLowerCase()) || null;
  };

  // Equal Earth projection (Šavrič, Patterson, Jenny 2018), lon/lat in degrees to plane units, y up.
  const A1 = 1.340264, A2 = -0.081106, A3 = 0.000893, A4 = 0.003796, M = Math.sqrt(3) / 2;
  const project = (lon, lat) => {
    const l = Math.asin(M * Math.sin(lat * Math.PI / 180)), l2 = l * l, l6 = l2 * l2 * l2;
    const x = (lon * Math.PI / 180) * Math.cos(l) / (M * (A1 + 3 * A2 * l2 + l6 * (7 * A3 + 9 * A4 * l2)));
    const y = l * (A1 + A2 * l2 + l6 * (A3 + A4 * l2));
    return [x, y];
  };
  // TopoJSON to one SVG path per country, Antarctica left out, fitted to a 960-wide box.
  function build(topo) {
    const [sx, sy] = topo.transform.scale, [tx, ty] = topo.transform.translate;
    const arcs = topo.arcs.map((arc) => { let x = 0, y = 0; return arc.map(([dx, dy]) => { x += dx; y += dy; return project(x * sx + tx, y * sy + ty); }); });
    const ring = (ids) => { const pts = []; ids.forEach((i, n) => { const a = i < 0 ? arcs[~i].slice().reverse() : arcs[i]; pts.push(...(n ? a.slice(1) : a)); }); return pts; };
    const shapes = [];
    for (const g of topo.objects.countries.geometries) {
      if (String(g.id) === '010' || !g.arcs) continue;
      const polys = g.type === 'Polygon' ? [g.arcs] : g.type === 'MultiPolygon' ? g.arcs : [];
      const name = (g.properties && g.properties.name) || '';
      shapes.push({ name, code: codeOfName(name), rings: polys.flatMap((p) => p.map(ring)) });
    }
    let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
    for (const s of shapes) for (const r of s.rings) for (const [x, y] of r) { if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
    const W = 960, k = W / (x1 - x0), H = Math.ceil((y1 - y0) * k);
    for (const s of shapes) {
      // A ring that crosses the 180° meridian (Fiji) jumps across the map: the line breaks there instead of drawing it.
      s.d = s.rings.map((r) => {
        let out = '', px = null;
        for (const [x, y] of r) {
          const X = (x - x0) * k, Y = (y1 - y) * k;
          out += `${px == null || Math.abs(X - px) > W / 2 ? 'M' : 'L'}${X.toFixed(1)},${Y.toFixed(1)}`;
          px = X;
        }
        return `${out}Z`;
      }).join('');
      delete s.rings;
    }
    return { W, H, shapes };
  }
  let atlas = null;
  const loadMap = () => {
    if (!atlas) atlas = fetch(ATLAS).then((r) => { if (!r.ok) throw new Error(`map ${r.status}`); return r.json(); }).then(build).catch((e) => { atlas = null; throw e; });
    return atlas;
  };

  // Five steps of one hue (the series colour at rising opacity), on a log scale: a country with 10x more sits a step
  // or two higher instead of every other country fading to nothing.
  const STEPS = [0.22, 0.4, 0.58, 0.79, 1];
  function paint(box, map) {
    const U = A.ui;
    const layer = LAYERS.find((l) => l.key === box.dataset.layer) || LAYERS[0], L = layer.key;
    const { list } = countries(box.dataset.geoKey, box.dataset.from, box.dataset.to);
    const byCode = new Map();
    for (const r of list) {
      if (r.country === UNKNOWN) continue;
      const code = codeOfName(r.country);
      if (!code) continue;
      const prev = byCode.get(code);
      if (prev) { prev[L] += r[L]; for (const s of AD_SOURCES) prev.by[s][L] = (prev.by[s][L] || 0) + (layer.ad ? r.by[s][L] : 0); } else byCode.set(code, { ...r, by: JSON.parse(JSON.stringify(r.by)) });
    }
    const vals = [...byCode.values()].map((r) => r[L]).filter((v) => v > 0);
    const max = Math.max(0, ...vals), min = vals.length ? Math.min(...vals) : 0, tot = vals.reduce((n, v) => n + v, 0);
    const lmax = Math.log1p(max);
    const step = (v) => (v > 0 && lmax > 0 ? Math.min(STEPS.length, Math.max(1, Math.ceil((Math.log1p(v) / lmax) * STEPS.length))) : 0);
    const paths = map.shapes.map((s) => {
      const r = s.code ? byCode.get(s.code) : null, v = r ? r[L] : 0, b = step(v);
      const split = r && layer.ad && v > 0 ? ` · ${AD_SOURCES.map((src) => `${SHORT[src]} ${fmtOf(layer, r.by[src][L])}`).join(' · ')}` : '';
      const tip = v > 0 ? `${r.country} · ${layer.name} ${fmtOf(layer, v)} (${U.pct(v / tot, 0)})${split}` : `${s.name} · no ${layer.name.toLowerCase()}`;
      return `<path d="${s.d}"${b ? ` class="on" style="fill-opacity:${STEPS[b - 1]}"` : ''}><title>${U.esc(tip)}</title></path>`;
    }).join('');
    // Countries too small for the 1:110m shapes (Singapore, Hong Kong, Malta…) are named under the map.
    const drawn = new Set(map.shapes.map((s) => s.code).filter(Boolean));
    const small = [...byCode.entries()].filter(([code, r]) => r[L] > 0 && !drawn.has(code)).map(([, r]) => r).sort((a, b) => b[L] - a[L]);
    const smallNote = small.length ? `<p class="card-note">Too small for the map: ${small.slice(0, 8).map((r) => `${U.esc(r.country)} ${U.esc(fmtOf(layer, r[L]))}`).join(', ')}${small.length > 8 ? ` and ${small.length - 8} more` : ''}. The bars and the table have them.</p>` : '';
    const legend = `<div class="geo-legend" aria-hidden="true"><i class="none"></i><span>None</span><span class="gap"></span><span>${U.esc(fmtOf(layer, min))}</span>${STEPS.map((o) => `<i style="opacity:${o}"></i>`).join('')}<span>${U.esc(fmtOf(layer, max))}</span><span class="gap"></span><span>log scale · hover a country for its number</span></div>`;
    box.innerHTML = `<svg class="geo-svg" viewBox="0 0 ${map.W} ${map.H}" role="img" aria-label="World map of ${U.esc(layer.name.toLowerCase())} by country">${paths}</svg>${legend}${smallNote}`;
  }
  A.campaignGeo.draw = (el) => {
    for (const box of el.querySelectorAll('[data-geo-map]')) {
      loadMap().then((m) => { if (box.isConnected) paint(box, m); })
        .catch(() => { box.innerHTML = '<p class="card-note">The world map could not load. The bars and the table have every country.</p>'; });
    }
  };
  // Layer buttons: keep the choice and redraw this block only.
  A.campaignGeo.bind = (el, c) => {
    A.campaignGeo.draw(el);
    el.addEventListener('click', (e) => {
      const btn = e.target.closest('[data-geo-layer]');
      if (!btn) return;
      const box = btn.closest('[data-geo]');
      if (!box) return;
      A.store(STORE, btn.dataset.geoLayer);
      const tmp = document.createElement('div');
      tmp.innerHTML = A.campaignGeo(c, box.dataset.from, box.dataset.to);
      const next = tmp.firstElementChild;
      box.replaceWith(next);
      A.campaignGeo.draw(next);
    });
  };
})(window.App);
