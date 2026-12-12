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
   Two kinds of measure (2026-12-12, asked: a percentage for each metric, so it reads whether a country does well):
   - a volume (impressions, clicks, spend, sessions, accounts) says where things happen;
   - a rate (CTR, click → visit, click → account, cost per account) says whether they work, against the campaign's
     own average over the countries with a known location. Blue is better than the average, orange is worse, grey is
     within 10% of it; a country below the minimum volume of the rate is "few data" and is not compared.
   The map zooms to the countries that hold the campaign's volume and writes the name and the value of the largest ones
   on them; the ranking, the table and the hint follow the same measure, and the choice is kept in the browser. The map
   shapes are Natural Earth 1:110m (world-atlas on jsDelivr), read once per page; if they cannot load, the ranking and
   the table still show every country. A source that has not sent these rows yet says so instead of reading as zero. */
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
  const FIELDS = ['impressions', 'clicks', 'spend', 'google', 'meta', 'linkedin', 'sessions', 'accounts'];
  // Volumes: where things happen.
  const LAYERS = [
    { key: 'impressions', name: 'Ad impressions', short: 'Impressions', ad: true, what: 'where the people who saw the ads were', srcs: ['google_ads', 'meta', 'linkedin_ads'] },
    { key: 'clicks', name: 'Ad clicks', short: 'Clicks', ad: true, what: 'where the people who clicked to the landing were', srcs: ['google_ads', 'meta', 'linkedin_ads'] },
    { key: 'spend', name: 'Ad spend', short: 'Spend', ad: true, money: true, what: 'where the ad money went, in US dollars', srcs: ['google_ads', 'meta', 'linkedin_ads'] },
    { key: 'sessions', name: 'Sessions', short: 'Sessions', what: 'where the landing visits came from', srcs: ['ga4'] },
    { key: 'accounts', name: 'Accounts', short: 'Accounts', what: 'where the accounts signed up', srcs: ['posthog'] },
  ];
  // Rates: num ÷ den, compared with the campaign average. min: the volume of minOf a country needs to be compared.
  // col: the table column the rate sits under. lower: lower is better (cost per account).
  const RATES = [
    { key: 'ctr', short: 'CTR', name: 'Click-through rate', num: 'clicks', den: 'impressions', minOf: 'impressions', min: 1000, col: 'clicks', unit: 'CTR', what: 'ad clicks for every 100 ad impressions', srcs: ['google_ads', 'meta', 'linkedin_ads'] },
    { key: 'visit', short: 'Click → visit', name: 'Click → visit', num: 'sessions', den: 'clicks', minOf: 'clicks', min: 50, col: 'sessions', unit: 'of clicks', what: 'landing visits for every 100 ad clicks', srcs: ['google_ads', 'meta', 'linkedin_ads', 'ga4'] },
    { key: 'acct', short: 'Click → account', name: 'Click → account', num: 'accounts', den: 'clicks', minOf: 'clicks', min: 50, col: 'accounts', unit: 'of clicks', what: 'accounts for every 100 ad clicks', srcs: ['google_ads', 'meta', 'linkedin_ads', 'posthog'] },
    { key: 'cpa', short: 'Cost per account', name: 'Cost per account', num: 'spend', den: 'accounts', minOf: 'accounts', min: 10, col: 'spend', unit: 'per account', money: true, lower: true, what: 'ad spend for each account, in US dollars', srcs: ['google_ads', 'meta', 'linkedin_ads', 'posthog'] },
  ];
  const STORE = 't4e-growth-geo-layer';
  const TOP = 15, BARS = 8, RANK = 10, LABELS = 10;
  const UNKNOWN = 'Unknown';
  const NEAR = 0.10, FAR = 0.25;
  const fmtOf = (layer, v) => (layer.money ? A.ui.money(v) : A.ui.fmt(v));
  const isRate = (m) => !!m.den;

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
    for (const f of FIELDS) out[f] = add(rows, f);
    for (const s of AD_SOURCES) out.by[s] = { impressions: 0, clicks: 0, spend: 0 };
    for (const r of rows) for (const s of AD_SOURCES) for (const f of ['impressions', 'clicks', 'spend']) out.by[s][f] += (r.by && r.by[s] ? r.by[s][f] : 0);
    return out;
  }

  /* ---------- Rates ---------- */
  const rateOf = (m, r) => (r && r[m.den] > 0 ? r[m.num] / r[m.den] : null);
  // CTR with two decimals; the other percentages with none, or one below 10%.
  const fmtRate = (m, v) => (v == null ? '–' : m.money ? A.ui.money(v) : A.ui.pct(v, m.key === 'ctr' ? 2 : v < 0.1 ? 1 : 0));
  // Few data (below the minimum, not compared), near (within 10% of the average), better or worse: step 1 is 10 to 25%
  // away from the average, step 2 more. rel is the distance from the average, positive when better.
  function judge(m, r, avg) {
    const v = rateOf(m, r), a = rateOf(m, avg);
    if (v == null || (r[m.minOf] || 0) < m.min) return { tone: 'few', v };
    if (!(a > 0)) return { tone: 'near', v, rel: 0 };
    const rel = ((v - a) / a) * (m.lower ? -1 : 1);
    if (Math.abs(rel) < NEAR) return { tone: 'near', v, rel };
    return { tone: rel > 0 ? 'better' : 'worse', step: Math.abs(rel) >= FAR ? 2 : 1, v, rel };
  }
  const toneCls = (j) => (j.tone === 'better' ? `b${j.step}` : j.tone === 'worse' ? `w${j.step}` : j.tone);
  // The difference from the average. The arrow says up or down, the colour says better (blue) or worse (orange), so a
  // cost per account under the average is a blue ▼.
  function delta(m, j, avg) {
    if (j.tone === 'few') return '<span class="geo-d few">few data</span>';
    const a = rateOf(m, avg);
    if (a == null || j.v == null) return '';
    const d = j.v - a, sign = d >= 0 ? '+' : '−';
    const pts = Math.abs(d) * 100;
    const text = m.money ? `${sign}${A.ui.money(Math.abs(d))}` : `${sign}${pts.toFixed(m.key === 'ctr' ? 2 : pts < 10 ? 1 : 0)} pts`;
    const arrow = j.tone === 'near' ? '' : `${d >= 0 ? '▲' : '▼'} `;
    return `<span class="geo-d ${j.tone}">${arrow}${text}</span>`;
  }

  // The measure to show: the one kept in the browser, else Click → account when some country has the clicks to be
  // compared, else impressions.
  function measureOf(known, avg) {
    const kept = A.store(STORE);
    const m = LAYERS.find((l) => l.key === kept) || RATES.find((r) => r.key === kept);
    if (m) return m;
    const acct = RATES.find((r) => r.key === 'acct');
    return known.some((r) => judge(acct, r, avg).tone !== 'few') ? acct : LAYERS[0];
  }
  const measureByKey = (k) => LAYERS.find((l) => l.key === k) || RATES.find((r) => r.key === k) || LAYERS[0];

  // The wrapper keeps the campaign and dates, so a measure click redraws this block only (bind, below).
  const wrap = (c, from, to, key, body) => `<div class="geo" data-geo="${A.ui.esc(c.key)}" data-from="${A.ui.esc(from)}" data-to="${A.ui.esc(to)}" data-layer="${key}">${body}</div>`;

  // Ranked rows. A rate: the countries with enough data, best first, the bar coloured by how far they sit from the
  // average line. A volume: the largest countries, neutral bars, with their share of the campaign.
  function rankCard(c, m, known, avg, total, from, to) {
    const U = A.ui;
    if (!isRate(m)) {
      const L = m.key;
      const ranked = known.filter((r) => r[L] > 0).sort((a, b) => b[L] - a[L]);
      const bars = ranked.slice(0, BARS), others = ranked.slice(BARS);
      const max = bars.length ? bars[0][L] : 0;
      const row = (name, v) => `<div class="geo-rank-row"><span class="geo-rank-name">${U.esc(name)}</span><span class="geo-track"><span class="geo-bar" style="width:${max ? Math.max(1, (v / max) * 100).toFixed(1) : 0}%"></span></span><span class="geo-rank-val">${U.esc(fmtOf(m, v))}</span><span class="geo-rank-sub">${total[L] ? U.pct(v / total[L], 0) : '–'} of ${U.esc(c.name)}</span></div>`;
      const body = ranked.length ? `<div class="geo-rank">${bars.map((r) => row(r.country, r[L])).join('')}${others.length ? row(`Other ${others.length}`, add(others, L)) : ''}</div>` : U.empty('No country known yet');
      return U.card({ title: `Top countries · ${m.short}`, sub: `${U.win(from, to)} · largest first · Unknown left out`, body });
    }
    const a = rateOf(m, avg);
    const judged = known.map((r) => ({ r, j: judge(m, r, avg) })).filter((x) => x.r[m.minOf] > 0 || x.r[m.num] > 0);
    const ok = judged.filter((x) => x.j.tone !== 'few').sort((x, y) => (m.lower ? x.j.v - y.j.v : y.j.v - x.j.v) || y.r[m.den] - x.r[m.den]);
    const few = judged.filter((x) => x.j.tone === 'few').sort((x, y) => (y.r[m.minOf] || 0) - (x.r[m.minOf] || 0));
    const sub = `${U.win(from, to)} · best first · the line is the ${U.esc(c.name)} average, ${U.esc(fmtRate(m, a))}`;
    if (a == null) return U.card({ title: `${m.name} by country`, sub: U.win(from, to), body: U.empty(`No ${m.den} with a country yet`, `${U.esc(m.name)} needs ${U.esc(m.den)} by country, and none arrived for these dates.`, 'earth-americas') });
    const shown = ok.slice(0, RANK);
    const max = Math.max(a, ...shown.map((x) => x.j.v)) * 1.08 || 1;
    const avgX = ((a / max) * 100).toFixed(1);
    const base = (r) => `${U.fmt(r[m.den])} ${m.den}`;
    const rows = shown.map(({ r, j }) => `<div class="geo-rank-row"><span class="geo-rank-name">${U.esc(r.country)}</span><span class="geo-track"><span class="geo-bar ${toneCls(j)}" style="width:${Math.max(1, (j.v / max) * 100).toFixed(1)}%"></span><span class="geo-avg" style="left:${avgX}%"></span></span><span class="geo-rank-val">${U.esc(fmtRate(m, j.v))}</span><span class="geo-rank-sub">${delta(m, j, avg)} · of ${U.esc(base(r))}</span></div>`).join('');
    // One sentence that reads the ranking: the best country, and the largest one when it sits below the average.
    let reading = '';
    if (ok.length >= 2) {
      const best = ok[0], big = [...ok].sort((x, y) => y.r[m.den] - x.r[m.den])[0];
      const share = avg[m.den] ? Math.round((big.r[m.den] / avg[m.den]) * 100) : 0;
      reading = `${U.esc(best.r.country)} is the best at ${U.esc(fmtRate(m, best.j.v))}.`;
      if (big !== best && big.j.tone === 'worse') reading += ` ${U.esc(big.r.country)} has ${share}% of the ${m.den} but ${m.lower ? 'costs more than the average' : 'sits below the average'}, at ${U.esc(fmtRate(m, big.j.v))}.`;
      else if (ok[ok.length - 1].j.tone === 'worse') { const w = ok[ok.length - 1]; reading += ` ${U.esc(w.r.country)} is the ${m.lower ? 'most expensive' : 'lowest'} at ${U.esc(fmtRate(m, w.j.v))}.`; }
    } else if (ok.length === 1) reading = `Only ${U.esc(ok[0].r.country)} has the ${U.fmt(m.min)} ${U.esc(m.minOf)} to be compared so far.`;
    const fewList = few.slice(0, 6).map((x) => `${U.esc(x.r.country)} (${U.fmt(x.r[m.minOf] || 0)})`).join(', ');
    const foot = `<div class="geo-rank-foot"><span class="geo-avg-key"><i></i>${U.esc(c.name)} average ${U.esc(fmtRate(m, a))}</span>`
      + (reading ? `<span>${reading}</span>` : '')
      + (ok.length > RANK ? `<span class="geo-muted">${U.fmt(ok.length - RANK)} more in the table.</span>` : '')
      + (few.length ? `<span class="geo-muted">Few data, not compared (under ${U.fmt(m.min)} ${U.esc(m.minOf)}): ${fewList}${few.length > 6 ? ` and ${few.length - 6} more` : ''}.</span>` : '')
      + '</div>';
    const body = ok.length ? `<div class="geo-rank">${rows}</div>${foot}` : `${U.empty('No country has enough data yet', `A country needs ${U.fmt(m.min)} ${U.esc(m.minOf)} before its ${U.esc(m.name.toLowerCase())} is compared.`, 'earth-americas')}${foot}`;
    return U.card({ title: `${m.name} by country`, sub, body });
  }

  // Table with the active column marked. Same markup as ui.table, plus a class per column.
  function geoTable(cols, rows) {
    const U = A.ui;
    const cls = (c) => [c.num ? 'td-num' : '', c.on ? 'geo-on' : ''].filter(Boolean).join(' ');
    return `<div class="tbl-wrap geo-table"><table><thead><tr>${cols.map((c) => `<th class="${cls(c)}">${U.esc(c.t)}</th>`).join('')}</tr></thead><tbody>${rows.map((r) => `<tr class="${r.total ? 'geo-total' : ''}">${cols.map((c) => `<td class="${cls(c)}">${c.f(r)}</td>`).join('')}</tr>`).join('')}</tbody></table></div>`;
  }

  A.campaignGeo = (c, from = A.S.from, to = A.S.to) => {
    const U = A.ui;
    const { list, ready } = countries(c.key, from, to);
    const known = list.filter((r) => r.country !== UNKNOWN), unknown = list.filter((r) => r.country === UNKNOWN);
    // Rates are compared with the campaign's average over the countries with a known location.
    const avg = sumRow('Average', known);
    const m = measureOf(known, avg);
    const missing = SOURCES.filter((s) => !ready.has(s.key)).map((s) => s.name);
    if (missing.length === SOURCES.length) {
      return wrap(c, from, to, m.key, U.card({ title: 'Countries', body: U.empty('Waiting for the next sync', 'The country of each campaign arrives with the next sync of Google Ads, Meta, LinkedIn Ads, GA4 and PostHog.', 'earth-americas') }));
    }
    const who = c.key === 'latam' ? 'LATAM campaigns (not Rocket, Lovable, Anything.com or Global launch) and visits with no UTM' : `campaigns starting ${U.esc(c.utmLabel || c.prefix)}`;
    const pending = missing.length ? `<p class="card-note">${U.esc(missing.join(', '))} ${missing.length > 1 ? 'have' : 'has'} not sent countries yet, so ${missing.length > 1 ? 'their numbers read' : 'its numbers read'} 0 until the next sync.</p>` : '';
    const latamNote = c.key === 'latam' ? ' For LATAM, sessions and accounts also hold visits and sign-ups with no UTM, so click → visit and click → account read higher than the ads alone would give; compare countries with each other, not with 100%.' : '';
    const how = `<details class="geo-how"><summary>How each number is counted</summary><p>Ads: Google Ads counts where the people who saw the ad were; Meta counts the country it reports for each impression; LinkedIn Ads counts the country of the member, approximate, leaves out very small counts and sends it a day or two late, so its last days read lower than its campaign totals. Spend in US dollars; Meta clicks are link clicks and LinkedIn clicks are landing page clicks. Sessions: GA4 sessions of ${who}, by the visitor's country, tests left out. Accounts: External people whose first-touch campaign is ${c.key === 'latam' ? 'LATAM' : U.esc(c.name)}, by the country of their first sign-in; people who never signed in are Unknown.</p><p>Rates: CTR is clicks ÷ impressions, click → visit is sessions ÷ clicks, click → account is accounts ÷ clicks and cost per account is spend ÷ accounts. Each is compared with the ${U.esc(c.name)} average over the countries with a known location: blue is better, orange is worse, grey is within 10%; the darker colour is 25% or more away. A country needs ${RATES.map((r) => `${U.fmt(r.min)} ${r.minOf} for ${r.key === 'ctr' ? 'CTR' : r.name.toLowerCase()}`).join(', ')} before it is compared. GA4 misses the visits blocked by consent or ad blockers, so click → visit reads low.${latamNote}</p></details>`;
    if (!list.length) {
      const startNote = to < c.start ? ` The ${U.esc(c.name)} campaign starts on ${U.esc(U.dshort(c.start))}.` : '';
      return wrap(c, from, to, m.key, U.card({ title: 'Countries', sub: U.win(from, to), body: U.empty(`No ${U.esc(c.name)} countries in these dates`, `No impressions, sessions or accounts of ${who} in these dates.${startNote}`, 'earth-americas') + pending + how }));
    }
    const total = sumRow('Total', list, true);

    // Picker: the volumes with their totals, then the rates with the campaign average.
    const btn = (x, label) => `<button type="button" class="btn btn-ghost btn-sm" data-geo-layer="${x.key}" aria-pressed="${x.key === m.key}">${U.esc(x.short)} <small>${U.esc(label)}</small></button>`;
    const picker = `<div class="geo-toolbar"><div class="geo-group"><span class="geo-group-label">Volume</span><div class="seg" role="group" aria-label="Volume">${LAYERS.map((l) => btn(l, fmtOf(l, total[l.key]))).join('')}</div></div>`
      + `<div class="geo-group"><span class="geo-group-label">Rate vs ${U.esc(c.name)} average</span><div class="seg" role="group" aria-label="Rate">${RATES.map((r) => btn(r, fmtRate(r, rateOf(r, avg)))).join('')}</div></div></div>`;
    const hint = isRate(m)
      ? `<p class="geo-hint"><b>${U.esc(m.name)}</b>: ${U.esc(m.what)}. ${U.esc(c.name)} average ${U.esc(fmtRate(m, rateOf(m, avg)))}. Blue is better than the average${m.lower ? ' (here lower is better)' : ''}, orange is worse, grey is within 10% of it. A country needs ${U.fmt(m.min)} ${U.esc(m.minOf)} to be compared.</p>`
      : `<p class="geo-hint"><b>${U.esc(m.name)}</b>: ${U.esc(m.what)}. A volume says where things happen, not whether they work: pick a rate for that.</p>`;

    // Map: drawn after the page mounts (draw, below), from the same rows.
    const base = isRate(m) ? m.den : m.key;
    const unknownV = add(unknown, base);
    const onMap = known.filter((r) => r[base] > 0).length;
    const srcPills = m.srcs.map((s) => U.srcPill(s)).join('');
    const mapTitle = isRate(m) ? `${m.name} vs ${c.name} average` : `${m.name} by country`;
    const mapSub = `${U.win(from, to)} · ${U.esc(m.what)} · ${U.fmt(onMap)} ${onMap === 1 ? 'country' : 'countries'}${unknownV ? ` · ${U.esc(isRate(m) ? `${U.fmt(unknownV)} ${m.den}` : fmtOf(m, unknownV))} with no location, not on the map` : ''}`;
    const hasData = isRate(m) ? avg[m.den] > 0 : total[m.key] > 0;
    const mapCard = U.card({ title: mapTitle, sub: mapSub, right: srcPills,
      body: hasData ? `<div class="geo-map" data-geo-map data-geo-key="${U.esc(c.key)}" data-from="${U.esc(from)}" data-to="${U.esc(to)}" data-layer="${m.key}" data-geo-name="${U.esc(c.name)}"><p class="card-note">Loading the map…</p></div>` : U.empty(isRate(m) ? `No ${m.den} with a country in these dates` : `No ${m.name.toLowerCase()} in these dates`, isRate(m) ? `${U.esc(m.name)} needs ${U.esc(m.den)} by country, and none arrived for these dates.` : m.ad ? 'The ad platforms reported no rows with a country for this campaign in these dates.' : `${m.srcs.map((s) => SOURCES.find((x) => x.key === s).name).join(', ')} reported no rows with a country for this campaign in these dates.`, 'earth-americas') });

    const barsCard = rankCard(c, m, known, avg, total, from, to);

    // Table, ordered by the volume of the measure (a rate: its denominator). Unknown keeps its own row after the
    // countries, so "Other countries" holds only known ones. Each count carries its rate under it, against the average.
    const sorted = [...known].sort((a, b) => b[base] - a[base] || b.impressions - a.impressions || b.sessions - a.sessions || b.accounts - a.accounts || a.country.localeCompare(b.country));
    const top = sorted.slice(0, TOP), rest = sorted.slice(TOP);
    const rows = [...top, ...(rest.length ? [{ ...sumRow(`Other ${rest.length} countries`, rest), folded: true }] : []), ...unknown.map((r) => ({ ...r, country: 'Unknown (no location)', folded: true, noRate: true })), total];
    const share = (v, t) => (t ? `<small> · ${U.pct(v / t, 0)}</small>` : '');
    const rateUnder = (col) => RATES.find((r) => r.col === col);
    const cell = (l) => (r) => {
      const count = `${l.money ? U.money(r[l.key]) : U.fmt(r[l.key])}${!r.total && l.key === m.key ? share(r[l.key], total[l.key]) : ''}`;
      const rt = rateUnder(l.key);
      if (!rt || r.noRate) return count;
      const v = r.total ? rateOf(rt, avg) : rateOf(rt, r);
      if (v == null) return count;
      const tail = r.total ? '<span class="geo-d near">average</span>' : r.folded ? '' : delta(rt, judge(rt, r, avg), avg);
      return `${count}<span class="geo-rate">${U.esc(fmtRate(rt, v))} ${U.esc(rt.unit)}${tail ? ` ${tail}` : ''}</span>`;
    };
    const head = (l) => `${l.name}${l.key === base ? ' ↓' : ''}`;
    const splitOf = LAYERS.find((l) => l.key === m.key && l.ad) || LAYERS[0];
    const activeCol = isRate(m) ? m.col : m.key;
    const table = geoTable([
      { t: 'Country', f: (r) => (r.total ? `<b>${U.esc(r.country)}</b>` : U.esc(r.country)) },
      ...LAYERS.map((l) => ({ t: head(l), num: true, on: l.key === activeCol, f: cell(l) })),
      { t: `Google · Meta · LinkedIn (${splitOf.short.toLowerCase()})`, num: true, f: (r) => AD_SOURCES.map((s) => fmtOf(splitOf, r.by[s][splitOf.key])).join(' · ') },
    ], rows);
    const served = known.filter((r) => r.impressions > 0).length;
    const sub = `${U.win(from, to)} · ${total.impressions ? `ads seen in ${U.fmt(served)} ${served === 1 ? 'country' : 'countries'}` : 'no ad impressions in these dates'} · ${U.fmt(total.sessions)} sessions · ${U.fmt(total.accounts)} accounts · ordered by ${U.esc((isRate(m) ? LAYERS.find((l) => l.key === m.den).name : m.name).toLowerCase())}`;
    const unknownNote = unknown.length ? `<p class="card-note">The averages leave out the row with no location, so its counts are in the total but not in the rates.</p>` : '';
    const tableCard = U.card({ title: 'By country', sub, right: U.srcPill('google_ads', 'user location') + U.srcPill('ga4', 'country'), body: table + unknownNote + pending + how });
    return wrap(c, from, to, m.key, `${picker}${hint}<div class="grid-2-1">${mapCard}${barsCard}</div>${tableCard}`);
  };
  A.campaignGeo.countries = countries;
  A.campaignGeo.LAYERS = LAYERS;
  A.campaignGeo.RATES = RATES;
  A.campaignGeo.judge = judge;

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
  const areaOf = (pts) => { let a = 0; for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) a += (pts[j][0] + pts[i][0]) * (pts[j][1] - pts[i][1]); return Math.abs(a / 2); };
  const centroidOf = (pts) => {
    let x = 0, y = 0, a = 0;
    for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) { const f = pts[j][0] * pts[i][1] - pts[i][0] * pts[j][1]; x += (pts[j][0] + pts[i][0]) * f; y += (pts[j][1] + pts[i][1]) * f; a += f; }
    return a ? [x / (3 * a), y / (3 * a)] : pts[0];
  };
  // TopoJSON to one SVG path per country, Antarctica left out, fitted to a 960-wide box. Each shape also keeps the box
  // and the centre of its largest ring (the mainland), for the zoom and the labels: France's box is not French Guiana's.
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
      const screen = s.rings.map((r) => r.map(([x, y]) => [(x - x0) * k, (y1 - y) * k]));
      // A ring that crosses the 180° meridian (Fiji) jumps across the map: the line breaks there instead of drawing it.
      s.d = screen.map((r) => {
        let out = '', px = null;
        for (const [X, Y] of r) {
          out += `${px == null || Math.abs(X - px) > W / 2 ? 'M' : 'L'}${X.toFixed(1)},${Y.toFixed(1)}`;
          px = X;
        }
        return `${out}Z`;
      }).join('');
      const main = screen.reduce((a, b) => (areaOf(b) > areaOf(a) ? b : a), screen[0] || []);
      s.area = main.length ? areaOf(main) : 0;
      s.box = main.length ? [Math.min(...main.map((p) => p[0])), Math.min(...main.map((p) => p[1])), Math.max(...main.map((p) => p[0])), Math.max(...main.map((p) => p[1]))] : null;
      s.center = main.length ? centroidOf(main) : null;
      delete s.rings;
    }
    return { W, H, shapes };
  }
  let atlas = null;
  const loadMap = () => {
    if (!atlas) atlas = fetch(ATLAS).then((r) => { if (!r.ok) throw new Error(`map ${r.status}`); return r.json(); }).then(build).catch((e) => { atlas = null; throw e; });
    return atlas;
  };

  // The part of the world to show: the countries that hold 97% of the volume (at most 25), with some sea around them,
  // never narrower than 1.35 wide for 1 high, inside the world.
  function focusBox(map, items) {
    const sorted = items.filter((x) => x.shape && x.shape.box && x.weight > 0).sort((a, b) => b.weight - a.weight);
    const sum = sorted.reduce((n, x) => n + x.weight, 0);
    const pick = [];
    let run = 0;
    for (const x of sorted) { if (pick.length && (run >= sum * 0.97 || pick.length >= 25)) break; pick.push(x); run += x.weight; }
    if (!pick.length) return [0, 0, map.W, map.H];
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (const { shape: { box } } of pick) { x0 = Math.min(x0, box[0]); y0 = Math.min(y0, box[1]); x1 = Math.max(x1, box[2]); y1 = Math.max(y1, box[3]); }
    const pad = Math.max(24, 0.08 * Math.max(x1 - x0, y1 - y0));
    x0 -= pad; x1 += pad; y0 -= pad; y1 += pad;
    let w = x1 - x0, h = y1 - y0;
    if (w < h * 1.35) { const grow = h * 1.35 - w; x0 -= grow / 2; x1 += grow / 2; w = x1 - x0; }
    if (w > h * 2.4) { const grow = w / 2.4 - h; y0 -= grow / 2; y1 += grow / 2; h = y1 - y0; }
    if (w > map.W) { x0 = 0; w = map.W; }
    if (h > map.H) { y0 = 0; h = map.H; }
    x0 = Math.min(Math.max(0, x0), map.W - w); y0 = Math.min(Math.max(0, y0), map.H - h);
    return [x0, y0, w, h];
  }

  // Volume: five steps of the text colour on a log scale, so a country with 10x more sits a step or two higher instead
  // of every other country fading to nothing. Rate: the tone of the country against the campaign average.
  const STEPS = [0.12, 0.22, 0.34, 0.48, 0.62];
  function paint(box, map) {
    const U = A.ui;
    const m = measureByKey(box.dataset.layer), rate = isRate(m), name = box.dataset.geoName || 'campaign';
    const { list } = countries(box.dataset.geoKey, box.dataset.from, box.dataset.to);
    const known = list.filter((r) => r.country !== UNKNOWN);
    const avg = sumRow('Average', known);
    const byCode = new Map();
    for (const r of known) {
      const code = codeOfName(r.country);
      if (!code) continue;
      const prev = byCode.get(code);
      if (prev) {
        for (const f of FIELDS) prev[f] += r[f] || 0;
        for (const s of AD_SOURCES) for (const f of ['impressions', 'clicks', 'spend']) prev.by[s][f] += r.by[s][f];
      } else byCode.set(code, { ...r, by: JSON.parse(JSON.stringify(r.by)) });
    }
    const weightOf = (r) => (r ? r[rate ? m.den : m.key] || 0 : 0);
    const shapeOf = new Map();
    for (const s of map.shapes) if (s.code && (!shapeOf.has(s.code) || s.area > shapeOf.get(s.code).area)) shapeOf.set(s.code, s);
    const items = [...byCode.entries()].map(([code, r]) => ({ code, r, shape: shapeOf.get(code), weight: weightOf(r) }));
    const [vx, vy, vw, vh] = focusBox(map, items);
    const scale = Math.min((box.clientWidth || 640) / vw, 560 / vh);
    const px = (n) => n / scale;

    const vals = items.map((x) => x.weight).filter((v) => v > 0);
    const max = rate ? 0 : Math.max(0, ...vals), lmax = Math.log1p(max);
    const step = (v) => (v > 0 && lmax > 0 ? Math.min(STEPS.length, Math.max(1, Math.ceil((Math.log1p(v) / lmax) * STEPS.length))) : 0);
    const tot = vals.reduce((n, v) => n + v, 0);
    const label = (r) => {
      if (!rate) return fmtOf(m, r[m.key]);
      const j = judge(m, r, avg);
      return j.tone === 'few' ? 'few data' : fmtRate(m, j.v);
    };
    const tipOf = (s, r) => {
      if (!r) return `${s.name} · no data`;
      if (rate) {
        const j = judge(m, r, avg);
        if (j.tone === 'few') return `${r.country} · few data: ${U.fmt(r[m.minOf] || 0)} ${m.minOf}, needs ${U.fmt(m.min)}`;
        const d = delta(m, j, avg).replace(/<[^>]+>/g, '');
        return `${r.country} · ${m.name} ${fmtRate(m, j.v)} (${d} vs average) · of ${U.fmt(r[m.den])} ${m.den}`;
      }
      const v = r[m.key];
      if (!(v > 0)) return `${r.country} · no ${m.name.toLowerCase()}`;
      const split = m.ad ? ` · ${AD_SOURCES.map((src) => `${SHORT[src]} ${fmtOf(m, r.by[src][m.key])}`).join(' · ')}` : '';
      return `${r.country} · ${m.name} ${fmtOf(m, v)} (${U.pct(v / tot, 0)})${split}`;
    };
    const paths = map.shapes.map((s) => {
      const r = s.code ? byCode.get(s.code) : null;
      let attr = '';
      if (r && rate && (r[m.minOf] > 0 || r[m.num] > 0)) attr = ` class="${toneCls(judge(m, r, avg))}"`;
      else if (r && !rate && r[m.key] > 0) attr = ` class="vol" style="fill-opacity:${STEPS[step(r[m.key]) - 1]}"`;
      return `<path d="${s.d}"${attr}><title>${U.esc(tipOf(s, r))}</title></path>`;
    }).join('');

    // Labels: name and value on the largest countries, on the mainland's centre, else to its left or right in the sea;
    // a label that would cover another one or leave the map is left out (the tooltip, ranking and table still have it).
    const placed = [];
    const fits = (b) => b[0] >= vx && b[2] <= vx + vw && b[1] >= vy && b[3] <= vy + vh && placed.every((p) => b[2] < p[0] || b[0] > p[2] || b[3] < p[1] || b[1] > p[3]);
    const labels = items.filter((x) => x.shape && x.shape.center && x.weight > 0).sort((a, b) => b.weight - a.weight).slice(0, LABELS).map(({ r, shape }) => {
      const nm = r.country, v = label(r);
      const w = px(Math.max(nm.length * 6.6, v.length * 7.1)), top = px(13), bottom = px(17);
      const [cx, cy] = shape.center, [bx0, , bx1] = shape.box;
      const tries = [['middle', cx, [cx - w / 2, cy - top, cx + w / 2, cy + bottom]], ['end', bx0 - px(6), [bx0 - px(6) - w, cy - top, bx0 - px(6), cy + bottom]], ['start', bx1 + px(6), [bx1 + px(6), cy - top, bx1 + px(6) + w, cy + bottom]]];
      const spot = tries.find(([, , b]) => fits(b));
      if (!spot) return '';
      placed.push(spot[2]);
      const [anchor, x] = spot;
      return `<text x="${x.toFixed(1)}" y="${cy.toFixed(1)}" text-anchor="${anchor}" style="font-size:${px(12.5).toFixed(2)}px;stroke-width:${px(3).toFixed(2)}px">${U.esc(nm)}<tspan class="v" x="${x.toFixed(1)}" dy="${px(15).toFixed(2)}" style="font-size:${px(12).toFixed(2)}px">${U.esc(v)}</tspan></text>`;
    }).join('');

    // Countries too small for the 1:110m shapes (Singapore, Hong Kong, Malta…) are named under the map.
    const small = items.filter((x) => !x.shape && x.weight > 0).sort((a, b) => b.weight - a.weight);
    const smallNote = small.length ? `<p class="card-note">Too small for the map: ${small.slice(0, 8).map(({ r }) => `${U.esc(r.country)} ${U.esc(label(r))}`).join(', ')}${small.length > 8 ? ` and ${small.length - 8} more` : ''}. The ranking and the table have them.</p>` : '';
    const sw = (cls, text) => `<span><i class="${cls}"></i>${text}</span>`;
    const legend = rate
      ? `<div class="geo-legend" aria-hidden="true">${sw('b2', `25%+ ${m.lower ? 'cheaper' : 'better'}`)}${sw('b1', `10–25% ${m.lower ? 'cheaper' : 'better'}`)}${sw('near', 'Within 10%')}${sw('w1', `10–25% ${m.lower ? 'dearer' : 'worse'}`)}${sw('w2', `25%+ ${m.lower ? 'dearer' : 'worse'}`)}${sw('few', 'Few data')}${sw('none', 'No data')}<span class="geo-muted">vs the ${U.esc(name)} average, ${U.esc(fmtRate(m, rateOf(m, avg)))}</span></div>`
      : `<div class="geo-legend" aria-hidden="true">${sw('none', 'None')}<span>${STEPS.map((o) => `<i class="vol" style="opacity:${o}"></i>`).join('')}</span><span class="geo-muted">less to more, log scale · hover a country for its number</span></div>`;
    const few = '<defs><pattern id="geo-few" width="6" height="6" patternUnits="userSpaceOnUse" patternTransform="rotate(45)"><rect width="6" height="6" style="fill:var(--geo-none)"/><line x1="0" y1="0" x2="0" y2="6" style="stroke:var(--geo-hatch)" stroke-width="2"/></pattern></defs>';
    box.innerHTML = `<svg class="geo-svg" viewBox="${vx.toFixed(1)} ${vy.toFixed(1)} ${vw.toFixed(1)} ${vh.toFixed(1)}" preserveAspectRatio="xMidYMid meet" role="img" aria-label="Map of ${U.esc(m.name.toLowerCase())} by country">${few}${paths}${labels}</svg>${legend}${smallNote}`;
  }
  A.campaignGeo.draw = (el) => {
    for (const box of el.querySelectorAll('[data-geo-map]')) {
      loadMap().then((m) => { if (box.isConnected) paint(box, m); })
        .catch(() => { box.innerHTML = '<p class="card-note">The world map could not load. The ranking and the table have every country.</p>'; });
    }
  };
  // Measure buttons: keep the choice and redraw this block only.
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
