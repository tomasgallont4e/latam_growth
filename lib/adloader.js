'use strict';
// Ad loader (Research Hub task 124, multi-network spec of 2026-11-30). A piece is the common message (persona,
// language, landing, campaign UTM, countries, budget, dates); each network gets its own version with its texts,
// format, creative and approvals. Test mode by default: it validates each version and builds the payloads, but never
// sends them. Live sending needs AD_LOADER_LIVE=1 plus each network's credentials, and every campaign is created PAUSED.
const crypto = require('crypto');

const PERSONAS = {
  p01: 'Software developers and analysts', p02: 'Database, systems and network professionals', p03: 'ICT technicians and user support',
  p04: 'ICT managers', p05: 'Designers', p06: 'Business and management analysts', p07: 'Finance and investment analysts',
  p08: 'Data, statistics and research specialists', p09: 'Marketing and advertising professionals', p10: 'Accountants and auditors',
  p11: 'Engineers (non-ICT)', p12: 'Business and operations managers', p13: 'Higher-education and IT educators',
};
// Three approvals per version (agreed 14-oct): Community Manager, Advertising and Leadership. Whoever loads a piece
// does not approve it, and each approval comes from a different person.
const SIGNOFFS = ['community', 'advertising', 'management'];
const SIGNOFF_NAMES = { community: 'Community Manager', advertising: 'Advertising', management: 'Leadership' };
const LANGS = { es: 'Spanish', en: 'English' };
const DEVICES = ['desktop', 'mobile'];

