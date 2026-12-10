'use strict';
/* Last 24 hours (2026-12-10, asked by Direction for the LATAM Daily at 5:00 pm Bogota): what one day brought, by
   campaign (public/js/channels.js CAMPAIGNS: LATAM, Rocket, Lovable, Anything.com) and by channel, against the day
   before. Three numbers, each read the way the campaign tabs read it, for one day:
     Accounts created  the campaign funnel's step 5 (A.campaignFunnel; LATAM = Overview's LATAM funnel), PostHog.
     Projects created  the campaign funnel's step 7 (unique projects), PostHog.
     Ad spend          each ad platform's rows of the campaign, in US dollars converted at sync. The campaigns other than
                       LATAM have their own names (lib/latamScope.js: google_ads_rocket, meta_rocket, linkedin_ads_rocket,
                       reddit_ads_rocket…), so Rocket's Meta spend (from-rocket… in every Meta ad account the connector
                       reads) shows next to its Google spend. LATAM keeps the platforms' own rows (google_ads, meta…),
                       the launch_… Meta campaigns of the Rocket ad account included (lib/connectors.js).
   By channel, accounts and projects follow the person's first-touch UTM source and medium (the rule of
   views/campaign.js channelOf) and spend follows the ad platform. By country, the campaign × country rows of the
   connectors (views/campaignGeo.js): a campaign that serves several countries is split by the platform's own country
   report, never by its name.
   The sources keep one row per calendar day, so the last 24 hours are read as one day: yesterday against the day before
   by default (both closed), or today so far against yesterday. A source whose last sync is before the day says
   "not synced yet", never 0; a day the last sync falls inside is "partial". Nothing here changes the dates of the
   other views, so the Overview assistant does not run. */
