'use strict';
/* Rocket: the Rocket.new migration campaign (every utm_campaign starting with from-rocket, any channel), by day and
   by source / medium, and the readout for the LATAM Daily. Numbers come from public/js/rocket.js. */
(function (A) {
  const U = A.ui, esc = U.esc;
  let last = null;

  function reading() {
    const S = A.S, data = S.data || {};
    return A.rocket.build({ metrics: A.D.M(), snapshots: data.snapshots || [], sources: data.sources || [], from: S.from, to: S.to });
  }
  const money = (n) => (n == null ? '–' : `US$${Number(n).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`);
  const count = (n) => (n == null ? '–' : U.fmt(n));
  const STATUS = { not_synced: 'Not synced yet', unavailable: 'Last sync could not read this report' };

  function tile(label, source, part, value, compare) {
    if (part.status === 'not_synced' || part.status === 'unavailable') return U.kpi({ label, source, value: '–', small: true, compare: STATUS[part.status] });
    return U.kpi({ label, source, value, compare });
  }

  function render() {
    const r = last = reading();
    if (r.status !== 'loaded') {
      return U.section('Rocket migration campaign', 'Every utm_campaign starting with from-rocket, any channel',
        `<section class="card">${U.empty('No Rocket days in this range', `The campaign starts on ${esc(U.dshort(r.since))}. Pick a range that ends on or after that day.`, 'rocket')}</section>`);
    }
    const asOf = r.as_of_label ? `data as of ${esc(r.as_of_label)} Bogotá` : 'no source synced yet';
    const copyBtn = `<button type="button" class="btn btn-primary btn-sm" data-rocket-copy>${U.icon('copy')} Copy readout</button>`;
    const v = r.visits, s = r.starts, a = r.accounts, p = r.projects, sp = r.spend;

    const kpis = U.kpiRow([
      tile('Landing visits', 'GA4', v, count(v.total), v.status === 'loaded' ? `/rocket ${U.fmt(v.en)} · /rocket/es ${U.fmt(v.es)}${v.other_pages ? ` · other pages ${U.fmt(v.other_pages)}` : ''}` : ''),
      tile('Sign-up starts on /rocket', 'GA4', s, count(s.total), s.status === 'loaded' && v.status === 'loaded' && v.total ? `${U.pct(s.total / v.total, 0)} of landing visits` : 'Continue with Google or the email form'),
      tile('Accounts from the campaign', 'PostHog', a, count(a.total), 'First-touch utm_campaign from-rocket*, internal excluded'),
      tile('Projects created', 'PostHog', p, count(p.projects), p.status === 'loaded' ? `${U.fmt(p.accounts)} accounts · ${U.pill('warning', 'Under review')}` : U.pill('warning', 'Under review')),
      sp.status === 'not_synced'
        ? U.kpi({ label: 'Ad spend', source: sp.platforms.join(', '), value: '–', small: true, compare: STATUS.not_synced })
        : U.kpi({ label: 'Ad spend', source: sp.platforms.join(', '), value: money(sp.total), compare: sp.status === 'zero' ? 'No activity in the from-rocket campaigns yet' : 'US$ at the ECB daily rate (stored at sync)' }),
      U.kpi({ label: 'Cost per account', source: 'Ads ÷ PostHog', value: money(r.cost_per_account), compare: r.cost_per_account == null ? (sp.total > 0 ? 'No accounts from the campaign yet' : 'No spend in this window') : 'Ad spend ÷ accounts from the campaign' }),
    ], 3);

    const note = `<p class="card-note">${U.icon('triangle-exclamation')} ${esc(A.rocket.UNDERCOUNT_NOTE)} Projects: ${esc(p.event)} by those accounts, a definition under review. Tests (utm_medium qa, test or prueba, and test prefixes) are left out everywhere. Fixed sync: ${esc(A.rocket.FIXED_SYNC_LABEL)}, apart from the automatic sync every few hours.</p>`;
    const head = U.section('Rocket migration campaign', `Every utm_campaign starting with from-rocket, any channel · ${esc(U.dshort(r.from))} to ${esc(U.dshort(r.to))} · ${asOf}`, kpis + note, copyBtn);

    const cell = (part, n, f = U.fmt) => (part.status === 'loaded' ? f(n) : '–');
    const dayRows = r.days.map((d) => ({ ...d }));
    const byDay = U.card({ title: 'By day', sub: 'Newest first · – means the source has not synced', body: U.table([
      { t: 'Day', f: (d) => esc(U.dshort(d.date)) },
      { t: 'Landing visits', num: 1, f: (d) => cell(v, d.visits) },
      { t: 'Other pages', num: 1, f: (d) => cell(v, d.other_pages) },
      { t: 'Sign-up starts', num: 1, f: (d) => cell(s, d.starts) },
      { t: 'Accounts', num: 1, f: (d) => cell(a, d.accounts) },
      { t: 'Projects (review)', num: 1, f: (d) => cell(p, d.projects) },
      { t: 'Ad spend', num: 1, f: (d) => (sp.status === 'not_synced' ? '–' : money(d.spend)) },
    ], dayRows) });

    const bySource = U.card({ title: 'By source / medium', sub: 'GA4 session UTM for visits and starts · PostHog first-touch UTM for accounts and projects', body: r.by_source.length ? U.table([
      { t: 'Source / medium', f: (g) => `${esc(g.source)} / ${esc(g.medium)}` },
      { t: 'Landing visits', num: 1, f: (g) => cell(v, g.visits) },
      { t: 'Other pages', num: 1, f: (g) => cell(v, g.other_pages) },
      { t: 'Sign-up starts', num: 1, f: (g) => cell(s, g.starts) },
      { t: 'Accounts', num: 1, f: (g) => cell(a, g.accounts) },
      { t: 'Projects (review)', num: 1, f: (g) => cell(p, g.projects) },
    ], r.by_source) : U.empty('Nothing from Rocket yet', 'No visit, sign-up start or account with a from-rocket campaign in this window.', 'rocket') });

    const byCampaign = U.card({ title: 'Spend by campaign', sub: 'Ad platform campaign name = utm_campaign · cost per account uses the accounts with that first-touch campaign', body: sp.by_campaign.length ? U.table([
      { t: 'Campaign', f: (c) => esc(c.campaign) },
      { t: 'Platform', f: (c) => esc(c.platform) },
      { t: 'Spend', num: 1, f: (c) => money(c.spend) },
      { t: 'Impressions', num: 1, f: (c) => U.fmt(c.impressions) },
      { t: 'Clicks', num: 1, f: (c) => U.fmt(c.clicks) },
      { t: 'Accounts', num: 1, f: (c) => count(c.accounts) },
      { t: 'Cost per account', num: 1, f: (c) => money(c.cost_per_account) },
    ], sp.by_campaign) : U.empty(sp.status === 'zero' ? 'No activity yet' : 'Ad platforms not synced', sp.status === 'zero' ? 'The from-rocket campaigns have no impressions, clicks or spend in this window.' : 'Spend appears after the next Google Ads, Meta or LinkedIn Ads sync.', 'rectangle-ad') });

    const preview = U.card({ title: 'Readout for the LATAM Daily', sub: 'What Copy readout puts on the clipboard · English, data only, each figure with its source', body: `<pre class="rocket-readout" style="white-space:pre-wrap;margin:0;font:inherit;font-size:13px;line-height:1.5">${esc(A.rocket.text(r))}</pre>` });

    // Full-width cards: the day and source tables have seven columns.
    return head + [byDay, bySource, byCampaign, preview].map((card, i) => `<div class="detail-group"${i ? ' style="margin-top:16px"' : ''}>${card}</div>`).join('');
  }

  function mount(el) {
    const btn = el.querySelector('[data-rocket-copy]');
    if (!btn) return;
    // Clipboard API first; then the older copy command (pages without clipboard permission); last, the readout is
    // selected on the page so Ctrl+C copies it.
    const legacyCopy = (value) => {
      const ta = document.createElement('textarea');
      ta.value = value; ta.setAttribute('readonly', ''); ta.style.position = 'fixed'; ta.style.opacity = '0';
      document.body.appendChild(ta); ta.select();
      let ok = false;
      try { ok = document.execCommand('copy'); } catch (err) { ok = false; }
      ta.remove();
      return ok;
    };
    btn.addEventListener('click', async () => {
      const textOut = A.rocket.text(last || reading());
      try { await navigator.clipboard.writeText(textOut); U.toast('Readout copied'); return; } catch (err) { /* next way */ }
      if (legacyCopy(textOut)) { U.toast('Readout copied'); return; }
      const pre = el.querySelector('.rocket-readout');
      if (pre && window.getSelection) { const range = document.createRange(); range.selectNodeContents(pre); const sel = window.getSelection(); sel.removeAllRanges(); sel.addRange(range); }
      U.toast('Readout selected below: press Ctrl+C to copy it', 'error');
    });
  }

  A.views.rocket = { title: 'Rocket', render, mount };
})(window.App);
