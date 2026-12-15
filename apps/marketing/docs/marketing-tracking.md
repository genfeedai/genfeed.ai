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

Google Tag Manager (container `GTM-NZDVP7H8`) measures Google Ads and
the public steps of the Christmas Meta campaign. Ad tags and ad click ids are personal data under EU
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
- Christmas: `event_photo_uploaded`, `event_checkout_started` and `event_purchase`
  (with currency, look count, photo count, slug and value when available).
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

## Christmas ads

On the public Christmas landing page, the consent-gated Meta Pixel sends
PageView, Lead and InitiateCheckout. Keep it off every private page. Never
connect the thank-you page's `event_purchase` data layer event to Meta. A
browser tag can include the current URL or referrer. The Stripe `session_id`
in the thank-you URL opens the buyer's photos, and the tokens in photo and film
links grant access to the order.

The marketing site omits the Tag Manager container on private film, photo
and thank-you pages in every locale. Their data layer stays local. These
pages set a no-referrer policy and suppress browser analytics and error
reports. Keep entry to a private order a full document navigation so tags
from an earlier public page cannot follow the buyer into the order.

The worker sends Purchase through Meta's Conversions API after Stripe confirms
the first payment on an order. Retries reuse the order's event ID and payment
time. Extra looks and film add-ons on an already paid order do not trigger
another Purchase. The worker constructs the source URL from the public origin,
an optional supported locale and `/christmas`. It never uses a checkout URL,
referrer or campaign attribution.

Only `genfeed_consent=granted` at checkout grants both `ad_storage` and
`ad_user_data` for this integration. Missing or denied choices skip reporting
even where the browser defaults to granted. The checkout stores the matching
cookies (`_fbp` and `_fbc`, when available), IP and user agent separately from
campaign attribution. The worker sends these with a SHA-256 hash of the
trimmed, lowercased buyer email, the product, paid amount and currency.

Set `META_CAPI_PIXEL_ID` and `META_CAPI_ACCESS_TOKEN` on the workers service.
Reporting stays off if either is missing. For a test purchase, set the optional
`META_CAPI_TEST_EVENT_CODE` from Events Manager and clear it before live traffic.

## AI referrals

Filter public PostHog pageviews and signup CTA events by
`acquisition_channel = AI Assistant` and break them down by `ai_assistant`.
The first landing page's explicit UTM source takes precedence over the external
referrer. The label lasts for that document, including client-side navigation.
A missing source stays unclassified. Ordinary Google referrals cannot identify
AI Overviews. Use Search Console for those impressions and clicks.

The label adds no tracker or storage. A signup CTA measures intent. Completed
signups retain their original first-touch attribution in the app.