// Every network the loader prepares a version for, in one table, so the checklist, the preview, the manual package and
// the payloads read the same facts. Sources: the network docs linked in the spec "Ad loader multired" (2026-11-30).
// texts: max = the network refuses longer text; rec = where the feed cuts it with "see more" (a warning, not a block).
// kind 'organic' = the network sells no ads (Medium): no budget, targeting or CTA, same approvals.
// preview: 'official' once the network's API access is connected; until then every preview is the dashboard's mock.
// What each format takes as a file, from each network's ad specs page (read 2026-11-30, links in the spec doc):
// types, max_mb (max_mb_by_type for a lower cap on one type), ratios with tolerance (3% when the network states none)
// or ratio_range, minimum width or per-shape minimum pixels (mins), seconds and codecs for video, cards for carousels.
// rec_ratios only warn: the network takes any shape but letterboxes the rest.
const JPG_PNG = ['image/jpeg', 'image/png'];
const JPG_PNG_GIF = ['image/jpeg', 'image/png', 'image/gif'];
const MP4_MOV = ['video/mp4', 'video/quicktime'];
const X_RATIOS = ['1.91:1', '1:1', '16:9', '9:16', '4:5', '2:3'];
const META_STORY = { image: { types: JPG_PNG, max_mb: 30, ratios: ['9:16'], tolerance: 0.01, min_w: 500 }, video: { types: MP4_MOV, max_mb: 4096, ratios: ['9:16'], tolerance: 0.01, min_w: 250, seconds: [1, 3600], codecs: ['avc1'] } };
const NETWORKS = {
  linkedin: {
    label: 'LinkedIn', kind: 'ad', utm: ['linkedin', 'paid_social'],
    formats: {
      single_image: { label: 'Single image', sizes: ['1200x628', '1200x1200', '720x900'],
        media: { image: { types: JPG_PNG_GIF, max_mb: 5, ratios: ['1.91:1', '1:1', '4:5'], min_w: 360, mins: { '1.91:1': [640, 360], '1:1': [360, 360] }, max_w: 7680, rec_w: 401 } } },
      video: { label: 'Video', sizes: ['1920x1080', '1080x1080', '720x900', '720x1280'], video: true,
        media: { video: { types: ['video/mp4'], max_mb: 500, min_kb: 75, ratios: ['16:9', '1:1', '4:5', '9:16'], tolerance: 0.05, min_w: 360, max_w: 1920, seconds: [3, 1800], rec_seconds: [15, 30], codecs: ['avc1', 'vp08'], max_fps: 30 } } },
      carousel: { label: 'Carousel', sizes: ['1080x1080'],
        media: { image: { types: JPG_PNG, max_mb: 10, ratios: ['1:1'], max_w: 4320 }, cards: [2, 10] } },
    },
    texts: { primary_text: { label: 'Intro text', rec: 150, max: 3000, required: true }, headline: { label: 'Headline', rec: 70, max: 200, required: true }, description: { label: 'Description', rec: 100, max: 300 } },
    cta: ['SIGN_UP', 'LEARN_MORE', 'REGISTER', 'DOWNLOAD', 'REQUEST_DEMO', 'SUBSCRIBE', 'JOIN', 'APPLY', 'SEE_MORE'],
    preview: { desktop: 'official', mobile: 'official' },
    access: 'Advertising API product and a token with rw_ads and w_organization_social',
    steps: ['Open the LinkedIn ad account and create a campaign group named like utm_campaign.', 'Create a campaign with the countries, daily budget and dates below, and leave it paused.', 'Create the ad with the format, intro text, headline, creative and final URL below.', 'Paste the creative id back into the Ad loader so the dashboard follows its review.'],
  },
  instagram: {
    label: 'Instagram', kind: 'ad', utm: ['instagram', 'paid_social'],
    formats: {
      feed_image: { label: 'Feed image', sizes: ['1440x1800', '1080x1350', '1080x1080'], placement: 'stream',
        media: { image: { types: JPG_PNG, max_mb: 30, ratio_range: [0.8, 1.91], ratio_label: '4:5 and 1.91:1', tolerance: 0.01, min_w: 500 } } },
      feed_video: { label: 'Feed video', sizes: ['1080x1350', '1080x1920', '1080x1080'], video: true, placement: 'stream',
        media: { video: { types: MP4_MOV, max_mb: 4096, ratio_range: [0.5625, 1.91], ratio_label: '9:16 and 1.91:1', tolerance: 0.01, min_w: 250, seconds: [1, 3600], codecs: ['avc1', 'hvc1', 'hev1'] } } },
      story: { label: 'Story', sizes: ['1440x2560', '1080x1920'], placement: 'story', safe: { top: 0.14, bottom: 0.35, side: 0.06 }, media: META_STORY },
      reels: { label: 'Reels', sizes: ['1440x2560', '1080x1920'], video: true, placement: 'reels', safe: { top: 0.14, bottom: 0.35, side: 0.06 },
        media: { video: { types: MP4_MOV, max_mb: 4096, ratios: ['9:16'], tolerance: 0.01, min_w: 500, seconds: [1, 900], codecs: ['avc1'] } } },
      carousel: { label: 'Carousel', sizes: ['1080x1350', '1080x1080'], placement: 'stream',
        media: { image: { types: JPG_PNG, max_mb: 30, ratios: ['4:5', '1:1'], tolerance: 0.01, min_w: 1080 }, video: { types: MP4_MOV, max_mb: 4096, ratios: ['1:1'], tolerance: 0.01, min_w: 1080, seconds: [1, 120] }, cards: [2, 10], same_ratio: true } },
    },
    texts: { primary_text: { label: 'Primary text', rec: 125, required: true }, headline: { label: 'Headline', rec: 40 } },
    cta: ['SIGN_UP', 'LEARN_MORE', 'DOWNLOAD', 'SUBSCRIBE', 'GET_QUOTE', 'CONTACT_US', 'APPLY_NOW'],
    preview: { desktop: 'official', mobile: 'official' },
    access: 'Meta ad account access, a system user with ads_management, and the Instagram business account assigned to the ad account',
    steps: ['Open the Meta ad account and create a campaign with the Leads or Traffic objective, paused.', 'Create an ad set with the countries, daily budget and dates below, placement Instagram only.', 'Create the ad with the Instagram account, the creative, primary text, headline, call to action and final URL below.', 'Paste the ad id back into the Ad loader so the dashboard follows its review.'],
  },
  youtube: {
    label: 'YouTube', kind: 'ad', utm: ['youtube', 'paid_video'],
    formats: {
      demand_gen_video: { label: 'Demand Gen video', sizes: ['1920x1080', '1080x1080', '1080x1350', '1080x1920'], shapes: ['1920x1080', '1080x1080', '1080x1350', '1080x1920'], video: true, youtube: true,
        notes: ['Video on the brand YouTube channel (unlisted is fine), at least 5 s; under 10 s it does not serve in-stream; 10 to 60 s recommended.', 'Shape 16:9, 1:1, 4:5 or 9:16 (9:16 for Shorts).', 'Also needs the brand logo in Google Ads: 1:1, 1200×1200 recommended, at least 144×144, JPG or PNG up to 150 KB.'] },
      demand_gen_image: { label: 'Demand Gen image', sizes: ['1200x628', '1200x1200', '960x1200', '1080x1920'],
        media: { image: { types: JPG_PNG, max_mb: 5, animated: false, ratios: ['1.91:1', '1:1', '4:5', '9:16'], min_w: 300, mins: { '1.91:1': [600, 314], '1:1': [300, 300], '4:5': [480, 600], '9:16': [600, 1067] } } },
        notes: ['Also needs the brand logo in Google Ads: 1:1, 1200×1200 recommended, at least 144×144, JPG or PNG up to 150 KB.'] },
    },
    texts: { headline: { label: 'Headline', max: 40, required: true }, description: { label: 'Description', max: 90, required: true }, business_name: { label: 'Business name', max: 25, required: true } },
    cta: [],
    preview: { desktop: 'mock', mobile: 'mock' },
    access: 'A Google Ads user with Standard or Admin access, a refresh token with the adwords scope, and the brand YouTube channel',
    steps: ['Upload the video to the brand YouTube channel as unlisted, if it is not there yet.', 'In Google Ads create a Demand Gen campaign with the daily budget and dates below, paused, channels YouTube.', 'Create the ad group with the countries below and the ad with the headline, description, business name, video or image and final URL.', 'Paste the ad id back into the Ad loader so the dashboard follows its review.'],
  },
  x: {
    label: 'X', kind: 'ad', utm: ['x', 'paid_social'],
    formats: {
      image: { label: 'Image', sizes: ['1200x628', '1200x1200'],
        media: { image: { types: JPG_PNG, max_mb: 5, ratios: X_RATIOS } } },
      video: { label: 'Video', sizes: ['1200x1200', '1920x1080'], video: true,
        media: { video: { types: MP4_MOV, max_mb: 1024, ratios: X_RATIOS, mins: { '9:16': [720, 1280] }, seconds: [0.5, 140], rec_seconds: [0.5, 15], codecs: ['avc1'], max_fps: 60 } } },
      carousel: { label: 'Carousel', sizes: ['800x418', '800x800'],
        media: { image: { types: JPG_PNG, max_mb: 5, ratios: X_RATIOS }, video: { types: MP4_MOV, max_mb: 1024, ratios: X_RATIOS, seconds: [0.5, 140], codecs: ['avc1'], max_fps: 60 }, cards: [2, 6], same_ratio: true } },
    },
    texts: { primary_text: { label: 'Post text', max: 280, required: true }, headline: { label: 'Website title', max: 70, required: true } },
    cta: [],
    preview: { desktop: 'official', mobile: 'mock' },
    access: 'X Ads API access (form per app), an ads account with a payment method, and OAuth 1.0a tokens of a user with AD_MANAGER and TWEET_COMPOSER',
    steps: ['Open the X ads account and create a campaign with the daily budget and dates below, paused.', 'Create the ad group with the countries below.', 'Create a promoted-only post with the post text, the creative and a website card with the title and final URL below.', 'Paste the post id back into the Ad loader so the dashboard follows its review.'],
  },
  reddit: {
    label: 'Reddit', kind: 'ad', utm: ['reddit', 'paid_social'],
    formats: {
      image: { label: 'Image', sizes: ['1080x1080', '1080x1350', '1080x1440', '1440x1080', '1920x1080'],
        media: { image: { types: JPG_PNG_GIF, max_mb: 3, rec_ratios: ['1:1', '4:5', '3:4', '4:3', '16:9'] } } },
      video: { label: 'Video', sizes: ['1920x1080', '1200x1200', '1200x1500'], video: true,
        media: { video: { types: MP4_MOV, max_mb: 1024, rec_ratios: ['16:9', '4:3', '4:5', '3:4', '1:1'], seconds: [2, 900], rec_seconds: [5, 30], max_fps: 30 } } },
      carousel: { label: 'Carousel', sizes: ['1200x1200', '1200x1500'],
        media: { image: { types: JPG_PNG_GIF, max_mb: 20, max_mb_by_type: { 'image/gif': 3 }, rec_ratios: ['4:5', '4:3', '16:9', '1:1', '3:4'] }, cards: [2, 6] } },
    },
    texts: { headline: { label: 'Headline', rec: 100, max: 300, required: true } },
    cta: ['LEARN_MORE', 'SIGN_UP', 'DOWNLOAD', 'SUBSCRIBE', 'CONTACT_US', 'GET_A_QUOTE', 'WATCH_NOW'],
    preview: { desktop: 'mock', mobile: 'mock' },
    access: 'A Reddit Ads business account, a developer app made by a business admin, and OAuth with adsread and adsedit',
    steps: ['Open the Reddit Ads account and create a campaign with the dates below, paused.', 'Create the ad group with the countries and daily budget below.', 'Create the ad from a post of the brand profile with the headline, creative, call to action and final URL below.', 'Paste the ad id back into the Ad loader so the dashboard follows its review.'],
  },
  medium: {
    label: 'Medium', kind: 'organic', utm: ['medium', 'organic_social'],
    formats: { article: { label: 'Article', sizes: [], media: { optional: true, image: { types: JPG_PNG_GIF, max_mb: 25, rec_w: 1192 } } } },
    texts: { headline: { label: 'Title', rec: 100, required: true }, description: { label: 'Subtitle', rec: 140 }, primary_text: { label: 'Body (Markdown)', required: true } },
    cta: [],
    preview: { desktop: 'mock', mobile: 'mock' },
    access: 'Medium sells no ads. A brand account is enough; an old integration token, if someone has one, lets the dashboard create the draft',
    steps: ['Sign in to the brand Medium account.', 'Paste the title, subtitle and body below, or use Import a story with the canonical URL.', 'Add up to 3 tags and check that every link carries the final URL with UTM.', 'Paste the story URL back into the Ad loader.'],
  },
  // Earlier networks of the loader, kept so pieces made for them still work.
  google: {
    label: 'Google Ads search', kind: 'ad', utm: ['google', 'cpc'], legacy: true,
    formats: { responsive_search_ad: { label: 'Responsive search ad', sizes: [], textOnly: true } },
    texts: { headline: { label: 'Headline', max: 30, required: true }, description: { label: 'Description', max: 90, required: true } },
    cta: [],
    preview: { desktop: 'mock', mobile: 'mock' },
    access: 'Google Ads API access with a user that can edit the account',
    steps: ['Create a search campaign with the daily budget and dates below, paused.', 'Create the ad group with the keywords below.', 'Create the responsive search ad with the headline, description and final URL.', 'Paste the ad id back into the Ad loader.'],
  },
  meta: {
    label: 'Facebook (Meta)', kind: 'ad', utm: ['meta', 'paid_social'], legacy: true,
    formats: {
      single_image: { label: 'Single image', sizes: ['1080x1080', '1200x628', '1080x1350'], media: { image: { types: JPG_PNG, max_mb: 30, ratio_range: [0.8, 1.91], ratio_label: '4:5 and 1.91:1', tolerance: 0.01, min_w: 500 } } },
      video: { label: 'Video', sizes: ['1080x1080', '1080x1350', '1920x1080'], video: true, media: { video: { types: MP4_MOV, max_mb: 4096, ratio_range: [0.5625, 1.91], ratio_label: '9:16 and 1.91:1', tolerance: 0.01, min_w: 250, seconds: [1, 3600] } } },
    },
    texts: { primary_text: { label: 'Primary text', rec: 125, required: true }, headline: { label: 'Headline', rec: 40, required: true }, description: { label: 'Description', rec: 30 } },
    cta: ['SIGN_UP', 'LEARN_MORE', 'GET_STARTED', 'DOWNLOAD'],
    preview: { desktop: 'official', mobile: 'official' },
    access: 'Meta ad account access and a system user with ads_management',
    steps: ['Create a campaign, paused.', 'Create an ad set with the countries, budget, dates and interests below.', 'Create the ad with the creative, texts and final URL.', 'Paste the ad id back into the Ad loader.'],
  },
};
const NETWORK_ORDER = ['linkedin', 'instagram', 'youtube', 'x', 'reddit', 'medium', 'google', 'meta'];

