'use strict';
// The brand's Meta accounts, from the think4ever "Social Media library" sheet (Meta Ads Accounts tab, 2026-12-14): the
// Facebook page and the Instagram account of each language. campaign is the dashboard section whose Social and Paid tab
// lists the account (public/js/channels.js CAMPAIGNS): the Latam account is LATAM's, every other one is the Global launch's.
// To add an account, add a line here; the next Meta sync reads it (lib/connectors.js metaSocialAccounts).
const SOCIAL_ACCOUNTS = [
  { platform: 'Facebook', id: '1342036938991265', name: 'Think4ever.Global', language: 'English', campaign: 'global' },
  { platform: 'Instagram', id: '17841458870146471', name: 'Think4ever.Global', language: 'English', campaign: 'global' },
  { platform: 'Instagram', id: '17841480742057329', name: 'Think4Ever.Latam', language: 'Spanish (Latam)', campaign: 'latam' },
  { platform: 'Instagram', id: '17841428013876786', name: 'Think4Ever.PT', language: 'Portuguese', campaign: 'global' },
  { platform: 'Instagram', id: '17841480834421186', name: 'Think4Ever.IN', language: 'English', campaign: 'global' },
  { platform: 'Instagram', id: '17841462944317694', name: 'Think4Ever.GE', language: 'German', campaign: 'global' },
  { platform: 'Instagram', id: '17841453295803023', name: 'Think4Ever.FR', language: 'French', campaign: 'global' },
  { platform: 'Instagram', id: '17841479776487359', name: 'Think4Ever.ES', language: 'Spanish (Spain)', campaign: 'global' },
  { platform: 'Instagram', id: '17841413543734465', name: 'Think4Ever.JP', language: 'Japanese', campaign: 'global' },
  { platform: 'Instagram', id: '17841414735805529', name: 'Think4Ever.AR', language: 'Arabic', campaign: 'global' },
  { platform: 'Instagram', id: '17841443797087855', name: 'Think4Ever.SC', language: 'Serbo-Croatian', campaign: 'global' },
  { platform: 'Instagram', id: '17841466063306446', name: 'Think4Ever.IT', language: 'Italian', campaign: 'global' },
  { platform: 'Instagram', id: '17841458945680841', name: 'Think4Ever.DU', language: 'Dutch', campaign: 'global' },
  { platform: 'Instagram', id: '17841480775548103', name: 'Think4Ever.RU', language: 'Russian', campaign: 'global' },
  { platform: 'Instagram', id: '17841453822332667', name: 'Think4Ever.KO', language: 'Korean', campaign: 'global' },
  { platform: 'Instagram', id: '17841438524959385', name: 'Think4Ever.GR', language: 'Greek', campaign: 'global' },
  { platform: 'Instagram', id: '17841454816380896', name: 'Think4Ever.SW', language: 'Swedish', campaign: 'global' },
];

module.exports = { SOCIAL_ACCOUNTS };
