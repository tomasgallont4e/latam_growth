'use strict';
/* CSV Import: load exports for tools without an automatic connection, through the same api/ingest call as before. */
(function (A) {
  const CV = { metrics: null, bad: 0, name: '', source: '', kind: '' };
  // One separator per file: tabs (the LinkedIn export), else semicolons, else commas, so "1,234" or "12,50" stays one cell.
  // A quoted cell can hold line breaks (the ad text in the LinkedIn Ad Performance Report).
  function parseCSV(text) {
    const rows = [];
    const sep = /\t/.test(text) ? '\t' : text.includes(';') ? ';' : ',';
    let cells = [], cur = '', q = false;
    const endRow = () => { cells.push(cur); if (cells.some((x) => x.trim())) rows.push(cells.map((x) => x.trim())); cells = []; cur = ''; };
    for (let i = 0; i < text.length; i++) {
      const c = text[i];
      if (q) { if (c === '"' && text[i + 1] === '"') { cur += '"'; i++; } else if (c === '"') q = false; else cur += c; }
      else if (c === '"') q = true;
      else if (c === sep) { cells.push(cur); cur = ''; }
      else if (c === '\n' || c === '\r') { if (c === '\r' && text[i + 1] === '\n') i++; endRow(); }
      else cur += c;
    }
    if (cur || cells.length) endRow();
    return rows;
  }
  // LinkedIn writes its exports as UTF-16 (with a byte order mark) or UTF-8.
  async function fileText(file) {
    const b = new Uint8Array(await file.arrayBuffer());
    if (b[0] === 0xff && b[1] === 0xfe) return new TextDecoder('utf-16le').decode(b.subarray(2));
    if (b[0] === 0xfe && b[1] === 0xff) return new TextDecoder('utf-16be').decode(b.subarray(2));
    const s = new TextDecoder('utf-8').decode(b);
    return s.charCodeAt(0) === 0xfeff ? s.slice(1) : s;
  }
  // Campaign Manager export (Campaigns > Export, Campaign performance, Daily): title lines, then one row per day and
  // campaign. Columns are found by name in English or Spanish; landing page clicks win over all clicks.
  const LI_COLS = {
    date: /^(start date|date|day|fecha de inicio|fecha|día)$/,
    campaign: /^(campaign name|campaign|nombre de la campaña|campaña)$/,
    impressions: /^(impressions|impresiones)$/,
    landing: /^(clicks to landing page|landing page clicks|clics en la página de destino|clics a la página de destino)$/,
    clicks: /^(clicks|clics)$/,
    spend: /^(total spent|amount spent|spent|importe gastado|importe total gastado|gasto total|gasto)$/,
  };
  const liHeader = (h) => h.toLowerCase().replace(/\s*\([^)]*\)/g, '').trim();
  // Counts (impressions, clicks) are whole numbers, so "1.234" and "1,234" are thousands there.
  function liNumber(v, whole) {
    let s = String(v == null ? '' : v).replace(/[^\d.,-]/g, '');
    if (!s) return 0;
    if (whole && /[.,]\d{3}$/.test(s)) return Number(s.replace(/[.,]/g, '')) || 0;
    const dot = s.lastIndexOf('.'), comma = s.lastIndexOf(',');
    if (dot >= 0 && comma >= 0) s = dot > comma ? s.replace(/,/g, '') : s.replace(/\./g, '').replace(',', '.');
    else if (comma >= 0) s = /,\d{3}$/.test(s) ? s.replace(/,/g, '') : s.replace(',', '.');
    else if ((s.match(/\./g) || []).length > 1) s = s.replace(/\./g, '');
    const n = Number(s);
    return Number.isFinite(n) ? n : 0;
  }
  function linkedinAds(rows) {
    const at = rows.findIndex((r) => r.some((h) => LI_COLS.impressions.test(liHeader(h))) && r.some((h) => LI_COLS.date.test(liHeader(h))));
    if (at < 0) return null;
    const hdr = rows[at].map(liHeader);
    const col = (k) => hdr.findIndex((h) => LI_COLS[k].test(h));
    const iD = col('date'), iC = col('campaign'), iI = col('impressions'), iL = col('landing'), iK = col('clicks'), iS = col('spend');
    const body = rows.slice(at + 1).filter((r) => r[iD]);
    const slash = body.map((r) => r[iD].match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})/)).filter(Boolean);
    const dayFirst = slash.some((m) => Number(m[1]) > 12);
    const iso = (v) => {
      const s = String(v).trim();
      if (/^\d{4}-\d{2}-\d{2}/.test(s)) return s.slice(0, 10);
      const m = s.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})/);
      if (!m) return null;
      const [d, mo] = dayFirst ? [m[1], m[2]] : [m[2], m[1]];
      return `${m[3]}-${mo.padStart(2, '0')}-${d.padStart(2, '0')}`;
    };
    const sums = new Map(); let bad = 0;
    for (const r of body) {
      const date = iso(r[iD]);
      if (!date) { bad++; continue; }
      const campaign = (iC >= 0 && r[iC]) || 'LinkedIn Ads';
      const k = `${date}|${campaign}`;
      const t = sums.get(k) || { date, campaign, ad_impressions: 0, ad_clicks: 0, ad_spend: 0 };
      t.ad_impressions += liNumber(r[iI], true);
      t.ad_clicks += liNumber(r[iL >= 0 ? iL : iK], true);
      if (iS >= 0) t.ad_spend += liNumber(r[iS]);
      sums.set(k, t);
    }
    const metrics = [];
    for (const t of sums.values()) {
      for (const metric of ['ad_impressions', 'ad_clicks', ...(iS >= 0 ? ['ad_spend'] : [])]) metrics.push({ date: t.date, metric, value: Math.round(t[metric] * 100) / 100, dim: 'campaign', dim_value: t.campaign });
    }
    return { metrics, bad, kind: 'linkedin_ads', clicksFrom: iL >= 0 ? 'landing page clicks' : 'clicks' };
  }
  function toCSV() {
    const lines = ['source,metric,date,dim,dim_value,value'];
    for (const r of A.D.M()) lines.push([r.source, r.metric, r.date, r.dim, `"${String(r.dim_value == null ? '' : r.dim_value).replace(/"/g, '""')}"`, r.value].join(','));
    return lines.join('\n');
  }
  function toMetrics(text) {
    const rows = parseCSV(text);
    if (!rows.length) return { metrics: [], bad: 0 };
    const hdr = rows[0].map((h) => h.toLowerCase());
    const hasHeader = hdr.includes('date') && hdr.includes('value');
    if (!hasHeader) { const li = linkedinAds(rows); if (li) return li; }
    const idx = (n, d) => (hasHeader ? hdr.indexOf(n) : d);
    const iD = idx('date', 0), iM = idx('metric', 1), iV = idx('value', 2), iDim = idx('dim', 3), iDv = idx('dim_value', 4);
    const all = (hasHeader ? rows.slice(1) : rows).map((r) => ({ date: r[iD], metric: r[iM], value: Number(String(r[iV]).replace(/[$\s]/g, '')), dim: iDim >= 0 ? r[iDim] || '' : '', dim_value: iDv >= 0 ? r[iDv] || '' : '' }));
    const metrics = all.filter((m) => /^\d{4}-\d{2}-\d{2}$/.test(m.date) && m.metric && Number.isFinite(m.value));
    return { metrics, bad: all.length - metrics.length };
  }
  function previewHtml() {
    const U = A.ui;
    if (!CV.metrics) return '';
    if (!CV.metrics.length) return `<div class="preview-box">${U.empty('No valid rows', 'Use date (YYYY-MM-DD), metric and value; optional dim and dim_value.', 'triangle-exclamation')}</div>`;
    const dates = CV.metrics.map((m) => m.date).sort();
    return `<div class="preview-box"><div class="preview-summary">${CV.kind === 'linkedin_ads' ? U.pill('info', 'LinkedIn Ads export: impressions, clicks and spend by day and campaign') : ''}${U.pill('success', `${CV.metrics.length} valid rows`)}${CV.bad ? U.pill('error', `${CV.bad} invalid rows left out`) : ''}<span class="mono">${U.esc(CV.name)} · ${U.win(dates[0], dates[dates.length - 1])}</span></div>
      ${U.table([{ t: 'Date', k: 'date' }, { t: 'Metric', f: (r) => `<code>${U.esc(r.metric)}</code>` }, { t: 'Dimension', f: (r) => U.esc([r.dim, r.dim_value].filter(Boolean).join(': ') || '–') }, { t: 'Value', num: 1, f: (r) => U.fmt(r.value) }], CV.metrics.slice(0, 8))}
      ${CV.metrics.length > 8 ? `<p class="card-note">…and ${CV.metrics.length - 8} more rows.</p>` : ''}</div>`;
  }
  function render() {
    const U = A.ui, ss = A.S.data.sources || [];
    const def = CV.source || (ss.find((s) => !s.auto) || ss[0] || {}).key;
    const form = U.card({
      title: 'Load a CSV export', sub: 'For tools without an automatic connection yet (LinkedIn, Meta, Clarity). Loading the same date and metric again replaces the value.',
      body: `<form id="csv-form">
        <div class="form-row"><label class="field" for="csv-source"><span>Source</span><select id="csv-source" style="width:240px">${ss.map((s) => `<option value="${U.esc(s.key)}"${s.key === def ? ' selected' : ''}>${U.esc(s.name)}</option>`).join('')}</select></label></div>
        <label class="dropzone mt-16" id="csv-drop" for="csv-file">${U.icon('cloud-arrow-up')}<b>${CV.name ? U.esc(CV.name) : 'Drop a CSV here or click to choose'}</b><span>Columns: date, metric, value · optional dim, dim_value · or the LinkedIn Ads export as it is</span><input type="file" id="csv-file" accept=".csv,.tsv,.txt,text/csv"></label>
        <div id="csv-preview">${previewHtml()}</div>
        <div class="form-row mt-16"><button class="btn btn-primary" id="csv-load"${CV.metrics && CV.metrics.length ? '' : ' disabled'}>${U.icon('upload')} Load rows</button>${CV.metrics ? `<button type="button" class="btn btn-ghost" data-csv-clear>Clear</button>` : ''}</div>
      </form>`,
    });
    const help = U.card({
      title: 'Format', sub: 'One row per date and metric',
      body: `<pre class="code-block">date,metric,value,dim,dim_value
2026-10-20,ad_spend,35.5,campaign,LATAM launch
2026-10-20,ad_clicks,120,campaign,LATAM launch
2026-10-20,followers,842,,</pre>
        <p class="card-note">Paid metrics: <code>ad_spend</code>, <code>ad_impressions</code>, <code>ad_clicks</code>, <code>ad_results</code>. They feed Social and Paid and the ad spend, clicks and CTR goals.</p>
        <p class="card-note">LinkedIn Ads: in Campaign Manager open Advertise, pick the dates, then Export, Campaign performance, Daily. Load the file as it is and keep the source LinkedIn Ads (manual). Sponsored impressions join the Overview funnel.</p>
        <p class="card-note">Monthly targets are not loaded here: use the upload on the Targets screen.</p>
        <div class="form-row mt-16"><button type="button" class="btn btn-secondary" data-dl-csv>${U.icon('file-arrow-down')} Download all daily data (CSV)</button><button type="button" class="btn btn-ghost" data-go="targets">${U.icon('bullseye')} Targets</button></div>`,
    });
    return U.section('CSV import', 'Manual loads go through the same ingestion as the connectors and show up in the load history.', `<div class="grid-2-1">${form}${help}</div>`);
  }
  function mount(el) {
    const U = A.ui;
    const take = async (file) => {
      if (!file) return;
      const r = toMetrics(await fileText(file));
      CV.metrics = r.metrics; CV.bad = r.bad; CV.name = file.name; CV.kind = r.kind || '';
      CV.source = r.kind === 'linkedin_ads' ? 'linkedin_ads' : el.querySelector('#csv-source').value;
      A.render();
    };
    el.querySelector('#csv-file').addEventListener('change', (e) => take(e.target.files[0]));
    el.querySelector('#csv-source').addEventListener('change', (e) => { CV.source = e.target.value; });
    const drop = el.querySelector('#csv-drop');
    ['dragenter', 'dragover'].forEach((t) => drop.addEventListener(t, (e) => { e.preventDefault(); drop.classList.add('drag'); }));
    ['dragleave', 'drop'].forEach((t) => drop.addEventListener(t, () => drop.classList.remove('drag')));
    drop.addEventListener('drop', (e) => { e.preventDefault(); take(e.dataTransfer.files[0]); });
    el.addEventListener('click', (e) => {
      if (e.target.closest('[data-csv-clear]')) { CV.metrics = null; CV.name = ''; CV.bad = 0; CV.kind = ''; A.render(); return; }
      if (e.target.closest('[data-dl-csv]')) U.download(`latam-growth-${U.today()}.csv`, toCSV());
    });
    el.querySelector('#csv-form').addEventListener('submit', async (e) => {
      e.preventDefault();
      if (!CV.metrics || !CV.metrics.length) return U.toast('No valid rows: use date (YYYY-MM-DD), metric and value', 'error');
      const src = el.querySelector('#csv-source').value;
      const btn = el.querySelector('#csv-load'); btn.disabled = true;
      try {
        const dates = CV.metrics.map((m) => m.date).sort();
        const r = await A.api('api/ingest', { method: 'POST', headers: { 'x-load-how': 'csv' }, body: JSON.stringify({ source: src, from: dates[0], to: dates[dates.length - 1], metrics: CV.metrics }) });
        U.toast(`${r.metrics} rows loaded`);
        CV.metrics = null; CV.name = ''; CV.bad = 0; CV.kind = '';
        await A.load();
      } catch (err) { btn.disabled = false; if (err.message !== 'code') U.toast(err.message, 'error'); }
    });
  }
  A.views.csv = { title: 'CSV Import', render, mount, toMetrics };
})(window.App);