// The piece holds what every version shares; a version holds what changes by network.
const PIECE_FIELDS = ['name', 'persona', 'language', 'landing_url', 'utm_campaign', 'utm_content', 'countries', 'cities',
  'budget_daily_usd', 'start', 'end', 'notes'];
const VARIANT_FIELDS = ['format', 'headline', 'primary_text', 'description', 'cta', 'creative_url', 'creative_size', 'utm_source',
  'utm_medium', 'business_name', 'tags', 'keywords', 'interests', 'age_min', 'age_max', 'budget_daily_usd'];
// Fields of the piece that change what goes out; name and notes do not.
const PIECE_CONTENT = PIECE_FIELDS.filter((k) => !['name', 'notes'].includes(k));
// The single-network fields pieces had before versions existed (read once by variantsOf, then dropped on save).
const LEGACY_FIELDS = ['platform', 'format', 'headline', 'primary_text', 'description', 'cta', 'creative_url', 'utm_source', 'utm_medium',
  'keywords', 'interests', 'age_min', 'age_max', 'signoffs', 'signed_by'];

const str = (v) => (typeof v === 'string' ? v.slice(0, 5000) : v);
function pick(body, fields) {
  const out = {};
  for (const k of fields) if (body && body[k] !== undefined) out[k] = str(body[k]);
  return out;
}
const cleanPiece = (body) => pick(body, PIECE_FIELDS);
const cleanVariant = (body) => pick(body, VARIANT_FIELDS);

const list = (v) => (Array.isArray(v) ? v : String(v || '').split(/[,;\n]/)).map((x) => String(x).trim()).filter(Boolean);
const iso = /^\d{4}-\d{2}-\d{2}$/;
const norm = (v) => (v == null ? '' : String(v).trim());

// Pieces saved before versions existed carry one network in `platform` and its texts on the piece. They become one
// version here; their approvals stay valid for the content they were given on (legacy: true) until it changes.
const LEGACY_FORMATS = { 'single image': 'single_image', 'responsive search ad': 'responsive_search_ad', video: 'video', carousel: 'carousel' };
function variantsOf(piece) {
  if (piece && piece.variants && typeof piece.variants === 'object') return piece.variants;
  if (!piece || !NETWORKS[piece.platform]) return {};
  const v = pick(piece, VARIANT_FIELDS.filter((k) => k !== 'budget_daily_usd'));
  if (v.format) v.format = LEGACY_FORMATS[String(v.format).trim().toLowerCase()] || v.format;
  const hash = contentHash(piece, piece.platform, v);
  const signoffs = {};
  for (const s of SIGNOFFS) if (piece.signoffs && piece.signoffs[s]) signoffs[s] = { user: (piece.signed_by || {})[s] || '', at: null, hash, legacy: true };
  return { [piece.platform]: { ...v, signoffs, viewed: {} } };
}

// What leaves for the network, in a stable order: the hash an approval is tied to. Uploaded files enter by id, which
// is their own sha256, so replacing a file changes the hash; versions without files keep the hash they had.
function contentHash(piece, net, v) {
  const content = { net };
  for (const k of PIECE_CONTENT) content[k] = norm(piece[k]);
  for (const k of VARIANT_FIELDS) content[`v_${k}`] = norm(v[k]);
  if (Array.isArray(v.media) && v.media.length) content.v_media = v.media.map((m) => m.id).join(',');
  return crypto.createHash('sha256').update(JSON.stringify(content)).digest('hex').slice(0, 16);
}

