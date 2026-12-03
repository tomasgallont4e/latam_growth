'use strict';
// Rocket migration campaign: the Rocket view (public/js/views/rocket.js) and its "Copy readout" text for the
// LATAM Daily. Every campaign whose utm_campaign starts with from-rocket (public/js/channels.js
// isRocketCampaign), whatever the channel. Reads only stored rows: metric rows, snapshots and source states as
// api/data returns them, so the tests run the same code as the browser.
//
//   Landing visits    GA4 sessions that landed on /rocket or /rocket/es (rocket_sessions). Sessions from a
//                     from-rocket link that landed on another page (blog guide, main site) are counted apart.
//   Sign-up starts    GA4 people per day who chose Continue with Google or sent the email form on a /rocket
//                     page (rocket_signup_start), summed over the days.
//   Accounts          PostHog accounts (first account_created or $identify per person) whose first-touch
//                     utm_campaign starts with from-rocket, internal and tests excluded (ph_accounts_utm).
//                     Undercounted while registration reads the UTM only from the URL and not from the
//                     t4e_utm_first cookie.
//   Projects          PostHog project_created by those accounts (rocket_projects). Under review.
//   Ad spend          ad_spend of every from-rocket campaign in any ad source, stored in US$ at sync (lib/fx.js).
//   Cost per account  ad spend / accounts, same window.
// Honesty rules: a source that has not synced is "not synced", never 0; tests (channels.isTest) are left out
// everywhere; the readout carries each figure with its source and no recommendation.
(function (factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('./channels'));
  else window.App.rocket = factory(window.App.channels);
})(function (channels) {
  // First day of the campaign calendar (Tuesday Dec 1 to Thursday Dec 31, 2026).
  const SINCE = '2026-12-01';
  // Bogotá is UTC-5 all year (no daylight saving).
  const BOGOTA_OFFSET_HOURS = -5;
  const FIXED_SYNC_LABEL = 'weekdays at 4:30 pm Bogotá, every source except Clarity';
  const UNDERCOUNT_NOTE = 'Accounts by first-touch utm_campaign are undercounted while registration reads the UTM only from the URL and not from the t4e_utm_first cookie: a person who browses the site before signing up keeps no campaign.';
  const AD_SOURCES = ['google_ads', 'meta', 'linkedin_ads'];
  const PLATFORMS = { google_ads: 'Google Ads', google_ads_rocket: 'Google Ads', meta: 'Meta Ads', linkedin_ads: 'LinkedIn Ads' };
  const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const DAY = /^\d{4}-\d{2}-\d{2}$/;
  const num = (v) => (Number.isFinite(Number(v)) ? Number(v) : 0);
  const low = (v) => String(v == null ? '' : v).trim().toLowerCase();
  const shown = (v) => String(v == null ? '' : v).trim() || '(not set)';
  const addDays = (iso, n) => { const d = new Date(`${iso}T12:00:00Z`); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
  const days = (from, to) => { const out = []; for (let d = from; d <= to && out.length < 400; d = addDays(d, 1)) out.push(d); return out; };

  // 'en' for /rocket, 'es' for /rocket/es, null for any other page. Query string, hash and trailing slash ignored.
  function landingLang(page) {
    const p = low(page).replace(/[?#].*$/, '').replace(/\/+$/, '');
    if (p === '/rocket/es' || p.startsWith('/rocket/es/')) return 'es';
    if (p === '/rocket' || p.startsWith('/rocket/')) return 'en';
    return null;
  }
  function platformOf(source) {
    const s = low(source);
    if (PLATFORMS[s]) return PLATFORMS[s];
    if (s.startsWith('reddit')) return 'Reddit Ads';
    if (s === 'x' || s.startsWith('x_') || s.startsWith('twitter')) return 'X Ads';
    return String(source || 'Ads');
  }

  // Bogotá clock of an ISO time, floored to the hour: { date, label: 'Dec 4, 4:00 pm' }.
  function bogotaHour(iso) {
    const t = Date.parse(iso || '');
    if (!Number.isFinite(t)) return null;
    const d = new Date(t + BOGOTA_OFFSET_HOURS * 3600e3);
    const h = d.getUTCHours();
    const clock = `${h % 12 === 0 ? 12 : h % 12}:00 ${h < 12 ? 'am' : 'pm'}`;
    return { date: d.toISOString().slice(0, 10), label: `${MON[d.getUTCMonth()]} ${d.getUTCDate()}, ${clock}` };
  }
  const dshort = (iso) => (DAY.test(iso || '') ? `${MON[+iso.slice(5, 7) - 1]} ${+iso.slice(8, 10)}` : '');
  const int = (n) => Math.round(num(n)).toLocaleString('en-US');
  const usd = (n) => `US$${num(n).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
  const pct = (a, b) => (b > 0 ? `${Math.round((a / b) * 100)}%` : null);

  function build(input = {}) {
    const metrics = input.metrics || [];
    const snapshots = input.snapshots || [];
    const sources = input.sources || [];
    const to = input.to;
    const from = DAY.test(input.from || '') && input.from > SINCE ? input.from : SINCE;
    if (!DAY.test(to || '') || to < from) return { status: 'pending', from, to: to || null, since: SINCE };
    const inWindow = (d) => DAY.test(d || '') && d >= from && d <= to;
    const isTest = (r) => channels.isTest({ source: r.source, medium: r.medium, campaign: r.campaign });

    const stamp = (s) => String(s.pulled_at || s._at || s.to || '');
    const latest = (source, key) => snapshots.filter((s) => s.source === source && s.key === key).sort((a, b) => stamp(b).localeCompare(stamp(a)))[0] || null;
    const chunkRows = (head, key) => {
      if (!head) return [];
      const prefix = `${key}_`;
      const index = (s) => Number(String(s.key).slice(prefix.length));
      return snapshots
        .filter((s) => s.source === head.source && String(s.key || '').startsWith(prefix) && /^\d+$/.test(String(s.key).slice(prefix.length)) && s.from === head.from && s.to === head.to)
        .sort((a, b) => index(a) - index(b))
        .flatMap((s) => s.rows || []);
    };
    // { status: loaded | unavailable | not_synced, head, rows }
    const read = (source, key) => {
      const head = latest(source, key);
      const cov = head && head.rows && head.rows[0];
      if (!cov) return { status: 'not_synced', head: null, rows: [], pulled_at: null };
      if (cov.available !== true) return { status: 'unavailable', head, rows: [], pulled_at: stamp(head), reason: cov.reason || null };
      return { status: 'loaded', head, rows: chunkRows(head, key), pulled_at: stamp(head), coverage: cov };
    };

    const daily = new Map(days(from, to).map((d) => [d, { date: d, visits: 0, other_pages: 0, starts: 0, accounts: 0, projects: 0, project_accounts: 0, spend: 0 }]));
    const groups = new Map();
    const group = (source, medium) => {
      const key = `${low(source)}|${low(medium)}`;
      if (!groups.has(key)) groups.set(key, { source: shown(source), medium: shown(medium), visits: 0, other_pages: 0, starts: 0, accounts: 0, projects: 0 });
      return groups.get(key);
    };

    // ---------- GA4: landing visits
    const sess = read('ga4', 'rocket_sessions');
    const visits = { status: sess.status, total: null, en: null, es: null, other_pages: null, truncated: !!(sess.coverage && sess.coverage.truncated), pulled_at: sess.pulled_at };
    if (sess.status === 'loaded') {
      Object.assign(visits, { total: 0, en: 0, es: 0, other_pages: 0 });
      for (const r of sess.rows) {
        if (!inWindow(r.date) || isTest(r)) continue;
        const n = num(r.sessions), lang = landingLang(r.page);
        if (lang) {
          visits.total += n; visits[lang] += n;
          daily.get(r.date).visits += n; group(r.source, r.medium).visits += n;
        } else if (channels.isRocketCampaign(r.campaign)) {
          visits.other_pages += n;
          daily.get(r.date).other_pages += n; group(r.source, r.medium).other_pages += n;
        }
      }
    }

    // ---------- GA4: sign-up starts on /rocket
    const st = read('ga4', 'rocket_signup_start');
    const starts = { status: st.status, total: null, pulled_at: st.pulled_at };
    if (st.status === 'loaded') {
      starts.total = 0;
      for (const r of st.rows) {
        if (!inWindow(r.date) || isTest(r) || !landingLang(r.page)) continue;
        const n = num(r.users);
        starts.total += n; daily.get(r.date).starts += n; group(r.source, r.medium).starts += n;
      }
    }

    // ---------- PostHog: accounts by first-touch campaign (ph_accounts_utm: source|medium|campaign|content)
    const accHead = latest('posthog', 'account_utm_coverage');
    const accCov = accHead && accHead.rows && accHead.rows[0];
    const accRows = metrics.filter((r) => r.source === 'posthog' && r.metric === 'ph_accounts_utm');
    const accStatus = accCov ? (accCov.available === true ? 'loaded' : 'unavailable') : accRows.length ? 'loaded' : 'not_synced';
    const accounts = { status: accStatus, total: null, pulled_at: accHead ? stamp(accHead) : null, by_campaign: {} };
    if (accStatus === 'loaded') {
      accounts.total = 0;
      for (const r of accRows) {
        if (!inWindow(r.date)) continue;
        const [source, medium, campaign] = String(r.dim_value || '').split('|');
        if (!channels.isRocketCampaign(campaign) || channels.isTest({ source, medium, campaign })) continue;
        const n = num(r.value);
        accounts.total += n; daily.get(r.date).accounts += n; group(source, medium).accounts += n;
        accounts.by_campaign[low(campaign)] = (accounts.by_campaign[low(campaign)] || 0) + n;
      }
    }

    // ---------- PostHog: projects by those accounts (under review)
    const pr = read('posthog', 'rocket_projects');
    const projects = { status: pr.status, under_review: true, projects: null, accounts: null, event: (pr.head && pr.head.rows[0] && pr.head.rows[0].event) || 'project_created', pulled_at: pr.pulled_at };
    if (pr.status === 'loaded') {
      projects.projects = 0; projects.accounts = 0;
      for (const r of pr.rows) {
        if (!inWindow(r.date) || isTest(r) || !channels.isRocketCampaign(r.campaign)) continue;
        projects.projects += num(r.projects); projects.accounts += num(r.accounts);
        const d = daily.get(r.date); d.projects += num(r.projects); d.project_accounts += num(r.accounts);
        group(r.source, r.medium).projects += num(r.projects);
      }
    }

    // ---------- Ad spend, impressions and clicks of every from-rocket campaign, any ad source (US$ at sync)
    const adRows = metrics.filter((r) => /^ad_(spend|impressions|clicks)$/.test(r.metric) && r.dim === 'campaign' && channels.isRocketCampaign(r.dim_value));
    const campaigns = new Map();
    let spendTotal = 0, spendRows = 0;
    for (const r of adRows) {
      if (!inWindow(r.date)) continue;
      spendRows++;
      const platform = platformOf(r.source);
      const key = `${low(r.dim_value)}|${platform}`;
      if (!campaigns.has(key)) campaigns.set(key, { campaign: String(r.dim_value).trim(), platform, spend: 0, impressions: 0, clicks: 0 });
      const c = campaigns.get(key), n = num(r.value);
      if (r.metric === 'ad_spend') { c.spend += n; spendTotal += n; daily.get(r.date).spend += n; }
      else if (r.metric === 'ad_impressions') c.impressions += n;
      else c.clicks += n;
    }
    // Ad sources with a sync in the window. One whose last sync is more than 12 hours older than the newest (a
    // connector that keeps failing, like an expired token) cannot vouch for "no activity" and does not set the hour.
    const adState = sources.filter((s) => AD_SOURCES.includes(s.key) && Number.isFinite(Date.parse(s.last_sync || '')));
    const newest = Math.max(0, ...adState.map((s) => Date.parse(s.last_sync)));
    const fresh = adState.filter((s) => String(s.last_sync).slice(0, 10) >= from && newest - Date.parse(s.last_sync) <= 12 * 3600e3);
    const contributing = new Set(adRows.filter((r) => inWindow(r.date)).map((r) => (r.source === 'google_ads_rocket' ? 'google_ads' : r.source)));
    const spendStatus = spendRows ? 'loaded' : fresh.length ? 'zero' : 'not_synced';
    const platforms = [...new Set([...campaigns.values()].map((c) => c.platform))];
    const spend = {
      status: spendStatus,
      total: spendStatus === 'not_synced' ? null : Math.round(spendTotal * 100) / 100,
      platforms: platforms.length ? platforms : fresh.length ? [...new Set(fresh.map((s) => platformOf(s.key)))] : ['Google Ads'],
      last_sync: (spendRows ? adState.filter((s) => contributing.has(s.key)) : fresh).map((s) => s.last_sync).sort((a, b) => Date.parse(a) - Date.parse(b))[0] || null,
      by_campaign: [...campaigns.values()].sort((a, b) => b.spend - a.spend).map((c) => {
        const acc = accounts.status === 'loaded' ? (accounts.by_campaign[low(c.campaign)] || 0) : null;
        return { ...c, spend: Math.round(c.spend * 100) / 100, accounts: acc, cost_per_account: acc ? Math.round((c.spend / acc) * 100) / 100 : null };
      }),
    };
    const costPerAccount = spend.total > 0 && accounts.status === 'loaded' && accounts.total > 0 ? Math.round((spend.total / accounts.total) * 100) / 100 : null;

    // Data as of: the oldest sync among the sources read, floored to the hour in Bogotá.
    const stamps = [visits.pulled_at, starts.pulled_at, accounts.pulled_at, projects.pulled_at, spend.last_sync].filter((s) => s && Number.isFinite(Date.parse(s)));
    const asOf = stamps.length ? stamps.sort((a, b) => Date.parse(a) - Date.parse(b))[0] : null;
    const clock = bogotaHour(asOf);

    const bySource = [...groups.values()]
      .filter((g) => g.visits || g.other_pages || g.starts || g.accounts || g.projects)
      .sort((a, b) => b.visits - a.visits || b.accounts - a.accounts || b.starts - a.starts);
    return {
      status: 'loaded', from, to, since: SINCE,
      as_of: asOf, as_of_label: clock ? clock.label : null,
      visits, starts, accounts, projects, spend, cost_per_account: costPerAccount,
      by_source: bySource,
      days: [...daily.values()].reverse(),
    };
  }

  // Top source / medium pairs by a field, "google / cpc 3, reddit / community 2".
  function top(rows, field, n = 3) {
    return rows.filter((r) => r[field] > 0).sort((a, b) => b[field] - a[field]).slice(0, n).map((r) => `${r.source} / ${r.medium} ${int(r[field])}`).join(', ');
  }
  const plural = (n, word) => `${int(n)} ${n === 1 ? word : `${word}s`}`;

  // The readout for the LATAM Daily: English, 4 to 6 bullets, each figure with its value and source, data only.
  function text(r) {
    if (!r || r.status !== 'loaded') return 'Rocket migration campaign readout: no data for this window yet.';
    const asOf = r.as_of_label ? `data as of ${r.as_of_label} Bogotá` : 'no source synced yet';
    const lines = [`**Rocket migration campaign readout, ${dshort(r.from)} to ${dshort(r.to)} (${asOf})**`, ''];
    const notRead = (what, source) => `- ${what}: ${r[source] && r[source].status === 'unavailable' ? 'the last sync could not read this report' : 'not synced yet'}.`;

    const v = r.visits;
    if (v.status === 'loaded') {
      const other = v.other_pages ? `; ${plural(v.other_pages, 'more session')} from from-rocket links landed on other pages` : '';
      const tops = top(r.by_source, 'visits');
      lines.push(`- Landing visits: ${plural(v.total, 'session')} on /rocket (${int(v.en)}) and /rocket/es (${int(v.es)})${other}.${tops ? ` Top sources: ${tops}.` : ''} Source: GA4.`);
    } else lines.push(`${notRead('Landing visits', 'visits')} Source: GA4.`);

    const s = r.starts;
    if (s.status === 'loaded') {
      const share = v.status === 'loaded' ? pct(s.total, v.total) : null;
      lines.push(`- Sign-up starts on /rocket (Continue with Google or the email form): ${int(s.total)}${share ? `, ${share} of landing visits` : ''}. Source: GA4.`);
    } else lines.push(`${notRead('Sign-up starts on /rocket', 'starts')} Source: GA4.`);

    const a = r.accounts;
    if (a.status === 'loaded') {
      const tops = top(r.by_source, 'accounts');
      lines.push(`- Accounts from the campaign (first-touch utm_campaign starting with from-rocket, internal and test accounts excluded): ${int(a.total)}${tops ? ` (${tops})` : ''}; undercounted while registration reads the UTM only from the URL and not from the first-touch cookie. Source: PostHog.`);
    } else lines.push(`${notRead('Accounts from the campaign', 'accounts')} Source: PostHog.`);

    const p = r.projects;
    if (p.status === 'loaded') lines.push(`- Projects created by those accounts: ${int(p.projects)}, by ${plural(p.accounts, 'account')} (${p.event}, definition under review). Source: PostHog.`);
    else lines.push(`${notRead('Projects created by those accounts', 'projects').replace(/\.$/, '')} (definition under review). Source: PostHog.`);

    const sp = r.spend;
    const platforms = sp.platforms.join(', ');
    if (sp.status === 'loaded') {
      const parts = sp.by_campaign.filter((c) => c.spend > 0).map((c) => `${c.campaign} ${usd(c.spend)} on ${c.platform}`).join(', ');
      const cpa = r.cost_per_account != null ? `; cost per account ${usd(r.cost_per_account)}` : a.status === 'loaded' && sp.total > 0 ? '; cost per account: no accounts from the campaign yet' : '';
      lines.push(`- Ad spend: ${usd(sp.total)}${parts ? ` (${parts})` : ''}${cpa}. Source: ${platforms}, in US$ at the ECB daily rate.`);
    } else if (sp.status === 'zero') {
      lines.push(`- Ad spend: ${usd(0)}, no activity in the from-rocket campaigns yet. Source: ${platforms}.`);
    } else lines.push(`- Ad spend: not synced yet. Source: ${platforms}.`);

    // The last day alone, when the window has more than one day and something happened on it.
    const last = r.days[0];
    if (r.from < r.to && last) {
      const bits = [];
      if (v.status === 'loaded') bits.push(`${plural(last.visits, 'landing visit')}`);
      if (s.status === 'loaded') bits.push(`${plural(last.starts, 'sign-up start')}`);
      if (a.status === 'loaded') bits.push(`${plural(last.accounts, 'account')}`);
      if (sp.status === 'loaded') bits.push(`${usd(last.spend)} ad spend`);
      const srcs = [v.status === 'loaded' || s.status === 'loaded' ? 'GA4' : null, a.status === 'loaded' ? 'PostHog' : null, sp.status === 'loaded' ? platforms : null].filter(Boolean);
      if (bits.length && (last.visits || last.starts || last.accounts || last.spend)) lines.push(`- ${dshort(last.date)} alone: ${bits.join(', ')}. Source: ${srcs.join(', ')}.`);
    }
    return lines.join('\n');
  }

  return { build, text, landingLang, platformOf, bogotaHour, SINCE, FIXED_SYNC_LABEL, UNDERCOUNT_NOTE };
});
