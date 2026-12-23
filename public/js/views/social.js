'use strict';
/* Social and Paid: spend, clicks, CTR and attributed acquisition costs (a cost drop is good),
   spend by platform, daily spend, per-platform campaigns, LinkedIn organic, where Clarity
   sessions opened, and ad library checks. */
(function (A) {
  // Followers is a running total (not additive): take the latest value up to 1 day after the period end,
  // because the connector stamps it with the UTC date (a day ahead in LATAM evenings).
  function addDay(iso, n) { const d = new Date(`${iso}T00:00:00Z`); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); }
  function lastFollowers() {
    const lim = addDay(A.S.to, 1);
    const fol = A.D.M().filter((r) => r.source === 'linkedin' && r.metric === 'followers' && r.date <= lim).sort((a, b) => (a.date < b.date ? -1 : 1));
    return fol[fol.length - 1] || null;
  }
  function platformDetail(p) {
    const U = A.ui, D = A.D;
    const rows = D.byDim(p.key, 'ad_spend');
    if (rows.length) {
      const r = rows.map(([c, spend]) => {
        const f = (m) => D.sum(p.key, m, (x) => x.dim_value === c);
        const imp = f('ad_impressions'), res = f('ad_results');
        const clickMetric = p.key === 'meta' ? 'ad_link_clicks' : 'ad_clicks';
        const clk = D.has(p.key, clickMetric) ? f(clickMetric) : null;
        return { c, spend, imp, clk, res, ctr: imp && clk != null ? clk / imp : null, cpm: A.paid.cost(spend, imp, 1000), cpc: A.paid.cost(spend, clk), cpr: A.paid.cost(spend, res) };
      });
      return U.details(`${p.name} campaigns`, `${r.length} campaigns · ${U.money(r.reduce((s, x) => s + x.spend, 0))}`, U.table([
        { t: 'Campaign', k: 'c' }, { t: 'Spend', num: 1, f: (x) => U.money(x.spend) }, { t: 'Impressions', num: 1, f: (x) => U.fmt(x.imp) },
        { t: 'Clicks (Meta: link clicks)', num: 1, f: (x) => U.fmt(x.clk) }, { t: 'CTR', num: 1, f: (x) => U.pct(x.ctr) }, { t: 'CPM', num: 1, f: (x) => U.money(x.cpm) }, { t: 'CPC', num: 1, f: (x) => U.money(x.cpc) },
        { t: 'Platform results', num: 1, f: (x) => U.fmt(x.res) }, { t: 'Cost / platform result', num: 1, f: (x) => U.money(x.cpr) },
      ], r));
    }
    const other = [...new Set(D.M().filter((x) => x.source === p.key).map((x) => x.metric))];
    // LinkedIn page metrics (followers, views, post engagement) are the cards in LinkedIn organic.
    const shown = p.key === 'linkedin' ? other.filter((m) => /^ad_/.test(m)) : other;
    if (p.key === 'linkedin' && other.length && !shown.length) return '';
    if (shown.length) {
      const metricRows = shown.map((m) => ({ m: m.replace(/_/g, ' '), v: D.sum(p.key, m) }));
      return U.details(`${p.name} metrics`, `${shown.length} metrics`, U.table([{ t: 'Metric', k: 'm' }, { t: 'Total in period', num: 1, f: (x) => U.fmt(x.v) }], metricRows));
    }
    const s = D.source(p.key);
    return U.details(p.name, s.state === 'connected' ? 'No rows in this period' : 'Awaiting data', `<div class="pad">${U.awaiting(p.key, s.provides)}${s.connect ? `<p class="card-note">How to connect: ${U.esc(s.connect)}</p>` : ''}</div>`);
  }
  // Same metrics the LinkedIn details table used to list, in a reading order for the cards.
  const ORGANIC_ORDER = ['followers', 'new_followers', 'page_views', 'post_impressions', 'post_clicks', 'post_reactions', 'post_comments', 'post_reposts'];
  function organicMetrics() {
    const names = [];
    const seen = new Set();
    for (const r of A.D.M()) {
      if (r.source !== 'linkedin' || /^ad_/.test(r.metric) || seen.has(r.metric)) continue;
      seen.add(r.metric);
      names.push(r.metric);
    }
    return names.sort((a, b) => {
      const ia = ORGANIC_ORDER.indexOf(a), ib = ORGANIC_ORDER.indexOf(b);
      return (ia < 0 ? ORGANIC_ORDER.length : ia) - (ib < 0 ? ORGANIC_ORDER.length : ib) || (a < b ? -1 : 1);
    });
  }
  function organicCard(metric, last, period) {
    const U = A.ui, D = A.D;
    if (metric === 'followers') return U.kpi({ label: 'Followers', source: 'LinkedIn', value: U.fmt(last ? last.value : null), compare: last ? `Latest total · on ${U.dshort(last.date)}` : period });
    const words = metric.replace(/_/g, ' ');
    return U.kpi({
      label: words.charAt(0).toUpperCase() + words.slice(1),
      source: 'LinkedIn',
      value: U.fmt(D.sum('linkedin', metric)),
      compare: metric === 'new_followers' ? `Net gains · ${period}` : `Total in period · ${period}`,
    });
  }
  function linkedinOrganic() {
    const U = A.ui, D = A.D;
    const S = A.S;
    const posts = D.snap('linkedin', 'posts');
    const tot = D.snap('linkedin', 'page_totals'), loc = D.snap('linkedin', 'follower_locations');
    const t = tot && tot.rows && tot.rows[0];
    const last = lastFollowers();
    const metrics = organicMetrics();
    if (!posts && !t && !metrics.length) return '';
    const period = U.win(S.from, S.to);
    const cards = metrics.length ? metrics.map((m) => organicCard(m, last, period)) : [];
    if (!metrics.length && (last || t)) cards.push(U.kpi({ label: 'Followers', source: 'LinkedIn', value: U.fmt(last ? last.value : t.followers), compare: last ? `Latest total · on ${U.dshort(last.date)}` : U.win(tot.from, tot.to) }));
    if (!metrics.length && t) {
      cards.push(U.kpi({ label: 'New followers', source: '30 days', value: U.fmt(t.new_followers), compare: t.new_followers_change ? `${U.esc(t.new_followers_change)} vs prior 30 days` : '' }));
      cards.push(U.kpi({ label: 'Post impressions', source: '30 days', value: U.fmt(t.impressions), compare: t.impressions_change ? `${U.esc(t.impressions_change)} vs prior 30 days` : '' }));
      cards.push(U.kpi({ label: 'Page views', source: '30 days', value: U.fmt(t.page_views), compare: t.page_views_change ? `${U.esc(t.page_views_change)} vs prior 30 days` : '' }));
    }
    const cols = { 3: 3, 4: 4, 6: 6 }[cards.length];
    const tiles = cards.length ? U.kpiRow(cards, cols) : '';
    if (!posts) {
      return U.section('LinkedIn organic', `Think4Ever Global page · ${U.win(S.from, S.to)}${loc ? ` · followers in ${(loc.rows || []).slice(0, 4).map((r) => U.esc(r.location)).join(', ')}` : ''}`, tiles);
    }
    const hasAdmin = (posts.rows || []).some((r) => r.impressions != null);
    const table = hasAdmin
      ? U.table([{ t: 'Published', tz: U.tzFor(['linkedin']), f: (r) => `<span class="mono">${U.dshort(r.date)}</span>` }, { t: 'Post', k: 'title' }, { t: 'Lifetime impressions', num: 1, f: (r) => U.fmt(r.impressions) }, { t: 'Lifetime content clicks', num: 1, f: (r) => U.fmt(r.clicks) }, { t: 'Content CTR', num: 1, f: (r) => U.pct(r.ctr) }, { t: 'Reactions', num: 1, f: (r) => U.fmt(r.reactions) }, { t: 'Engagement', num: 1, f: (r) => U.pct(r.engagement_rate) }], (posts.rows || []).filter((r) => r.date >= S.from && r.date <= S.to))
      : U.table([{ t: 'Date', tz: U.tzFor(['linkedin']), f: (r) => `<span class="mono">${U.dshort(r.date)}</span>` }, { t: 'Post', k: 'title' }, { t: 'Reactions', num: 1, f: (r) => U.fmt(r.reactions) }, { t: 'Comments', num: 1, f: (r) => U.fmt(r.comments) }, { t: 'Reposts', num: 1, f: (r) => U.fmt(r.reposts) }], posts.rows || []);
    return U.section('LinkedIn organic', `Think4Ever Global page · ${U.win(posts.from, posts.to)}${loc ? ` · followers in ${(loc.rows || []).slice(0, 4).map((r) => U.esc(r.location)).join(', ')}` : ''}`,
      `${tiles}<p class="card-note">Posts are filtered by publication date. Their statistics are lifetime snapshots, not daily performance; content clicks are not proven outbound site visits.</p><div class="detail-group" style="margin-top:16px">${U.details('LinkedIn posts', `${(posts.rows || []).length} posts in snapshot`, table)}</div>`);
  }

  // Top and bottom content (added 2026-12-04 for Publicidad): which pieces work and which do not, network by network.
  // Only LinkedIn page posts carry statistics per post today (lib/connectors.js, snapshot linkedin/posts). They are
  // lifetime numbers, so a recent post keeps growing. Posts published in the selected dates are ranked by LinkedIn's
  // engagement rate (clicks, reactions, comments and reposts over impressions). Under MIN_IMPRESSIONS a rate says
  // little (a post one day old), so those posts are listed apart and never ranked. Instagram and Facebook say why they
  // are missing; paid pieces sync by campaign, not by ad, so they are not ranked here.
  const MIN_IMPRESSIONS = 50, TOP_N = 5;
  // Rank by and Show (asked by Publicidad in the 2026-12-04 meeting: which posts have the most impressions, the best
  // engagement…). The choice is kept in the browser (A.store) and read on every render; engagement stays the default.
  // Rates say little on a few impressions, so only they keep the MIN_IMPRESSIONS rule; a count ranks every post with it.
  const TOP_METRICS = [
    { key: 'engagement_rate', label: 'Engagement', words: 'engagement', rate: true },
    { key: 'impressions', label: 'Impressions', words: 'impressions' },
    { key: 'clicks', label: 'Content clicks', words: 'content clicks' },
    { key: 'ctr', label: 'CTR', words: 'CTR', rate: true },
    { key: 'reactions', label: 'Reactions', words: 'reactions' },
    { key: 'comments', label: 'Comments', words: 'comments' },
    { key: 'reposts', label: 'Reposts', words: 'reposts' },
  ];
  const TOP_SHOW = [['rank', 'Top and bottom'], ['all', 'All posts']];
  const TOP_KEYS = { by: 't4e-growth-top-by', show: 't4e-growth-top-show' };
  // Rocket posts (decided in the 2026-12-04 meeting: Rocket content goes in the Rocket tab, LATAM content stays here):
  // a post whose link carries a campaign starting with from-rocket or opens the /rocket landing. lib/connectors.js reads
  // each post's link, its UTMs and what it shows. The same card, with its own Rank by and Show, is each campaign's
  // posts card (views/campaign.js, Social and Paid); Social keeps every other post.
  // Since 2026-12-08 every campaign works the same way (Lovable: a from-lovable campaign or the /lovable landing):
  // postCampaign says whose post it is, and each campaign tab shows its own posts.
  const postCampaign = (r) => {
    const CH = A.channels, link = String((r && r.link) || '');
    // With a go.think4ever.com link the page counts too (visitKey: a launch_ campaign with no code follows the page).
    const page = /^https?:\/\/go\.think4ever\.com\//i.test(link) ? link.replace(/^https?:\/\/[^/]+/, '') : '';
    return page ? CH.visitKey(r && r.utm_campaign, page) : CH.campaignKey(r && r.utm_campaign);
  };
  const isRocketPost = (r) => postCampaign(r) === 'rocket';
  A.isRocketPost = isRocketPost;
  A.postCampaign = postCampaign;
  A.isCampaignPost = (key, r) => postCampaign(r) === key;
  const POST_SCOPES = {
    social: { cls: 'top-content', title: 'Top and bottom content', keys: TOP_KEYS, keep: (r) => postCampaign(r) === 'latam', what: 'LinkedIn page posts' },
  };
  for (const c of A.channels.CAMPAIGNS.filter((x) => x.key !== 'latam')) {
    POST_SCOPES[c.key] = { cls: `${c.key}-posts`, title: `${c.name} posts`, name: c.name, campaign: c, keys: { by: `t4e-growth-${c.key}-top-by`, show: `t4e-growth-${c.key}-top-show` }, keep: (r) => postCampaign(r) === c.key, what: `${c.name} LinkedIn posts` };
  }
  // LATAM's Social and Paid tab is the campaign layout too (2026-12-08): its posts card is the posts of no other campaign.
  POST_SCOPES.latam = { cls: 'latam-posts', title: 'LATAM posts', name: 'LATAM', latam: true, keys: { by: 't4e-growth-latam-top-by', show: 't4e-growth-latam-top-show' }, keep: (r) => postCampaign(r) === 'latam', what: 'LATAM LinkedIn posts' };
  const MEDIA = { image: 'image', images: 'images', video: 'video', document: 'document', article: 'link card', poll: 'poll', repost: 'repost', text: 'text only' };
  function topContent(scope = 'social') {
    const U = A.ui, D = A.D, S = A.S, P = POST_SCOPES[scope] || POST_SCOPES.social, rocket = P !== POST_SCOPES.social;
    const cname = P.name || 'Rocket', cc = P.campaign;
    const posts = D.snap('linkedin', 'posts');
    const cov = D.snap('meta', 'organic_coverage'), mc = (cov && cov.rows && cov.rows[0]) || null;
    if (!posts && (rocket || !mc)) return '';
    const inDates = posts ? (posts.rows || []).filter((r) => r.date >= S.from && r.date <= S.to && r.impressions != null) : [];
    // A LinkedIn sync from before 2026-12-04 did not read links: no post has a media field then.
    const linksRead = !!posts && (posts.rows || []).some((r) => r.media);
    const rows = inDates.filter(P.keep);
    const rocketOut = inDates.length - inDates.filter(POST_SCOPES.social.keep).length;
    const unread = inDates.filter((r) => r.link_unread).length;
    const hasComments = rows.some((r) => r.comments != null);
    const metrics = TOP_METRICS.filter((m) => m.key !== 'comments' || hasComments);
    const M = metrics.find((m) => m.key === A.store(P.keys.by)) || metrics[0];
    const show = A.store(P.keys.show) === 'all' ? 'all' : 'rank';
    // Number(null) is 0, so a missing value is NaN here and the post is not ranked by that metric.
    const val = (r) => (r[M.key] == null || r[M.key] === '' ? NaN : Number(r[M.key]));
    const rankable = (r) => Number.isFinite(val(r)) && (!M.rate || Number(r.impressions) >= MIN_IMPRESSIONS);
    const ranked = rows.filter(rankable).sort((a, b) => val(b) - val(a) || b.impressions - a.impressions || String(b.date).localeCompare(String(a.date)));
    const few = rows.filter((r) => !rankable(r));
    const k = Math.min(TOP_N, Math.floor(ranked.length / 2));
    const top = ranked.slice(0, k), bottom = ranked.slice(ranked.length - k).reverse();
    const vals = ranked.map(val).sort((a, b) => a - b), mid = Math.floor(vals.length / 2);
    const median = !vals.length ? null : vals.length % 2 ? vals[mid] : (vals[mid - 1] + vals[mid]) / 2;
    const fmtVal = (v) => (M.rate ? U.pct(v) : U.fmt(v));
    const title = (r) => U.esc(r.title || '(no text)');
    // The post's text links to it on LinkedIn; Preview opens LinkedIn's embed of it under the row (togglePreview, below).
    // Under it: what the post shows and its piece (utm_content), the id Results by piece lists.
    const post = (r) => {
      const meta = [MEDIA[r.media], r.utm_content ? `piece <code>${U.esc(r.utm_content)}</code>` : ''].filter(Boolean).join(' · ');
      return (r.urn ? `<a href="https://www.linkedin.com/feed/update/${U.esc(r.urn)}/" target="_blank" rel="noopener">${title(r)}</a>` : `<span>${title(r)}</span>`)
        + (r.urn ? `<button type="button" class="post-preview" data-preview="${U.esc(r.urn)}" aria-expanded="false">Preview</button>` : '')
        + (meta ? `<br><small class="text-muted">${meta}</small>` : '');
    };
    // The column the posts are ranked by is the bold one.
    const cell = (key, text) => (key === M.key ? `<b>${text}</b>` : text);
    const cols = [
      { t: 'Published', f: (r) => `<span class="mono">${U.dshort(r.date)}</span>` },
      { t: 'Post', f: post },
      { t: 'Impressions', num: 1, f: (r) => cell('impressions', U.fmt(r.impressions)) },
      { t: 'Content clicks', num: 1, f: (r) => cell('clicks', U.fmt(r.clicks)) },
      { t: 'CTR', num: 1, f: (r) => cell('ctr', U.pct(r.ctr)) },
      { t: 'Reactions', num: 1, f: (r) => cell('reactions', U.fmt(r.reactions)) },
      ...(hasComments ? [{ t: 'Comments', num: 1, f: (r) => cell('comments', U.fmt(r.comments)) }] : []),
      { t: 'Reposts', num: 1, f: (r) => cell('reposts', U.fmt(r.reposts)) },
      { t: 'Engagement', num: 1, f: (r) => cell('engagement_rate', U.pct(r.engagement_rate)) },
    ];
    const head = (text) => `<p class="card-note"><b>${U.esc(text)}</b></p>`;
    const opt = (v, t, cur) => `<option value="${U.esc(v)}"${v === cur ? ' selected' : ''}>${U.esc(t)}</option>`;
    const controls = rows.length ? `<div class="form-row top-content-controls"><label class="field"><span>Rank by</span><select data-tc="by" aria-label="Rank posts by">${metrics.map((m) => opt(m.key, m.label, M.key)).join('')}</select></label><label class="field"><span>Show</span><select data-tc="show" aria-label="Posts to show">${TOP_SHOW.map(([v, t]) => opt(v, t, show)).join('')}</select></label></div>` : '';
    const listed = (list) => list.map((r) => `${U.esc(U.dshort(r.date))} · ${title(r)} (${U.fmt(r.impressions)})`).join('; ');
    const unranked = M.rate ? `under ${MIN_IMPRESSIONS} impressions` : `no ${M.words} reported`;
    let body;
    if (!posts) body = U.empty('LinkedIn posts not synced yet', 'They come with the LinkedIn page sync.');
    else if (rocket && !linksRead) body = U.empty('Waiting for the next LinkedIn sync', `It reads the link of each post, which tells the ${cname} posts apart.`);
    else if (!rows.length) body = U.empty(rocket ? `No ${cname} posts with statistics published in these dates` : 'No LinkedIn posts with statistics published in these dates', 'Widen the dates at the top to compare more posts.');
    else if (show === 'all') body = head(`LinkedIn · all ${rows.length} ${rows.length === 1 ? 'post' : 'posts'} in these dates · highest ${M.words} first`) + U.table(cols, [...ranked, ...few]) + (few.length ? `<p class="card-note">Listed last, not ranked (${unranked}): ${listed(few)}.</p>` : '');
    else if (!k) body = head(`LinkedIn · ${rows.length === 1 ? 'the only post' : `all ${rows.length} posts`} in these dates · too few ${M.rate ? `with ${MIN_IMPRESSIONS}+ impressions` : `with ${M.words}`} to rank; widen the dates`) + U.table(cols, [...ranked, ...few]);
    else body = head(`LinkedIn · top ${k} · highest ${M.words}`) + U.table(cols, top) + head(`LinkedIn · bottom ${k} · lowest ${M.words} first`) + U.table(cols, bottom);
    if (show === 'rank' && k && few.length) body += `<p class="card-note">${M.rate ? 'Not ranked yet' : 'Not ranked'}, ${unranked}: ${listed(few)}.</p>`;
    body = controls + body;
    const why = (p) => (mc && mc[p] && mc[p].available === false && mc[p].reason ? ` ${mc[p].reason}` : '');
    const engagementNote = `Engagement = (clicks + reactions + comments + reposts) / impressions, as LinkedIn reports it. Lifetime numbers: recent posts are still growing. Posts under ${MIN_IMPRESSIONS} impressions are not ranked by engagement or CTR; the counts rank every post. Rank by and Show stay as you leave them in this browser.`;
    const unreadNote = unread ? ` ${unread} ${unread === 1 ? 'post has a link' : 'posts have links'} the sync could not read, so ${unread === 1 ? 'it stays' : 'they stay'} in Social and Paid.` : '';
    const previewNote = 'Preview shows the post as LinkedIn shows it; piece is its utm_content.';
    const notes = rocket ? [
      P.latam
        ? `LATAM posts: LinkedIn page posts whose link carries no Rocket, Lovable, Anything.com or Global launch campaign and does not open their landings. Rocket, Lovable, Anything.com and Global launch posts are in each campaign's Social and Paid${rocketOut ? `: ${rocketOut} in these dates` : ''}.${unreadNote}`
        : `${cname} posts: LinkedIn page posts whose link carries a campaign starting with ${cc ? cc.utmLabel || cc.prefix : 'from-rocket'} or opens the ${cc ? cc.landingLabel : '/rocket'} landing. LATAM Social and Paid keeps the posts of no campaign.${unreadNote}`,
      engagementNote,
      `${previewNote} GA4 sessions and accounts per piece are in Results by piece above.`,
    ] : [
      engagementNote,
      `Instagram and Facebook: no statistics per post yet.${why('instagram')}${why('facebook')} The Meta connector reads daily views only, so per-post numbers need a connector addition.`,
      'Paid pieces: Meta and LinkedIn Ads sync by campaign, not by ad. GA4 sessions by piece (utm_content) are in Acquisition, UTM campaigns by period.',
      'X, YouTube and TikTok posts: no connector (TikTok Ads has its own, in the paid tables).',
      `Rocket, Lovable, Anything.com and Global launch posts (link with a from-rocket, from-lovable, from-emergent, ready-, from-anything or launch_ outside LATAM campaign, or to their landing) are in each campaign's Social and Paid${rocketOut ? `: ${rocketOut} in these dates` : ''}.${unreadNote} ${previewNote}`,
    ];
    const sub = rows.length ? `${P.what} published ${U.win(S.from, S.to)} · ranked by ${M.key === 'engagement_rate' ? 'engagement rate' : M.words} · ${U.fmt(ranked.length)} of ${U.fmt(rows.length)} ranked${median != null ? ` · median ${fmtVal(median)}` : ''}` : U.win(S.from, S.to);
    return `<section class="section">${U.card({ cls: P.cls, title: P.title, sub, right: U.srcPill('linkedin', 'per post'), body: `${body}<p class="card-note">${U.esc(notes.join(' '))}</p>` })}</section>`;
  }

  // Ad clicks that open the page, split into those where the page loaded (Meta Pixel landing page view) and
  // those where it did not, next to each network's GA4 landing sessions (public/js/clickSplit.js). The Meta row
  // starts at the Meta Pixel go-live date, so its clicks and page loads cover the same days.
  function landingLoads() {
    const U = A.ui, S = A.S, CS = A.clickSplit;
    if (!CS) return '';
    const metrics = A.D.M();
    const snapshots = (S.data && S.data.snapshots) || [];
    const PIX = CS.PIXEL_SINCE;
    const pixelDay = U.dshort(PIX).split(' ').reverse().join(' ');
    const stamp = (s) => String(s.pulled_at || s._at || s.to || '');
    const cov = snapshots.filter((s) => s.source === 'meta' && s.key === 'landing_view_coverage').sort((a, b) => stamp(b).localeCompare(stamp(a)))[0];
    const covReady = !!(cov && (cov.rows || [])[0] && cov.rows[0].available === true);
    const net = (out, key) => ((out && out.networks) || []).find((n) => n.key === key) || null;
    const all = CS.build({ metrics, snapshots, from: S.from, to: S.to });
    const pixelReady = covReady && S.to >= PIX;
    const mFrom = S.from < PIX ? PIX : S.from;
    const clipped = pixelReady && S.from < PIX;
    const meta = pixelReady ? net(CS.build({ metrics, snapshots, from: mFrom, to: S.to }), 'meta') : net(all, 'meta');
    const google = net(all, 'google_ads');
    const liAds = net(all, 'linkedin_ads');
    const linkedin = net(all, 'linkedin');
    const loaded = (n) => !!(n && n.status === 'loaded');
    const dash = '<span class="text-muted">–</span>';
    const n = (v) => (v == null || !Number.isFinite(Number(v)) ? dash : U.fmt(v));
    const share = (a, b, more) => (a == null || b == null || !(b > 0) ? dash : a > b ? `${U.pct(1, 0)} <small class="text-muted">${more}</small>` : U.pct(a / b));

    const metaPv = pixelReady && loaded(meta) ? meta.page_views : null;
    const metaOpen = loaded(meta) ? meta.open_page : null;
    const rows = [
      { name: 'Meta Ads', on: loaded(meta), open: n(metaOpen), pv: n(metaPv),
        lost: metaPv != null && metaOpen != null ? n(Math.max(0, metaOpen - metaPv)) : dash,
        rate: metaPv != null ? share(metaPv, metaOpen, 'more page loads than clicks') : dash,
        sessions: n(loaded(meta) ? meta.sessions : null),
        perClick: loaded(meta) ? share(meta.sessions, meta.open_page, 'more sessions than clicks') : dash },
      { name: 'Google Ads', on: loaded(google), open: n(loaded(google) ? google.open_page : null), pv: dash, lost: dash, rate: dash,
        sessions: n(loaded(google) ? google.sessions : null),
        perClick: loaded(google) && google.sessions != null && google.open_page > 0 ? `${share(google.sessions, google.open_page, 'more sessions than clicks')} <small class="text-muted">estimate</small>` : dash },
      ...(liAds ? [{ name: 'LinkedIn Ads', on: loaded(liAds), open: n(loaded(liAds) ? liAds.open_page : null), pv: dash, lost: dash, rate: dash,
        sessions: n(loaded(liAds) ? liAds.sessions : null),
        perClick: loaded(liAds) ? share(liAds.sessions, liAds.open_page, 'more sessions than clicks') : dash,
        extra: !loaded(liAds) && liAds.sessions_without_ad_data ? `${U.fmt(liAds.sessions_without_ad_data)} GA4 sessions with its UTM, from links of earlier ads` : '' }] : []),
      { name: 'LinkedIn page', on: loaded(linkedin), open: loaded(linkedin) && linkedin.all_clicks != null ? `${U.fmt(linkedin.all_clicks)} <small class="text-muted">all post clicks</small>` : dash,
        pv: dash, lost: dash, rate: dash, sessions: n(loaded(linkedin) ? linkedin.sessions : null), perClick: dash },
    ];
    const table = U.table([
      { t: 'Network', f: (r) => `${U.esc(r.name)}${r.on ? '' : ' <small class="text-muted">No data in these dates</small>'}${r.extra ? `<br><small class="text-muted">${U.esc(r.extra)}</small>` : ''}` },
      { t: 'Clicks that open the page', num: 1, f: (r) => (r.on ? r.open : dash) },
      { t: 'Page loaded', num: 1, f: (r) => (r.on ? r.pv : dash) },
      { t: 'Did not load', num: 1, f: (r) => (r.on ? r.lost : dash) },
      { t: 'Loaded %', num: 1, f: (r) => (r.on ? r.rate : dash) },
      { t: 'GA4 landing sessions', num: 1, f: (r) => (r.on ? r.sessions : dash) },
      { t: 'Session / click', num: 1, f: (r) => (r.on ? r.perClick : dash) },
    ], rows);

    // Meta per campaign, same clipped window: outbound clicks against Meta Pixel landing page views.
    let campaigns = '';
    if (metaPv != null && metaOpen != null) {
      const by = new Map();
      for (const r of metrics) {
        if (r.source !== 'meta' || !r.date || r.date < mFrom || r.date > S.to) continue;
        if (r.metric !== 'ad_outbound_clicks' && r.metric !== 'ad_landing_page_views') continue;
        const c = String(r.dim_value || '').trim() || '(no campaign)';
        const row = by.get(c) || { c, clicks: 0, pv: 0 };
        const v = Number(r.value);
        if (Number.isFinite(v)) row[r.metric === 'ad_outbound_clicks' ? 'clicks' : 'pv'] += v;
        by.set(c, row);
      }
      const list = [...by.values()].sort((a, b) => b.clicks - a.clicks || (a.c < b.c ? -1 : 1));
      if (list.length) {
        campaigns = `<div class="detail-group" style="margin-top:16px">${U.details('Meta campaigns · clicks that load the page', `${list.length} campaigns · ${U.win(mFrom, S.to)}`, U.table([
          { t: 'Campaign', k: 'c' },
          { t: 'Clicks that open the page', num: 1, f: (x) => U.fmt(x.clicks) },
          { t: 'Page loaded', num: 1, f: (x) => U.fmt(x.pv) },
          { t: 'Did not load', num: 1, f: (x) => U.fmt(Math.max(0, x.clicks - x.pv)) },
          { t: 'Loaded %', num: 1, f: (x) => share(x.pv, x.clicks, 'more page loads than clicks') },
        ], list))}</div>`;
      }
    }

    const notes = [
      'Page loaded = the Meta Pixel fired on go.think4ever.com after the click.',
      'Did not load = the person clicked but the pixel never fired: the page did not finish loading, the person went back first, or the pixel was blocked.',
      "GA4 sessions lower than Page loaded means the page loaded but GA4 did not record the visit with the network's UTM (UTM lost, GA4 fired later or was blocked).",
      'Google Ads does not report page loads, so its Session / click is an estimate: GA4 sessions with the Google Ads UTM divided by its clicks that open the page.',
      'LinkedIn reports every click on a post, not only clicks on the link.',
    ];
    if (clipped) notes.push(`Meta row counts from ${pixelDay}, when the Meta Pixel went live.`);
    if (!pixelReady) notes.push(S.to < PIX
      ? `These dates end before ${pixelDay}, when the Meta Pixel went live, so Meta page loads are not available.`
      : `Meta page loads are not available yet: they need the Meta Pixel (live since ${pixelDay}) and the next Meta sync.`);
    const sub = pixelReady && mFrom !== S.from ? `Meta: ${U.win(mFrom, S.to)} · Google Ads and LinkedIn: ${U.win(S.from, S.to)}` : U.win(S.from, S.to);
    return `<section class="section">${U.card({ cls: 'ad-page-loads', title: 'Ad clicks that load the page', sub, body: `${table}${campaigns}<p class="card-note">${U.esc(notes.join(' '))}</p>` })}</section>`;
  }

  function render() {
    const U = A.ui, C = A.charts, D = A.D, S = A.S;
    const prev = D.prev();
    const cmp = D.versus();
    const grain = D.grainName();
    const ticks = D.ticks();
    const any = D.anyPaid();
    const m = (from, to) => D.paidTotals(from, to);
    const cur = m(S.from, S.to), p = prev ? m(prev.from, prev.to) : {};
    const spendDay = Object.fromEntries(C.PLATFORMS.map((pf) => [pf.key, D.rollNum(D.byDay(pf.key, 'ad_spend'))]));
    const aw = 'Meta, LinkedIn or Google Ads';
    const kpis = U.kpiRow([
      U.kpi({ label: 'Ad Spend', source: 'All platforms', value: U.money(cur.spend), hero: true, delta: U.delta(cur.spend, p.spend, { invert: true }), spark: ticks.map((d) => C.PLATFORMS.reduce((s, pf) => s + (spendDay[pf.key][d] || 0), 0)), compare: cmp }),
      U.kpi({ label: 'Impressions', source: 'All platforms', value: U.fmt(cur.impressions), delta: U.delta(cur.impressions, p.impressions), compare: cmp }),
      U.kpi({ label: 'Clicks (Meta: link clicks)', source: 'Ads', value: U.fmt(cur.clicks), delta: U.delta(cur.clicks, p.clicks), compare: cur.clicks == null ? 'Sync Meta to load link-click data' : 'Clicks are not landing sessions' }),
      U.kpi({ label: 'Click-through Rate', source: 'Derived', value: U.pct(cur.ctr), delta: U.delta(cur.ctr, p.ctr), compare: 'Clicks / impressions' }),
      U.kpi({ label: 'Cost per Click', source: 'Derived', value: U.money(cur.cpc), delta: U.delta(cur.cpc, p.cpc, { invert: true }), compare: 'Lower is better' }),
      U.kpi({ label: 'CPM', source: 'Derived', value: U.money(cur.cpm), delta: U.delta(cur.cpm, p.cpm, { invert: true }), compare: 'Spend / impressions × 1,000' }),
      U.kpi({ label: 'Paid UTM sessions', source: 'GA4', value: U.fmt(cur.sessions), compare: 'UTM-classified traffic, even when an ad-spend report is unavailable' }),
      U.kpi({ label: 'Cost / paid session', source: 'GA4 + ads', value: U.money(cur.costSession), delta: U.delta(cur.costSession, p.costSession, { invert: true }), compare: cur.sessions == null ? 'Sync GA4 to load the paid-session report' : 'Spend / paid UTM sessions' }),
      U.kpi({ label: 'Cost / attributed CRM contact', source: 'HubSpot + ads', value: U.money(cur.costForm), delta: U.delta(cur.costForm, p.costForm, { invert: true }), compare: cur.forms == null ? 'Awaiting HubSpot UTM fields and sync' : 'Spend / paid UTM contacts; not verified product accounts' }),
    ], 3);
    const goals = A.targets.strip(['ad_spend_budget', 'clicks', 'ctr']);

    const bars = C.PLATFORMS.map((pf) => ({ name: pf.name, color: pf.color, value: D.sum(pf.key, 'ad_spend'), label: U.money(D.sum(pf.key, 'ad_spend')), extra: prev ? U.delta(D.sum(pf.key, 'ad_spend'), D.sum(pf.key, 'ad_spend', null, prev.from, prev.to), { invert: true }) : '' }));
    const byPlat = U.card({ title: 'Spend by platform', sub: `${U.money(cur.spend)} total · share and % change`, body: any ? C.hbars(bars, cur.spend) : U.empty('No ad spend yet', 'Spend by platform appears with the first campaign.', 'sack-dollar') });
    const clicksMix = U.card({ title: 'Clicks by platform', sub: `${U.fmt(cur.clicks)} clicks · Meta uses link clicks`, body: any && cur.clicks != null ? C.mix(C.PLATFORMS.map((pf) => D.paidStats(pf.key).clicks || 0), C.PLATFORMS, 'clicks') : U.empty('No comparable click data yet', 'Sync Meta to update old all-click reports to link clicks.', 'arrow-pointer') });
    const chart = U.card({ cls: 'chart-card', title: `${grain} spend by platform`, sub: `One bar per ${D.grainBar()} · selected range · ${U.win(S.from, S.to)}`, body: any ? C.stacked({ dates: ticks, keys: C.PLATFORMS, value: (d, i) => spendDay[C.PLATFORMS[i].key][d], label: `${grain} ad spend by platform`, fmt: (v) => `$${U.fmt(v)}` }) : U.empty('No spend in selected range', 'The chart switches on with the first campaign that sends data.', 'chart-column') });
    const periods = D.periods();
    const unitRows = periods.flatMap((p) => C.PLATFORMS.map((pf) => ({ ...D.paidStats(pf.key, p.from, p.to), platform: pf.name, period: U.win(p.from, p.to) })));
    const unitCosts = U.card({ cls: 'period-table', title: `${grain} unit costs by paid channel`, sub: `${S.from} to ${S.to} · ratios recomputed per period · reported account currency; compare only matching currencies`, body: U.table([
      { t: 'Period', k: 'period' }, { t: 'Channel', k: 'platform' }, { t: 'Spend', num: 1, f: (r) => U.money(r.spend) }, { t: 'Impressions', num: 1, f: (r) => U.fmt(r.impressions) },
      { t: 'Clicks', num: 1, f: (r) => U.fmt(r.clicks) }, { t: 'CTR', num: 1, f: (r) => U.pct(r.ctr) }, { t: 'CPM', num: 1, f: (r) => U.money(r.cpm) }, { t: 'CPC', num: 1, f: (r) => U.money(r.cpc) },
      { t: 'GA4 paid sessions', num: 1, f: (r) => U.fmt(r.sessions) }, { t: 'Cost / session', num: 1, f: (r) => U.money(r.costSession) },
      { t: 'CRM contacts (UTM)', num: 1, f: (r) => U.fmt(r.forms) }, { t: 'Cost / CRM contact', num: 1, f: (r) => U.money(r.costForm) },
    ], unitRows) + '<p class="card-note">Meta: link clicks can lead to destinations on or off Meta. LinkedIn Ads: CSV until the Advertising API is connected. Missing inputs or zero denominators show —. Form attribution prefers first-touch UTM when available; it does not prove an ad caused a verified account.</p>' });
    const attribution = U.card({ cls: 'period-table', title: `${grain} CRM contact attribution`, sub: 'These categories reconcile to the contact total; missing UTM is not assumed direct or organic', body: U.table([
      { t: 'Period', k: 'period' }, { t: 'Paid UTM', num: 1, f: (r) => U.fmt(r.total == null ? null : r.paid) },
      { t: 'Other identified source', num: 1, f: (r) => U.fmt(r.total == null ? null : r.other) },
      { t: 'Unknown / incomplete', num: 1, f: (r) => U.fmt(r.total == null ? null : r.unknown) },
      { t: 'Internal / QA included', num: 1, f: (r) => U.fmt(r.total == null ? null : r.tests) }, { t: 'CRM total', num: 1, f: (r) => U.fmt(r.total) },
    ], periods.map((p) => ({ ...D.contactAttribution(p.from, p.to), period: U.win(p.from, p.to) }))) });

    const libs = D.snap('research', 'ad_libraries');
    const details = `<div class="detail-group">
      ${C.PLATFORMS.map(platformDetail).join('')}
      ${libs ? U.details('Paid activity check (public ad libraries)', U.win(libs.from, libs.to), U.table([{ t: 'Library', k: 'library' }, { t: 'Ads found', num: 1, f: (r) => U.fmt(r.ads) }, { t: 'Reading', k: 'note' }], libs.rows || [])) : ''}
    </div>`;

    return U.section('Social and paid at a glance', `${U.win(S.from, S.to)} · ${cmp} · cost metrics read green when they go down`, kpis)
      + goals
      + landingLoads()
      + `<section class="section">${unitCosts}</section>`
      + `<section class="section">${attribution}</section>`
      + `<section class="section grid-2">${byPlat}${clicksMix}</section>`
      + `<section class="section">${chart}</section>`
      + topContent()
      + linkedinOrganic()
      + U.section('Details', 'Campaign tables per platform', details);
  }
  // Preview (asked in the 2026-12-04 meeting, "que se vea el asset"): LinkedIn's own embed of the post, the asset as people
  // see it, loaded only when asked, in a row under the post. A second click closes it.
  function togglePreview(btn) {
    const tr = btn.closest('tr'), urn = String(btn.dataset.preview || '');
    if (!tr || !/^urn:li:(share|ugcPost|activity):\d+$/.test(urn)) return;
    const next = tr.nextElementSibling;
    if (next && next.classList.contains('post-preview-row')) { next.remove(); btn.setAttribute('aria-expanded', 'false'); btn.textContent = 'Preview'; return; }
    const row = document.createElement('tr'), td = document.createElement('td'), frame = document.createElement('iframe');
    row.className = 'post-preview-row';
    td.colSpan = tr.children.length;
    frame.src = `https://www.linkedin.com/embed/feed/update/${urn}`;
    frame.width = '504'; frame.height = '600'; frame.title = 'LinkedIn post'; frame.loading = 'lazy'; frame.allowFullscreen = true;
    td.appendChild(frame); row.appendChild(td); tr.after(row);
    btn.setAttribute('aria-expanded', 'true'); btn.textContent = 'Hide preview';
  }
  // After each render (router.js): a Rank by or Show change saves the choice and redraws only that card's section, so the
  // page keeps its scroll position, then binds the new card and puts the focus back on the same select. Social binds
  // Top and bottom content; the Rocket tab binds Rocket posts (A.bindPosts(el, 'rocket')).
  function bindPosts(el, scope) {
    const P = POST_SCOPES[scope];
    const card = P && el.querySelector(`.card.${P.cls}`);
    if (!card) return;
    card.addEventListener('click', (e) => { const btn = e.target.closest('[data-preview]'); if (btn) togglePreview(btn); });
    card.addEventListener('change', (e) => {
      const sel = e.target.closest('select[data-tc]');
      if (!sel || !P.keys[sel.dataset.tc]) return;
      A.store(P.keys[sel.dataset.tc], sel.value);
      const section = card.closest('section.section');
      const tpl = document.createElement('template');
      tpl.innerHTML = topContent(scope);
      const fresh = tpl.content.firstElementChild;
      if (!section || !fresh) { A.render(); return; }
      section.replaceWith(fresh);
      bindPosts(el, scope);
      const again = fresh.querySelector(`select[data-tc="${sel.dataset.tc}"]`);
      if (again) again.focus();
    });
  }
  // Brand accounts of the Social Media library (lib/socialAccounts.js, read by the Meta sync, asked 2026-12-14): the ones
  // of this campaign, with followers now and views and reach in the dates picked. An account the Meta tokens cannot
  // read says why, so the team knows which access to give.
  const ACCESS_HINT = [
    [/#190|expired|session has been invalidated/i, 'The Meta token expired: make a new one.'],
    [/#10\b|#200|#3\b|permission|not authorized/i, 'The token lacks an Instagram permission (instagram_basic, instagram_manage_insights).'],
    [/#100|does not exist|missing permissions|cannot be loaded/i, 'The token\'s user or system user has no access to this account.'],
  ];
  function accountsCard(key) {
    const U = A.ui, D = A.D, S = A.S;
    const snap = D.snap('meta', 'social_accounts');
    const rows = ((snap && snap.rows) || []).filter((r) => r.campaign === key);
    if (!rows.length) return '';
    const read = rows.filter((r) => r.read).length;
    const inRange = (metric, id) => (D.has('meta', metric) ? D.sum('meta', metric, (r) => r.dim_value === id) : null);
    const why = (r) => { const hint = (ACCESS_HINT.find(([re]) => re.test(r.reason || '')) || [])[1]; return `<br><small class="text-muted">${U.esc(hint || '')} ${U.esc(r.reason || '')}</small>`; };
    const posts = (metric, r) => (r.read && r.recent_posts != null ? U.fmt(inRange(metric, r.id)) : '–');
    const total = (metric) => rows.filter((r) => r.read).reduce((s, r) => s + (inRange(metric, r.id) || 0), 0);
    const status = (r) => {
      if (!r.read) return `<span class="pill pill-error">No access</span>${why(r)}`;
      if (!r.reason) return '<span class="pill pill-success">Read</span>';
      return `<span class="pill pill-warning">${r.views != null || r.reach != null ? 'In part' : r.recent_posts != null ? 'Followers and posts' : 'Followers only'}</span>${why(r)}`;
    };
    const table = U.table([
      { t: 'Account', f: (r) => `${U.esc(r.platform)} · <b>${U.esc(r.name)}</b>${r.username && r.username !== r.name ? ` <small class="text-muted">@${U.esc(r.username)}</small>` : ''}` },
      { t: 'Language', k: 'language' },
      { t: 'Followers', num: 1, f: (r) => (r.read ? U.fmt(r.followers) : '–') },
      { t: 'Posts', num: 1, f: (r) => posts('social_posts', r) },
      { t: 'Likes', num: 1, f: (r) => posts('social_likes', r) },
      { t: 'Comments', num: 1, f: (r) => posts('social_comments', r) },
      { t: 'Views', num: 1, f: (r) => (r.read && r.views != null ? U.fmt(inRange('social_views', r.id)) : '–') },
      { t: 'Reach (daily, added up)', num: 1, f: (r) => (r.read && r.reach != null ? U.fmt(inRange('social_reach', r.id)) : '–') },
      { t: 'Status', f: status },
    ], rows);
    const early = S.from < snap.from ? ` Posts, views and reach start on ${U.esc(snap.from)}: they are read for the last 60 days.` : '';
    // What the tokens still lack for views, reach and the Facebook page (lib/connectors.js token_check).
    const checks = (snap.token_check || []).filter((c) => !c.error);
    const best = checks.slice().sort((a, b) => a.missing.length - b.missing.length)[0];
    const lacking = best && best.missing.length ? `<div class="acct-missing"><b>To count posts, likes, views, reach and the Facebook page:</b> the dashboard's Meta token (${U.esc(best.token)}, ${U.esc(best.type || 'token')} of app ${U.esc(best.app_id || '?')}) lacks ${best.missing.map((s) => `<code>${U.esc(s)}</code>`).join(', ')}. A Business admin makes a new token for the same system user with those permissions (Business settings → System users → Generate new token) and saves it as <code>META_PAGE_TOKEN</code> in the service variables. The next Meta sync reads everything.</div>` : '';
    const sums = `${U.fmt(rows.filter((r) => r.read).reduce((s, r) => s + (Number(r.followers) || 0), 0))} followers · ${U.fmt(total('social_posts'))} posts · ${U.fmt(total('social_likes'))} likes · ${U.fmt(total('social_comments'))} comments`;
    return U.section('Instagram and Facebook accounts', `${read} of ${rows.length} accounts read · ${sums} · followers today, posts, views and reach ${U.win(S.from, S.to)}`,
      U.card({ title: 'Brand accounts (Social Media library)', sub: `Meta sync of ${U.esc(snap.to)}`, body: `${table}${lacking}<p class="card-note">Posts are the ones published in these dates, with their likes and comments to date. Views count every time the account's content was shown, ads that use the account included. Reach adds up each day's reach, so a person reached on two days counts twice.${early} To add an account, it goes in lib/socialAccounts.js; an account with No access needs the dashboard's Meta token to reach it (Business settings → Instagram accounts → assign it to the token's system user, with insights).</p>` }));
  }
  A.socialAccounts = accountsCard;
  function mount(el) { bindPosts(el, 'social'); }
  A.postsCard = (scope) => topContent(scope);
  A.bindPosts = bindPosts;
  A.views.social = { title: 'Social and Paid', render, mount };
})(window.App);