// ---------- creative files: what each network format takes, read from the measured file
const MB = 1048576;
const TYPE_NAMES = { 'image/jpeg': 'JPG', 'image/png': 'PNG', 'image/gif': 'GIF', 'image/webp': 'WebP', 'video/mp4': 'MP4', 'video/quicktime': 'MOV' };
const CODEC_NAMES = { avc1: 'H.264', avc3: 'H.264', hvc1: 'H.265', hev1: 'H.265', vp09: 'VP9', av01: 'AV1', mp4v: 'MPEG-4' };
const or = (xs) => (xs.length > 1 ? `${xs.slice(0, -1).join(', ')} or ${xs.at(-1)}` : xs[0] || '');
const sizeText = (b) => (b >= MB ? `${Math.round((b / MB) * 10) / 10} MB` : `${Math.max(1, Math.round(b / 1024))} KB`);
function secText(s) {
  if (s >= 3600) return `${Math.round(s / 360) / 10} h`;
  if (s >= 60) { const m = Math.floor(s / 60), r = Math.round(s % 60); return r ? `${m} min ${r} s` : `${m} min`; }
  return `${Math.round(s * 10) / 10} s`;
}
const ratioValue = (r) => { const [w, h] = String(r).split(':').map(Number); return w / h; };
// The common name of a shape, for messages: 1.91:1, 1:1, 4:5, 9:16 or the reduced pixels.
function ratioName(w, h) {
  const known = ['1.91:1', '16:9', '3:2', '4:3', '1:1', '4:5', '2:3', '9:16', '1:1.91'];
  const hit = known.find((r) => Math.abs(ratioValue(r) - w / h) / ratioValue(r) <= 0.01);
  if (hit) return hit;
  const g = (a, b) => (b ? g(b, a % b) : a), d = g(w, h);
  return `${w / d}:${h / d}`;
}
const mediaRules = (net, format) => (((NETWORKS[net] || {}).formats || {})[format] || {}).media || null;
// The most bytes the format takes of any kind: the upload stops reading past it.
function mediaMaxBytes(net, format) {
  const R = mediaRules(net, format);
  return R ? Math.max(...['image', 'video'].filter((k) => R[k]).map((k) => R[k].max_mb * MB)) : 0;
}
// What is wrong with a file for this format (problems block, warnings do not). Works with partial facts too, so the
// browser can ask before sending a large file: a missing fact is not checked.
function mediaProblems(net, format, m) {
  const N = NETWORKS[net], F = ((N || {}).formats || {})[format], R = mediaRules(net, format);
  const problems = [], warnings = [];
  if (!F) return { problems: ['Choose the format of this version first; the file it takes depends on it.'], warnings };
  if (!R) return { problems: [`${N.label} ${F.label} takes no file.`], warnings };
  const kinds = ['image', 'video'].filter((k) => R[k]);
  const K = R[m.kind];
  if (!K) return { problems: [`${N.label} ${F.label} takes ${kinds.map((k) => `${k}s`).join(' and ')} only, not ${m.kind || 'this file'}s.`], warnings };
  if (m.mime && !K.types.includes(m.mime)) problems.push(`Use ${or(K.types.map((t) => TYPE_NAMES[t]))}; this file is ${TYPE_NAMES[m.mime] || m.mime}.`);
  const cap = (K.max_mb_by_type || {})[m.mime] || K.max_mb;
  if (m.bytes && m.bytes > cap * MB) problems.push(`Keep it at ${cap >= 1024 ? `${cap / 1024} GB` : `${cap} MB`} or less; this file weighs ${sizeText(m.bytes)}.`);
  if (m.bytes && K.min_kb && m.bytes < K.min_kb * 1024) problems.push(`It must weigh at least ${K.min_kb} KB; this file weighs ${sizeText(m.bytes)}.`);
  if (m.animated && K.animated === false) problems.push('Animated GIFs are not accepted here; use a still image, or a video format.');
  if (m.width && m.height) {
    const r = m.width / m.height, tol = K.tolerance || 0.03;
    const shape = `${m.width}×${m.height} (${ratioName(m.width, m.height)})`;
    if (K.ratio_range && (r < K.ratio_range[0] * (1 - tol) || r > K.ratio_range[1] * (1 + tol))) problems.push(`Use a shape between ${K.ratio_label}; this file is ${shape}.`);
    const hit = K.ratios && K.ratios.find((x) => Math.abs(r - ratioValue(x)) / ratioValue(x) <= tol);
    if (K.ratios && !hit) problems.push(`Use ${or(K.ratios)}; this file is ${shape}.`);
    const least = hit && (K.mins || {})[hit];
    if (least && (m.width < least[0] || m.height < least[1])) problems.push(`At ${hit} it must be at least ${least[0]}×${least[1]}; this file is ${m.width}×${m.height}.`);
    if (K.rec_ratios && !K.rec_ratios.some((x) => Math.abs(r - ratioValue(x)) / ratioValue(x) <= tol)) warnings.push(`${shape} is shown with bars; ${or(K.rec_ratios)} fill the space.`);
    if (K.min_w && m.width < K.min_w) problems.push(`It must be at least ${K.min_w} px wide; this file is ${m.width} px.`);
    if (K.min_h && m.height < K.min_h) problems.push(`It must be at least ${K.min_h} px tall; this file is ${m.height} px.`);
    if (K.max_w && (m.width > K.max_w || m.height > K.max_w)) problems.push(`Keep each side at ${K.max_w} px or less; this file is ${m.width}×${m.height}.`);
    if (K.rec_w && m.width < K.rec_w && !(K.min_w && m.width < K.min_w)) warnings.push(`${m.width} px wide may look soft; ${K.rec_w} px or more is recommended.`);
  }
  if (m.kind === 'video') {
    const s = Number(m.duration_s) || 0;
    if (s && K.seconds && s < K.seconds[0]) problems.push(`It must last at least ${secText(K.seconds[0])}; this video lasts ${secText(s)}.`);
    if (s && K.seconds && s > K.seconds[1]) problems.push(`It must last ${secText(K.seconds[1])} or less; this video lasts ${secText(s)}.`);
    if (s && K.rec_seconds && (s < K.rec_seconds[0] || s > K.rec_seconds[1]) && !problems.length) warnings.push(`${secText(s)} long; ${N.label} recommends ${secText(K.rec_seconds[0])} to ${secText(K.rec_seconds[1])}.`);
    if (m.codec && K.codecs && !K.codecs.includes(m.codec)) problems.push(`Use ${or(K.codecs.map((c) => CODEC_NAMES[c] || c))} video; this one is ${CODEC_NAMES[m.codec] || m.codec}.`);
    if (m.fps && K.max_fps && m.fps > K.max_fps + 0.5) problems.push(`Keep it at ${K.max_fps} frames per second or less; this video has ${m.fps}.`);
  }
  return { problems, warnings };
}
// The rules of a format in a few lines, for the upload box and the manual package.
function mediaRequirements(net, format) {
  const R = mediaRules(net, format), F = ((NETWORKS[net] || {}).formats || {})[format] || {};
  if (!R) return [...(F.notes || [])];
  const line = (kind, K) => {
    const parts = [or(K.types.map((t) => TYPE_NAMES[t])), `up to ${K.max_mb >= 1024 ? `${K.max_mb / 1024} GB` : `${K.max_mb} MB`}`];
    if (K.ratios) parts.push(or(K.ratios)); else if (K.ratio_label) parts.push(`shape between ${K.ratio_label}`); else if (K.rec_ratios) parts.push(`any shape, best ${or(K.rec_ratios)}`);
    if (K.max_mb_by_type) for (const [t, n] of Object.entries(K.max_mb_by_type)) parts.push(`${TYPE_NAMES[t]} up to ${n} MB`);
    if (K.min_w) parts.push(`at least ${K.min_w} px wide`);
    if (K.seconds) parts.push(`${secText(K.seconds[0])} to ${secText(K.seconds[1])}${K.rec_seconds ? ` (${secText(K.rec_seconds[0])} to ${secText(K.rec_seconds[1])} recommended)` : ''}`);
    if (K.codecs) parts.push(or(K.codecs.map((c) => CODEC_NAMES[c] || c)));
    if (K.max_fps) parts.push(`up to ${K.max_fps} fps`);
    if (K.animated === false) parts.push('no animated GIF');
    return `${kind === 'image' ? 'Image' : 'Video'}: ${parts.join(', ')}.`;
  };
  const out = ['image', 'video'].filter((k) => R[k]).map((k) => line(k, R[k]));
  if (F.sizes && F.sizes.length) out.push(`Recommended: ${F.sizes.map((s) => s.replace('x', '×')).join(', ')}.`);
  if (R.cards) out.push(`${R.cards[0]} to ${R.cards[1]} cards${R.same_ratio ? ', all of the same shape' : ''}.`);
  if (F.safe) out.push(`Keep text and logos out of the top ${Math.round(F.safe.top * 100)}%, the bottom ${Math.round(F.safe.bottom * 100)}% and ${Math.round(F.safe.side * 100)}% of each side.`);
  if (R.optional) out.push('Optional.');
  return [...out, ...(F.notes || [])];
}
const mediaFacts = (m) => [m.width && m.height ? `${m.width}×${m.height}` : '', m.width && m.height ? ratioName(m.width, m.height) : '', TYPE_NAMES[m.mime] || '', m.bytes ? sizeText(m.bytes) : '', m.duration_s ? secText(m.duration_s) : ''].filter(Boolean).join(' · ');
// Checklist items for the files of a version.
function mediaChecks(net, v) {
  const N = NETWORKS[net], F = N.formats[v.format], R = F && F.media;
  if (!R) return [];
  const files = Array.isArray(v.media) ? v.media : [];
  const out = [];
  const item = (ok, text, fix, kind = 'content') => out.push({ ok: !!ok, item: text, fix: ok ? '' : fix, kind });
  if (R.cards) item(files.length >= R.cards[0] && files.length <= R.cards[1], `${R.cards[0]} to ${R.cards[1]} cards uploaded`, files.length < R.cards[0] ? `Upload ${R.cards[0] - files.length} more card${R.cards[0] - files.length > 1 ? 's' : ''}.` : `Remove ${files.length - R.cards[1]} card(s); ${F.label} takes up to ${R.cards[1]}.`);
  else if (!R.optional) item(files.length === 1, 'Creative file uploaded', files.length > 1 ? `${F.label} takes one file; remove ${files.length - 1}.` : norm(v.creative_url) ? 'Upload the file here; a link cannot be checked for weight, shape or length.' : 'Upload the image or video of this version.');
  files.forEach((m, i) => {
    const r = mediaProblems(net, v.format, m);
    const name = `${R.cards ? `Card ${i + 1}` : 'Creative'} (${mediaFacts(m)})`;
    item(!r.problems.length, `${name} fits ${N.label} ${F.label}`, r.problems.join(' '));
    for (const w of r.warnings) item(false, `${name}: ${w}`, w, 'warn');
  });
  if (R.cards && R.same_ratio && files.length > 1) {
    const shapes = new Set(files.map((m) => ratioName(m.width, m.height)));
    item(shapes.size === 1, 'Every card has the same shape', `${N.label} crops the cards to one shape; these are ${[...shapes].join(', ')}.`);
  }
  return out;
}

function utmOf(net, v) {
  const N = NETWORKS[net] || {};
  return { source: norm(v.utm_source) || (N.utm || [])[0] || '', medium: norm(v.utm_medium) || (N.utm || [])[1] || '' };
}
// Landing URL with the version's UTM. finalUrl(piece) still works for an object that carries every utm field.
function finalUrl(piece, v, net) {
  const src = v ? { ...piece, ...(net ? { utm_source: utmOf(net, v).source, utm_medium: utmOf(net, v).medium } : { utm_source: v.utm_source, utm_medium: v.utm_medium }) } : piece;
  try {
    const u = new URL(src.landing_url);
    for (const k of ['utm_source', 'utm_medium', 'utm_campaign', 'utm_content']) if (src[k]) u.searchParams.set(k, src[k]);
    return u.toString();
  } catch (e) { return ''; }
}
const budgetOf = (piece, v) => Number(v && v.budget_daily_usd !== undefined && v.budget_daily_usd !== '' ? v.budget_daily_usd : piece.budget_daily_usd);
const isImageUrl = (u) => /^https:\/\/\S+\.(png|jpe?g|gif|webp)(\?\S*)?$/i.test(String(u || ''));
const isYoutubeUrl = (u) => /^https:\/\/(www\.)?(youtube\.com\/(watch\?v=|shorts\/)|youtu\.be\/)[\w-]{6,}/i.test(String(u || ''));

// Approvals that still count: given on the current content, by different people, none by whoever loaded the piece.
function validSignoffs(v, hash, createdBy) {
  const out = {};
  const seen = new Set();
  for (const s of SIGNOFFS) {
    const so = (v.signoffs || {})[s];
    if (!so || so.hash !== hash || !so.user || so.user === createdBy || seen.has(so.user)) continue;
    seen.add(so.user); out[s] = so;
  }
  return out;
}

