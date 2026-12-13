'use strict';
/* Global view (2026-12-11, launch checklist 7.1, 7.3 and 7.4): every campaign together, by country.
   1. Countries and campaigns: sign-ups, projects and ad spend of each country, one column per campaign. The rows are the
      campaign × country rows of the connectors (lib/geo.js): ph_accounts_campaign_geo, ph_projects_campaign_geo and
      ad_spend_campaign_geo. Spend the networks send with no country (Reddit, very small LinkedIn counts) stays in No country,
      so each column adds up to the campaign's own spend.
   2. Launch reads: the sign-ups since the launch opened, at 6:00 pm and at 24 hours, with the accounts that created a
      project, by country, language and campaign (lib/launchReport.js, snapshot launch_accounts).
   3. Test sign-ups: shown one by one with country and language, never part of a total (snapshot launch_tests).
   4. Campaign names: what each ad must carry so this dashboard reads it as Global launch (public/js/launch.js).
   Every time on this page is Bogota time. */
(function (A) {
  const MEASURES = [
    { key: 'signups', name: 'Sign-ups', one: 'sign-up', many: 'sign-ups' },
    { key: 'projects', name: 'Projects', one: 'project', many: 'projects' },
    { key: 'spend', name: 'Ad spend', money: true },
  ];
  const METRIC = { ph_accounts_campaign_geo: 'signups', ph_projects_campaign_geo: 'projects', ad_spend_campaign_geo: 'spend' };
  const PERIODS = [['range', 'Selected dates'], ['today', 'Today'], ['yesterday', 'Yesterday']];
  const KEYS = { period: 't4e-growth-global-period', measure: 't4e-growth-global-measure' };
  const BY = [['all', 'All three', ['country', 'language', 'campaign', 'key']], ['country', 'Country', ['country']], ['language', 'Language', ['language']], ['campaign', 'Campaign', ['campaign', 'key']]];
  const UNKNOWN = 'Unknown', TOP = 12, READ_ROWS = 20;
  // Choices that last until the page is reloaded; period and measure are kept in the browser.
  const state = { read: '', by: 'all', scope: 'all', more: false };

  const plural = (n, one, many) => `${A.ui.fmt(n)} ${n === 1 ? one : many}`;
  const seg = (label, attr, options, current) => `<div class="seg" role="group" aria-label="${A.ui.esc(label)}">${options.map(([k, t]) => `<button type="button" class="btn btn-ghost btn-sm" data-gv="${attr}" data-v="${A.ui.esc(k)}" aria-pressed="${k === current}">${A.ui.esc(t)}</button>`).join('')}</div>`;

  /* ---------- Bogota times ---------- */
  const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
  const clock = (at) => { const h = +at.slice(11, 13); return `${h % 12 || 12}:${at.slice(14, 16)} ${h < 12 ? 'am' : 'pm'}`; };
  const when = (at) => `${DAYS[new Date(`${at.slice(0, 10)}T12:00:00Z`).getUTCDay()]} ${A.ui.dshort(at)}, ${clock(at)}`;
  const synced = (key) => { const s = A.D.source(key), ms = Date.parse((s && s.last_sync) || ''); return Number.isFinite(ms) ? when(A.launch.bogota(ms)) : ''; };

  /* ---------- 1. Countries and campaigns ---------- */
  function period() {
    const S = A.S, U = A.ui, p = A.store(KEYS.period), today = A.launch.bogota().slice(0, 10);
    if (p === 'today') return { key: p, from: today, to: today };
    if (p === 'yesterday') { const d = U.addDays(today, -1); return { key: p, from: d, to: d }; }
    return { key: 'range', from: S.from, to: S.to };
  }
  const measureOf = () => MEASURES.find((m) => m.key === A.store(KEYS.measure)) || MEASURES[0];
  // Global launch first: it is the campaign this page was made for. The others keep the sidebar's order.
  const campaigns = () => [...A.channels.CAMPAIGNS].sort((a, b) => (b.key === 'global') - (a.key === 'global'));
  const zero = () => ({ signups: 0, projects: 0, spend: 0 });
  const blank = (country) => ({ country, total: zero(), by: {} });
  const addTo = (into, v) => { for (const f of Object.keys(into)) into[f] += v[f]; };

  function matrix(from, to) {
    const rows = new Map(), all = blank(''), ready = new Set();
    const at = (country) => { if (!rows.has(country)) rows.set(country, blank(country)); return rows.get(country); };
    const put = (row, camp, f, v) => { row.total[f] += v; (row.by[camp] = row.by[camp] || zero())[f] += v; };
    for (const r of A.D.M()) {
      const f = r.dim === 'campaign_country' ? METRIC[r.metric] : null;
      if (!f) continue;
      ready.add(f);
      if (r.date < from || r.date > to) continue;
      const dv = String(r.dim_value || ''), cut = dv.indexOf('|'), camp = dv.slice(0, cut), v = Number(r.value) || 0;
      if (cut < 1 || !v || !A.channels.campaign(camp)) continue;
      put(at(dv.slice(cut + 1) || UNKNOWN), camp, f, v);
      put(all, camp, f, v);
    }
    // What each campaign spent beyond its rows with a country.
    for (const c of A.channels.CAMPAIGNS) {
      const t = A.campaignTotals ? A.campaignTotals(c.key, from, to) : null;
      const rest = t && t.spend ? t.spend - ((all.by[c.key] && all.by[c.key].spend) || 0) : 0;
      if (rest < 0.01) continue;
      put(at(UNKNOWN), c.key, 'spend', rest);
      put(all, c.key, 'spend', rest);
    }
    return { rows: [...rows.values()], all, ready };
  }

  // One cell: the chosen measure, with the other two under it when there is something to say.
  function cell(v, m, tint) {
    if (!v || (!v.signups && !v.projects && !v.spend)) return '<span class="gv-none" aria-label="None">–</span>';
    const show = (x) => (x.money ? A.ui.money(v[x.key]) : A.ui.fmt(v[x.key]));
    const rest = MEASURES.filter((x) => x !== m && v[x.key]).map((x) => (x.money ? show(x) : plural(v[x.key], x.one, x.many)));
    return `<div class="gv-cell"${tint ? ` style="--tint:${tint}%"` : ''}><b>${show(m)}</b>${rest.length ? `<small>${rest.join(' · ')}</small>` : ''}</div>`;
  }

  function matrixCard() {
    const U = A.ui, p = period(), m = measureOf(), { rows, all, ready } = matrix(p.from, p.to), camps = campaigns();
    const value = (x) => (!ready.has(x.key) && !all.total[x.key] ? '–' : x.money ? U.money(all.total[x.key]) : U.fmt(all.total[x.key]));
    const figures = `<div class="gv-figures" role="group" aria-label="Order the table by">${MEASURES.map((x) => `<button type="button" data-gv="measure" data-v="${x.key}" aria-pressed="${x === m}"><span>${x.name}</span><b>${value(x)}</b></button>`).join('')}</div>`;
    const right = seg('Period', 'period', PERIODS, p.key), title = `${U.win(p.from, p.to)}${p.key === 'today' ? ' so far' : ''}`;
    if (!rows.length) {
      return U.card({ cls: 'gv-matrix', title, sub: 'No activity', right, body: figures + U.empty('No sign-ups, projects or ad spend in these dates', p.key === 'today' ? 'Sources sync every 6 hours. Sync now in Data Sources brings the latest numbers.' : 'Pick other dates at the top.', 'map-location-dot') });
    }
    const known = rows.filter((r) => r.country !== UNKNOWN)
      .sort((a, b) => b.total[m.key] - a.total[m.key] || b.total.signups - a.total.signups || b.total.spend - a.total.spend || a.country.localeCompare(b.country));
    const top = state.more ? known : known.slice(0, TOP), rest = state.more ? [] : known.slice(TOP);
    // The tint is the share of the strongest cell, on a log scale so one big country does not hide the others.
    const max = Math.log1p(Math.max(0, ...known.flatMap((r) => Object.values(r.by).map((v) => v[m.key]))));
    const tint = (v) => (v && v[m.key] > 0 && max > 0 ? Math.max(4, Math.round((Math.log1p(v[m.key]) / max) * 24)) : 0);
    const other = blank('');
    for (const r of rest) {
      addTo(other.total, r.total);
      for (const [k, v] of Object.entries(r.by)) addTo(other.by[k] = other.by[k] || zero(), v);
    }
    const line = (name, r, cls = '', shade = false) => `<tr class="${cls}"><th scope="row">${name}</th><td>${cell(r.total, m)}</td>${camps.map((c) => `<td>${cell(r.by[c.key], m, shade ? tint(r.by[c.key]) : 0)}</td>`).join('')}</tr>`;
    const head = `<tr><th scope="col">Country</th><th scope="col">All campaigns</th>${camps.map((c) => { const go = c.key === 'latam' ? 'executive' : `${c.key}/executive`; return `<th scope="col"><a href="#${go}" data-go="${go}">${U.esc(c.name)}</a></th>`; }).join('')}</tr>`;
    const body = line('All countries', all, 'gv-total')
      + top.map((r) => line(U.esc(r.country), r, '', true)).join('')
      + (rest.length ? line(`<button type="button" class="gv-link" data-gv="more" data-v="1">${plural(rest.length, 'more country', 'more countries')}</button>`, other, 'gv-rest') : '')
      + rows.filter((r) => r.country === UNKNOWN).map((r) => line('No country', r, 'gv-rest')).join('');
    const pending = !ready.has('projects') ? ' Projects by country arrive with the next PostHog sync.' : '';
    const syncs = [['PostHog', 'posthog'], ['Google Ads', 'google_ads'], ['Meta', 'meta'], ['LinkedIn Ads', 'linkedin_ads']].map(([n, k]) => [n, synced(k)]).filter(([, t]) => t).map(([n, t]) => `${n} ${t}`).join(' · ');
    const note = `<p class="card-note">Sign-ups are accounts created, by the person's first campaign and the country of their first sign-in. Projects are unique projects, with the country of the person who created them. Ad spend is in US dollars, by the country of the person who saw the ad. No country holds people with no location and the spend that networks send without one, like Reddit. Team accounts and tests are left out.${pending}</p>${syncs ? `<p class="card-note">Last sync, Bogotá time: ${U.esc(syncs)}. Sources sync every 6 hours.</p>` : ''}`;
    const less = state.more && known.length > TOP ? `<button type="button" class="btn btn-ghost btn-sm" data-gv="more" data-v="">Show the first ${TOP} countries</button>` : '';
    return U.card({ cls: 'gv-matrix', title, sub: `${plural(known.length, 'country', 'countries')} with activity`, right,
      body: `${figures}<div class="tbl-wrap"><table><thead>${head}</thead><tbody>${body}</tbody></table></div>${less}${note}` });
  }

  /* ---------- 2. Launch reads ---------- */
  function stored() {
    const snaps = ((A.S.data && A.S.data.snapshots) || []).filter((s) => s.source === 'posthog');
    const head = snaps.filter((s) => s.key === 'launch_accounts').sort((a, b) => String(b.pulled_at || '').localeCompare(String(a.pulled_at || '')))[0];
    const cov = (head && head.rows && head.rows[0]) || null;
    if (!cov || !cov.available) return { ok: false, reason: cov && cov.reason };
    const part = (re) => snaps.filter((s) => re.test(s.key) && s.from === head.from && s.to === head.to).flatMap((s) => s.rows || []);
    return { ok: true, cov, asOf: cov.as_of, rows: part(/^launch_accounts_\d+$/), tests: part(/^launch_tests$/) };
  }
  // The read to open first: the last one whose time has come. Before the launch, the last 24 hours, so the numbers can be checked.
  function currentRead(now) {
    if (state.read) return state.read;
    const past = A.launch.READS.filter((r) => now >= r.at);
    return past.length ? past[past.length - 1].key : 'last';
  }
  // The launch clock: one line from the opening to the 24-hour read, filled up to the last data. Each stretch is a read.
  function track(data, now, current) {
    const L = A.launch, U = A.ui, edges = [L.START, ...L.READS.map((r) => r.at)], ms = (at) => Date.parse(`${at.replace(' ', 'T')}:00Z`);
    const word = { upcoming: 'Upcoming', waiting: 'Needs a sync', ready: 'Ready' };
    const parts = L.READS.map((r, i) => {
      const a = ms(edges[i]), b = ms(r.at), done = data.ok ? Math.max(0, Math.min(1, (ms(data.asOf) - a) / (b - a))) : 0, st = L.readState(r, data.asOf, now);
      return `<button type="button" class="gv-read is-${st}" data-gv="read" data-v="${r.key}" aria-pressed="${r.key === current}" style="--w:${Math.round((b - a) / 3600e3)}"><i aria-hidden="true"><i style="width:${(done * 100).toFixed(1)}%"></i></i><b>${U.esc(r.name)}</b><span>${U.esc(when(r.at))}</span><small>${word[st]}</small></button>`;
    }).join('');
    return `<div class="gv-track"><div class="gv-start"><i aria-hidden="true"></i><b>Launch opens</b><span>${U.esc(when(L.START))}</span></div>${parts}</div>`;
  }
  const rate = (p, n) => (n ? A.ui.pct(p / n, 0) : '–');
  const campName = (key) => (A.channels.campaign(key) || {}).name || key;
  const countryCell = (v) => (v && v !== UNKNOWN ? A.ui.esc(v) : '<span class="text-muted">No country</span>');
  const languageCell = (v) => (v ? A.ui.esc(A.launch.languageName(v)) : '<span class="text-muted">Unknown</span>');
  const campaignCell = (g) => `${g.campaign ? `<code>${A.ui.esc(g.campaign)}</code>` : '<span class="text-muted">No campaign</span>'} <small>${g.campaign ? A.ui.esc(campName(g.key)) : g.key === 'latam' && 'signups' in g ? 'counted in LATAM' : ''}</small>`;
  // The read in words, in English, ready to paste in a message.
  function summary(title, t, rows, win, keep) {
    const L = A.launch, top = (dim, name) => L.tally(rows, { ...win, keep, dims: [dim] }).groups.slice(0, 3).map((g) => `${name(g[dim])} ${A.ui.fmt(g.signups)}`).join(', ');
    const first = `${title}: ${plural(t.signups, 'sign-up', 'sign-ups')}, ${plural(t.projects, 'account', 'accounts')} with a project${t.signups ? ` (${rate(t.projects, t.signups)})` : ''}.`;
    return t.signups ? `${first} Top countries: ${top('country', (v) => (v && v !== UNKNOWN ? v : 'no country'))}. Languages: ${top('language', L.languageName)}. Campaigns: ${top('key', campName)}.` : first;
  }
  function readsCard() {
    const U = A.ui, L = A.launch, now = L.bogota(), data = stored(), current = currentRead(now);
    const read = L.READS.find((r) => r.key === current), st = read ? L.readState(read, data.asOf, now) : 'ready';
    const right = `<div class="seg"><button type="button" class="btn btn-ghost btn-sm" data-gv="read" data-v="last" aria-pressed="${!read}">Last 24 hours</button></div>`;
    const sub = !data.ok ? 'Bogotá time' : `Data up to ${U.esc(when(data.asOf))}, Bogotá time${data.cov.stale ? ' · the last sync failed, so these are the numbers before it' : ''}`;
    const card = (body) => U.card({ cls: 'gv-reads', title: 'Sign-ups and accounts with a project', sub, right, body: track(data, now, read ? read.key : '') + body });
    const sync = `<button type="button" class="btn btn-secondary btn-sm" data-go="sources">${U.icon('database')} Open Data Sources</button>`;
    if (!data.ok) return card(U.empty('Waiting for the next PostHog sync', data.reason ? U.esc(data.reason) : 'It brings the sign-ups by hour, country, language and campaign.', 'clock'));
    if (st === 'upcoming') return card(`<div class="empty-state slim"><b>${U.esc(read.name)} opens ${U.esc(when(read.at))}</b><span>Press Sync now for PostHog right after ${U.esc(clock(read.at))}, so the read has every sign-up up to then.</span>${sync}</div>`);
    const end = L.addHours(`${data.asOf.slice(0, 13)}:00`, 1), win = read ? { from: L.START, to: read.at } : { from: L.addHours(end, -24), to: end };
    const keep = state.scope === 'global' ? (r) => r.key === 'global' : () => true;
    const by = BY.find((b) => b[0] === state.by) || BY[0], t = L.tally(data.rows, { ...win, keep, dims: by[2] });
    const wait = st === 'waiting' ? `<div class="gv-wait"><span>The data stops at ${U.esc(when(data.asOf))}, before this read. Press Sync now for PostHog to complete it.</span>${sync}</div>` : '';
    const title = `${read ? `${read.name}, ${when(read.at)}` : `Last 24 hours, up to ${when(data.asOf)}`} Bogotá${state.scope === 'global' ? ', Global launch only' : ''}${st === 'waiting' ? `, partial up to ${when(data.asOf)}` : ''}`;
    const nums = `<dl class="gv-nums"><div><dt>Sign-ups</dt><dd>${U.fmt(t.signups)}</dd></div><div><dt>Accounts with a project</dt><dd>${U.fmt(t.projects)}</dd></div><div><dt>Share with a project</dt><dd>${rate(t.projects, t.signups)}</dd></div></dl>`;
    const words = `<div class="gv-summary"><p data-gv-text>${U.esc(summary(title, t, data.rows, win, keep))}</p><button type="button" class="btn btn-secondary btn-sm" data-gv="copy">${U.icon('copy', 'fa-regular')} Copy summary</button></div>`;
    const tools = `<div class="gv-tools">${seg('Break down by', 'by', BY.map(([k, n]) => [k, n]), by[0])}${seg('Campaigns', 'scope', [['all', 'All campaigns'], ['global', 'Global launch only']], state.scope)}</div>`;
    const cols = [
      { dim: 'country', t: 'Country', f: (g) => countryCell(g.country) },
      { dim: 'language', t: 'Language', f: (g) => languageCell(g.language) },
      { dim: 'campaign', t: 'Campaign', f: campaignCell },
    ].filter((c) => by[2].includes(c.dim)).concat([
      { t: 'Sign-ups', num: 1, f: (g) => U.fmt(g.signups) },
      { t: 'Accounts with a project', num: 1, f: (g) => U.fmt(g.projects) },
      { t: 'Share with a project', num: 1, f: (g) => rate(g.projects, g.signups) },
    ]);
    const table = !t.groups.length ? U.empty('No sign-ups in this window', state.scope === 'global' ? 'No account came from a Global launch campaign yet.' : 'Nobody created an account in these hours.', 'user-plus')
      : U.table(cols, t.groups.slice(0, READ_ROWS)) + (t.groups.length > READ_ROWS ? U.details('The other rows', t.groups.length - READ_ROWS, U.table(cols, t.groups.slice(READ_ROWS))) : '');
    const source = data.cov.language_source === 'hubspot' ? 'Language is the one the portal saved for the account in HubSpot. The Japanese page saves English, so there the campaign name decides' : 'HubSpot could not be read in the last sync, so language comes from the campaign name only';
    const note = `<p class="card-note">A sign-up counts in the hour the account was created. An account with a project created its first project before the end of the window. ${source}. Team accounts and tests are left out.${data.cov.truncated ? ' The report reached its row limit, so the oldest sign-ups may be missing.' : ''}</p>`;
    return card(wait + nums + words + tools + table + note);
  }

  /* ---------- 3. Test sign-ups ---------- */
  function testsCard() {
    const U = A.ui, L = A.launch, data = stored(), tests = (data.ok ? data.tests : []).filter((t) => String(t.at || '') >= L.TESTS_FROM);
    const links = U.details('Test links', `${L.LANGUAGES.length} languages`, U.table([
      { t: 'Language', f: (l) => U.esc(l.name) },
      { t: 'Link', f: (l) => `<code class="gv-code">${U.esc(L.testLink(l))}</code>` },
      { t: '', f: (l) => `<button type="button" class="btn btn-ghost btn-sm" data-gv="copy-link" data-v="${U.esc(L.testLink(l))}" aria-label="Copy the ${U.esc(l.name)} test link">Copy</button>` },
    ], L.LANGUAGES) + '<p class="card-note gv-pad">Open each link in a new private window: the browser keeps the first campaign it saw. The link keeps the real campaign name and marks the visit as a test.</p>');
    if (!data.ok) return U.card({ cls: 'gv-tests', title: 'Test sign-ups', sub: 'Never counted in any total', body: U.empty('Waiting for the next PostHog sync', 'Tests appear here with their language and country.', 'flask') + links });
    const seen = new Set(tests.map((t) => t.language)), left = L.LANGUAGES.filter((l) => !seen.has(l.key));
    const langs = `<ul class="gv-langs" aria-label="Landing languages tested">${L.LANGUAGES.map((l) => `<li class="${seen.has(l.key) ? 'on' : ''}">${U.icon(seen.has(l.key) ? 'circle-check' : 'circle', seen.has(l.key) ? 'fa-solid' : 'fa-regular')}${U.esc(l.name)}<span class="sr-only">${seen.has(l.key) ? ' tested' : ' not tested'}</span></li>`).join('')}</ul>`;
    const table = !tests.length ? U.empty('No test sign-ups yet', 'Use the test links below, then sync PostHog.', 'flask') : U.table([
      { t: 'Signed up', f: (r) => U.esc(when(r.at)) },
      { t: 'Language', f: (r) => languageCell(r.language) },
      { t: 'Country', f: (r) => countryCell(r.country) },
      { t: 'Campaign', f: campaignCell },
      { t: 'Source / medium', f: (r) => U.esc(`${r.source || 'none'} / ${r.medium || 'none'}`) },
      { t: 'Why it is a test', f: (r) => (r.why === 'utm' ? 'Test link' : 'Team account') },
      { t: 'Project', f: (r) => (r.project ? 'Yes' : 'No') },
    ], tests.slice(0, 50));
    const note = '<p class="card-note">A test is a sign-up with utm_medium qa, test or prueba, or a team account. These rows are never added to sign-ups, projects or the reads.</p>';
    return U.card({ cls: 'gv-tests', title: 'Test sign-ups', sub: `${plural(tests.length, 'test', 'tests')} since ${when(L.TESTS_FROM)} · ${left.length ? `${left.length} of ${L.LANGUAGES.length} languages still to test` : 'every landing language tested'} · never counted in any total`, body: langs + table + note + links });
  }

  /* ---------- 4. Campaign names ---------- */
  const csv = () => [['language', 'network', 'utm_campaign', 'utm_source', 'utm_medium', 'link'], ...A.launch.NAMES.map((n) => [n.market, A.launch.NETWORKS.find((x) => x.key === n.network).name, n.campaign, n.source, n.medium, n.link])]
    .map((r) => r.map((v) => `"${String(v).replace(/"/g, '""')}"`).join(',')).join('\n');
  function namesCard() {
    const U = A.ui, L = A.launch, of = (l, n) => L.NAMES.find((x) => x.market === l.name && x.network === n.key);
    const table = U.table([{ t: 'Language', f: (l) => U.esc(l.name) }, ...L.NETWORKS.map((n) => ({ t: n.name, f: (l) => { const name = of(l, n); return name ? `<code class="gv-code">${U.esc(name.campaign)}</code>` : '<span class="text-muted">As English</span>'; } }))], L.MARKETS);
    return U.card({ cls: 'gv-names', title: 'Campaign names', sub: 'One per language and network, India apart', right: `<button type="button" class="btn btn-secondary btn-sm" data-gv="csv">${U.icon('download')} Download names and links</button>`,
      body: `${table}<p class="card-note">The country or group code in a launch_ campaign gives its region: glb, es (Spain), pt (Portugal), arabic and the other codes outside LATAM count as Global launch; ar (Argentina), br (Brazil), co, mx, latam, rioplata and the other LATAM codes stay in LATAM. The page sets the No ad name by itself when a visit has no campaign; with no code the page decides (/es/start and the Brazil page are LATAM), and with no page that decides it is Global.</p>` });
  }

  function render() {
    const U = A.ui;
    return U.section('Countries and campaigns', 'Every campaign side by side. Pick a figure to order the table by it', matrixCard())
      + U.section('Launch reads', `Everyone who signed up since ${U.esc(when(A.launch.START))}, and how many already have a project`, readsCard())
      + U.section('Launch checks', 'Test sign-ups, and the names every ad must carry', `<div class="gv-stack">${testsCard()}${namesCard()}</div>`);
  }
  async function copy(text) {
    try { await navigator.clipboard.writeText(text); A.ui.toast('Copied'); } catch (e) { A.ui.toast('Copy is blocked in this browser. Select the text and copy it.', 'error'); }
  }
  function mount(el) {
    el.addEventListener('click', (e) => {
      const b = e.target.closest('[data-gv]');
      if (!b) return;
      const k = b.dataset.gv, v = b.dataset.v;
      if (k === 'copy') { copy(el.querySelector('[data-gv-text]').textContent); return; }
      if (k === 'copy-link') { copy(v); return; }
      if (k === 'csv') { A.ui.download('global-campaign-names.csv', csv()); return; }
      if (KEYS[k]) A.store(KEYS[k], v); else if (k === 'more') state.more = !!v; else state[k] = v;
      el.innerHTML = render();
      const again = [...el.querySelectorAll(`[data-gv="${k}"]`)].find((x) => x.dataset.v === v) || el.querySelector(`[data-gv="${k}"]`);
      if (again) again.focus({ preventScroll: true });
    });
  }
  A.views.global = { title: 'Global view', render, mount };
  A.globalMatrix = matrix; // for tests
})(window.App);
