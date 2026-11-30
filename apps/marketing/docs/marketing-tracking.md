# Website marketing tracking

## Why two trackers

PostHog is the product analytics tracker. It is cookieless and anonymous, so the
site needs no consent banner for it (`src/analytics/posthog-client.ts`).

Google Tag Manager (container `GTM-NZDVP7H8`) exists only so Google Ads
campaigns can be measured. Ad tags and ad click ids are personal data under EU
rules, so the container installs with Consent Mode v2 and every storage type
denied (`ad_storage`, `ad_user_data`, `ad_personalization`,
`analytics_storage`). Nothing is stored on the device until a consent mechanism
sends `gtag('consent', 'update', ...)`. `url_passthrough` keeps the ad click id
in links meanwhile, and `ads_data_redaction` strips it from Google requests.

## Where it loads

`AppHtmlDocument` takes `googleTagManagerId` (marketing and the app pass the
same constant). The loader runs in the browser only on `*.genfeed.ai`, so
self-hosted and desktop builds never contact Google. The `<noscript>` iframe is
rendered by the server on Cloud builds only. The container id is public and
hardcoded; there is no flag for it.

The marketing site and `app.genfeed.ai` are different origins. Cross-domain
linking and the Google Ads conversion tags are configured in the GTM container,
not in code.

## Data layer events

Only these reach `window.dataLayer`, with no identity or free text:

- Marketing: `start_signup`, `book_call` (with `action`, `trackingName`).
- App: `signup_completed` (with `hasPlanIntent`) and `checkout_completed`
  (with `checkoutKind`).

Add an event to the allowlist next to its PostHog capture, not in a component.

## Open decision

There is no consent banner, so Google tags run on denied defaults: no cookies,
and Ads conversions are modeled rather than counted. A banner that grants
consent is a product decision tracked on the pull request that introduced this.