// Checklist of one version: every item says what passed or what to fix. warn items never block.
function validateVariant(piece, net, v, opts = {}) {
  const N = NETWORKS[net];
  const checks = [];
  const add = (ok, item, fix, kind = 'content') => checks.push({ ok: !!ok, item, fix: ok ? '' : fix, kind });
  const warn = (ok, item, fix) => checks.push({ ok: !!ok, item, fix: ok ? '' : fix, kind: 'warn' });
  if (!N) { add(false, 'Network is known', `Unknown network ${net}.`); return summarize(checks); }
  const cap = Number(opts.cap || process.env.AD_BUDGET_CAP_USD || 50);
  const ad = N.kind === 'ad';
  const F = N.formats[v.format];

  add(PERSONAS[piece.persona], 'Persona is one of the 13 (p01 to p13)', 'Set the persona code on the piece, for example p01.');
  add(piece.name, 'Piece has a name', 'Give the piece a name.');
  add(LANGS[piece.language], 'Language set (Spanish or English)', 'Choose the language of the copy; Spanish versions go first.');
  add(F, `Format is one ${N.label} accepts`, `Choose one of: ${Object.values(N.formats).map((f) => f.label).join(', ')}.`);
  for (const [k, t] of Object.entries(N.texts)) {
    const len = norm(v[k]).length;
    if (t.required) add(len > 0, `${t.label} present`, `Add the ${t.label.toLowerCase()}.`);
    if (len && t.max) add(len <= t.max, `${t.label} fits ${t.max} characters`, `${t.label} has ${len} characters; ${N.label} refuses more than ${t.max}.`);
    if (len && t.rec && (!t.max || len <= t.max)) warn(len <= t.rec, `${t.label} shows in full (${t.rec} characters)`, `${t.label} has ${len} characters; above ${t.rec} ${N.label} cuts it with "see more".`);
  }
  if (net === 'medium') add(list(v.tags).length <= 3 && list(v.tags).every((t) => t.length <= 25), 'Up to 3 tags of 25 characters', 'Medium uses only the first 3 tags, each up to 25 characters.');
  if (N.cta.length) add(N.cta.includes(v.cta), 'Call to action is valid for the network', `Use one of: ${N.cta.join(', ')}.`);
  if (F && F.youtube) {
    add(isYoutubeUrl(v.creative_url), 'Video is on YouTube', 'Demand Gen needs the video on YouTube (unlisted is fine); paste its YouTube link.');
    add(F.shapes.includes(norm(v.creative_size)), `Video shape is one ${N.label} accepts for ${F.label}`, `Choose the shape of the video: ${F.shapes.join(', ')}.`);
  } else if (F) checks.push(...mediaChecks(net, v));
  if (net === 'google') add(list(v.keywords).length >= 3, 'At least 3 keywords', 'Add 3 or more keywords from the Research keyword list.');
  let urlOk = false;
  try { const u = new URL(piece.landing_url); urlOk = u.protocol === 'https:' && /(^|\.)think4ever\.com$/.test(u.hostname); } catch (e) { /* invalid */ }
  add(urlOk, 'Landing page is https on think4ever.com', 'Use the https landing on go.think4ever.com or think4ever.com.');
  const utm = utmOf(net, v);
  add(utm.source && utm.medium && piece.utm_campaign, 'utm_source, utm_medium and utm_campaign present', 'Fill utm_campaign on the piece; source and medium come from the network unless you change them.');
  add(piece.utm_content === piece.persona, 'utm_content carries the persona code', `Set utm_content to ${piece.persona || 'the persona code'} so the dashboard measures by persona.`);
  if (ad) {
    add(list(piece.countries).length > 0, 'Target country set', 'Set at least one country (CO for Colombia).');
    const b = budgetOf(piece, v);
    add(b > 0 && b <= cap, `Daily budget between 0 and the cap (USD ${cap})`, `Set a daily budget above 0 and at most USD ${cap}; leadership raises the cap.`);
  }
  add(iso.test(piece.start || '') && (!piece.end || (iso.test(piece.end) && piece.end >= piece.start)), 'Start and end dates valid', 'Use YYYY-MM-DD; the end cannot be before the start.');
  const hash = contentHash(piece, net, v);
  const valid = validSignoffs(v, hash, piece.created_by);
  const missing = SIGNOFFS.filter((s) => !valid[s]);
  add(!missing.length, 'Three approvals on this version (Community Manager, Advertising, Leadership)', `Missing approval: ${missing.map((s) => SIGNOFF_NAMES[s]).join(', ')}.`, 'approval');
  return summarize(checks);
}
function summarize(checks) {
  const blocking = checks.filter((c) => c.kind !== 'warn');
  const content = blocking.filter((c) => c.kind === 'content');
  return {
    ok: blocking.every((c) => c.ok), content_ok: content.every((c) => c.ok),
    passed: blocking.filter((c) => c.ok).length, total: blocking.length,
    warnings: checks.filter((c) => c.kind === 'warn' && !c.ok).length, checks,
  };
}
// draft = the checklist has something to fix; ready = waiting for approvals; approved = three valid approvals.
const variantStatus = (check) => (check.ok ? 'approved' : check.content_ok ? 'ready' : 'draft');

// Edits to one version. Anything that changes what goes out clears its approvals, so they always refer to the final
// version; the previews seen also stop counting because they were seen on another hash.
function applyVariantEdit(piece, net, body, user, now) {
  if (!NETWORKS[net]) return { error: `Unknown network ${net}`, status: 400 };
  const variants = { ...variantsOf(piece) };
  const prev = variants[net];
  const fields = cleanVariant(body);
  const base = prev || { signoffs: {}, viewed: {}, utm_source: NETWORKS[net].utm[0], utm_medium: NETWORKS[net].utm[1] };
  const next = { ...base, ...fields };
  const log = [...(piece.log || [])];
  const changed = VARIANT_FIELDS.filter((k) => k in fields && norm(fields[k]) !== norm(base[k]));
  if (!prev) log.push({ at: now, user, net, action: `added the ${NETWORKS[net].label} version` });
  else if (changed.length) {
    const had = Object.keys(next.signoffs || {}).length > 0;
    if (had) next.signoffs = {};
    log.push({ at: now, user, net, action: `edited ${changed.join(', ')}${had ? '; approvals cleared' : ''}` });
  }
  variants[net] = next;
  return { piece: { ...stripLegacy(piece), variants, log: log.slice(-200) }, cleared: !!prev && changed.length > 0 };
}
// A measured file joins the version: it replaces the one file of a single format, or adds a card to a carousel. A new
// file is new content, so the version's approvals are cleared. `removed` lists file ids the version no longer uses.
function addMedia(piece, net, m, user, now) {
  const variants = { ...variantsOf(piece) };
  const v = variants[net];
  if (!v) return { error: 'not found', status: 404 };
  const N = NETWORKS[net], F = N.formats[v.format], R = F && F.media;
  if (!R) return { error: F ? `${N.label} ${F.label} takes no file.` : 'Choose the format of this version first; the file it takes depends on it.', status: 409 };
  const { problems } = mediaProblems(net, v.format, m);
  if (problems.length) return { error: `The file does not fit ${N.label} ${F.label}.`, problems, status: 422 };
  const prev = Array.isArray(v.media) ? v.media : [];
  let files, removed = [];
  if (R.cards) {
    if (prev.some((x) => x.id === m.id)) return { error: 'This file is already a card of this version.', status: 409 };
    if (prev.length >= R.cards[1]) return { error: `${F.label} takes up to ${R.cards[1]} cards.`, status: 409 };
    files = [...prev, m];
  } else {
    files = [m];
    removed = prev.map((x) => x.id).filter((id) => id !== m.id);
  }
  const had = Object.keys(v.signoffs || {}).length > 0;
  variants[net] = { ...v, media: files, signoffs: {} };
  const log = [...(piece.log || []), { at: now, user, net, action: `uploaded ${m.name} (${mediaFacts(m)})${had ? '; approvals cleared' : ''}` }];
  return { piece: { ...stripLegacy(piece), variants, log: log.slice(-200) }, removed, cleared: had };
}
function removeMedia(piece, net, id, user, now) {
  const variants = { ...variantsOf(piece) };
  const v = variants[net];
  const m = v && (v.media || []).find((x) => x.id === id);
  if (!m) return { error: 'not found', status: 404 };
  const had = Object.keys(v.signoffs || {}).length > 0;
  variants[net] = { ...v, media: v.media.filter((x) => x.id !== id), signoffs: {} };
  const log = [...(piece.log || []), { at: now, user, net, action: `removed the file ${m.name}${had ? '; approvals cleared' : ''}` }];
  return { piece: { ...stripLegacy(piece), variants, log: log.slice(-200) }, removed: [id], cleared: had };
}
// Every file id any piece still needs on disk (originals not yet deleted, and every preview image), so a file is
// deleted only when nothing points to it.
const mediaInUse = (pieces) => new Set(pieces.flatMap((p) => Object.values(variantsOf(p)).flatMap((v) => (v.media || []).flatMap((m) => [m.pruned ? '' : m.id, m.thumb || '']).filter(Boolean))));
// The small preview image the browser makes at upload. It stays after the original is deleted, so the history still
// shows what was approved. It is not content: it does not change the hash or the approvals.
function setThumb(piece, net, mid, thumb) {
  const variants = { ...variantsOf(piece) };
  const v = variants[net];
  const m = v && (v.media || []).find((x) => x.id === mid);
  if (!m) return { error: 'not found', status: 404 };
  variants[net] = { ...v, media: v.media.map((x) => (x.id === mid ? { ...x, thumb } : x)) };
  return { piece: { ...stripLegacy(piece), variants }, removed: m.thumb && m.thumb !== thumb ? [m.thumb] : [] };
}

