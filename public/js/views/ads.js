'use strict';
/* Ad loader (task 124, multi-network spec 2026-11-30): one piece, one version per network. Each version shows how the
   ad will look on desktop and mobile, is approved by three people after they open both previews, and then goes out
   paused (once the network's connector is live) or by hand with its package. Data and rules live in lib/adloader.js;
   this view only draws what api/ads returns. Until a network's API access is connected every preview is a mock. */
(function (A) {
  const U = A.ui, esc = U.esc;
  const AD = { data: null, sel: null, net: null, editPiece: null, editVariant: null, adding: false, changes: false, modal: null, pkg: null, arch: false, loading: false, error: '', upload: null, access: null, accessLoading: false };
  const V = () => document.getElementById('view');
  const head = (t, s, r = '') => `<div class="card-header"><div><div class="card-title">${esc(t)}</div>${s ? `<div class="card-sub">${s}</div>` : ''}</div>${r}</div>`;
  const STATUS = { draft: ['error', 'To fix'], ready: ['warning', 'Waiting for approvals'], approved: ['success', 'Approved'] };
  const CTA = { SIGN_UP: 'Sign up', LEARN_MORE: 'Learn more', REGISTER: 'Register', DOWNLOAD: 'Download', REQUEST_DEMO: 'Request demo', SUBSCRIBE: 'Subscribe', JOIN: 'Join', APPLY: 'Apply', SEE_MORE: 'See more', GET_QUOTE: 'Get quote', CONTACT_US: 'Contact us', APPLY_NOW: 'Apply now', GET_A_QUOTE: 'Get a quote', WATCH_NOW: 'Watch now', GET_STARTED: 'Get started', VISIT_SITE: 'Visit site' };
  const MAIN = ['linkedin', 'instagram', 'youtube', 'x', 'reddit', 'medium'];

  const piece = () => (AD.data ? AD.data.pieces.find((p) => p.id === AD.sel) : null);
  const variant = () => { const p = piece(); return p && AD.net ? p.variants[AD.net] : null; };
  function replacePiece(v) {
    const i = AD.data.pieces.findIndex((p) => p.id === v.id);
    if (i >= 0) AD.data.pieces[i] = v; else AD.data.pieces.push(v);
  }
  async function loadAds(keepSel = true) {
    if (AD.loading) return;
    AD.loading = true;
    try {
      AD.data = await A.api('api/ads'); AD.error = '';
      if (!keepSel || !piece()) { AD.sel = null; AD.net = null; }
    } catch (e) { if (e.message !== 'code') { AD.error = e.message; U.toast(e.message, 'error'); } }
    finally { AD.loading = false; }
    if (AD.sel) await loadPkg();
    if (A.S.tab === 'ads') A.render();
  }
  async function loadPkg() {
    AD.pkg = null;
    const p = piece();
    if (!p) return;
    if (!AD.net || !p.variants[AD.net]) AD.net = AD.data.order.find((n) => p.variants[n]) || null;
    if (!AD.net) return;
    try { AD.pkg = await A.api(`api/ads/${encodeURIComponent(p.id)}/variants/${AD.net}/manual`); } catch (e) { if (e.message !== 'code') U.toast(e.message, 'error'); }
  }
  async function call(path, method, body) {
    try {
      const r = await A.api(path, { method, body: body ? JSON.stringify(body) : undefined });
      if (r && r.id && r.variants) replacePiece(r);
      return r;
    } catch (e) { if (e.message !== 'code') U.toast(e.message, 'error'); return null; }
  }

  // ---------- previews: drawn from the version's own texts and creative, in the shape of each network's feed
  const files = (v) => (Array.isArray(v.media) ? v.media : []);
  const fileUrl = (m) => `ad-media/${encodeURIComponent(m.id)}`;
  const thumbUrl = (m) => `ad-media/${encodeURIComponent(m.thumb)}`;
  const day = (iso) => String(iso || '').slice(0, 10);
  const deletion = (on) => `The original files ${on <= new Date().toISOString() ? 'were' : 'are'} deleted on ${esc(day(on))}.`;
  const dims = (v, fallback) => {
    const f = files(v)[0];
    if (f && f.width && f.height) return { w: f.width, h: f.height };
    const m = /^(\d+)x(\d+)$/.exec(String(v.creative_size || fallback || ''));
    return m ? { w: +m[1], h: +m[2] } : { w: 1200, h: 628 };
  };
  const host = (u) => { try { return new URL(u).hostname.replace(/^www\./, ''); } catch (e) { return ''; } };
  const isImg = (u) => /^https:\/\/\S+\.(png|jpe?g|gif|webp)(\?\S*)?$/i.test(String(u || ''));
  // Full-screen placements (story, reels, Shorts) play on their own like the app; feed videos keep their controls.
  // A deleted original shows its preview image; the network keeps the file.
  const fileTag = (m, fill) => (m.pruned ? (m.thumb ? `<img src="${thumbUrl(m)}" alt="${esc(m.name)}" loading="lazy">` : `<span>${esc(m.name)}<small>original deleted ${esc(day(m.pruned))}</small></span>`) : m.kind === 'video' ? `<video src="${fileUrl(m)}" muted playsinline loop ${fill ? 'autoplay' : 'controls preload="metadata"'} aria-label="${esc(m.name)}"></video>` : `<img src="${fileUrl(m)}" alt="${esc(m.name)}" loading="lazy">`);
  // The uploaded file (several side by side for a carousel); before that, the link or a placeholder of the right shape.
  function media(v, fallback, extra = '') {
    const fs = files(v);
    if (fs.length > 1) return `<div class="pv-carousel${extra}">${fs.map((m, i) => `<div class="pv-media" style="aspect-ratio:${m.width} / ${m.height}">${fileTag(m)}<span class="pv-card-n">${i + 1}/${fs.length}</span></div>`).join('')}</div>`;
    const d = dims(v, fallback);
    const inner = fs[0] ? fileTag(fs[0], extra.includes('pv-fill')) : isImg(v.creative_url) ? `<img src="${esc(v.creative_url)}" alt="Creative" loading="lazy">` : `<span>Creative · ${d.w}×${d.h}${v.creative_url ? `<small>${esc(host(v.creative_url) || 'link')}</small>` : '<small>no file yet</small>'}</span>`;
    return `<div class="pv-media${extra}" style="aspect-ratio:${d.w} / ${d.h}">${inner}</div>`;
  }
  const cut = (t, n, more) => { const s = String(t || ''); return n && s.length > n ? `${esc(s.slice(0, n).trimEnd())}… <span class="pv-more">${more}</span>` : esc(s); };
  const cta = (c) => esc(CTA[c] || c || '');
  const avatar = (size) => `<span class="pv-avatar" style="width:${size}px;height:${size}px">T4E</span>`;
  const RENDER = {
    linkedin: (v, p) => `<article class="pv-card pv-li"><header>${avatar(44)}<div><b>Think4Ever</b><small>Promoted</small></div></header>
      <p class="pv-text">${cut(v.primary_text, 150, 'see more')}</p>${media(v, '1200x628')}
      <footer><div><b>${esc(v.headline || '')}</b><small>${esc(host(p.landing_url))}</small></div>${v.cta ? `<span class="pv-cta">${cta(v.cta)}</span>` : ''}</footer>
      <div class="pv-acts"><span>Like</span><span>Comment</span><span>Repost</span><span>Send</span></div></article>`,
    instagram: (v, p, device, N) => {
      const F = (N.formats || {})[v.format] || {};
      if (F.safe) {
        const s = F.safe;
        return `<div class="pv-story">${media(v, '1080x1920', ' pv-fill')}
          <div class="pv-zone" style="top:0;left:0;right:0;height:${s.top * 100}%"></div><div class="pv-zone" style="bottom:0;left:0;right:0;height:${s.bottom * 100}%"></div>
          <div class="pv-zone" style="top:${s.top * 100}%;bottom:${s.bottom * 100}%;left:0;width:${s.side * 100}%"></div><div class="pv-zone" style="top:${s.top * 100}%;bottom:${s.bottom * 100}%;right:0;width:${s.side * 100}%"></div>
          <div class="pv-story-top"><i></i><span>${avatar(24)} think4ever · Sponsored</span></div>
          ${v.cta ? `<span class="pv-story-cta">${cta(v.cta)}</span>` : ''}<span class="pv-zone-label">Red: hidden by Instagram</span></div>`;
      }
      return `<article class="pv-card pv-ig"><header>${avatar(30)}<div><b>think4ever</b><small>Sponsored</small></div></header>${media(v, '1080x1350')}
        ${v.cta ? `<div class="pv-ig-cta"><span>${cta(v.cta)}</span><span aria-hidden="true">›</span></div>` : ''}
        <p class="pv-text"><b>think4ever</b> ${cut(v.primary_text, 125, 'more')}</p></article>`;
    },
    x: (v, p) => `<article class="pv-card pv-x"><header>${avatar(40)}<div><b>Think4Ever</b><small>@think4ever · Ad</small></div></header>
      <p class="pv-text">${esc(v.primary_text || '')}</p><div class="pv-x-card">${media(v, '1920x1080')}<div><small>${esc(host(p.landing_url))}</small><b>${esc(v.headline || '')}</b></div></div>
      <div class="pv-acts"><span>Reply</span><span>Repost</span><span>Like</span><span>Share</span></div></article>`,
    youtube: (v, p, device) => {
      const d = dims(v, '1920x1080');
      if (d.h > d.w) return `<div class="pv-story pv-short">${media(v, '1080x1920', ' pv-fill')}<div class="pv-short-info"><b>${esc(v.headline || '')}</b><small>Sponsored · ${esc(v.business_name || '')}</small><span class="pv-cta pv-cta-solid">Learn more</span></div></div>`;
      if (device === 'mobile') return `<article class="pv-card pv-yt">${media(v, '1920x1080')}<div class="pv-yt-row">${avatar(32)}<div><b>${esc(v.headline || '')}</b><small>Sponsored · ${esc(v.business_name || '')}</small><small>${esc(v.description || '')}</small></div></div><span class="pv-cta pv-cta-solid pv-block">Learn more</span></article>`;
      return `<article class="pv-card pv-yt"><div class="pv-player">${media(v, '1920x1080')}<span class="pv-ad-badge">Ad · 0:05</span><div class="pv-overlay">${avatar(28)}<div><b>${esc(v.headline || '')}</b><small>${esc(host(p.landing_url))}</small></div><span class="pv-cta pv-cta-solid">Learn more</span></div></div><p class="pv-text"><b>${esc(v.business_name || '')}</b><br>${esc(v.description || '')}</p><p class="pv-note">Call to action chosen by Google for Demand Gen.</p></article>`;
    },
    reddit: (v, p) => `<article class="pv-card pv-rd"><header>${avatar(28)}<div><b>u/think4ever</b><small>Promoted</small></div></header>
      <h4>${esc(v.headline || '')}</h4>${media(v, '1080x1080')}<footer><small>${esc(host(p.landing_url))}</small>${v.cta ? `<span class="pv-cta pv-cta-solid">${cta(v.cta)}</span>` : ''}</footer>
      <div class="pv-acts"><span>Vote</span><span>Comment</span><span>Share</span></div></article>`,
    medium: (v) => {
      const body = String(v.primary_text || '').split(/\n{2,}/).filter((x) => x.trim()).slice(0, 6);
      const words = String(v.primary_text || '').split(/\s+/).filter(Boolean).length;
      return `<article class="pv-card pv-md"><h3>${esc(v.headline || '')}</h3>${v.description ? `<p class="pv-sub">${esc(v.description)}</p>` : ''}
        <div class="pv-md-by">${avatar(32)}<div><b>Think4Ever</b><small>${Math.max(1, Math.round(words / 230))} min read</small></div></div>
        ${files(v).length || v.creative_url ? media(v, '1400x788') : ''}${body.map((x) => (/^#{1,3}\s/.test(x) ? `<h4>${esc(x.replace(/^#{1,3}\s/, ''))}</h4>` : `<p>${esc(x.replace(/[*_`]/g, ''))}</p>`)).join('')}</article>`;
    },
    google: (v, p) => `<article class="pv-card pv-gg"><small><b>Sponsored</b></small><div class="pv-gg-site">${avatar(22)}<div><b>Think4Ever</b><small>${esc(host(p.landing_url))}</small></div></div><h4>${esc(v.headline || '')}</h4><p class="pv-text">${esc(v.description || '')}</p></article>`,
    meta: (v, p) => `<article class="pv-card pv-li"><header>${avatar(40)}<div><b>Think4Ever</b><small>Sponsored</small></div></header><p class="pv-text">${cut(v.primary_text, 125, 'See more')}</p>${media(v, '1080x1080')}
      <footer><div><small>${esc(host(p.landing_url).toUpperCase())}</small><b>${esc(v.headline || '')}</b></div>${v.cta ? `<span class="pv-cta pv-cta-solid">${cta(v.cta)}</span>` : ''}</footer></article>`,
  };
  const previewHtml = (net, device, v, p) => (RENDER[net] ? RENDER[net](v, p, device, AD.data.networks[net]) : '');
  function previewFrame(net, device, v, p) {
    const N = AD.data.networks[net];
    const official = N.preview[device] === 'official' && v.live && v.live.ready;
    const src = official ? `<span class="chip-src">Official · ${esc(N.label)}</span>` : `<span class="chip-mock" title="${esc(N.preview[device] === 'official' ? `The official ${N.label} preview replaces this mock once the API access is connected.` : `${N.label} gives no official preview; the dashboard draws it.`)}">Mock, not official</span>`;
    const seen = v.seen[device] ? `<span class="chip-ok">${U.icon('check')} You opened it</span>` : '<span class="chip-wait">Not opened yet</span>';
    return `<div class="pv-col pv-${device}"><div class="pv-head"><b>${device === 'desktop' ? 'Desktop' : 'Mobile'}</b>${src}${seen}<button type="button" class="btn btn-ghost btn-sm" data-ad-open="${device}" aria-label="Open the ${device} preview at full size">${U.icon('up-right-and-down-left-from-center')} Full size</button></div>
      <div class="pv-stage pv-stage-${device}"><div class="pv-frame">${previewHtml(net, device, v, p)}</div></div></div>`;
  }

  // ---------- forms
  function counter(k, val, t) {
    if (!t || (!t.max && !t.rec)) return '';
    const len = String(val || '').length, lim = t.max || t.rec;
    return `<small class="counter${t.max && len > t.max ? ' over' : t.rec && len > t.rec ? ' warn' : ''}" data-count="${k}">${len} / ${lim}${t.max ? '' : ' shown'}</small>`;
  }
  function field(k, label, val, o = {}) {
    const lim = o.t ? ` data-max="${o.t.max || ''}" data-rec="${o.t.rec || ''}"` : '';
    const input = o.area ? `<textarea name="${k}" rows="${o.rows || 3}"${lim}>${esc(val == null ? '' : val)}</textarea>`
      : o.opts ? `<select name="${k}">${o.opts.map(([v, t]) => `<option value="${esc(v)}"${String(val == null ? '' : val) === v ? ' selected' : ''}>${esc(t)}</option>`).join('')}</select>`
        : `<input name="${k}" type="${o.type || 'text'}" value="${esc(val == null ? '' : val)}"${lim}${o.ph ? ` placeholder="${esc(o.ph)}"` : ''}>`;
    return `<label class="${o.wide ? 'wide' : ''}"><span>${esc(label)} ${counter(k, val, o.t)}</span>${input}${o.hint ? `<small>${o.hint}</small>` : ''}</label>`;
  }
  function pieceForm(p) {
    const Ad = AD.data, isNew = !p.id;
    return `<section class="card section">${head(isNew ? 'New piece' : 'Edit piece', 'The message every network version shares. Texts and creatives go in each version.')}
      <form id="ldr-piece-form" class="ad-form" data-id="${esc(p.id || '')}">
        ${field('name', 'Piece name', p.name, { wide: 1, ph: 'Developers · "Tu IA no vuelve a perder el objetivo"' })}
        ${field('language', 'Language', p.language, { opts: [['', 'Choose…'], ['es', 'Spanish'], ['en', 'English']] })}
        ${field('persona', 'Persona', p.persona, { opts: [['', 'Choose…'], ...Object.entries(Ad.personas).map(([k, n]) => [k, `${k} · ${n}`])] })}
        ${field('landing_url', 'Landing page', p.landing_url, { wide: 1, ph: 'https://go.think4ever.com/latam' })}
        ${field('utm_campaign', 'utm_campaign', p.utm_campaign, { ph: 'latam_co_launch' })}
        ${field('utm_content', 'utm_content', p.utm_content, { ph: 'p01', hint: 'Must be the persona code.' })}
        ${field('countries', 'Countries', p.countries, { ph: 'CO' })}
        ${field('cities', 'Cities (optional)', p.cities, { ph: 'Bogotá, Medellín' })}
        ${field('budget_daily_usd', `Daily budget per network, USD (cap ${Ad.budget_cap})`, p.budget_daily_usd, { type: 'number', hint: 'Each network version can change it.' })}
        ${field('start', 'Start', p.start, { type: 'date' })}
        ${field('end', 'End', p.end, { type: 'date' })}
        ${isNew ? `<fieldset class="wide ldr-nets"><legend>Networks to prepare</legend>${MAIN.map((n) => `<label class="switch"><input type="checkbox" name="networks" value="${n}"${['linkedin', 'instagram'].includes(n) ? ' checked' : ''}> ${esc(Ad.networks[n].label)}${Ad.networks[n].kind === 'organic' ? ' <small>(organic, no ads)</small>' : ''}</label>`).join('')}</fieldset>` : ''}
        <p class="wide card-note" style="margin:0">Changing the landing, UTM, countries, budget or dates changes every version, so their approvals are cleared.</p>
        ${field('notes', 'Notes', p.notes, { wide: 1, area: 1, rows: 2 })}
        <div class="wide form-row"><button class="btn btn-primary">${U.icon('floppy-disk')} ${isNew ? 'Add piece' : 'Save'}</button><button type="button" class="btn btn-secondary" data-ad-cancel>Cancel</button></div>
      </form></section>`;
  }
  function variantForm(net, v, p) {
    const N = AD.data.networks[net];
    const F = N.formats[v.format] || null;
    const texts = Object.entries(N.texts).map(([k, t]) => field(k, t.label, v[k], { wide: 1, area: k === 'primary_text', rows: net === 'medium' ? 10 : 3, t }));
    return `<form id="ldr-variant-form" class="ad-form ldr-vform" data-net="${net}">
      ${field('format', 'Format', v.format, { opts: [['', 'Choose…'], ...Object.entries(N.formats).map(([k, f]) => [k, f.label])] })}
      ${N.cta.length ? field('cta', 'Call to action', v.cta, { opts: [['', 'Choose…'], ...N.cta.map((c) => [c, CTA[c] || c])] }) : ''}
      ${texts.join('')}
      ${F && F.youtube ? field('creative_url', 'YouTube link of the video', v.creative_url, { wide: 1, ph: 'https://youtu.be/…', hint: 'Upload the video to the brand channel as unlisted, then paste its link.' }) + field('creative_size', 'Video shape', v.creative_size, { opts: [['', 'Choose…'], ...F.shapes.map((s) => [s, s.replace('x', '×')])] }) : ''}
      ${F && F.media ? '<p class="wide card-note" style="margin:0">The image or video is uploaded below the form, in Creative.</p>' : ''}
      ${net === 'medium' ? field('tags', 'Tags (up to 3)', v.tags, { ph: 'ia, diseño, software' }) : ''}
      ${net === 'google' ? field('keywords', 'Keywords (one per line or comma)', v.keywords, { wide: 1, area: 1 }) : ''}
      ${['meta', 'instagram'].includes(net) ? field('interests', 'Interests (comma separated)', v.interests, { wide: 1 }) + field('age_min', 'Age from', v.age_min, { type: 'number' }) + field('age_max', 'Age to', v.age_max, { type: 'number' }) : ''}
      ${field('utm_source', 'utm_source', v.utm_source, { ph: N.utm[0] })}
      ${field('utm_medium', 'utm_medium', v.utm_medium, { ph: N.utm[1] })}
      ${N.kind === 'ad' ? field('budget_daily_usd', 'Daily budget for this network, USD', v.budget_daily_usd, { type: 'number', ph: String(p.budget_daily_usd || ''), hint: 'Empty uses the piece budget.' }) : ''}
      <p class="wide card-note" style="margin:0">Saving a change clears this version's approvals, and the previews have to be opened again.</p>
      <div class="wide form-row"><button class="btn btn-primary">${U.icon('floppy-disk')} Save version</button><button type="button" class="btn btn-secondary" data-ad-vcancel>Cancel</button></div>
    </form>`;
  }

  // ---------- network access: what each network lets the dashboard do, asked without creating anything
  const ACCESS = { ready: ['success', 'Can create ads'], partial: ['warning', 'Missing permissions'], missing: ['neutral', 'Not connected'], error: ['error', 'Check failed'], manual: ['neutral', 'By hand'], unchecked: ['info', 'Credentials set'] };
  function accessPanel() {
    const a = AD.access, busy = AD.accessLoading;
    const item = (i) => `<li class="${i.ok ? 'ok' : i.ok === null ? 'warn' : 'bad'}"><b>${U.icon(i.ok ? 'circle-check' : i.ok === null ? 'circle-question' : 'circle-xmark')}</b><span>${esc(i.label)}${i.detail ? `<small>${esc(i.detail)}</small>` : ''}</span></li>`;
    const card = (n) => { const st = ACCESS[n.status] || ACCESS.missing; return `<div class="ldr-access-card"><div class="ldr-access-head"><b>${esc(AD.data.networks[n.net].label)}</b>${U.pill(st[0], st[1])}</div><ul class="checklist">${n.items.map(item).join('')}</ul>${n.next ? `<p class="card-note">${esc(n.next)}</p>` : ''}</div>`; };
    return `<div class="ldr-access"><div class="form-row" style="align-items:center"><button type="button" class="btn btn-secondary" data-ad-access${busy ? ' disabled' : ''}>${busy ? U.icon('spinner', 'fa-solid', 'fa-spin') : U.icon('shield-halved')} ${busy ? 'Checking…' : 'Check network access'}</button><small class="card-note" style="margin:0">Asks each network what the dashboard may do with ads. Nothing is created or changed.</small></div>
      ${a ? `<div class="ldr-access-grid">${a.networks.map(card).join('')}</div><p class="card-note" style="margin:0">Checked ${esc(U.stamp(a.checked_at))}.</p>` : ''}</div>`;
  }

  // ---------- creative files: the rules of the format, what is uploaded and the upload box
  const ACCEPT = { 'image/jpeg': '.jpg,.jpeg', 'image/png': '.png', 'image/gif': '.gif', 'image/webp': '.webp', 'video/mp4': '.mp4', 'video/quicktime': '.mov' };
  const TYPE = { 'image/jpeg': 'JPG', 'image/png': 'PNG', 'image/gif': 'GIF', 'image/webp': 'WebP', 'video/mp4': 'MP4', 'video/quicktime': 'MOV' };
  const weight = (b) => (b >= 1048576 ? `${Math.round((b / 1048576) * 10) / 10} MB` : `${Math.max(1, Math.round(b / 1024))} KB`);
  function creativePanel(net, v, p) {
    const N = AD.data.networks[net], F = N.formats[v.format];
    if (!F) return `<div class="ldr-creative"><p class="card-note" style="margin:0">${U.icon('circle-info')} Choose the format with <b>Edit version</b>; each format takes a different file.</p></div>`;
    if (!F.media) return (F.requirements || []).length ? `<div class="ldr-creative"><div><h3 class="sub">Creative · ${esc(N.label)} ${esc(F.label)}</h3><ul class="ldr-rules">${F.requirements.map((x) => `<li>${esc(x)}</li>`).join('')}</ul></div>${F.youtube && !p.example ? '<p class="card-note" style="margin:0">Paste the YouTube link and its shape with <b>Edit version</b>.</p>' : ''}</div>` : '';
    const R = F.media, fs = files(v), up = AD.upload && AD.upload.net === net ? AD.upload : null;
    const types = ['image', 'video'].filter((k) => R[k]).flatMap((k) => R[k].types);
    const full = R.cards ? fs.length >= R.cards[1] : false;
    const label = R.cards ? (fs.length ? 'Add card' : 'Upload first card') : fs.length ? 'Replace file' : 'Upload file';
    const row = (m) => `<li class="ldr-file">${m.thumb ? `<img class="ldr-thumb" src="${thumbUrl(m)}" alt="" loading="lazy">` : m.kind === 'video' || m.pruned ? `<span class="ldr-thumb">${U.icon(m.kind === 'video' ? 'film' : 'image')}</span>` : `<img class="ldr-thumb" src="${fileUrl(m)}" alt="" loading="lazy">`}
      <span><b>${esc(m.name)}</b><small>${esc([m.width && m.height ? `${m.width}×${m.height}` : '', TYPE[m.mime] || '', weight(m.bytes || 0), m.duration_s ? `${m.duration_s} s` : ''].filter(Boolean).join(' · '))}</small>${m.pruned ? `<small>Original deleted on ${esc(day(m.pruned))}; ${esc(N.label)} keeps it. The preview stays.</small>` : ''}</span>
      ${m.pruned ? '' : `<a class="btn btn-ghost btn-sm" href="${fileUrl(m)}?download=1&name=${encodeURIComponent(m.name)}" download>${U.icon('download')} Download</a>`}
      ${p.example ? '' : `<button type="button" class="btn btn-ghost btn-sm" data-ad-mremove="${esc(m.id)}">${U.icon('trash-can', 'fa-regular')} Remove</button>`}</li>`;
    const status = up ? `<div class="ldr-upload-state${up.error ? ' bad' : ''}" role="status">
        ${up.error ? `<b>${U.icon('circle-xmark')} ${esc(up.error)}</b>${(up.problems || []).length ? `<ul>${up.problems.map((x) => `<li>${esc(x)}</li>`).join('')}</ul>` : ''}<button type="button" class="btn btn-ghost btn-sm" data-ad-upclear>Dismiss</button>`
        : `<b>${esc(up.stage)} ${esc(up.name)}</b><span class="ldr-progress"><i style="width:${up.pct || 0}%"></i></span><small class="ldr-progress-n">${up.pct || 0}%</small>`}</div>` : '';
    return `<div class="ldr-creative"><div><h3 class="sub">Creative · ${esc(N.label)} ${esc(F.label)}</h3>
        <ul class="ldr-rules">${(F.requirements || []).map((x) => `<li>${esc(x)}</li>`).join('')}</ul></div>
      ${fs.length ? `<ul class="ldr-files">${fs.map(row).join('')}</ul>` : ''}${status}
      ${p.example || full || (up && !up.error) ? '' : `<label class="btn btn-secondary btn-sm ldr-upload">${U.icon('upload')} ${label}<input type="file" accept="${types.map((t) => ACCEPT[t]).join(',')}" data-ad-file hidden></label>`}
      ${fs.length && !p.example ? `<p class="card-note" style="margin:0">A new or removed file clears the approvals of this version. ${v.prune_on ? deletion(v.prune_on) : `Files stay while the version is being worked on, and are deleted ${AD.data.keep_days} days after it is marked as loaded or the piece is archived.`}</p>` : ''}</div>`;
  }
  // What the browser can read of the file before sending it: pixels and, for a video, its length.
  async function measureLocal(file) {
    const url = URL.createObjectURL(file);
    try {
      if (file.type.startsWith('image/')) { const img = new Image(); img.src = url; await img.decode(); return { width: img.naturalWidth, height: img.naturalHeight }; }
      if (file.type.startsWith('video/')) {
        const el = document.createElement('video');
        el.preload = 'metadata'; el.muted = true; el.src = url;
        await new Promise((ok, ko) => { el.onloadedmetadata = ok; el.onerror = ko; setTimeout(ko, 15000); });
        return { width: el.videoWidth, height: el.videoHeight, duration_s: Math.round(el.duration * 100) / 100 };
      }
    } catch (e) { /* a codec the browser cannot read: the server measures it after the upload */ }
    finally { URL.revokeObjectURL(url); }
    return {};
  }
  // A small JPG of the file (the first second for a video), kept after the original is deleted.
  async function thumbOf(file) {
    const url = URL.createObjectURL(file);
    try {
      let src;
      if (file.type.startsWith('image/')) { src = new Image(); src.src = url; await src.decode(); }
      else {
        src = document.createElement('video');
        src.muted = true; src.playsInline = true; src.preload = 'auto'; src.src = url;
        await new Promise((ok, ko) => { src.onloadeddata = ok; src.onerror = ko; setTimeout(ko, 15000); });
        src.currentTime = Math.min(1, (src.duration || 2) / 4);
        await new Promise((ok, ko) => { src.onseeked = ok; setTimeout(ko, 8000); });
      }
      const w = src.naturalWidth || src.videoWidth, h = src.naturalHeight || src.videoHeight, k = Math.min(1, 480 / Math.max(w, h));
      const c = Object.assign(document.createElement('canvas'), { width: Math.round(w * k), height: Math.round(h * k) });
      c.getContext('2d').drawImage(src, 0, 0, c.width, c.height);
      return await new Promise((r) => c.toBlob(r, 'image/jpeg', 0.72));
    } catch (e) { return null; } finally { URL.revokeObjectURL(url); }
  }
  async function sendThumb(base, mid, file) {
    const blob = await thumbOf(file);
    if (!blob) return;
    const headers = { 'Content-Type': 'image/jpeg' };
    const code = A.store('t4e-growth-code'); if (code) headers['x-team-code'] = code;
    try {
      const r = await fetch(`${base}/${encodeURIComponent(mid)}/thumb`, { method: 'POST', credentials: 'same-origin', headers, body: blob });
      if (r.ok) replacePiece(await r.json());
    } catch (e) { /* without a preview image the file still works; only the record after deletion is plainer */ }
  }
  function setProgress(pct) {
    if (!AD.upload) return;
    AD.upload.pct = pct;
    const bar = V().querySelector('.ldr-progress i'), n = V().querySelector('.ldr-progress-n');
    if (bar) bar.style.width = `${pct}%`;
    if (n) n.textContent = `${pct}%`;
  }
  async function uploadFile(file) {
    const p = piece(), net = AD.net, base = `api/ads/${encodeURIComponent(p.id)}/variants/${net}/media`;
    AD.upload = { net, name: file.name, stage: 'Checking', pct: 0 }; A.render();
    const facts = { mime: file.type, bytes: file.size, ...(await measureLocal(file)) };
    try {
      const pre = await A.api(`${base}/check`, { method: 'POST', body: JSON.stringify(facts) });
      if (pre.problems.length) { AD.upload = { net, name: file.name, error: `${file.name} does not fit, so it was not uploaded.`, problems: pre.problems }; A.render(); return; }
    } catch (e) { if (e.message !== 'code') { AD.upload = { net, name: file.name, error: e.message }; A.render(); } return; }
    AD.upload.stage = 'Uploading'; A.render();
    const r = await new Promise((resolve) => {
      const x = new XMLHttpRequest();
      x.open('POST', base);
      x.setRequestHeader('Content-Type', file.type || 'application/octet-stream');
      x.setRequestHeader('X-File-Name', encodeURIComponent(file.name));
      const code = A.store('t4e-growth-code'); if (code) x.setRequestHeader('x-team-code', code);
      x.upload.onprogress = (ev) => { if (ev.lengthComputable) setProgress(Math.round((ev.loaded / ev.total) * 100)); };
      x.onload = () => { let j = {}; try { j = JSON.parse(x.responseText); } catch (e) { /* not JSON */ } resolve({ status: x.status, j }); };
      x.onerror = () => resolve({ status: 0, j: { error: 'The connection dropped during the upload. Try again.' } });
      x.send(file);
    });
    if (r.status === 401 && r.j.error === 'auth') { location.href = 'login.html'; return; }
    if (r.status === 201) {
      replacePiece(r.j); AD.upload = null;
      if (r.j.uploaded) await sendThumb(base, r.j.uploaded, file);
      U.toast(r.j.cleared ? 'File uploaded. The approvals were cleared because the creative changed.' : 'File uploaded');
      await loadPkg(); A.render(); return;
    }
    AD.upload = { net, name: file.name, error: r.j.error || `Upload failed (${r.status}).`, problems: r.j.problems || [] }; A.render();
  }

  // ---------- one version: previews, checklist, approvals, history, package
  function approvals(net, v, p) {
    const me = AD.data.me, names = AD.data.signoffs;
    const mine = Object.entries(v.signoffs).find(([, so]) => so.user === me);
    const why = p.example ? 'Examples are not approved.' : me === p.created_by ? 'You loaded this piece, so another person approves it.' : !v.check.content_ok ? 'Fix the checklist first.' : !(v.seen.desktop && v.seen.mobile) ? 'Open the desktop and mobile previews first.' : '';
    const rows = Object.entries(names).map(([k, t]) => {
      const so = v.signoffs[k];
      if (so) return `<div class="appr on"><b>${U.icon('circle-check')} ${esc(t)}</b><small>${esc(so.user)}${so.at ? ` · ${esc(U.stamp(so.at))}` : ''}</small><button type="button" class="btn btn-ghost btn-sm" data-ad-approval="withdraw" data-role="${k}">Withdraw</button></div>`;
      const off = why || (mine && mine[0] !== k);
      return `<div class="appr"><b>${esc(t)}</b><small>pending</small><button type="button" class="btn btn-secondary btn-sm" data-ad-approval="approve" data-role="${k}"${off ? ' disabled' : ''}>Approve</button></div>`;
    }).join('');
    const changes = AD.changes ? `<form id="ldr-changes-form" class="ldr-changes"><label><span>What to change</span><textarea name="comment" rows="2" required></textarea></label><div class="form-row"><button class="btn btn-secondary btn-sm">Send and clear the approvals</button><button type="button" class="btn btn-ghost btn-sm" data-ad-changes-cancel>Cancel</button></div></form>` : '';
    return `<div class="approvals">${rows}</div>${why ? `<p class="card-note">${esc(why)}</p>` : ''}
      ${p.example ? '' : `<div class="form-row mt-8"><button type="button" class="btn btn-ghost btn-sm" data-ad-changes>${U.icon('comment')} Ask for changes</button></div>${changes}`}
      <p class="card-note">Loaded by ${esc(p.created_by || '–')}. That person does not approve, and each approval comes from a different person. Approvals count only for this content (hash <code>${esc(v.hash)}</code>).</p>`;
  }
  // What is left to fix goes first; what already passed folds away.
  function checklist(check) {
    const li = (c) => `<li class="${c.ok ? 'ok' : c.kind === 'warn' ? 'warn' : 'bad'}"><b>${U.icon(c.ok ? 'circle-check' : c.kind === 'warn' ? 'triangle-exclamation' : 'circle-xmark')}</b><span>${esc(c.item)}${c.ok ? '' : `<small>${esc(c.fix)}</small>`}</span></li>`;
    const open = check.checks.filter((c) => !c.ok), done = check.checks.filter((c) => c.ok);
    return `${open.length ? `<ul class="checklist">${open.map(li).join('')}</ul>` : ''}${done.length ? `<details class="ldr-passed"><summary>${done.length} passed</summary><ul class="checklist">${done.map(li).join('')}</ul></details>` : ''}`;
  }
  // Loaded by hand: the ad id the network gave. It starts the countdown to delete the original files.
  function loadedBlock(net, v, p) {
    const N = AD.data.networks[net];
    if (p.example) return '';
    if (v.loaded) {
      const changed = v.loaded.hash !== v.hash;
      return `<h3 class="sub">Loaded in ${esc(N.label)}</h3><p class="ldr-loaded">${U.icon('circle-check')} Ad <code>${esc(v.loaded.ad_id)}</code> · ${esc(v.loaded.by)} · ${esc(U.stamp(v.loaded.at))}</p>
        ${changed ? `<p class="card-note ldr-warn">This version changed after it was loaded; ${esc(N.label)} still has the earlier one.</p>` : ''}
        ${v.prune_on ? `<p class="card-note">${deletion(v.prune_on)} The preview and the measured facts stay.</p>` : ''}
        <button type="button" class="btn btn-ghost btn-sm" data-ad-unload>${U.icon('rotate-left')} Undo loaded</button>`;
    }
    if (v.status !== 'approved') return `<p class="card-note">After the three approvals, load it in ${esc(N.label)} with the package and paste the ad id here.</p>`;
    return `<form id="ldr-loaded-form" class="ldr-changes"><label><span>Ad id in ${esc(N.label)}</span><input name="ad_id" required maxlength="120" placeholder="Paste the id ${esc(N.label)} gave"></label>
      <div class="form-row"><button class="btn btn-secondary btn-sm">${U.icon('check')} Mark as loaded</button></div>
      <p class="card-note" style="margin:0">The original files are deleted ${AD.data.keep_days} days later; a preview stays.</p></form>`;
  }
  function variantPanel(p) {
    const net = AD.net, v = p.variants[net], N = AD.data.networks[net];
    if (!v) return '';
    const st = STATUS[v.status] || STATUS.draft;
    const log = (p.log || []).filter((l) => !l.net || l.net === net).slice(-14).reverse();
    const sendOff = !v.check.ok || p.example || !v.live.ready;
    return `<div class="ldr-vbar">${U.pill(st[0], st[1])}<span class="card-note" style="margin:0">${esc(N.kind === 'organic' ? `${N.label} sells no ads: it is published by hand as organic content.` : v.live.ready ? 'API access set.' : `API access pending: ${N.access}.`)}</span>
        <span class="ldr-vbar-btns">${p.example ? '' : `<button type="button" class="btn btn-secondary btn-sm" data-ad-vedit>${U.icon('pen')} Edit version</button>`}<button type="button" class="btn btn-secondary btn-sm" data-ad-pkg>${U.icon('file-export')} Download package</button>${p.example ? '' : `<button type="button" class="btn btn-ghost btn-sm" data-ad-vremove>${U.icon('trash-can', 'fa-regular')} Remove</button>`}</span></div>
      ${AD.editVariant ? variantForm(net, AD.editVariant, p) : ''}
      ${creativePanel(net, v, p)}
      <div class="pv-grid">${previewFrame(net, 'desktop', v, p)}${previewFrame(net, 'mobile', v, p)}</div>
      <div class="grid-3 ldr-panel">
        <div><h3 class="sub">Checklist (${v.check.passed} of ${v.check.total})${v.check.warnings ? ` · ${v.check.warnings} warning${v.check.warnings > 1 ? 's' : ''}` : ''}</h3>
          ${checklist(v.check)}
          <h3 class="sub">Final URL</h3><p class="mono-line"><code>${esc(v.final_url)}</code> <button type="button" class="btn btn-ghost btn-sm" data-copy="url">${U.icon('copy', 'fa-regular')} Copy</button></p></div>
        <div><h3 class="sub">Approvals of this version</h3>${approvals(net, v, p)}
          <div class="form-row mt-16"><button type="button" class="btn btn-primary" data-ad-send${sendOff ? ' disabled' : ''}>${U.icon('paper-plane')} Send to ${esc(N.label)} (paused)</button></div>
          <p class="card-note">${esc(v.live.why || 'Ready to send once the connector is switched on for this network.')}</p>
          ${loadedBlock(net, v, p)}</div>
        <div><h3 class="sub">History</h3>${log.length ? `<ul class="history">${log.map((l) => `<li><span>${esc(U.stamp(l.at))}</span> <b>${esc(l.user)}</b> ${esc(l.action)}</li>`).join('')}</ul>` : '<p class="card-note">Nothing yet.</p>'}</div>
      </div>
      ${AD.pkg && AD.pkg.payload ? `<details class="ldr-payload"><summary>API payload · ${esc(AD.pkg.payload.api)}</summary><p class="card-note">${esc(AD.pkg.payload.note || '')}</p><pre class="payload">${esc(JSON.stringify(AD.pkg.payload, null, 2))}</pre></details>` : ''}`;
  }
  function detail() {
    const p = piece(); if (!p) return '';
    const nets = AD.data.order.filter((n) => p.variants[n]);
    if (!AD.net || !p.variants[AD.net]) AD.net = nets[0] || null;
    const missing = MAIN.filter((n) => !p.variants[n]);
    const chips = [p.persona && `${p.persona} · ${AD.data.personas[p.persona] || ''}`, p.language && ({ es: 'Spanish', en: 'English' })[p.language], p.landing_url, p.budget_daily_usd && `USD ${p.budget_daily_usd} per day`, p.start && `${p.start} to ${p.end || '…'}`].filter(Boolean);
    const total = nets.filter((n) => AD.data.networks[n].kind === 'ad').reduce((t, n) => t + Number(p.variants[n].budget_daily_usd || p.budget_daily_usd || 0), 0);
    return `<section class="card section ldr-detail">
      <div class="ldr-piece-bar"><div><div class="card-sub">${p.example ? 'Example piece · never sent' : 'Piece'}</div><div class="card-title">${esc(p.name)}</div>
        <div class="ldr-chips">${chips.map((c) => `<span class="ldr-chip">${esc(c)}</span>`).join('')}${total ? `<span class="ldr-chip">USD ${total} per day if every network goes out</span>` : ''}</div></div>
        <div class="form-row">${p.example ? `<button type="button" class="btn btn-secondary" data-ad-dup>${U.icon('clone', 'fa-regular')} Use as a starting point</button>` : `<button type="button" class="btn btn-secondary" data-ad-pedit>${U.icon('pen')} Edit piece</button><button type="button" class="btn btn-secondary" data-ad-arch>${U.icon(p.status === 'archived' ? 'box-open' : 'box-archive')} ${p.status === 'archived' ? 'Restore' : 'Archive'}</button>`}</div></div>
      <nav class="ldr-tabs" aria-label="Network versions">${nets.map((n) => { const st = STATUS[p.variants[n].status] || STATUS.draft; return `<button type="button" class="ldr-tab${n === AD.net ? ' on' : ''}" data-ad-net="${n}" aria-pressed="${n === AD.net}">${esc(AD.data.networks[n].label)} <small class="ldr-st-${p.variants[n].status}">${esc(st[1])}</small></button>`; }).join('')}
        ${!p.example && missing.length ? `<span class="ldr-add">${AD.adding ? missing.map((n) => `<button type="button" class="btn btn-ghost btn-sm" data-ad-addnet="${n}">${U.icon('plus')} ${esc(AD.data.networks[n].label)}</button>`).join('') : `<button type="button" class="btn btn-ghost btn-sm" data-ad-adding>${U.icon('plus')} Add network</button>`}</span>` : ''}</nav>
      ${AD.net ? variantPanel(p) : U.empty('No network version yet', 'Add one with <b>Add network</b>.', 'rectangle-ad')}
    </section>`;
  }
  function modal() {
    const p = piece(), v = variant();
    if (!AD.modal || !p || !v) return '';
    const N = AD.data.networks[AD.net], device = AD.modal;
    return `<div class="ldr-modal" role="dialog" aria-modal="true" aria-label="${esc(`${N.label} ${device} preview`)}"><div class="ldr-modal-box ldr-modal-${device}">
      <div class="pv-head"><b>${esc(N.label)} · ${device === 'desktop' ? 'Desktop' : 'Mobile'}</b><button type="button" class="btn btn-secondary btn-sm" data-ad-close>${U.icon('xmark')} Close</button></div>
      <div class="pv-stage pv-stage-${device}"><div class="pv-frame">${previewHtml(AD.net, device, v, p)}</div></div></div></div>`;
  }

  function render() {
    if (!AD.data) {
      if (AD.error) return `<section class="card">${U.empty('Could not load the ad loader', esc(AD.error), 'triangle-exclamation')}<div style="text-align:center"><button type="button" class="btn btn-secondary" data-ad-retry>${U.icon('rotate')} Try again</button></div></section>`;
      loadAds();
      return `<p class="loading">${U.icon('spinner', 'fa-solid', 'fa-spin')} Loading the ad loader…</p>`;
    }
    const Ad = AD.data;
    const list = Ad.pieces.filter((p) => AD.arch || p.status !== 'archived');
    const real = Ad.pieces.filter((p) => !p.example && p.status !== 'archived');
    const stats = MAIN.map((n) => { const vs = real.map((p) => p.variants[n]).filter(Boolean); return `<div class="stat"><span>${esc(Ad.networks[n].label)}</span><b>${vs.filter((v) => v.status === 'approved').length} / ${vs.length}</b><small>approved versions · ${esc(Ad.networks[n].kind === 'organic' ? 'by hand' : Ad.live[n].ready ? 'access set' : 'access pending')}</small></div>`; }).join('');
    return `<section class="card">${head('Ad loader', 'One piece, one version per network: preview on desktop and mobile, three approvals, then it goes out paused or by hand', U.pill(Ad.mode === 'live' ? 'error' : 'info', Ad.mode === 'live' ? 'Live mode' : 'Test mode: nothing is sent', true))}
      <div class="stats">${stats}</div>
      <p class="card-note">Every campaign is created paused, with a daily budget at or under USD ${Ad.budget_cap}. A version goes out only with a full checklist and three approvals given after opening its desktop and mobile previews. Whatever cannot be sent yet is loaded by hand with its package.</p>
      <div class="form-row mt-16" style="align-items:center"><button type="button" class="btn btn-primary" data-ad-new>${U.icon('plus')} New piece</button><button type="button" class="btn btn-secondary" data-ad-export>${U.icon('file-export')} Download all packages (JSON)</button>
        <label class="switch"><input type="checkbox" id="ldr-arch"${AD.arch ? ' checked' : ''}> Show archived</label></div>${accessPanel()}</section>
    ${AD.editPiece ? pieceForm(AD.editPiece) : ''}
    <section class="card section">${head('Pieces', `${real.length} active · examples show how a piece looks and are never sent`)}
      ${list.length ? U.table([
        { t: 'Piece', f: (r) => `<button type="button" class="linkish" data-ad-sel="${esc(r.id)}">${esc(r.name)}</button>${r.example ? ` ${U.pill('neutral', 'Example')}` : ''}${r.status === 'archived' ? ` ${U.pill('neutral', 'Archived')}` : ''}` },
        { t: 'Networks', f: (r) => Ad.order.filter((n) => r.variants[n]).map((n) => `<span class="ldr-netchip ldr-st-${r.variants[n].status}" title="${esc(STATUS[r.variants[n].status][1])}">${esc(Ad.networks[n].label)}</span>`).join(' ') || '<span class="text-muted">none</span>' },
        { t: 'Persona', f: (r) => `<span title="${esc(Ad.personas[r.persona] || '')}">${esc(r.persona || '–')}</span>` },
        { t: 'Budget/day', num: 1, f: (r) => U.money(r.budget_daily_usd) },
        { t: 'Updated', f: (r) => esc(r.updated ? U.stamp(r.updated) : '–') },
      ], list, (r) => (r.id === AD.sel ? 'sel' : '')) : U.empty('No pieces yet', 'Add the first one with <b>New piece</b>.', 'rectangle-ad')}</section>
    ${AD.sel ? detail() : ''}${modal()}`;
  }

  function formData(form) {
    const fd = new FormData(form), o = {};
    for (const [k, v] of fd.entries()) { if (k === 'networks') (o.networks = o.networks || []).push(v); else o[k] = typeof v === 'string' ? v.trim() : v; }
    for (const k of ['budget_daily_usd', 'age_min', 'age_max']) if (o[k] !== undefined && o[k] !== '') o[k] = Number(o[k]);
    return o;
  }
  const scrollTo = (sel) => V().querySelector(sel)?.scrollIntoView({ behavior: 'smooth', block: 'start' });

  function mount(el) {
    // Ad blockers hide elements named like ads (.view-ads, .ad-panel…), so this page and its parts use ldr- names.
    el.classList.replace('view-ads', 'view-loader');
    el.addEventListener('submit', async (e) => {
      const f = e.target;
      if (!['ldr-piece-form', 'ldr-variant-form', 'ldr-changes-form', 'ldr-loaded-form'].includes(f.id)) return;
      e.preventDefault();
      const body = formData(f), p = piece();
      if (f.id === 'ldr-piece-form') {
        const id = f.dataset.id;
        const r = await call(id ? `api/ads/${encodeURIComponent(id)}` : 'api/ads', id ? 'PUT' : 'POST', body);
        if (!r) return;
        U.toast(r.cleared && r.cleared.length ? `Saved. Approvals cleared on ${r.cleared.length} version(s) because the piece changed.` : 'Saved');
        AD.editPiece = null; AD.sel = r.id; AD.net = null; await loadPkg(); A.render(); scrollTo('.ldr-detail');
      } else if (f.id === 'ldr-variant-form') {
        const r = await call(`api/ads/${encodeURIComponent(p.id)}/variants/${f.dataset.net}`, 'PUT', body);
        if (!r) return;
        U.toast(r.cleared ? 'Saved. The approvals were cleared because the version changed.' : 'Saved');
        AD.editVariant = null; await loadPkg(); A.render();
      } else if (f.id === 'ldr-loaded-form') {
        const r = await call(`api/ads/${encodeURIComponent(p.id)}/variants/${AD.net}/loaded`, 'PUT', { ad_id: body.ad_id });
        if (r) { U.toast('Marked as loaded'); A.render(); }
      } else {
        const r = await call(`api/ads/${encodeURIComponent(p.id)}/variants/${AD.net}/approval`, 'PUT', { action: 'changes', comment: body.comment });
        if (!r) return;
        U.toast('Changes asked; the approvals of this version were cleared'); AD.changes = false; A.render();
      }
    });
    el.addEventListener('input', (e) => {
      const t = e.target; if (!t.dataset || (!t.dataset.max && !t.dataset.rec)) return;
      const c = el.querySelector(`[data-count="${t.name}"]`); if (!c) return;
      const max = Number(t.dataset.max) || 0, rec = Number(t.dataset.rec) || 0, len = t.value.length;
      c.textContent = `${len} / ${max || rec}${max ? '' : ' shown'}`;
      c.classList.toggle('over', !!max && len > max); c.classList.toggle('warn', !!rec && len > rec && !(max && len > max));
    });
    el.addEventListener('change', (e) => {
      const t = e.target;
      if (t.id === 'ldr-arch') { AD.arch = t.checked; A.render(); return; }
      const pf = t.closest && t.closest('#ldr-piece-form');
      if (pf && t.name === 'persona') { const u = pf.elements.utm_content; if (u && (!u.value || /^p\d\d$/.test(u.value))) u.value = t.value; }
      if (t.dataset && 'adFile' in t.dataset && t.files && t.files[0]) { uploadFile(t.files[0]); return; }
      const vf = t.closest && t.closest('#ldr-variant-form');
      // The sizes depend on the format: keep what was typed and draw the form again.
      if (vf && t.name === 'format') { AD.editVariant = { ...AD.editVariant, ...formData(vf) }; A.render(); }
    });
    el.addEventListener('click', async (e) => {
      const a = (k) => e.target.closest(`[data-${k}]`);
      const p = piece();
      let b;
      if ((b = a('ad-retry'))) { AD.error = ''; loadAds(); return; }
      if ((b = a('ad-new'))) { AD.editPiece = { countries: 'CO', utm_campaign: 'latam_co_launch', landing_url: 'https://go.think4ever.com/latam' }; A.render(); scrollTo('#ldr-piece-form'); return; }
      if ((b = a('ad-cancel'))) { AD.editPiece = null; A.render(); return; }
      if ((b = a('ad-sel'))) { AD.sel = b.dataset.adSel; AD.net = null; AD.editPiece = null; AD.editVariant = null; AD.adding = false; AD.changes = false; await loadPkg(); A.render(); scrollTo('.ldr-detail'); return; }
      if ((b = a('ad-net'))) { AD.net = b.dataset.adNet; AD.editVariant = null; AD.changes = false; AD.upload = null; await loadPkg(); A.render(); return; }
      if ((b = a('ad-pedit'))) { AD.editPiece = { ...p }; A.render(); scrollTo('#ldr-piece-form'); return; }
      if ((b = a('ad-dup'))) {
        const { name, persona, language, landing_url, utm_campaign, utm_content, countries, cities, budget_daily_usd, start, end } = p;
        AD.editPiece = { name: name.replace(/^EXAMPLE · /, ''), persona, language, landing_url, utm_campaign, utm_content: persona || utm_content, countries, cities, budget_daily_usd, start, end }; A.render(); scrollTo('#ldr-piece-form'); return;
      }
      if ((b = a('ad-arch'))) { const r = await call(`api/ads/${encodeURIComponent(p.id)}`, 'PUT', { status: p.status === 'archived' ? 'draft' : 'archived' }); if (r) { U.toast(p.status === 'archived' ? 'Restored' : 'Archived'); A.render(); } return; }
      if ((b = a('ad-adding'))) { AD.adding = true; A.render(); return; }
      if ((b = a('ad-addnet'))) {
        const n = b.dataset.adAddnet;
        const r = await call(`api/ads/${encodeURIComponent(p.id)}/variants/${n}`, 'PUT', {});
        if (r) { AD.adding = false; AD.net = n; AD.editVariant = { ...r.variants[n] }; await loadPkg(); A.render(); scrollTo('#ldr-variant-form'); }
        return;
      }
      if ((b = a('ad-vedit'))) { AD.editVariant = { ...variant() }; A.render(); scrollTo('#ldr-variant-form'); return; }
      if ((b = a('ad-vcancel'))) { AD.editVariant = null; A.render(); return; }
      if ((b = a('ad-vremove'))) {
        if (!b.dataset.sure) { b.dataset.sure = '1'; b.innerHTML = `${U.icon('trash-can', 'fa-regular')} Click again to remove`; return; }
        const r = await call(`api/ads/${encodeURIComponent(p.id)}/variants/${AD.net}`, 'DELETE');
        if (r) { U.toast('Version removed'); AD.net = null; AD.editVariant = null; await loadPkg(); A.render(); }
        return;
      }
      if ((b = a('ad-open'))) {
        AD.modal = b.dataset.adOpen; A.render();
        const r = await call(`api/ads/${encodeURIComponent(p.id)}/variants/${AD.net}/viewed`, 'PUT', { device: AD.modal });
        if (r) A.render();
        return;
      }
      if ((b = a('ad-close')) || e.target.classList.contains('ldr-modal')) { AD.modal = null; A.render(); return; }
      if ((b = a('ad-approval'))) {
        const action = b.dataset.adApproval, role = b.dataset.role;
        const r = await call(`api/ads/${encodeURIComponent(p.id)}/variants/${AD.net}/approval`, 'PUT', { action, role });
        if (r) { U.toast(action === 'approve' ? `Approved as ${AD.data.signoffs[role]}` : 'Approval withdrawn'); A.render(); }
        return;
      }
      if ((b = a('ad-upclear'))) { AD.upload = null; A.render(); return; }
      if ((b = a('ad-access'))) {
        AD.accessLoading = true; A.render();
        try { AD.access = await A.api('api/ads/access'); } catch (err) { if (err.message !== 'code') U.toast(err.message, 'error'); }
        AD.accessLoading = false; A.render(); return;
      }
      if ((b = a('ad-unload'))) {
        if (!b.dataset.sure) { b.dataset.sure = '1'; b.innerHTML = `${U.icon('rotate-left')} Click again to undo`; return; }
        const r = await call(`api/ads/${encodeURIComponent(p.id)}/variants/${AD.net}/loaded`, 'DELETE');
        if (r) { U.toast('No longer marked as loaded'); A.render(); }
        return;
      }
      if ((b = a('ad-mremove'))) {
        if (!b.dataset.sure) { b.dataset.sure = '1'; b.innerHTML = `${U.icon('trash-can', 'fa-regular')} Click again to remove`; return; }
        const r = await call(`api/ads/${encodeURIComponent(p.id)}/variants/${AD.net}/media/${encodeURIComponent(b.dataset.adMremove)}`, 'DELETE');
        if (r) { U.toast(r.cleared ? 'File removed. The approvals were cleared.' : 'File removed'); await loadPkg(); A.render(); }
        return;
      }
      if ((b = a('ad-changes'))) { AD.changes = true; A.render(); V().querySelector('#ldr-changes-form textarea')?.focus(); return; }
      if ((b = a('ad-changes-cancel'))) { AD.changes = false; A.render(); return; }
      if ((b = a('ad-send'))) { await call(`api/ads/${encodeURIComponent(p.id)}/variants/${AD.net}/send`, 'POST'); return; }
      if ((b = a('ad-pkg'))) {
        await loadPkg();
        if (AD.pkg) U.download(`ad-package-${AD.net}-${(p.name || 'piece').replace(/[^\w-]+/g, '-').slice(0, 40)}-${U.today()}.json`, JSON.stringify(AD.pkg, null, 2), 'application/json');
        return;
      }
      if ((b = a('copy'))) {
        try { await navigator.clipboard.writeText(variant().final_url); U.toast('Copied'); } catch (err) { U.toast('Select the text and copy it by hand', 'error'); }
        return;
      }
      if ((b = a('ad-export'))) {
        try { U.download(`ad-loader-packages-${U.today()}.json`, JSON.stringify(await A.api('api/ads/export'), null, 2), 'application/json'); }
        catch (err) { if (err.message !== 'code') U.toast(err.message, 'error'); }
      }
    });
    el.addEventListener('keydown', (e) => { if (e.key === 'Escape' && AD.modal) { AD.modal = null; A.render(); } });
  }
  A.views.ads = { title: 'Ad loader', render, mount };
})(window.App);
