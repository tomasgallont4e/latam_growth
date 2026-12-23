'use strict';
// Shared by API connectors and the dashboard so paid UTM matching is identical.
(function (factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else window.App.paid = factory();
})(function () {
  const norm = (v) => String(v || '').trim().toLowerCase().replace(/[\s_]+/g, '-');
  const aliases = {
    // an, msg and th are what Meta's {{site_source_name}} macro writes for Audience Network, Messenger and Threads.
    // '{{site-source-name}}' is the macro itself, left unreplaced when an ad is opened outside a normal placement (seen 2026-12-10).
    // whatsapp and wa: Meta ads on WhatsApp (2026-12-11); with a paid medium only a Meta ad can bring them.
    meta: ['meta', 'facebook', 'fb', 'instagram', 'ig', 'facebook.com', 'instagram.com', 'an', 'audience-network', 'msg', 'messenger', 'th', 'threads', 'whatsapp', 'wa', '{{site-source-name}}'],
    linkedin: ['linkedin', 'linked-in', 'linkedin.com'],
    google_ads: ['google', 'googleads', 'google-ads', 'adwords'],
    // Reddit Ads (2026-12-08, from-rocket-reddit: reddit / paid_social). Organic Reddit posts use medium community.
    reddit: ['reddit', 'reddit.com'],
    // TikTok Ads (2026-12-21, launch_tiktok_glb_202612: tiktok / paid_social). Organic TikTok posts use another medium.
    tiktok: ['tiktok', 'tiktok.com', 'tiktok-ads'],
  };
  // A paid medium, whatever the platform (the goals spec: cpc, paid_social, paid, display...).
  const paidMedium = (medium) => /^(paid|paid-social|paid-search|cpc|ppc|display|cpm)$/.test(norm(medium));
  const platform = (source, medium) => {
    if (!paidMedium(medium)) return null;
    return Object.keys(aliases).find((key) => aliases[key].includes(norm(source))) || null;
  };
  const cost = (spend, count, factor = 1) => spend != null && Number.isFinite(Number(spend)) && Number(count) > 0 ? Number(spend) / Number(count) * factor : null;
  return { platform, paidMedium, cost };
});