// ---------- loaded in the network, and how long the original files stay
// Files live while a version is being worked on. Once it is loaded in the network (which keeps the creative), or its
// piece is archived, the originals are deleted after MEDIA_KEEP_DAYS (30 by default): time to load it again if the
// network rejects it in review. The preview image and the measured facts stay.
const keepDays = () => Math.max(1, Number(process.env.MEDIA_KEEP_DAYS || 30));
const plusDays = (iso, days) => new Date(Date.parse(iso) + days * 864e5).toISOString();
function markLoaded(piece, net, { user, ad_id }, now) {
  const variants = { ...variantsOf(piece) };
  const v = variants[net];
  if (!v) return { error: 'not found', status: 404 };
  if (piece.example) return { error: 'Example pieces are never loaded.', status: 409 };
  const id = norm(ad_id).slice(0, 120);
  if (!id) return { error: `Paste the id ${NETWORKS[net].label} gave to the ad.`, status: 400 };
  if (!validateVariant(piece, net, v).ok) return { error: 'Only an approved version is marked as loaded. It needs a full checklist and three approvals.', status: 409 };
  variants[net] = { ...v, loaded: { ad_id: id, at: now, by: user, hash: contentHash(piece, net, v) } };
  const log = [...(piece.log || []), { at: now, user, net, action: `marked ${NETWORKS[net].label} as loaded (ad ${id}); its original files are deleted on ${plusDays(now, keepDays()).slice(0, 10)}` }];
  return { piece: { ...stripLegacy(piece), variants, log: log.slice(-200) } };
}
function unmarkLoaded(piece, net, user, now) {
  const variants = { ...variantsOf(piece) };
  const v = variants[net];
  if (!v || !v.loaded) return { error: 'This version is not marked as loaded.', status: 400 };
  const { loaded, ...rest } = v;
  variants[net] = rest;
  const log = [...(piece.log || []), { at: now, user, net, action: `undid loaded on ${NETWORKS[net].label} (ad ${loaded.ad_id})` }];
  return { piece: { ...stripLegacy(piece), variants, log: log.slice(-200) } };
}
// When a version's originals are due: the earlier of loaded + keep days and archived + keep days, or null.
function pruneOn(piece, v, days = keepDays()) {
  const from = [v.loaded && v.loaded.at, piece.status === 'archived' && piece.archived_at].filter(Boolean).sort()[0];
  return from ? plusDays(from, days) : null;
}
// File ids whose originals can be deleted now: every version that uses the file is due. A file shared with a version
// still in progress stays.
function mediaToPrune(pieces, now, days = keepDays()) {
  const refs = new Map();
  for (const p of pieces) {
    for (const v of Object.values(variantsOf(p))) {
      const on = pruneOn(p, v, days);
      const due = !!on && on <= now;
      for (const m of v.media || []) {
        if (!refs.has(m.id)) refs.set(m.id, []);
        refs.get(m.id).push({ due, pruned: !!m.pruned });
      }
    }
  }
  return [...refs].filter(([, rs]) => rs.every((r) => r.due || r.pruned) && rs.some((r) => !r.pruned)).map(([id]) => id);
}
// Marks the deleted originals on a piece; returns null when the piece has none of them.
function markPruned(piece, ids, now) {
  let changed = false;
  const variants = {};
  for (const [net, v] of Object.entries(variantsOf(piece))) {
    variants[net] = {
      ...v,
      media: (v.media || []).map((m) => {
        if (!ids.includes(m.id) || m.pruned) return m;
        changed = true;
        return { ...m, pruned: now };
      }),
    };
  }
  return changed ? { ...stripLegacy(piece), variants } : null;
}

function removeVariant(piece, net, user, now) {
  const variants = { ...variantsOf(piece) };
  if (!variants[net]) return { error: 'not found', status: 404 };
  delete variants[net];
  return { piece: { ...stripLegacy(piece), variants, log: [...(piece.log || []), { at: now, user, net, action: `removed the ${NETWORKS[net].label} version` }].slice(-200) } };
}
// Edits to the shared fields. A change to what goes out changes every version's hash, so their approvals are cleared.
function applyPieceEdit(piece, body, user, now) {
  const fields = cleanPiece(body);
  const variants = { ...variantsOf(piece) };
  const next = { ...stripLegacy(piece), ...fields, variants };
  const log = [...(piece.log || [])];
  const changed = PIECE_FIELDS.filter((k) => k in fields && norm(fields[k]) !== norm(piece[k]));
  const content = changed.filter((k) => PIECE_CONTENT.includes(k));
  const cleared = [];
  if (content.length) for (const [net, v] of Object.entries(variants)) if (Object.keys(v.signoffs || {}).length) { variants[net] = { ...v, signoffs: {} }; cleared.push(net); }
  if (changed.length) log.push({ at: now, user, action: `edited ${changed.join(', ')}${cleared.length ? '; approvals cleared' : ''}` });
  next.log = log.slice(-200);
  return { piece: next, cleared };
}
function stripLegacy(piece) {
  if (!piece.variants && piece.platform) {
    const out = { ...piece };
    for (const k of LEGACY_FIELDS) delete out[k];
    return out;
  }
  return piece;
}

// Opening a preview at full size records who saw it on which content. Approving needs both devices on the current hash.
function recordView(piece, net, user, device, now) {
  const variants = { ...variantsOf(piece) };
  const v = variants[net];
  if (!v) return { error: 'not found', status: 404 };
  if (!DEVICES.includes(device)) return { error: 'device must be desktop or mobile', status: 400 };
  const hash = contentHash(piece, net, v);
  const viewed = { ...(v.viewed || {}) };
  viewed[user] = { ...(viewed[user] || {}), [device]: hash, [`${device}_at`]: now };
  variants[net] = { ...v, viewed };
  return { piece: { ...stripLegacy(piece), variants } };
}
const sawBoth = (v, user, hash) => DEVICES.every((d) => ((v.viewed || {})[user] || {})[d] === hash);

// approve | withdraw | changes (ask for changes with a comment: clears the version's approvals).
function applyApproval(piece, net, { user, role, action, comment }, now) {
  const variants = { ...variantsOf(piece) };
  const v = variants[net];
  if (!v) return { error: 'not found', status: 404 };
  if (piece.example) return { error: 'Example pieces are never approved.', status: 409 };
  const hash = contentHash(piece, net, v);
  const signoffs = { ...(v.signoffs || {}) };
  const log = [...(piece.log || [])];
  const label = NETWORKS[net].label;
  if (action === 'changes') {
    if (!norm(comment)) return { error: 'Say what to change.', status: 400 };
    variants[net] = { ...v, signoffs: {} };
    log.push({ at: now, user, net, action: `asked for changes on ${label}: ${norm(comment).slice(0, 300)}` });
  } else if (action === 'withdraw') {
    if (!SIGNOFFS.includes(role) || !signoffs[role]) return { error: 'There is no approval to withdraw.', status: 400 };
    delete signoffs[role];
    variants[net] = { ...v, signoffs };
    log.push({ at: now, user, net, action: `withdrew the ${SIGNOFF_NAMES[role]} approval on ${label}` });
  } else if (action === 'approve') {
    if (!SIGNOFFS.includes(role)) return { error: 'Unknown approval role.', status: 400 };
    if (user === piece.created_by) return { error: 'Whoever loads a piece does not approve it. Ask another person.', status: 403 };
    const valid = validSignoffs(v, hash, piece.created_by);
    if (Object.entries(valid).some(([s, so]) => s !== role && so.user === user)) return { error: 'You already gave one approval on this version; each approval comes from a different person.', status: 403 };
    if (!validateVariant(piece, net, v).content_ok) return { error: 'The checklist has items to fix before approving.', status: 409 };
    if (!sawBoth(v, user, hash)) return { error: 'Open the desktop and the mobile preview of this version before approving.', status: 409 };
    signoffs[role] = { user, at: now, hash };
    variants[net] = { ...v, signoffs };
    log.push({ at: now, user, net, action: `approved ${label} as ${SIGNOFF_NAMES[role]}` });
  } else return { error: 'action must be approve, withdraw or changes', status: 400 };
  return { piece: { ...stripLegacy(piece), variants, log: log.slice(-200) } };
}

