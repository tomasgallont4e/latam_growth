'use strict';
/* The global launch (2026-12-11, launch checklist 7.1 to 7.4): its languages, campaign names and reads in one place, used by
   the browser (public/js/views/globalView.js) and the server (lib/launchReport.js).
   Every time is Bogota time, written "YYYY-MM-DD HH:mm". Bogota is UTC-5 all year, with no daylight saving. */
(function (root) {
  const CH = typeof module === 'object' && module.exports ? require('./channels') : root.App.channels;
  const HOST = 'https://go.think4ever.com', MONTH = '202612';

  // The launch window and its two reads. A read counts everything from START up to its time.
  const START = '2026-12-13 09:00';
  const READS = [
    { key: 'first', name: 'First read', at: '2026-12-13 18:00' },
    { key: 'day', name: '24-hour read', at: '2026-12-14 09:00' },
  ];
  // Sign-ups kept hour by hour for the reads and the test block: these days, plus the last KEEP_LAST days.
  const KEEP = { from: '2026-12-11', to: '2026-12-16' }, KEEP_LAST = 3;
  // Visits to the Global launch pages count from this Bogota hour on (asked 2026-12-13, 5:50 pm): the 41 sessions on
  // /start and /{language}/start before it were the team testing the pages. lib/connectors.js leaves every GA4 row of
  // the Global launch before it out (whole days before, and the hours before it on its day).
  const COUNT_FROM = '2026-12-13 18:00';

  // tag = the language as the paid campaign names write it (jp for Japanese, like the Google Search campaigns of the team).
  // Since 2026-12-11, 5:00 p.m. the names follow the region rule of public/js/channels.js: English is glb (the global
  // group) and Arabic is arabic, because ar is Argentina (launch_search_glb_202612 and launch_search_arabic_202612, the
  // Google Search campaigns renamed that day); es is Spain and pt Portugal. code = the word of the No ad name when it is
  // not the key. path = the page of HubSpot's language group: Spanish is Spain's page (/es/start is LATAM's) and
  // Portuguese the Brazil page until Portugal's /pt-pt/start is published.
  const LANGUAGES = [
    { key: 'en', name: 'English', path: '/start', tag: 'glb' },
    { key: 'es', name: 'Spanish', path: '/es-es/start', tag: 'es' },
    { key: 'pt', name: 'Portuguese', path: '/pt-br/start', tag: 'pt' },
    { key: 'fr', name: 'French', path: '/fr/start', tag: 'fr' },
    { key: 'de', name: 'German', path: '/de/start', tag: 'de' },
    { key: 'ar', name: 'Arabic', path: '/ar/start', tag: 'arabic', code: 'arabic' },
    { key: 'ja', name: 'Japanese', path: '/ja/start', tag: 'jp' },
  ];
  // Every row of the campaign names: one per language, and India, which has its own campaigns on the English page.
  const MARKETS = [...LANGUAGES, { key: 'en', name: 'English, India', path: '/start', tag: 'in', paidOnly: true }];
  // landing = the name each /start page sets by itself when the visit brings no campaign.
  const NETWORKS = [
    { key: 'landing', name: 'No ad' },
    { key: 'search', name: 'Google Search', source: 'google', medium: 'cpc' },
    { key: 'meta', name: 'Meta', source: '{{site_source_name}}', medium: 'paid_social' },
    { key: 'linkedin', name: 'LinkedIn', source: 'linkedin', medium: 'paid_social' },
    { key: 'reddit', name: 'Reddit', source: 'reddit', medium: 'paid_social' },
  ];
  const campaignName = (network, lang) => (network === 'landing' ? `launch_global_${lang.code || lang.key}_${MONTH}` : `launch_${network}_${lang.tag}_${MONTH}`);
  const url = (lang, source, medium, campaign) => `${HOST}${lang.path}?utm_source=${source}&utm_medium=${medium}&utm_campaign=${campaign}`;
  const NAMES = MARKETS.flatMap((lang) => NETWORKS.filter((n) => n.source || !lang.paidOnly).map((n) => {
    const campaign = campaignName(n.key, lang);
    return { language: lang.key, market: lang.name, network: n.key, campaign, source: n.source || '', medium: n.medium || '', link: n.source ? url(lang, n.source, n.medium, campaign) : `${HOST}${lang.path}` };
  }));
  // A test sign-up keeps the real campaign name and changes only the source and medium, so it shows its language and is never counted.
  const testLink = (lang) => url(lang, 'qa', 'qa', campaignName('landing', lang));

  // The language of a sign-up: what the portal saved for the account (HubSpot t4e_locale), else the one its campaign names.
  // The Japanese landing registers its accounts as English, so a campaign that says ja wins.
  function languageOf({ campaign, locale } = {}) {
    const byName = CH.campaignLanguage(campaign), saved = String(locale || '').trim().toLowerCase().split(/[-_]/)[0];
    return byName === 'ja' ? 'ja' : /^[a-z]{2,3}$/.test(saved) ? saved : byName;
  }
  let display = null;
  try { display = new Intl.DisplayNames(['en'], { type: 'language' }); } catch (e) { display = null; }
  function languageName(key) {
    if (!key) return 'Unknown';
    const own = LANGUAGES.find((l) => l.key === key);
    if (own) return own.name;
    try { return (display && display.of(key)) || key; } catch (e) { return key; }
  }

  // "YYYY-MM-DD HH:mm" in Bogota for a moment in time (now by default).
  const bogota = (ms = Date.now()) => new Date(ms - 5 * 3600e3).toISOString().slice(0, 16).replace('T', ' ');
  const addHours = (at, n) => new Date(Date.parse(`${at.replace(' ', 'T')}:00Z`) + n * 3600e3).toISOString().slice(0, 16).replace('T', ' ');
  // upcoming = its time has not come; waiting = it has, but the stored data was read before it; ready = the data covers it.
  function readState(read, asOf, now = bogota()) {
    if (now < read.at) return 'upcoming';
    return asOf && asOf >= read.at ? 'ready' : 'waiting';
  }
  // Rows (lib/launchReport.js) created from `from` up to `to`, both on the hour; a project counts only when it was created before `to`.
  function tally(rows, { from, to, dims = [], keep = () => true }) {
    const a = from.slice(0, 13), b = to.slice(0, 13), groups = new Map();
    let signups = 0, projects = 0;
    for (const r of rows || []) {
      if (!(r.at >= a && r.at < b) || !keep(r)) continue;
      const n = Number(r.n) || 0, p = r.project && r.project < b ? n : 0, k = dims.map((d) => r[d] || '').join('|');
      if (!groups.has(k)) groups.set(k, { ...Object.fromEntries(dims.map((d) => [d, r[d] || ''])), signups: 0, projects: 0 });
      const g = groups.get(k);
      g.signups += n; g.projects += p; signups += n; projects += p;
    }
    return { signups, projects, groups: [...groups.values()].sort((x, y) => y.signups - x.signups || y.projects - x.projects) };
  }

  const api = { START, READS, KEEP, KEEP_LAST, COUNT_FROM, LANGUAGES, MARKETS, NETWORKS, NAMES, testLink, languageOf, languageName, bogota, addHours, readState, tally };
  if (typeof module === 'object' && module.exports) module.exports = api;
  else if (root && root.App) root.App.launch = api;
})(typeof window !== 'undefined' ? window : this);