(function (A) {
  const PAGE = 'last-24h';
  const TZ = 'America/Bogota';
  const PH = 'posthog';
  // The ad platforms, by the base source of their rows. Google and Meta always show, even at $0 (Direction reads them
  // side by side); LinkedIn Ads and Reddit Ads show when a campaign has spend or people from them in either day.
  const PLATFORMS = [
    { base: 'google_ads', name: 'Google Ads', short: 'Google', always: true },
    { base: 'meta', name: 'Meta', short: 'Meta', always: true },
    { base: 'linkedin_ads', name: 'LinkedIn Ads', short: 'LinkedIn Ads' },
    { base: 'reddit_ads', name: 'Reddit Ads', short: 'Reddit Ads' },
  ];
  // The channels of a campaign, paid and organic (views/campaign.js CHANNELS, same keys and order).
  const CHANNELS = [
    { key: 'google', name: 'Google ads', type: 'Paid', platform: 'google_ads' },
    { key: 'meta', name: 'Meta ads · Instagram, Facebook and Audience Network', type: 'Paid', platform: 'meta' },
    { key: 'linkedin_ads', name: 'LinkedIn ads', type: 'Paid', platform: 'linkedin_ads' },
    { key: 'reddit_ads', name: 'Reddit ads', type: 'Paid', platform: 'reddit_ads' },
    { key: 'linkedin', name: 'LinkedIn posts', type: 'Organic' },
    { key: 'meta_organic', name: 'Instagram and Facebook posts', type: 'Organic' },
    { key: 'x', name: 'X posts', type: 'Organic' },
    { key: 'reddit', name: 'Reddit posts', type: 'Organic' },
    { key: 'directory', name: 'Directories', type: 'Organic' },
    { key: 'campaign_only', name: 'Campaign only (no source or medium)', latamName: 'No UTM source (direct and untagged visits)', type: '–' },
    { key: 'other', name: 'Other links', latamName: 'Other sources (search, referrals, other links)', type: '–' },
  ];
  // The channel of a first-touch UTM source and medium: the rule of views/campaign.js channelOf.
  function channelOf(r) {
    const s = String(r.source || '').trim().toLowerCase(), m = String(r.medium || '').trim().toLowerCase();
    const plat = A.paid.platform(r.source, r.medium);
    if (plat === 'google_ads') return 'google';
    if (plat === 'meta') return 'meta';
    if (plat === 'linkedin') return 'linkedin_ads';
    if (plat === 'reddit') return 'reddit_ads';
    if (!s || /^\(?(not set|none|direct)\)?$/.test(s)) return 'campaign_only';
    if (/reddit/.test(s)) return A.paid.paidMedium(r.medium) ? 'reddit_ads' : 'reddit';
    if (/linkedin/.test(s)) return 'linkedin';
    if (/^(instagram|facebook|ig|fb|meta)$/.test(s)) return 'meta_organic';
    if (/^(x|twitter|t\.co)$/.test(s)) return 'x';
    if (m === 'directory' || /^(g2|saashub|producthunt|alternativeto)$/.test(s)) return 'directory';
    return 'other';
  }

  // ---------- time: Bogota calendar day and the hour of a sync, rounded down (Nov 12, 4:00 pm)
  let clock = () => new Date();
  function bogota(t) {
    const d = t instanceof Date ? t : new Date(t);
    if (Number.isNaN(d.getTime())) return null;
    const p = {};
    for (const x of new Intl.DateTimeFormat('en-US', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit', hour: 'numeric', hour12: true }).formatToParts(d)) p[x.type] = x.value;
    return { day: `${p.year}-${p.month}-${p.day}`, hour: `${Number(p.hour)}:00 ${String(p.dayPeriod || '').toLowerCase()}` };
  }
  const today = () => bogota(clock()).day;
  const yesterday = () => A.ui.addDays(today(), -1);
  const stamp = (iso) => { const b = iso ? bogota(iso) : null; return b ? `${A.ui.dshort(b.day)}, ${b.hour}` : null; };

  // Where a source stands for a day: off (not connected), waiting (its last sync is before the day: not synced yet),
  // partial (the last sync falls inside the day) or done.
  function syncState(key, day) {
    const s = A.D.source(key), at = s.last_sync ? bogota(s.last_sync) : null;
    if (!at) return s.state === 'connected' ? 'waiting' : 'off';
    return at.day < day ? 'waiting' : at.day === day ? 'partial' : 'done';
  }
  const value = (v, st) => ({ v, st: st === 'done' ? 'ok' : st });
  // The sum of several values: a value that is not synced leaves the sum partial, never read as 0.
  function addUp(list) {
    const known = list.filter((x) => x && x.v != null);
    if (!known.length) return { v: null, st: list.some((x) => x && x.st === 'waiting') ? 'waiting' : list.some((x) => x && x.st === 'before') ? 'before' : 'off' };
    const partial = list.some((x) => x && (x.st === 'partial' || x.st === 'waiting'));
    return { v: known.reduce((s, x) => s + Number(x.v), 0), st: partial ? 'partial' : 'ok' };
  }

  // One campaign (or every campaign together, c = null) on one day.
  function read(c, day) {
    const D = A.D, CH = A.channels;
    if (c && c.start && day < c.start) return { before: true };
    const ph = syncState(PH, day);
    const steps = c ? A.campaignFunnel(c.key, day, day) : A.funnelKit.steps(day, day, 'all', 'all');
    const step = (i) => (ph === 'off' ? value(null, 'off') : ph === 'waiting' || !steps[i] || steps[i].n == null ? value(null, 'waiting') : value(Number(steps[i].n), ph));
    const out = { before: false, accounts: step(4), projects: step(6) };
    if (!c) return out;
    out.platforms = {};
    for (const p of PLATFORMS) {
      const key = c.sources ? c.sources[p.base] : p.base, st = syncState(p.base, day);
      out.platforms[p.base] = !key || st === 'off' ? value(null, 'off') : st === 'waiting' ? value(null, 'waiting') : value(D.sum(key, 'ad_spend', null, day, day), st);
    }
    out.spend = addUp(Object.values(out.platforms));
    // People by first-touch channel, from the same PostHog rows the funnel steps read (tests left out).
    const split = (metric, coverage, unit) => {
      const cov = D.covered(PH, coverage, day, day);
      if (ph === 'off' || ph === 'waiting' || !cov || (unit && cov.unit !== unit)) return null;
      const m = new Map();
      for (const r of D.M()) {
        if (r.source !== PH || r.metric !== metric || r.dim !== 'utm' || r.date !== day) continue;
        const [source = '', medium = '', campaign = ''] = String(r.dim_value || '').split('|');
        if (!CH.isCampaign(c.key, campaign) || CH.isTest({ source, medium, campaign })) continue;
        const k = channelOf({ source, medium });
        m.set(k, (m.get(k) || 0) + (Number(r.value) || 0));
      }
      return m;
    };
    out.byChannel = { accounts: split('ph_accounts_utm', 'account_utm_coverage'), projects: split('ph_projects_utm', 'projects_utm_coverage', 'project') };
    return out;
  }

  // Everything the view shows for a day and the day before.
  function compute(day = yesterday()) {
    const U = A.ui, prev = U.addDays(day, -1);
    const camps = A.channels.CAMPAIGNS.map((c) => ({ c, cur: read(c, day), prev: read(c, prev) }));
    const total = { cur: read(null, day), prev: read(null, prev) };
    for (const side of ['cur', 'prev']) {
      total[side].platforms = {};
      for (const p of PLATFORMS) total[side].platforms[p.base] = addUp(camps.filter((x) => !x[side].before).map((x) => x[side].platforms[p.base]));
      total[side].spend = addUp(camps.filter((x) => !x[side].before).map((x) => x[side].spend));
    }
    const synced = ['posthog', ...PLATFORMS.map((p) => p.base)].map((key) => A.D.source(key)).filter((s) => s.last_sync)
      .map((s) => ({ key: s.key, name: s.name || s.key, at: s.last_sync || null }));
    const oldest = synced.filter((s) => s.at).map((s) => s.at).sort()[0] || null;
    return { day, prev, today: today(), camps, total, synced, asOf: oldest ? stamp(oldest) : null };
  }

  // ---------- drawing
  const WORD = { waiting: 'not synced yet', off: 'not connected', before: 'not started' };
  function show(x, fmt) {
    if (!x) return '–';
    if (x.v == null) return `<span class="text-muted">${WORD[x.st] || 'not synced yet'}</span>`;
    return `${fmt(x.v)}${x.st === 'partial' ? ' <span class="d24-partial">partial</span>' : ''}`;
  }
  // The change from the day before: +5 (+12%). Spend and a partial day read neutral, never as good or bad, and a
  // partial day shows only the difference: a percentage of a day that is not over reads as a trend.
  function change(a, b, money) {
    const U = A.ui;
    if (!a || !b || a.v == null || b.v == null) return '';
    const d = a.v - b.v, f = (n) => (money ? U.money(Math.abs(n)) : U.fmt(Math.abs(n)));
    if (Math.abs(d) < (money ? 0.005 : 0.5)) return '<span class="delta delta-neutral">no change</span>';
    const sign = d > 0 ? '+' : '-', partial = a.st === 'partial' || b.st === 'partial';
    const cls = money || partial ? 'delta-neutral' : d > 0 ? 'delta-up' : 'delta-down';
    const pct = b.v > 0 && !partial ? Math.round((Math.abs(d) / b.v) * 100) : 0;
    return `<span class="delta ${cls}">${sign}${f(d)}${pct >= 1 ? ` (${sign}${pct}%)` : ''}</span>`;
  }
  const pair = (k, cur, prev, fmt, money) => `<div class="d24-now">${show(cur, fmt)}</div><div class="d24-was">${A.ui.esc(A.ui.dshort(k.prev))}: ${show(prev, fmt)} ${change(cur, prev, money)}</div>`;
  const BEFORE = value(null, 'before');
  const sideOf = (x, side) => (x[side].before ? null : x[side]);
  const pick = (x, side, f) => { const s = sideOf(x, side); return s ? f(s) : BEFORE; };

  // "Google $40.28 · Meta $19.47 …" for one day: Google and Meta always, the other platforms when they spent.
  function platformLine(platforms, also = {}) {
    const U = A.ui;
    return PLATFORMS.filter((p) => p.always || (platforms[p.base] && platforms[p.base].v) || also[p.base])
      .map((p) => `${p.short} ${show(platforms[p.base], U.money)}`).join(' · ');
  }

  function channelRows(k, x) {
    const rows = [], latam = x.c.key === 'latam';
    const people = (side, metric, key) => {
      const s = sideOf(x, side);
      if (!s) return BEFORE;
      const m = s.byChannel[metric];
      return m ? value(m.get(key) || 0, s[metric].st) : value(null, s[metric].st === 'off' ? 'off' : 'waiting');
    };
    for (const ch of CHANNELS) {
      const p = ch.platform ? PLATFORMS.find((q) => q.base === ch.platform) : null;
      const spend = p ? { cur: pick(x, 'cur', (s) => s.platforms[p.base]), prev: pick(x, 'prev', (s) => s.platforms[p.base]) } : null;
      const accounts = { cur: people('cur', 'accounts', ch.key), prev: people('prev', 'accounts', ch.key) };
      const projects = { cur: people('cur', 'projects', ch.key), prev: people('prev', 'projects', ch.key) };
      const any = [spend && spend.cur, spend && spend.prev, accounts.cur, accounts.prev, projects.cur, projects.prev].some((v) => v && v.v);
      if (!(p && p.always) && !any) continue;
      rows.push({ name: (latam && ch.latamName) || ch.name, type: ch.type, spend, accounts, projects });
    }
    // The campaign total can hold people the channel split leaves out (LATAM's funnel keeps people with a test UTM).
    const rest = (side, metric) => {
      const s = sideOf(x, side), m = s && s.byChannel[metric];
      if (!s || !m || s[metric].v == null) return null;
      return s[metric].v - [...m.values()].reduce((n, v) => n + v, 0);
    };
    const restAcc = { cur: rest('cur', 'accounts'), prev: rest('prev', 'accounts') }, restProj = { cur: rest('cur', 'projects'), prev: rest('prev', 'projects') };
    if ([restAcc.cur, restAcc.prev, restProj.cur, restProj.prev].some((v) => v)) {
      const v = (n, side, metric) => (n == null ? (sideOf(x, side) ? value(null, 'waiting') : BEFORE) : value(n, sideOf(x, side)[metric].st));
      rows.push({ name: 'Not split by channel', note: 'people in the campaign total with no channel here (LATAM keeps people with a test UTM, as Overview does)', type: '–', spend: null,
        accounts: { cur: v(restAcc.cur, 'cur', 'accounts'), prev: v(restAcc.prev, 'prev', 'accounts') }, projects: { cur: v(restProj.cur, 'cur', 'projects'), prev: v(restProj.prev, 'prev', 'projects') } });
    }
    rows.push({ total: true, name: 'Total', type: '', spend: { cur: pick(x, 'cur', (s) => s.spend), prev: pick(x, 'prev', (s) => s.spend) },
      accounts: { cur: pick(x, 'cur', (s) => s.accounts), prev: pick(x, 'prev', (s) => s.accounts) }, projects: { cur: pick(x, 'cur', (s) => s.projects), prev: pick(x, 'prev', (s) => s.projects) } });
    return rows;
  }

  // Ad spend and accounts by country for one campaign (views/campaignGeo.js countries): the platforms' own country
  // reports, so a campaign that serves several countries shows each one.
  function countryCard(k, x) {
    const U = A.ui, G = A.campaignGeo;
    if (!G || !G.countries) return '';
    const cur = x.cur.before ? { list: [], ready: new Set() } : G.countries(x.c.key, k.day, k.day);
    const was = x.prev.before ? { list: [], ready: new Set() } : G.countries(x.c.key, k.prev, k.prev);
    const byCountry = new Map();
    for (const [side, res] of [['cur', cur], ['prev', was]]) {
      for (const r of res.list) { const o = byCountry.get(r.country) || { country: r.country }; o[side] = r; byCountry.set(r.country, o); }
    }
    const n = (o, side, f) => (o[side] ? Number(o[side][f]) || 0 : 0);
    const metaOf = (o, side) => (o[side] && o[side].by && o[side].by.meta ? o[side].by.meta.spend : 0);
    const googleOf = (o, side) => (o[side] && o[side].by && o[side].by.google_ads ? o[side].by.google_ads.spend : 0);
    const rows = [...byCountry.values()].filter((o) => ['cur', 'prev'].some((s) => n(o, s, 'spend') || n(o, s, 'accounts')))
      .sort((a, b) => (a.country === 'Unknown') - (b.country === 'Unknown') || n(b, 'cur', 'spend') - n(a, 'cur', 'spend') || n(b, 'cur', 'accounts') - n(a, 'cur', 'accounts') || a.country.localeCompare(b.country));
    const ready = new Set([...cur.ready, ...was.ready]);
    const top = rows.slice(0, 20);
    // Each column carries where its sources stand that day: a platform that has not synced the day reads "not synced yet".
    const stateOf = (day, keys) => {
      const live = keys.map((key) => syncState(key, day)).filter((s) => s !== 'off');
      return !live.length ? 'off' : live.every((s) => s === 'waiting') ? 'waiting' : live.some((s) => s !== 'done') ? 'partial' : 'ok';
    };
    const cell = (keys) => ({ cur: stateOf(k.day, keys), prev: stateOf(k.prev, keys) });
    const ST = { spend: cell(['google_ads', 'meta', 'linkedin_ads']), meta: cell(['meta']), google: cell(['google_ads']), accounts: cell(['posthog']) };
    const num = (v, col, side) => { const st = ST[col][side]; if (x[side].before) return BEFORE; return st === 'waiting' || st === 'off' ? value(null, st) : value(v, st); };
    const both = (col, f) => (o) => [num(f(o, 'cur'), col, 'cur'), num(f(o, 'prev'), col, 'prev')];
    const body = !ready.size && !rows.length ? U.empty('Countries not synced yet', 'The ad platforms and PostHog send the country rows with their next sync.')
      : !rows.length ? U.empty(`No ${x.c.name} spend or accounts by country on these days`)
        : U.table([
          { t: 'Country', f: (o) => U.esc(o.country) },
          { t: 'Ad spend', num: 1, f: (o) => pair(k, ...both('spend', (p, s) => n(p, s, 'spend'))(o), U.money, true) },
          { t: 'Meta', num: 1, f: (o) => pair(k, ...both('meta', metaOf)(o), U.money, true) },
          { t: 'Google', num: 1, f: (o) => pair(k, ...both('google', googleOf)(o), U.money, true) },
          { t: 'Accounts', num: 1, f: (o) => pair(k, ...both('accounts', (p, s) => n(p, s, 'accounts'))(o), U.fmt) },
        ], top) + `<p class="card-note">Ad spend by the country each platform reports: Meta the country of the impression, Google Ads the location of the people who saw the ad, LinkedIn Ads the member's country. A campaign that serves several countries (the LATAM Meta campaigns for the Rio de la Plata, the Pacific and other countries) is split by Meta's own country report, not by its name. Reddit Ads has no country split, so this table can add up to less than the campaign's spend. Accounts by the country of the first sign-in (PostHog GeoIP); accounts that never signed in are Unknown.${rows.length > top.length ? ` Top ${top.length} of ${rows.length} countries.` : ''}</p>`;
    return U.details(`${x.c.name} by country`, `${rows.length} ${rows.length === 1 ? 'country' : 'countries'}`, body);
  }

  function render() {
    const U = A.ui, S = A.S;
    const t = today(), day = S.d24Day && S.d24Day <= t ? S.d24Day : yesterday();
    const k = compute(day);
    last = k;
    const isToday = day === t;
    const when = isToday ? `Today so far (${U.dshort(day)})` : day === yesterday() ? `Yesterday (${U.dshort(day)})` : U.dshort(day);
    const dayNote = isToday
      ? `Today is not over: every number is partial and grows with each sync, so the change against ${U.dshort(k.prev)} is not a trend yet.`
      : `${U.dshort(day)} is a closed day. Ad platforms can still adjust the last hours of a day with the next sync.`;
    const controls = `<div class="form-row d24-controls">
        <label class="field" for="d24-day"><span>Day</span><input type="date" id="d24-day" value="${U.esc(day)}" min="${U.esc(A.LAUNCH || '2026-10-01')}" max="${U.esc(t)}" style="width:170px"></label>
        <button type="button" class="btn btn-secondary btn-sm" data-d24="yesterday"${day === yesterday() ? ' aria-pressed="true"' : ''}>${U.icon('calendar-day')} Yesterday</button>
        <button type="button" class="btn btn-secondary btn-sm" data-d24="today"${isToday ? ' aria-pressed="true"' : ''}>${U.icon('clock')} Today so far</button>
        <span class="text-muted d24-asof">${k.asOf ? `Data as of ${U.esc(k.asOf)} (Bogota time), the oldest sync of the sources read` : 'No source has synced yet'}</span>
      </div>`;

    const tot = k.total, camps = k.camps;
    // A platform that spent on the day before stays in the line, so one that has not synced today says so.
    const totalAlso = Object.fromEntries(PLATFORMS.map((p) => [p.base, camps.some((x) => !x.prev.before && x.prev.platforms[p.base].v > 0)]));
    const started = (x) => !x.cur.before || !x.prev.before;
    const byCamp = (f, fmt) => camps.map((x) => `${U.esc(x.c.name)} ${x.cur.before ? `<span class="text-muted">starts ${U.esc(U.dshort(x.c.start))}</span>` : show(f(x.cur), fmt)}`).join(' · ');
    const kpis = U.kpiRow([
      U.kpi({ label: 'Accounts created', source: 'PostHog', hero: true, value: show(tot.cur.accounts, U.fmt), delta: change(tot.cur.accounts, tot.prev.accounts),
        compare: `${U.esc(U.dshort(k.prev))}: ${show(tot.prev.accounts, U.fmt)} · ${byCamp((s) => s.accounts, U.fmt)}` }),
      U.kpi({ label: 'Projects created', source: 'PostHog', value: show(tot.cur.projects, U.fmt), delta: change(tot.cur.projects, tot.prev.projects),
        compare: `${U.esc(U.dshort(k.prev))}: ${show(tot.prev.projects, U.fmt)} · ${byCamp((s) => s.projects, U.fmt)}` }),
      U.kpi({ label: 'Ad spend', source: 'Ads', value: show(tot.cur.spend, U.money), delta: change(tot.cur.spend, tot.prev.spend, true),
        compare: `${U.esc(U.dshort(k.prev))}: ${show(tot.prev.spend, U.money)} · ${platformLine(tot.cur.platforms, totalAlso)} · US dollars, converted at sync` }),
    ], 3);

    const campRows = camps.map((x) => ({ x, name: x.c.name, starts: x.cur.before ? x.c.start : null,
      accounts: [pick(x, 'cur', (s) => s.accounts), pick(x, 'prev', (s) => s.accounts)], projects: [pick(x, 'cur', (s) => s.projects), pick(x, 'prev', (s) => s.projects)],
      spend: [pick(x, 'cur', (s) => s.spend), pick(x, 'prev', (s) => s.spend)], platforms: x.cur.before ? null : x.cur.platforms,
      also: Object.fromEntries(PLATFORMS.map((p) => [p.base, !x.prev.before && x.prev.platforms[p.base].v > 0])) }))
      .concat([{ total: true, name: 'All campaigns', accounts: [tot.cur.accounts, tot.prev.accounts], projects: [tot.cur.projects, tot.prev.projects], spend: [tot.cur.spend, tot.prev.spend], platforms: tot.cur.platforms,
        also: totalAlso }]);
    const campTable = U.card({ title: 'By campaign', sub: `${U.esc(when)} against ${U.esc(U.dshort(k.prev))}`,
      body: U.table([
        { t: 'Campaign', f: (r) => (r.total ? '<b>All campaigns</b>' : `${U.esc(r.name)}${r.starts ? `<div class="text-muted">starts ${U.esc(U.dshort(r.starts))}</div>` : ''}`) },
        { t: 'Accounts created', num: 1, f: (r) => pair(k, r.accounts[0], r.accounts[1], U.fmt) },
        { t: 'Projects created', num: 1, f: (r) => pair(k, r.projects[0], r.projects[1], U.fmt) },
        { t: 'Ad spend', num: 1, f: (r) => pair(k, r.spend[0], r.spend[1], U.money, true) },
        { t: `Spend by platform · ${U.dshort(day)}`, f: (r) => (r.platforms ? platformLine(r.platforms, r.also) : '<span class="text-muted">not started</span>') },
      ], campRows, (r) => (r.total ? 'row-total' : ''))
        + '<p class="card-note">All campaigns: accounts and projects are Overview\'s funnel with every campaign together (people with a test UTM included, as Overview counts them); spend adds the campaigns up.</p>' });

    const channelCards = camps.filter(started).map((x) => {
      const rows = channelRows(k, x);
      const table = U.table([
        { t: 'Channel', f: (r) => (r.total ? '<b>Total</b>' : `${U.esc(r.name)}${r.note ? `<div class="text-muted">${U.esc(r.note)}</div>` : ''}`) },
        { t: 'Type', f: (r) => U.esc(r.type || '') },
        { t: 'Ad spend', num: 1, f: (r) => (r.spend ? pair(k, r.spend.cur, r.spend.prev, U.money, true) : '<span class="text-muted">no ad spend</span>') },
        { t: 'Accounts created', num: 1, f: (r) => pair(k, r.accounts.cur, r.accounts.prev, U.fmt) },
        { t: 'Projects created', num: 1, f: (r) => pair(k, r.projects.cur, r.projects.prev, U.fmt) },
      ], rows, (r) => (r.total ? 'row-total' : ''));
      const rule = x.c.key === 'latam' ? 'every campaign not starting from-rocket, from-lovable or from-anything, untagged visits included' : `campaigns starting ${U.esc(x.c.prefix)}`;
      return `<section class="section">${U.card({ title: `${x.c.name} by channel`, sub: `${U.esc(when)} against ${U.esc(U.dshort(k.prev))} · ${rule}`, body: table })}<div class="detail-group">${countryCard(k, x)}</div></section>`;
    }).join('');

    const notes = U.card({ title: 'Where each number comes from', body: `<ul class="d24-notes">
        <li><b>Accounts created</b>: PostHog, the person's first account_created or $identify, internal excluded, the same number as step 5 of the campaign's funnel. A campaign = the person's first-touch utm_campaign (Rocket from-rocket…, Lovable from-lovable…, Anything.com from-anything…); LATAM = every other person, no UTM included.</li>
        <li><b>Projects created</b>: PostHog project_created, unique projects (one portal user and project), internal excluded, by the same first-touch campaign: step 7 of the funnel. A project can come from an account created earlier.</li>
        <li><b>Ad spend</b>: each ad platform's campaigns of the campaign, in US dollars at the day's rate (Google Ads bills in CAD). Rocket = campaigns starting from-rocket on Google Ads, Meta (every Meta ad account the dashboard reads), LinkedIn Ads and Reddit Ads. LATAM = the platforms' other campaigns, the launch_ Meta campaigns of the Rocket ad account included.</li>
        <li><b>By channel</b>: accounts and projects by the first-touch UTM source and medium of the person (Meta covers Instagram, Facebook, Audience Network, Messenger and Threads); spend by the ad platform. Paid sign-ups that lost their UTM are not in the paid rows.</li>
        <li><b>Days</b>: the sources keep one row per calendar day, so the last 24 hours are read as one day against the day before. Each platform closes its day in its own time zone. "Not synced yet" = the source's last sync is before that day, never a zero; "partial" = the last sync was during that day.</li>
      </ul>` });

    const css = `<style>body[data-page="${PAGE}"] .month-field, body[data-page="${PAGE}"] .range-field, body[data-page="${PAGE}"] .grain-field, body[data-page="${PAGE}"] .test-field { display: none; }
      .d24-controls { margin-bottom: 4px; } .d24-asof { font-size: 12px; align-self: center; } .d24-now { white-space: nowrap; }
      .d24-was { font-size: 11.5px; color: var(--color-text-muted); white-space: nowrap; margin-top: 2px; } .d24-was .delta { margin-left: 4px; padding: 0 6px; font-size: 11px; }
      .d24-partial { font: 500 11px var(--font-body); color: var(--color-warning); } .d24-notes { margin: 0; padding-left: 18px; font-size: 13px; line-height: 1.55; } .d24-notes li { margin-bottom: 6px; }</style>`;
    return css + U.section(`${when} against ${U.dshort(k.prev)}`, `Every campaign: accounts created, projects created and ad spend. ${U.esc(dayNote)}`, controls + kpis, '')
      + `<section class="section">${campTable}</section>`
      + U.section('By channel', 'Each campaign, paid and organic, with its ad spend by platform and its countries', channelCards || U.empty('No campaign had started on these days'))
      + `<section class="section">${notes}</section>`;
  }

  let last = null;
  function mount(el) {
    const set = (d) => { A.S.d24Day = d; A.render(); };
    el.addEventListener('change', (e) => { if (e.target && e.target.id === 'd24-day' && /^\d{4}-\d{2}-\d{2}$/.test(e.target.value)) set(e.target.value); });
    el.addEventListener('click', (e) => { const b = e.target.closest('[data-d24]'); if (b) set(b.dataset.d24 === 'today' ? today() : yesterday()); });
    // The footer and the filter summary describe the dates of the other views: here they say this page's days.
    setTimeout(() => {
      if (!last || document.body.dataset.page !== PAGE) return;
      const U = A.ui, words = `${U.dshort(last.day)} against ${U.dshort(last.prev)}`;
      const sum = document.getElementById('filter-summary');
      if (sum) sum.textContent = `Last 24 hours · ${words}`;
      const foot = document.getElementById('foot');
      if (foot) foot.textContent = `Showing ${words}, every campaign. Internal people and test UTMs are left out of the PostHog numbers. ${last.asOf ? `Data as of ${last.asOf} (Bogota time).` : 'No source has synced yet.'} Think4Ever Growth research.`;
    }, 0);
  }

  A.views[PAGE] = { title: 'Last 24 hours', render, mount };
  A.last24h = { compute, read, channelOf, bogota, syncState, setClock: (fn) => { clock = fn || (() => new Date()); } };
})(window.App);