const micros = (usd) => Math.round(Number(usd || 0) * 1e6);
const cents = (usd) => Math.round(Number(usd || 0) * 100);
const ymd = (d) => (d || '').replace(/-/g, '');

// Payloads in the shape each API expects, for the networks whose connector is drafted. IDs in angle brackets are filled
// in when the accounts exist. null = no payload yet: the version goes out with the manual package.
function payloadFor(piece, net, v) {
  const url = finalUrl(piece, v, net);
  const camp = `${piece.utm_campaign || 'campaign'} | ${piece.persona || 'pXX'}`;
  const budget = budgetOf(piece, v);
  if (net === 'google') {
    const cust = process.env.GOOGLE_ADS_CUSTOMER_ID || '<customer_id>';
    return {
      api: 'Google Ads API v26, googleAds:mutate',
      endpoint: `POST https://googleads.googleapis.com/v26/customers/${cust}/googleAds:mutate`,
      body: {
        mutateOperations: [
          { campaignBudgetOperation: { create: { resourceName: `customers/${cust}/campaignBudgets/-1`, name: `${camp} budget`, amountMicros: micros(budget), deliveryMethod: 'STANDARD' } } },
          { campaignOperation: { create: { resourceName: `customers/${cust}/campaigns/-2`, name: camp, status: 'PAUSED', advertisingChannelType: 'SEARCH', campaignBudget: `customers/${cust}/campaignBudgets/-1`, manualCpc: {}, startDate: ymd(piece.start), endDate: ymd(piece.end) || undefined, networkSettings: { targetGoogleSearch: true, targetSearchNetwork: false, targetContentNetwork: false } } } },
          { adGroupOperation: { create: { resourceName: `customers/${cust}/adGroups/-3`, campaign: `customers/${cust}/campaigns/-2`, name: `${piece.name} | ${piece.persona}`, status: 'PAUSED', type: 'SEARCH_STANDARD' } } },
          { adGroupAdOperation: { create: { adGroup: `customers/${cust}/adGroups/-3`, status: 'PAUSED', ad: { finalUrls: [url], responsiveSearchAd: { headlines: [{ text: v.headline }], descriptions: [{ text: v.description }] } } } } },
          ...list(v.keywords).map((k) => ({ adGroupCriterionOperation: { create: { adGroup: `customers/${cust}/adGroups/-3`, status: 'ENABLED', keyword: { text: k, matchType: 'PHRASE' } } } })),
          ...list(piece.countries).map((c) => ({ campaignCriterionOperation: { create: { campaign: `customers/${cust}/campaigns/-2`, location: { geoTargetConstant: `geoTargetConstants/<${c}>` } } } })),
        ],
      },
      note: 'A responsive search ad needs 3 to 15 headlines and 2 to 4 descriptions to serve; add variants before going live.',
    };
  }
  if (net === 'meta' || net === 'instagram') {
    const act = process.env.META_AD_ACCOUNT_ID || '<ad_account_id>';
    const F = NETWORKS[net].formats[v.format] || {};
    const ig = net === 'instagram';
    const targeting = { geo_locations: { countries: list(piece.countries) }, age_min: Number(v.age_min || 18), age_max: Number(v.age_max || 65), flexible_spec: list(v.interests).length ? [{ interests: list(v.interests).map((i) => ({ id: '<interest_id>', name: i })) }] : undefined };
    if (ig) Object.assign(targeting, { publisher_platforms: ['instagram'], instagram_positions: [F.placement || 'stream'] });
    const files = Array.isArray(v.media) ? v.media : [];
    const cta = { type: v.cta || 'LEARN_MORE', value: { link: url } };
    const image = (f) => ({ image_hash: `<hash from POST act_${act}/adimages with ${f.name}>` });
    const story = files.length > 1
      ? { link_data: { link: url, message: v.primary_text, call_to_action: cta, child_attachments: files.map((f) => ({ link: url, name: v.headline, ...(f.kind === 'video' ? { video_id: `<id from POST act_${act}/advideos with ${f.name}>` } : image(f)) })) } }
      : files[0] && files[0].kind === 'video'
        ? { video_data: { video_id: `<id from POST act_${act}/advideos with ${files[0].name}>`, message: v.primary_text, title: v.headline, call_to_action: cta } }
        : { link_data: { link: url, message: v.primary_text, name: v.headline, description: v.description || undefined, call_to_action: cta, ...(files[0] ? image(files[0]) : { picture: v.creative_url }) } };
    return {
      api: 'Meta Marketing API v27.0',
      steps: [
        { endpoint: `POST https://graph.facebook.com/v27.0/act_${act}/campaigns`, body: { name: camp, objective: 'OUTCOME_LEADS', status: 'PAUSED', special_ad_categories: [] } },
        { endpoint: `POST https://graph.facebook.com/v27.0/act_${act}/adsets`, body: { name: `${piece.name} | ${piece.persona}`, campaign_id: '<from step 1>', daily_budget: cents(budget), billing_event: 'IMPRESSIONS', optimization_goal: 'LINK_CLICKS', status: 'PAUSED', start_time: `${piece.start}T00:00:00-0500`, end_time: piece.end ? `${piece.end}T23:59:00-0500` : undefined, targeting } },
        { endpoint: `POST https://graph.facebook.com/v27.0/act_${act}/adcreatives`, body: { name: piece.name, object_story_spec: { page_id: process.env.META_PAGE_ID || '<page_id>', ...(ig ? { instagram_user_id: process.env.META_IG_USER_ID || '<instagram_user_id>' } : {}), ...story } } },
        { endpoint: `POST https://graph.facebook.com/v27.0/act_${act}/ads`, body: { name: piece.name, adset_id: '<from step 2>', creative: { creative_id: '<from step 3>' }, status: 'PAUSED' } },
      ],
      note: `${ig ? 'Instagram ads need the Page id too, though the Page is not shown. ' : ''}Interest names are matched to Meta interest IDs with the targeting search endpoint before sending.`,
    };
  }
  if (net === 'linkedin') {
    const acct = process.env.LINKEDIN_AD_ACCOUNT_ID || '<ad_account_id>';
    const files = Array.isArray(v.media) ? v.media : [];
    const urn = (f) => `<urn:li:${f.kind === 'video' ? 'video' : 'image'} from the ${f.kind === 'video' ? 'Videos' : 'Images'} API upload of ${f.name}>`;
    const content = files.length > 1 ? { carousel: { cards: files.map((f) => ({ media: { id: urn(f), title: v.headline }, landingPage: url })) } }
      : files[0] ? { media: { id: urn(files[0]), title: v.headline } } : { article: { source: url, title: v.headline, thumbnail: v.creative_url } };
    return {
      api: 'LinkedIn Marketing API (rest, Linkedin-Version 202611)',
      steps: [
        { endpoint: `POST https://api.linkedin.com/rest/adAccounts/${acct}/adCampaignGroups`, body: { account: `urn:li:sponsoredAccount:${acct}`, name: piece.utm_campaign || 'campaign group', status: 'PAUSED', runSchedule: { start: Date.parse(piece.start) || null } } },
        { endpoint: `POST https://api.linkedin.com/rest/adAccounts/${acct}/adCampaigns`, body: { account: `urn:li:sponsoredAccount:${acct}`, campaignGroup: '<from step 1>', name: camp, type: 'SPONSORED_UPDATES', costType: 'CPM', dailyBudget: { amount: String(Number(budget || 0).toFixed(2)), currencyCode: 'USD' }, locale: { country: 'US', language: 'en' }, status: 'PAUSED', runSchedule: { start: Date.parse(piece.start) || null, end: piece.end ? Date.parse(piece.end) : undefined }, targetingCriteria: { include: { and: [{ or: { 'urn:li:adTargetingFacet:locations': list(piece.countries).map((c) => `urn:li:geo:<${c}>`) } }, { or: { 'urn:li:adTargetingFacet:titles': [`<job titles for ${PERSONAS[piece.persona] || 'persona'}>`] } }] } } } },
        { endpoint: 'POST https://api.linkedin.com/rest/posts', body: { author: `urn:li:organization:${process.env.LINKEDIN_ORG_ID || '129864039'}`, commentary: v.primary_text, visibility: 'PUBLIC', distribution: { feedDistribution: 'NONE' }, content, ...(files.length ? { contentLandingPage: url, contentCallToActionLabel: v.cta || undefined } : {}), lifecycleState: 'PUBLISHED', isReshareDisabledByAuthor: false } },
        { endpoint: `POST https://api.linkedin.com/rest/adAccounts/${acct}/creatives`, body: { campaign: '<from step 2>', content: { reference: '<post urn from step 3>' }, intendedStatus: 'DRAFT' } },
      ],
      note: 'The creative is made in DRAFT so the official preview works without starting the review; it moves to ACTIVE after the three approvals. Targeting by job title uses the ISCO occupations of the persona.',
    };
  }
  return null;
}

