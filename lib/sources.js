'use strict';
// Catalog of data sources. The live state (connected, pending, last sync) is stored as kind "source"
// and overrides `state` and `note` below.

module.exports = [
  {
    key: 'hubspot', name: 'HubSpot', area: 'Landing and CRM',
    provides: 'Landing sessions by source and day, contact attribution (UTM when configured), countries, pages, form entries and contacts',
    env: ['HUBSPOT_TOKEN', 'HUBSPOT_UTM_PROPERTIES'],
    connect: 'Private app token with the scopes crm.objects.contacts.read, forms and business-intelligence, saved as the service variable HUBSPOT_TOKEN.',
    state: 'connected', note: 'Loaded by Research from the HubSpot portal on 14 Oct.',
  },
  {
    key: 'ga4', name: 'Google Analytics 4', area: 'Landing behaviour',
    provides: 'Users, engaged sessions, UTM campaign/piece, landing page, city, channels and landing events: form_start, sign_up, login, generate_lead',
    env: ['GA4_PROPERTY_ID', 'GA4_SERVICE_ACCOUNT'],
    connect: 'Service account with Viewer access on the property; save the property id as GA4_PROPERTY_ID and the key JSON as GA4_SERVICE_ACCOUNT.',
    state: 'connected', note: 'Read access granted on 14 Oct; loaded by Research.',
  },
  {
    key: 'gtm', name: 'Google Tag Manager', area: 'Event definitions',
    provides: 'Defines the landing events that Google Analytics records (sign-up, log-in, form start)',
    env: [],
    connect: 'No data of its own: it feeds Google Analytics. Listed so every event in this dashboard has a documented origin.',
    state: 'connected', note: 'Access granted on 14 Oct.',
  },
  {
    key: 'posthog', name: 'PostHog', area: 'Platform',
    provides: "Accounts created (deduplicated first account_created or $identify per person); last reported plan events when configured, not verified current billing status",
    env: ['POSTHOG_HOST', 'POSTHOG_PROJECT_ID', 'POSTHOG_API_KEY', 'POSTHOG_ACTIVATION_ACTION_ID', 'POSTHOG_PROJECT_CREATED_EVENT', 'POSTHOG_PLAN_PROPERTY', 'POSTHOG_EXECUTIVE_HOSTS', 'INTERNAL_PATTERNS'],
    connect: 'Personal API key with insight:read and query:read scopes for POSTHOG_PROJECT_ID, saved as POSTHOG_API_KEY, with POSTHOG_HOST. POSTHOG_PLAN_PROPERTY must be the exact event property carrying plan on signed_in/plan_changed. Configure POSTHOG_EXECUTIVE_HOSTS and INTERNAL_PATTERNS (default think4ever,moadbus,t4e on email, company and name) or use their defaults; exclude test accounts. Plan events identify only people reporting a plan, not all accounts or authoritative billing status.',
    state: 'pending', note: 'PostHog access confirmed on 13 Oct. Plan counts use the latest signed_in/plan_changed event and remain a reported-plan proxy until Billing/Product validates current status and trial/cancel/expiry handling.',
  },
  {
    key: 'clarity', name: 'Microsoft Clarity', area: 'Landing behaviour',
    provides: 'Last 72 hours: where sessions open (app and device), scroll depth, script errors, and the campaign or page once that breakdown has synced',
    env: ['CLARITY_TOKEN'],
    connect: 'Data export token from the Clarity project settings, saved as CLARITY_TOKEN.',
    state: 'pending', note: 'Installed on the landing by the web team; access requested on 14 Oct.',
  },
  {
    key: 'meta', name: 'Meta (Facebook and Instagram)', area: 'Social and paid',
    provides: 'Daily campaign spend, impressions, link clicks, platform results and unit costs. Link clicks do not guarantee a landing session',
    env: ['META_TOKEN', 'META_AD_ACCOUNT_ID'],
    connect: 'System user token with ads_read, saved as META_TOKEN, and the ad account id as META_AD_ACCOUNT_ID. Exports can also be loaded as CSV.',
    state: 'pending', note: 'Access to be requested.',
  },
  {
    key: 'linkedin', name: 'LinkedIn', area: 'Social and paid',
    provides: 'Page followers, post impressions and engagement. Paid impressions, clicks and spend by campaign through the Advertising API or CSV',
    env: ['LINKEDIN_ORG_ID', 'LINKEDIN_CLIENT_ID', 'LINKEDIN_CLIENT_SECRET', 'LINKEDIN_REFRESH_TOKEN', 'LINKEDIN_AD_ACCOUNT_ID', 'LINKEDIN_ADS_TOKEN'],
    connect: 'Paid reporting is its own connector (linkedin_ads): a LinkedIn developer app with the Advertising API, a token with r_ads_reporting and r_ads saved as LINKEDIN_ADS_TOKEN, and the ad account id as LINKEDIN_AD_ACCOUNT_ID. Page analytics: Community Management API: a LinkedIn developer app linked to the page, with that product approved by LinkedIn, and a token from a page admin. Until the approval, the page analytics export (CSV) can be loaded here.',
    state: 'pending', note: 'Access managed by leadership; export to be loaded.',
  },
  {
    key: 'youtube', name: 'YouTube channel', area: 'Social and paid',
    provides: 'Subscribers, daily views, minutes watched and retention (average view percentage), engagement, a table per video, and thumbnail impressions and click-through rate from the Reporting API',
    env: ['YOUTUBE_CLIENT_ID', 'YOUTUBE_CLIENT_SECRET', 'YOUTUBE_REFRESH_TOKEN', 'YOUTUBE_REPORTING_JOB_ID', 'YOUTUBE_BRAND_CHANNEL_ID'],
    connect: 'OAuth client of the Google Cloud project think4ever-dashboard (YOUTUBE_CLIENT_ID and YOUTUBE_CLIENT_SECRET) and a refresh token with youtube.readonly and yt-analytics.readonly from a user who manages the channel (YOUTUBE_REFRESH_TOKEN). YOUTUBE_REPORTING_JOB_ID is optional: without it the reach job (channel_reach_basic_a1) is found by type. YOUTUBE_BRAND_CHANNEL_ID is optional: the sync fails if the token reads another channel.',
    state: 'pending', note: 'Channel Think4ever Latam authorized on Dec 20; reach reports start about two days after the job.',
  },
  {
    key: 'linkedin_ads', name: 'LinkedIn Ads (manual)', area: 'Paid',
    provides: 'Daily sponsored impressions, landing page clicks and spend by campaign, including boosted page posts',
    env: [],
    connect: 'Load the Campaign Manager export in CSV import: Advertise > Campaigns, date range, Export, Campaign performance with Daily time breakdown. Loading the same days again replaces them.',
    state: 'pending', note: 'Manual export until the Advertising API (Ad Analytics) is approved.',
  },
  {
    key: 'google_ads', name: 'Google Ads', area: 'Paid',
    provides: 'Spend, clicks and cost per sign-up by campaign',
    env: ['GOOGLE_ADS_DEVELOPER_TOKEN', 'GOOGLE_ADS_CUSTOMER_ID', 'GOOGLE_ADS_CLIENT_ID', 'GOOGLE_ADS_CLIENT_SECRET', 'GOOGLE_ADS_REFRESH_TOKEN'],
    connect: 'Developer token from the manager account API Center, an OAuth client and a refresh token of a user with access to the ad account. Linking Google Ads to Google Analytics 4 also brings costs into GA4.',
    state: 'not_started', note: 'No account or campaign yet.',
  },
  {
    key: 'reddit_ads', name: 'Reddit Ads', area: 'Paid',
    provides: 'Daily impressions, clicks and spend by campaign, in US dollars. Campaigns starting from-rocket or from-lovable are read apart from LATAM',
    env: ['REDDIT_ADS_ACCOUNT_ID', 'REDDIT_ADS_CLIENT_ID', 'REDDIT_ADS_CLIENT_SECRET', 'REDDIT_ADS_REFRESH_TOKEN'],
    connect: 'A business admin creates a developer app in Reddit Ads (Business > Developer Portal). A member with access to the ad account authorizes it with the adsread scope and duration=permanent; its refresh token, the app id and secret and the ad account id are the service variables.',
    state: 'pending', note: 'Connector ready; waiting for the developer app and its refresh token.',
  },
];
