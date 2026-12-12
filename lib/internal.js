'use strict';
// One internal/test-account rule for every source. A person is internal when their email,
// company or name contains any pattern (case-insensitive). Defaults: think4ever, moadbus, t4e.
// INTERNAL_PATTERNS replaces the defaults; the older INTERNAL_DOMAINS / INTERNAL_COMPANIES
// variables still add patterns so existing deployments keep excluding what they did.
const DEFAULT_PATTERNS = ['think4ever', 'moadbus', 't4e'];
// Patterns are embedded in HogQL, so only plain domain/company characters are accepted.
// At least 3 characters: a one-letter pattern would mark almost everyone internal.
const SAFE = /^[a-z0-9][a-z0-9 .@_-]{2,99}$/;

const list = (v) => String(v || '').split(',').map((s) => s.trim().toLowerCase()).filter(Boolean);
const base = list(process.env.INTERNAL_PATTERNS);
const PATTERNS = [...new Set([...(base.length ? base : DEFAULT_PATTERNS), ...list(process.env.INTERNAL_DOMAINS), ...list(process.env.INTERNAL_COMPANIES)])]
  .filter((p) => SAFE.test(p))
  // 'think4ever.com' adds nothing once 'think4ever' is a pattern.
  .filter((p, _, all) => !all.some((q) => q !== p && p.includes(q)));

// Team members who use a personal or other company's email (confirmed 2026-12-11). Compared with the whole email, never as
// a pattern: nanduri@gmail.com is also the end of a different person's address. Not shown on any page.
const ACCOUNTS = [
  'amar.nanduri1@gmail.com', 'nanduri@gmail.com',
  'amarnath.nanduri@mpaynetwork.com', 'amarnath.nanduri2@mpaynetwork.com', 'amarnath.nanduri3@mpaynetwork.com',
  'jguttierrezz12@gmail.com',
];

function isInternal({ email, company, name } = {}) {
  const text = [email, company, name].map((v) => String(v || '').toLowerCase()).join(' ');
  return ACCOUNTS.includes(String(email || '').trim().toLowerCase()) || PATTERNS.some((p) => text.includes(p));
}

// HogQL boolean: one of the accounts, or any pattern inside email + company + name.
function hogql({ email, company, name }) {
  const text = `lower(concat(${email}, ' ', ${company}, ' ', ${name}))`;
  const accounts = `lower(${email}) IN (${ACCOUNTS.map((a) => `'${a}'`).join(', ')})`;
  return `(${[...PATTERNS.map((p) => `position(${text}, '${p}') > 0`), accounts].join(' OR ')})`;
}

// Person-property filters for saved PostHog funnel queries.
function posthogPersonFilters() {
  return [...PATTERNS.flatMap((p) => ['email', 'company', 'name'].map((key) => ({ key, type: 'person', operator: 'not_icontains', value: [p] }))),
    { key: 'email', type: 'person', operator: 'is_not', value: ACCOUNTS }];
}

module.exports = { PATTERNS, ACCOUNTS, DEFAULT_PATTERNS, isInternal, hogql, posthogPersonFilters };
