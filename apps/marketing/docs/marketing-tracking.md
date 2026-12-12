# Website marketing tracking

## Why two trackers

PostHog is the product analytics tracker. On the marketing site it is
cookieless and anonymous (`cookieless_mode: 'always'`, `person_profiles:
'never'`), so the site needs no consent banner for it
(`src/analytics/posthog-client.ts`).

The app (`apps/web`) is different: it identifies the signed-in account and sets
the account email, name and organization id as PostHog person properties
(#12105), and it keeps posthog-js's default persistence (local storage and a
cookie). A visitor who declined in the consent banner (`genfeed_consent=denied`)
and every internal `@genfeed.ai` account stay id-only. The privacy page's
Product analytics section says so; change both together. Deleting a person is a
manual step: email requests to privacy@genfeed.ai, then delete the person in
the PostHog project (People, the person, Delete).

Google Tag Manager (container `GTM-NZDVP7H8`) exists only so Google Ads
campaigns can be measured. Ad tags and ad click ids are personal data under EU
rules, so consent is asked where the law asks for it (decision 2026-11-30):

- EEA, UK and Switzerland: Consent Mode v2 starts with `ad_storage`,
  `ad_user_data`, `ad_personalization` and `analytics_storage` denied. The
  visitor chooses in the consent banner; Accept grants all four, Decline keeps
  them denied.
- Everywhere else: granted by default, no banner.
- `url_passthrough` keeps the ad click id in links while `ad_storage` is
  denied, and `ads_data_redaction` strips it from Google Ads requests.

The answer is one first-party cookie, `genfeed_consent`, on `.genfeed.ai`, so a
visitor answers once for the site and the app. The footer's "Privacy choices"
reopens the banner. The banner shows when `/api/consent-region` (country from
Vercel's `x-vercel-ip-country`; unknown counts as inside the region) says yes.
Google applies its own region split for the defaults from the visitor's IP, so
the banner and the defaults can disagree only at the edges.

## Where it loads

`AppHtmlDocument` takes `googleTagManagerId` (marketing and the app pass the
same constant). The loader and the banner run in the browser only on
`*.genfeed.ai`, so self-hosted and desktop builds never contact Google. The
`<noscript>` iframe is rendered by the server on Cloud builds only and cannot
honor Consent Mode. The container id is public and hardcoded; there is no flag
for it.

The marketing site and `app.genfeed.ai` are different origins. Cross-domain
linking and the Google Ads conversion tags are configured in the GTM container,
not in code.

## Data layer events

Only these reach `window.dataLayer`, with no identity or free text:

- Marketing: `start_signup`, `book_call` (with `action`, `trackingName`).
- App: `signup_completed` (with `hasPlanIntent`) and `checkout_completed`
  (with `checkoutKind`).

Add an event to the allowlist next to its PostHog capture, not in a component.

## Christmas films

The poster view emits `event_preview_viewed` after the watermarked image is available.
The film upload, preview, checkout and purchase use the existing consent-aware
data layer. The product code is `film`. Checkout and purchase include the tier,
comma-separated add-on codes, currency and value. The purchase amount belongs
to the confirmed Checkout session, including for follow-up purchases. Keep
private links, names, email, answers, photos and Stripe identifiers out of
event properties.