// Everything needed to load a version by hand while its API access is pending, or when the network has no ad API.
function manualPackage(piece, net, v) {
  const N = NETWORKS[net];
  const F = N.formats[v.format] || {};
  const fields = { network: N.label, format: F.label || v.format || '' };
  for (const [k, t] of Object.entries(N.texts)) fields[t.label] = norm(v[k]);
  if (N.cta.length) fields['Call to action'] = norm(v.cta);
  const files = Array.isArray(v.media) ? v.media : [];
  if (F.youtube) { fields['YouTube video'] = norm(v.creative_url); fields['Video shape'] = norm(v.creative_size); }
  else if (F.media) fields.Creative = files.map((m, i) => `${files.length > 1 ? `Card ${i + 1}: ` : ''}${m.name} (${mediaFacts(m)})`).join(' | ') || 'not uploaded yet';
  if (net === 'medium') { fields.Tags = list(v.tags).slice(0, 3).join(', '); fields['Canonical URL'] = norm(piece.landing_url); }
  if (net === 'google') fields.Keywords = list(v.keywords).join(', ');
  fields['Final URL'] = finalUrl(piece, v, net);
  if (N.kind === 'ad') Object.assign(fields, { Countries: list(piece.countries).join(', '), Cities: list(piece.cities).join(', '), 'Daily budget (USD)': budgetOf(piece, v), Start: piece.start || '', End: piece.end || '', Status: 'Create it paused' });
  return { piece: piece.name, persona: piece.persona, network: net, label: N.label, kind: N.kind, hash: contentHash(piece, net, v), access_needed: N.access, steps: N.steps, fields,
    creative_rules: mediaRequirements(net, v.format), files: files.map((m) => (m.pruned ? { id: m.id, name: m.name, facts: mediaFacts(m), deleted: m.pruned } : { id: m.id, name: m.name, facts: mediaFacts(m), download: `ad-media/${m.id}?download=1` })), payload: payloadFor(piece, net, v) };
}

const LIVE_VARS = {
  google: ['GOOGLE_ADS_CUSTOMER_ID', 'GOOGLE_ADS_REFRESH_TOKEN'], meta: ['META_TOKEN', 'META_AD_ACCOUNT_ID', 'META_PAGE_ID'],
  instagram: ['META_TOKEN', 'META_AD_ACCOUNT_ID', 'META_PAGE_ID', 'META_IG_USER_ID'], linkedin: ['LINKEDIN_TOKEN', 'LINKEDIN_AD_ACCOUNT_ID'],
  youtube: ['GOOGLE_ADS_CUSTOMER_ID', 'GOOGLE_ADS_REFRESH_TOKEN', 'YOUTUBE_CHANNEL_ID'],
  x: ['X_ADS_ACCOUNT_ID', 'X_ADS_CONSUMER_KEY', 'X_ADS_CONSUMER_SECRET', 'X_ADS_ACCESS_TOKEN', 'X_ADS_ACCESS_SECRET'],
  reddit: ['REDDIT_ADS_ACCOUNT_ID', 'REDDIT_ADS_CLIENT_ID', 'REDDIT_ADS_CLIENT_SECRET', 'REDDIT_ADS_REFRESH_TOKEN'], medium: ['MEDIUM_TOKEN'],
};
function liveReady(net) {
  if (NETWORKS[net] && net === 'medium' && !process.env.MEDIUM_TOKEN) return { ready: false, why: 'Medium sells no ads and gives no new API tokens: publish it by hand with the package.' };
  if (process.env.AD_LOADER_LIVE !== '1') return { ready: false, why: 'Test mode: payloads are built but not sent (AD_LOADER_LIVE is not 1).' };
  const missing = (LIVE_VARS[net] || []).filter((k) => !process.env[k]);
  return missing.length ? { ready: false, why: `Missing service variables: ${missing.join(', ')}.` } : { ready: true, why: '' };
}

// Example pieces so the tool opens in a working state. Marked as examples; they never go to a network. They are in the
// single-network shape of before and become versions through variantsOf, like any older piece.
const EXAMPLES = [
  { name: 'EXAMPLE · Developers · "Tu IA no vuelve a perder el objetivo"', persona: 'p01', language: 'es', platform: 'linkedin', format: 'single image', headline: 'Tu IA no vuelve a perder el objetivo', primary_text: 'Diseña en Think4Ever y construye con el Claude o Codex que ya pagas. El plano de tu sistema, siempre a la mano de tu IA.', cta: 'SIGN_UP', creative_url: 'https://go.think4ever.com/latam', landing_url: 'https://go.think4ever.com/latam', utm_source: 'linkedin', utm_medium: 'paid_social', utm_campaign: 'latam_co_launch', utm_content: 'p01', countries: 'CO', budget_daily_usd: 20, start: '2026-10-20', end: '2026-11-03', signoffs: { community: true, advertising: true, management: false }, example: true },
  { name: 'EXAMPLE · Designers · "Tu diseño ya es la app"', persona: 'p05', language: 'es', platform: 'meta', format: 'single image', headline: 'Tu diseño ya es la app', primary_text: 'Diseñas tú; la IA construye exactamente lo que diseñaste. Prueba Think4Ever gratis.', cta: 'SIGN_UP', creative_url: 'https://go.think4ever.com/latam', landing_url: 'https://go.think4ever.com/latam', utm_source: 'meta', utm_medium: 'paid_social', utm_campaign: 'latam_co_launch', utm_content: 'p05', interests: 'Graphic design, User experience design, Figma', countries: 'CO', age_min: 22, age_max: 45, budget_daily_usd: 15, start: '2026-10-20', end: '2026-11-03', signoffs: { community: true, advertising: true, management: true }, example: true },
  { name: 'EXAMPLE · Developers · search "claude code en español"', persona: 'p01', language: 'es', platform: 'google', format: 'responsive search ad', headline: 'Claude Code con plano vivo', description: 'Diseña tu sistema en Think4Ever y deja que tu IA lo siga. Prueba gratis.', landing_url: 'https://go.think4ever.com/latam', utm_source: 'google', utm_medium: 'cpc', utm_campaign: 'latam_co_launch', utm_content: 'p1', keywords: 'claude code en español, contexto para ia en programación, servidor mcp', countries: 'CO', budget_daily_usd: 25, start: '2026-10-20', end: '2026-11-03', signoffs: { community: false, advertising: true, management: false }, example: true },
];

module.exports = {
  PERSONAS, SIGNOFFS, SIGNOFF_NAMES, LANGS, DEVICES, NETWORKS, NETWORK_ORDER, PIECE_FIELDS, VARIANT_FIELDS, PIECE_CONTENT,
  cleanPiece, cleanVariant, variantsOf, contentHash, finalUrl, validSignoffs, validateVariant, variantStatus,
  applyVariantEdit, removeVariant, applyPieceEdit, recordView, applyApproval, payloadFor, manualPackage, liveReady,
  isImageUrl, isYoutubeUrl, EXAMPLES, mediaRules, mediaMaxBytes, mediaProblems, mediaRequirements, mediaChecks, mediaFacts,
  addMedia, removeMedia, mediaInUse, setThumb, keepDays, markLoaded, unmarkLoaded, pruneOn, mediaToPrune, markPruned,
};
