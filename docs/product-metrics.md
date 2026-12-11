
# Product usage metrics (phase 2)

View: **Product usage**, one per campaign. Data: the `product_usage` and `product_projects` rows of the
PostHog sync (`lib/connectors.js`). When a sync cannot read them, the last good reading stays on screen,
marked as such and cut at its last complete day.

The Executive and the CEO brief read `GET api/product/metrics?cutoff=YYYY-MM-DD` (`lib/productMetrics.js`),
a read-only PostHog reader approved as an exception to memory #111, same pattern as the GA4 range endpoint
(#143). It reuses `POSTHOG_HOST`, `POSTHOG_PROJECT_ID` and `POSTHOG_API_KEY`, caches each cutoff in memory
for 30 minutes, runs at most 2 loads at once and never writes to the database. Both follow the rules below.

- Cutoff: yesterday, calendar days in America/Bogota. Window: `LAUNCH_DATE` through the cutoff.
- Internal accounts: `lib/internal.js` patterns plus its list of team accounts on other domains (compared by
  whole email), always excluded. `qa_probe` events excluded.
- Test sign-ups (2026-12-11): people whose first-touch UTM is a test (`public/js/channels.js` `isTest`) are
  excluded too, in PostHog and in the HubSpot plans and credits.
- No person id or email leaves PostHog; the browser receives per-account rows without identifiers.
- Each request first checks which events exist. A metric whose event has not arrived shows
  **Waiting for event · name**, never zero, and turns on by itself once Product sends the event.

## Definitions in use

| Metric | Definition | Status |
|---|---|---|
| Active users (7 days) | Unique external accounts with `signed_in` in the 7 days ending on the cutoff | Provisional: active = signed in |
| Accounts created | First `account_created` or `$identify` per person created since launch, through the last synced day: the Overview rule, also on the Product usage card since 2026-12-11. Executive and CEO brief use the same rule through the cutoff. Cohorts, daily trend and paid conversion in Product usage count `account_created` per portal account through the cutoff | The card says how many accounts the rest of the page uses |
| Accounts with a project | Unique accounts with at least one `project_created` since launch | Needs event |
| Projects created | One per portal account + `project_id`, on the day of its first `project_created`. `project_id` alone repeats across accounts, so until 2026-12-11 it came out low | Same projects as step 7 of the funnels |
| Avg projects per active user | Projects created in the last 7 days ÷ active users (7 days) | Needs event |
| 7-day activation | First project on day 0–6 after account creation, mature cohorts only | Needs event |
| Credits consumed | Sum of `properties.amount` (`POSTHOG_CREDITS_PROPERTY`) on `credits_consumed` | Needs event |
| Time to first credit use | Median days from account creation to first `credits_consumed` | Needs event |
| Monthly churn | Cancelled in the month among subscriptions active at the start ÷ active at the start | Provisional formula |

## Events Product must send from the backend (#178)

| Event | Required properties |
|---|---|
| `project_created` | `project_id`, account identified as the same PostHog person (`portal_user_id`) |
| `credits_consumed` | `amount` (number), `project_id` if applicable |
| `subscription_started` | `plan`, `plan_is_paid` |
| `subscription_cancelled` | `plan`, `reason` if known |

All events must use the same distinct id as the portal's `posthog.identify`, and test traffic
must carry `qa_probe: true`.

## Known limits

- Subscriptions started before launch are not visible, so "active at start" can be undercounted.
- Same-day start and cancel are read as start first, then cancel.
- Per-account rows are capped at 50,000; the header shows "Partial" if the cap is reached.

## Open questions for the session with David

1. Is "active" any `signed_in`, or a meaningful product action (project opened, credits used)?
2. Churn denominator: subscriptions active at the start of the month, or paid accounts only?
3. Do downgrades to free count as cancellations?
4. Retention D1/D7: calendar days or 24-hour windows?
5. Does the daily platform-usage board (requested Oct 27) belong in this phase?
