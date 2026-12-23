'use strict';
/* Change log (asked 2026-12-16: "who changed what and when"): every change the ad platforms report, for the dates of the
   Dates filter, from api/changes (lib/changeLog.js between: the whole history kept, no cap of the newest ones).
   Google Ads (change_event: email, from where, old and new value) and Meta (ad account activities: person or app, what
   changed). LinkedIn Ads and Reddit Ads have no change history to read: their syncs compare campaigns and ads with the
   previous sync (lib/adRegister.js diff), so their rows have no person and the time of the sync that found them.
   Times are Bogota. The reason of a change is written here by a person (api/change-reasons, lib/records.js): no platform
   has it. */
(function (A) {
  const CV = { platform: 'all', q: '', limit: 200, key: '', status: 'idle', data: null, error: '', editing: '', saving: '' };
  const NAME = { google_ads: 'Google Ads', meta: 'Meta', linkedin_ads: 'LinkedIn Ads', reddit_ads: 'Reddit Ads', tiktok_ads: 'TikTok Ads' };
  const PF = { google_ads: 'info', meta: 'neutral', linkedin_ads: 'success', reddit_ads: 'warning', tiktok_ads: 'neutral' };
  const PLATFORMS = ['google_ads', 'meta', 'linkedin_ads', 'reddit_ads', 'tiktok_ads'];
  // Google Ads sends only the changed fields, so a campaign, budget or keyword change has an id as its object: show the
  // campaign or ad group name the change belongs to instead.
  const objName = (r) => {
    const o = String(r.object || '');
    if (/^\d+$/.test(o) && r.object_type === 'Campaign' && r.campaign) return r.campaign;
    if (/^\d+$/.test(o) && r.object_type === 'Ad group' && r.ad_group) return r.ad_group;
    if (/^\d+$/.test(o) && r.object_type === 'Campaign budget' && r.campaign) return `Budget of ${r.campaign}`;
    if (/^\d+(~\d+)?$/.test(o)) return `${r.object_type || 'Item'} ${o.split('~').pop()}`;
    return o || '–';
  };

  function load() {
    const S = A.S, key = `${S.from}|${S.to}`;
    CV.key = key; CV.status = 'loading';
    A.api(`api/changes?from=${encodeURIComponent(S.from)}&to=${encodeURIComponent(S.to)}`)
      .then((d) => { if (CV.key !== key) return; CV.status = 'loaded'; CV.data = d || {}; CV.error = ''; (A.renderSoon || A.render)(); })
      .catch((e) => { if (CV.key !== key) return; CV.status = 'error'; CV.error = (e && e.message) || 'request failed'; (A.renderSoon || A.render)(); });
  }
  function rows() {
    const q = CV.q.trim().toLowerCase();
    return ((CV.data && CV.data.changes) || []).filter((r) => {
      if (CV.platform !== 'all' && r.platform !== CV.platform) return false;
      if (!q) return true;
      const text = [r.who, r.via, r.action, r.object_type, r.object, r.campaign, r.ad_group, r.account, r.detail, r.reason, ...(r.changes || []).map((c) => `${c.field} ${c.from} ${c.to}`)].join(' ').toLowerCase();
      return text.includes(q);
    });
  }
  function changeCell(r) {
    const U = A.ui, esc = U.esc;
    const list = (r.changes || []).map((c) => `<li>${c.field ? `<span class="change-field">${esc(c.field)}</span>: ` : ''}${c.from !== '' ? `<span class="mono">${esc(c.from)}</span>` : '<span class="text-muted">empty</span>'}<span class="arrow">→</span>${c.to !== '' ? `<span class="mono">${esc(c.to)}</span>` : '<span class="text-muted">empty</span>'}</li>`);
    if (r.more) list.push(`<li class="text-muted">+${U.fmt(r.more)} more field(s)</li>`);
    if (r.detail) list.push(`<li class="text-muted">${esc(r.detail)}</li>`);
    return list.length ? `<ul class="change-list">${list.join('')}</ul>` : '<span class="text-muted">–</span>';
  }
  const whoCell = (r) => {
    const esc = A.ui.esc;
    if (r.who) return `${esc(r.who)}<span class="change-sub">${esc(r.via || '')}</span>`;
    if (r.detected) return `<span class="text-muted">Unknown: the platform does not say</span><span class="change-sub">${esc(r.via || '')}</span>`;
    return `<span class="text-muted">No person (automatic)</span><span class="change-sub">${esc(r.via || '')}</span>`;
  };
  // Why the change was made: written by a person, kept with who wrote it and when.
  function reasonCell(r) {
    const U = A.ui, esc = U.esc, id = esc(r.id);
    if (CV.editing === r.id) {
      const busy = CV.saving === r.id;
      return `<div class="link-edit reason-edit"><input type="text" maxlength="500" value="${esc(r.reason || '')}" data-reason-input="${id}" aria-label="Reason for this change" placeholder="Why was this changed?">`
        + `<button type="button" class="btn btn-primary btn-sm" data-reason-save="${id}"${busy ? ' disabled' : ''}>${busy ? 'Saving…' : 'Save'}</button>`
        + `<button type="button" class="btn btn-ghost btn-sm" data-reason-cancel${busy ? ' disabled' : ''}>Cancel</button></div>`;
    }
    if (r.reason) return `<div class="reason-text">${esc(r.reason)}</div><span class="change-sub">${r.reason_by ? `${esc(r.reason_by)}, ` : ''}${r.reason_at ? `${esc(U.bogota(r.reason_at))} Bogota` : ''} · <button type="button" class="link-btn" data-reason-edit="${id}">Edit</button></span>`;
    return r.id ? `<button type="button" class="btn btn-ghost btn-sm" data-reason-edit="${id}">${U.icon('pen')} Add reason</button>` : '<span class="text-muted">–</span>';
  }
  function table() {
    const U = A.ui, esc = U.esc;
    if (CV.status === 'error') return U.empty('Could not load the change log', esc(CV.error), 'triangle-exclamation');
    if (CV.status !== 'loaded') return '<p class="card-note">Loading…</p>';
    const all = rows();
    const kept = CV.data.kept_since;
    if (!all.length) return U.empty('No changes in these dates', kept ? `Change the dates or the filters. The log holds changes from ${U.bogota(kept)} Bogota on.` : 'The change log fills on the next sync of each ad platform.', 'clock-rotate-left');
    const shown = all.slice(0, CV.limit);
    const t = U.table([
      { t: 'When (Bogota)', f: (r) => `<span class="mono">${esc(U.bogota(r.at))}</span>` },
      { t: 'Platform', f: (r) => U.pill(PF[r.platform] || 'neutral', NAME[r.platform] || r.platform) },
      { t: 'Who', f: whoCell },
      { t: 'What', f: (r) => `${esc(r.action || '')}<span class="change-sub">${esc(r.object_type || '')}</span>` },
      { t: 'Object', f: (r) => { const n = objName(r); return `${esc(n)}${r.campaign && !n.includes(r.campaign) ? `<span class="change-sub">Campaign: ${esc(r.campaign)}</span>` : ''}${r.ad_group && r.ad_group !== n ? `<span class="change-sub">Ad group: ${esc(r.ad_group)}</span>` : ''}`; } },
      { t: 'Change', f: changeCell },
      { t: 'Reason', f: reasonCell },
    ], shown);
    const more = all.length > shown.length ? `<div class="change-block"><button type="button" class="btn btn-secondary btn-sm" data-more-changes>${U.icon('chevron-down')} Show ${U.fmt(Math.min(200, all.length - shown.length))} more of ${U.fmt(all.length - shown.length)}</button></div>` : '';
    const cut = CV.data.truncated ? ` The server sent the newest ${U.fmt(CV.data.changes.length)} of ${U.fmt(CV.data.total)}: pick fewer days to see the rest.` : '';
    return `<p class="card-sub change-count">${U.fmt(all.length)} change(s) in ${esc(U.win(A.S.from, A.S.to))}${shown.length < all.length ? `, showing the newest ${U.fmt(shown.length)}` : ''}.${cut}</p>${t}${more}`;
  }
  function coverage() {
    const U = A.ui, esc = U.esc;
    const src = (k) => (A.S.data.sources || []).find((s) => s.key === k) || {};
    const line = (k) => {
      const s = src(k), c = s.change_log, name = NAME[k];
      if (k === 'linkedin_ads' || k === 'reddit_ads' || k === 'tiktok_ads') {
        const how = 'compared on each sync with the previous one (status, dates, budget, bid, objective, countries, audience, ads and their links). No person: the platform does not report one. The time is the sync that found the change.';
        if (!c) return `<li><b>${name}</b>: ${how} ${k === 'tiktok_ads' && !s.auto ? 'Not connected yet.' : 'Starts on the next sync.'}</li>`;
        if (!c.available) return `<li><b>${name}</b>: ${how} ${esc(c.reason || '')}</li>`;
        return `<li><b>${name}</b>: ${how} Last sync ${U.bogota(s.last_sync)} Bogota: ${U.fmt(c.read)} change(s).</li>`;
      }
      if (!c) return `<li><b>${name}</b>: not read yet. The next sync of ${name} reads it.</li>`;
      if (!c.available) return `<li><b>${name}</b>: could not be read on the last sync (${U.bogota(s.last_sync)} Bogota). ${esc(c.reason || '')}</li>`;
      return `<li><b>${name}</b>: read on the last sync (${U.bogota(s.last_sync)} Bogota) for ${esc(U.win(c.from, c.to))}: ${U.fmt(c.read)} change(s)${c.stored ? `, ${U.fmt(c.stored)} new` : ''}.${c.limit_reached ? ' The 10,000-change limit was reached: older changes of that window were not read.' : ''}</li>`;
    };
    return `<ul class="change-coverage">${PLATFORMS.map(line).join('')}</ul>
      <p class="card-sub">Google Ads answers only its last 30 days and Meta is read for its last 30. Every change read is kept, so the log grows from 16 Dec 2026 on; pick any dates. Meta billing and payment events show who and when, without amounts. No platform says why a change was made: write it in the Reason column. It keeps who wrote it and when, and it goes into the CSV.</p>`;
  }
  function render() {
    const U = A.ui, esc = U.esc;
    if (CV.key !== `${A.S.from}|${A.S.to}` || CV.status === 'idle') load();
    const head = U.card({ title: 'What this log reads', sub: 'Changes made in the ad platforms: budgets, status, dates, bids, ads and targeting', body: `<div class="change-block">${coverage()}</div>` });
    const filters = `<form class="form-row" id="change-filters" onsubmit="return false">
        <label class="field" for="change-platform"><span>Platform</span><select id="change-platform" style="width:170px">${[['all', 'All'], ...PLATFORMS.map((p) => [p, NAME[p]])].map(([v, t]) => `<option value="${v}"${CV.platform === v ? ' selected' : ''}>${t}</option>`).join('')}</select></label>
        <label class="field grow" for="change-q"><span>Search</span><input type="search" id="change-q" value="${esc(CV.q)}" placeholder="Person, campaign, ad, field…"></label>
        <button type="button" class="btn btn-secondary" id="change-csv">${U.icon('download')} Download CSV</button>
      </form>`;
    const list = U.card({ title: 'Changes', sub: 'Newest first · times in Bogota · the Dates filter applies', body: `<div class="change-block">${filters}</div><div id="change-table">${table()}</div>` });
    return `${head}<section class="section">${list}</section>`;
  }
  function mount(el) {
    const U = A.ui;
    const redraw = () => { el.querySelector('#change-table').innerHTML = table(); };
    el.querySelector('#change-platform').addEventListener('change', (e) => { CV.platform = e.target.value; CV.limit = 200; redraw(); });
    el.querySelector('#change-q').addEventListener('input', (e) => { CV.q = e.target.value; CV.limit = 200; redraw(); });
    const saveReason = async (id) => {
      const input = [...el.querySelectorAll('[data-reason-input]')].find((i) => i.getAttribute('data-reason-input') === id);
      const reason = input ? input.value.trim() : '';
      CV.saving = id; redraw();
      try {
        const res = await A.api('api/change-reasons', { method: 'PUT', body: JSON.stringify({ id, reason }) });
        const row = ((CV.data && CV.data.changes) || []).find((c) => c.id === id);
        if (row) { row.reason = reason; row.reason_by = (res && res.reason && res.reason.by) || ''; row.reason_at = (res && res.reason && res.reason.at) || ''; }
        CV.saving = ''; CV.editing = ''; redraw();
        U.toast(reason ? 'Reason saved' : 'Reason removed');
      } catch (err) { CV.saving = ''; redraw(); if (err.message !== 'code') U.toast(err.message || 'Could not save', 'error'); }
    };
    el.addEventListener('click', (e) => {
      if (e.target.closest('[data-more-changes]')) { CV.limit += 200; redraw(); }
      const ed = e.target.closest('[data-reason-edit]');
      if (ed) {
        CV.editing = ed.getAttribute('data-reason-edit'); redraw();
        const input = [...el.querySelectorAll('[data-reason-input]')].find((i) => i.getAttribute('data-reason-input') === CV.editing);
        if (input) input.focus();
      }
      if (e.target.closest('[data-reason-cancel]')) { CV.editing = ''; redraw(); }
      const sv = e.target.closest('[data-reason-save]');
      if (sv) saveReason(sv.getAttribute('data-reason-save'));
    });
    el.addEventListener('keydown', (e) => {
      const input = e.target.closest('[data-reason-input]');
      if (!input) return;
      if (e.key === 'Enter') { e.preventDefault(); saveReason(input.getAttribute('data-reason-input')); }
      if (e.key === 'Escape') { CV.editing = ''; redraw(); }
    });
    el.querySelector('#change-csv').addEventListener('click', () => {
      const cell = (v) => `"${String(v == null ? '' : v).replace(/"/g, '""')}"`;
      const lines = [['when_bogota', 'platform', 'account', 'who', 'via', 'what', 'object_type', 'object', 'campaign', 'ad_group', 'changes', 'reason', 'reason_by'].join(',')];
      for (const r of rows()) {
        const ch = (r.changes || []).map((c) => `${c.field ? `${c.field}: ` : ''}${c.from} -> ${c.to}`).concat(r.detail ? [r.detail] : []).join(' | ');
        lines.push([new Date(Date.parse(r.at) - 5 * 36e5).toISOString().slice(0, 16).replace('T', ' '), NAME[r.platform] || r.platform, r.account, r.who || (r.detected ? 'unknown (found by comparing syncs)' : ''), r.via, r.action, r.object_type, r.object, r.campaign, r.ad_group, ch, r.reason || '', r.reason_by || ''].map(cell).join(','));
      }
      U.download(`change-log-${A.S.from}-${A.S.to}.csv`, `${lines.join('\n')}\n`);
    });
  }
  A.views.changes = { title: 'Change log', render, mount };
})(window.App);
