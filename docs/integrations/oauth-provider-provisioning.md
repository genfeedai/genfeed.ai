# OAuth provider provisioning runbook

This runbook covers provider application setup for the integrations listed
below. The [Connect catalog](../../packages/helpers/src/oauth/oauth-connect-platforms.ts)
lists all tiles and their connection methods. One Google Ads connection also
covers YouTube campaigns. Reddit remains hidden pending Data API approval.

Runtime environment keys are defined by `packages/config/src/schemas/social.schema.ts`
and `packages/config/src/schemas/google-oauth.schema.ts`, then copied from the
root environment by `scripts/env-spec.ts`. Check those files before changing a
provider's products, scopes, or callback.

## Secret and environment handling

- Never commit credentials or paste their values into an issue, pull request,
  log, screenshot, or support ticket.
- For a source checkout, edit only the repository-root `.env.local`, run
  `bun run env:sync local`, and restart the API. Generated app-level env files
  are mirrors and must not be edited directly.
- For a release bundle or hosted deployment, use that deployment's secret
  manager and the same environment-key names. Roll or restart the API after a
  value changes.
- Use separate development and production provider apps when the provider
  supports it. Otherwise, register both callbacks on the same app.
- Redirect URIs must match exactly, including scheme, host, path, port, and
  trailing-slash behavior.

The canonical app origins are:

| Environment | App origin |
| --- | --- |
| Genfeed production | `https://app.genfeed.ai` |
| Source-checkout development | `https://app.genfeed.localhost` |
| Self-hosted deployment | The public origin serving the Genfeed app |

## Callback and API matrix

Every Connect endpoint is `POST /v1/services/{service}/connect`; every callback
is handled by the app and then verified through
`POST /v1/services/{service}/verify`.

| Connect tile | Credential provider | Service | Callback path |
| --- | --- | --- | --- |
| X | X | `twitter` | `/oauth/twitter` |
| Instagram | Meta | `instagram` | `/oauth/instagram` |
| Facebook, Meta Ads | Meta | `facebook` | `/oauth/facebook` |
| LinkedIn | LinkedIn | `linkedin` | `/oauth/linkedin` |
| Threads | Meta | `threads` | `/oauth/threads` |
| YouTube | Google | `youtube` | `/oauth/youtube` |
| TikTok | TikTok | `tiktok` | `/oauth/tiktok` |
| Restream | Restream | `restream` | `/oauth/restream` |
| Fanvue | Fanvue | `fanvue` | `/oauth/fanvue` |
| Google Ads, YouTube Ads | Google Ads | `google-ads` | `/oauth/google-ads` |
| TikTok Ads | TikTok Ads | `tiktok-ads` | `/oauth/tiktok-ads` |

Meta Ads reuses the Facebook credential and its ads scopes. YouTube Ads reuses
the Google Ads credential because YouTube campaigns are managed through Google
Ads. Google sign-in, YouTube, Google Ads, and Search Console share one Google
Cloud web client through `GOOGLE_OAUTH_CLIENT_ID` and
`GOOGLE_OAUTH_CLIENT_SECRET`; each connector still has its own redirect URI.
TikTok and TikTok Ads derive their callbacks from `GENFEEDAI_APP_URL`; every
other row uses the provider-specific redirect environment key listed below.

## Provider setup

### X

1. Create a Web App in the [X Developer Console](https://developer.x.com/en/portal/dashboard)
   and enable OAuth 2.0 Authorization Code with PKCE.
2. Register `{APP_ORIGIN}/oauth/twitter` exactly.
3. Enable the permissions represented by the scopes Genfeed requests:
   `tweet.read`, `tweet.write`, `users.read`, `media.write`, and
   `offline.access`.
4. Set `TWITTER_CLIENT_ID`, `TWITTER_CLIENT_SECRET`, `TWITTER_REDIRECT_URI`,
   `TWITTER_BEARER_TOKEN`, `TWITTER_CONSUMER_KEY`, and
   `TWITTER_CONSUMER_SECRET`.

Reference: [X developer apps](https://docs.x.com/fundamentals/developer-apps).

### Meta API version

Verified against Meta documentation on October 7, 2026: the latest Graph and
Marketing API release is `v26.0` (July 29, 2026). Marketing API `v24.0` ended
availability on October 6, 2026; its separate Graph API support window does
not extend Marketing API availability.

Facebook and Instagram Graph/OAuth defaults and the Meta Ads provider catalog
use `v26.0`. Set `FACEBOOK_API_VERSION=v26.0` and
`INSTAGRAM_API_VERSION=v26.0` in existing deployments and restart the API;
explicit environment values override the Graph defaults. Meta Ads request URLs
are pinned independently to `v26.0`.

The v26 migration requires an explicit `targeting_automation.advantage_audience`
for HEC-F ad sets with constrained, relaxable targeting. Genfeed sends `0` when
creating ad sets to retain the specified audience constraints. Updates leave
the existing audience automation setting unchanged. Genfeed does not request
the removed Delivery Estimate fields, Explore/Messenger Stories placements,
Commerce Order Management endpoints, poll creatives, or `applink_treatment`.

References: [Meta API version availability](https://developers.facebook.com/docs/graph-api/changelog/),
[v25.0 changes](https://developers.facebook.com/docs/graph-api/changelog/version25.0/),
and [v26.0 migration changes](https://developers.facebook.com/docs/graph-api/changelog/version26.0/).

### Instagram

1. Create a Meta app in the [Meta App Dashboard](https://developers.facebook.com/apps/)
   owned by a business portfolio, with the use case "Manage messaging &
   content on Instagram" (Instagram API with Unified Login). Customers sign in
   with Instagram or Facebook credentials; no Facebook Page is required.
2. Under that use case, "API setup with Unified login", create a
   configuration for an Instagram account asset. It must carry the
   permissions in `INSTAGRAM_UNIFIED_LOGIN_PERMISSIONS`
   (`packages/integrations/src/constants.ts`): `instagram_basic`,
   `instagram_content_publish`, `instagram_manage_comments`,
   `instagram_manage_insights`, and `instagram_manage_messages`. Set its
   redirect URL to `{APP_ORIGIN}/oauth/instagram` and record the
   configuration's `config_id` (not a secret). Permissions are not sent on the
   login URL; the configuration decides them.
3. Direct messages need `instagram_manage_messages`; private replies to
   comments need `instagram_manage_comments` and `instagram_manage_messages`.
   Direct messages are read from the account's `conversations` edge (fetched
   by the Messages Sync button and, once the webhook below is registered,
   whenever Meta reports a new inbound message). Advanced Access on the
   `instagram_*` permissions carries over from the Facebook Login setup; it is
   not requested again.
4. Add operator/test accounts while the Meta app is in development mode. Live
   use requires the applicable permissions to pass Meta App Review.
5. Set `INSTAGRAM_APP_ID`, `INSTAGRAM_APP_SECRET`, `INSTAGRAM_CONFIG_ID`,
   `INSTAGRAM_REDIRECT_URI`, `INSTAGRAM_API_VERSION`, and
   `INSTAGRAM_GRAPH_URL=https://graph.facebook.com`. Use the Meta app ID and
   secret, not an Instagram app ID or secret.
6. Optional real-time Direct messages: choose a random string for
   `INSTAGRAM_WEBHOOK_VERIFY_TOKEN`, then in the Meta app dashboard register
   `{API_ORIGIN}/v1/webhooks/instagram` as the Instagram webhook callback with
   that verify token and subscribe the `messages` field. Deliveries are
   checked against `INSTAGRAM_APP_SECRET` (or `FACEBOOK_APP_SECRET`). Genfeed
   subscribes each Instagram account to the app when it is connected, so
   accounts connected earlier must reconnect. Register the callback under
   "Configure webhooks" on the "API setup with Unified login" tab, not on
   "API setup with Instagram login": Genfeed does not use that setup, and
   deliveries from it are not processed. If the callback was ever registered
   there, remove it and turn off the webhook subscription of each account
   listed on that tab. Meta only delivers webhooks for people without an app
   role once the app is live and the messaging permissions are approved.
7. Hashtag trends use Instagram's official hashtag search, which needs the
   **Instagram Public Content Access** feature (App Review and business
   verification; the review recording shows a hashtag searched on the Trends
   page and its media shown). Genfeed reads the top media of the hashtags a
   brand tracks in its trend preferences (then its keywords) through
   `ig_hashtag_search` and `top_media`, and stores that media as the trend's
   preview, so no scraper is asked for those hashtags. Meta lets one account
   query 30 unique hashtags in any rolling 7 days: Genfeed counts them per
   connected account and spends at most 5 a refresh, hashtags already queried
   this week first. An app without the feature records `access_required`, and
   a spent week records `budget_exhausted`, in trend refresh health; neither
   counts as a healthy refresh. Instagram does not return `media_url` for
   albums, video with licensed audio, or reels with downloads off, so those
   items show their permalink only.

### Facebook and Meta Ads

1. In the Meta app, configure Facebook Login and add the Marketing API when
   Meta Ads is in scope.
2. Add `{APP_ORIGIN}/oauth/facebook` to the valid OAuth redirect URIs.
3. Request the scopes used by Genfeed (`FACEBOOK_OAUTH_SCOPES` in
   `packages/integrations/src/constants.ts`): `ads_management`, `ads_read`,
   `public_profile`, `email`, `pages_show_list`, `pages_manage_posts`,
   `pages_read_engagement`, `pages_manage_metadata`,
   `pages_manage_engagement`, `pages_messaging`, `pages_read_user_content`,
   and `read_insights`.
4. Complete business verification and App Review for permissions that require
   them before enabling the connection for non-test users.
5. A Facebook credential is one Page. When the connecting account manages one
   Page it connects at once; with several, the callback page lists them and each
   ticked Page becomes its own credential. A connection with no Page keeps the
   user-level token (enough for Meta Ads) but cannot publish.
6. Set `FACEBOOK_APP_ID`, `FACEBOOK_APP_SECRET`, `FACEBOOK_REDIRECT_URI`,
   `FACEBOOK_API_VERSION`, and
   `FACEBOOK_GRAPH_URL=https://graph.facebook.com`.
7. Page comments reach Messages by webhook. In the Meta app dashboard, under
   Webhooks, choose the **Page** object, register
   `{API_ORIGIN}/v1/webhooks/facebook` as its callback with the same
   `INSTAGRAM_WEBHOOK_VERIFY_TOKEN` as the Instagram callback (the app keeps one
   verify token for every webhook object), and subscribe the `feed` and
   `messages` fields. Deliveries are checked against `FACEBOOK_APP_SECRET`. Genfeed subscribes each
   Page to the app when it is connected; the Messages Sync button repeats the
   subscription, so Pages connected earlier pick it up on their next sync. The
   subscription needs `pages_manage_metadata`; without it Sync stores the
   comments and asks the user to reconnect. The webhook only says which Page
   has a new comment: the comment itself is read back from Graph, so it follows
   the same path as a manual sync. Replies from Messages post as the Page and
   need `pages_manage_engagement`.

   Messenger messages arrive the same way: the `messages` webhook says which
   Page was written to and the Sync reads its conversations from Graph, so a
   message is stored once whichever path finds it. Reading and answering
   Messenger needs `pages_messaging`; a Page connected without it still syncs
   comments, then asks the user to reconnect. Genfeed answers as a `RESPONSE`,
   which Meta allows only within 24 hours of the person's last message, so a
   reply after that is refused with the reason instead of failing at Meta.

8. Live video is off until Meta approves `publish_video`. Setting
   `IS_FACEBOOK_LIVE_OFFERED` in
   `packages/contracts/src/constants/facebook.constant.ts` to `true` requests
   the permission at sign-in and shows a **Go live** action for a connected
   Facebook Page on the brand's Accounts page. The action creates a live video on the Page
   (`POST /{page}/live_videos`, which needs `publish_video`) and shows the
   stream address and key once, to paste into an encoder. **End live video**
   stops the broadcast. The video is stored as a published post (its
   `externalId` is the live video id) and its final state and end time are kept
   in the post's target settings. The stream key is never stored or logged. A
   Page connected without `publish_video` is asked to reconnect before any call.

### LinkedIn

1. Create an app in the [LinkedIn Developer Portal](https://www.linkedin.com/developers/apps).
2. Add `{APP_ORIGIN}/oauth/linkedin` on the Auth tab.
3. Add the **Sign In with LinkedIn using OpenID Connect** and
   **Share on LinkedIn** products. Genfeed requests `openid`, `profile`,
   `email`, and `w_member_social`.
4. Set `LINKEDIN_CLIENT_ID`, `LINKEDIN_CLIENT_SECRET`, and
   `LINKEDIN_REDIRECT_URI`.

References: [LinkedIn API access](https://learn.microsoft.com/en-us/linkedin/shared/authentication/getting-access)
and [Share on LinkedIn](https://learn.microsoft.com/en-us/linkedin/consumer/integrations/self-serve/share-on-linkedin).

### Threads

1. Create or open a Meta app and add the Threads API use case.
2. Register `{APP_ORIGIN}/oauth/threads` exactly.
3. Set the deauthorize callback URL to
   `{API_ORIGIN}/v1/services/threads/deauthorize` and the data deletion request
   URL to `{API_ORIGIN}/v1/services/threads/data-deletion`. Both callbacks
   validate Meta's `signed_request` with `THREADS_CLIENT_SECRET`; never append
   the secret to either URL.
4. Request `threads_basic`, `threads_content_publish`,
   `threads_manage_insights`, `threads_manage_replies`, and
   `threads_read_replies`.
5. Add the test account while the app is in development mode and complete the
   required Threads review before production use.
6. Set `THREADS_CLIENT_ID`, `THREADS_CLIENT_SECRET`, `THREADS_REDIRECT_URI`,
   `THREADS_API_VERSION`, and `THREADS_GRAPH_URL=https://graph.threads.net`.
7. Replies reach Messages through a sync (`POST messages/threads/sync`, the
   Sync button): the account's recent posts are read with their replies
   (`threads_read_replies`), and an answer from Messages is published with
   `reply_to_id` (`threads_manage_replies`). Threads has no webhook wired here,
   so replies arrive on sync. An account connected before the reply scopes were
   requested is asked to reconnect when Threads refuses the call.
8. Following a Threads keyword search needs the optional
   `threads_keyword_search` permission, which has its own Meta app review.
   Genfeed requests it only when the connect call sends
   `isKeywordSearchRequested: true`. Until Meta approves the app for it, a
   search returns only the connected account's own posts. An account connected
   without the permission must reconnect. Meta allows 2,200 searches per
   account in 24 hours.

Reference: [Threads API getting started](https://developers.facebook.com/docs/threads/get-started).

### YouTube

1. Create a project in the [Google Cloud Console](https://console.cloud.google.com/apis/credentials)
   and enable YouTube Data API v3 and YouTube Analytics API.
2. Configure the OAuth consent screen, then create a Web application OAuth
   client with `{APP_ORIGIN}/oauth/youtube` as an authorized redirect URI.
3. Genfeed requests only
   `https://www.googleapis.com/auth/youtube.force-ssl` (uploads, playlists,
   comments, and live chat) and
   `https://www.googleapis.com/auth/yt-analytics.readonly`. Both are sensitive
   scopes: declare them under Google Auth Platform → Data access and complete
   Google OAuth verification before production use. Until then Google shows the
   unverified-app screen and caps the project at 100 lifetime users.
4. Set the shared `GOOGLE_OAUTH_CLIENT_ID` and
   `GOOGLE_OAUTH_CLIENT_SECRET`, plus `YOUTUBE_REDIRECT_URI`.
   `YOUTUBE_API_KEY` is optional for public reads. If the same client also
   powers Google sign-in, Google Ads, or Search Console, register all enabled
   callbacks on that client.

Reference: [YouTube authorization credentials](https://developers.google.com/youtube/registering_an_application).

### TikTok

1. Create an app in [TikTok for Developers](https://developers.tiktok.com/)
   with Login Kit and Content Posting API.
2. Register `{APP_ORIGIN}/oauth/tiktok`. This value is derived from
   `GENFEEDAI_APP_URL`, so the provider registration and app origin must agree.
3. Request `user.info.basic`, `user.info.stats`, `user.info.profile`,
   `video.list`, `video.upload`, and `video.publish`.
4. Submit the app for TikTok app review with a demo video for each product and
   scope, and apply for the Content Posting API audit. Until the audit
   passes, posts made through Direct Post are restricted to private viewing.
   TikTok direct messages and comments are not read or sent by Genfeed.
5. Set `TIKTOK_CLIENT_KEY` and `TIKTOK_CLIENT_SECRET`.

References: [TikTok scopes](https://developers.tiktok.com/docs/en/tiktok-api-scopes)
and [Direct Post setup](https://developers.tiktok.com/docs/en/content-posting-api-get-started).

### Restream

1. Create an app in [Restream Applications](https://developers.restream.io/apps).
2. Register `{APP_ORIGIN}/oauth/restream`.
3. Enable the `profile.read` and `chat.read` scopes.
4. Set `RESTREAM_CLIENT_ID`, `RESTREAM_CLIENT_SECRET`, and
   `RESTREAM_REDIRECT_URI`.

Reference: [Restream authentication](https://developers.restream.io/authentication/authorize-dialog).

### Fanvue

1. Use a KYC-complete creator account to create an OAuth app in the Fanvue
   Builder area. Save the client secret immediately; Fanvue displays it once.
2. Register `{APP_ORIGIN}/oauth/fanvue` and enable PKCE.
3. Configure the scopes requested by Genfeed: `openid`, `offline_access`,
   `offline`, `read:self`, `read:media`, `write:media`, and `write:post`.
4. Set `FANVUE_CLIENT_ID`, `FANVUE_CLIENT_SECRET`, and
   `FANVUE_REDIRECT_URI`.

References: [Fanvue OAuth implementation](https://api.fanvue.com/docs/authentication/implementation-guide)
and [testing an app](https://api.fanvue.com/docs/introduction/testing-your-app).

### Google Ads and YouTube Ads

1. Create a Web application OAuth client in the
   [Google Cloud Console](https://console.cloud.google.com/apis/credentials),
   enable Google Ads API, and register `{APP_ORIGIN}/oauth/google-ads`.
2. Configure the OAuth consent screen for the restricted
   `https://www.googleapis.com/auth/adwords` scope and complete verification
   before production use.
3. Obtain a developer token from the
   [Google Ads API Center](https://ads.google.com/aw/apicenter). OAuth client
   credentials alone are not enough to call Google Ads API.
4. Set the shared `GOOGLE_OAUTH_CLIENT_ID` and
   `GOOGLE_OAUTH_CLIENT_SECRET`, plus `GOOGLE_ADS_REDIRECT_URI` and
   `GOOGLE_ADS_DEVELOPER_TOKEN`. Do not create connector-specific Google OAuth
   aliases; the shared client is the canonical credential.

Reference: [Google Ads OAuth](https://developers.google.com/google-ads/api/docs/oauth/overview).

### TikTok Ads

1. Create an app in [TikTok API for Business](https://business-api.tiktok.com/portal).
   It is a different app from the TikTok for Developers one above, which keeps
   serving posting and organic analytics.
2. Register `{APP_ORIGIN}/oauth/tiktok-ads` as the advertiser redirect URL. This
   value is derived from `GENFEEDAI_APP_URL`.
3. Request the ad account, campaign, ad group, ad, creative, and reporting
   permissions, then submit the app. Connecting does not work before TikTok
   approves it.
4. Set `TIKTOK_ADS_APP_ID` and `TIKTOK_ADS_APP_SECRET`.

## Reddit: deferred provider

Reddit has an OAuth route but is deliberately absent from the Connect catalog
until approved Data API access exists. Do not expose the tile merely because
credentials are present.

1. Obtain Reddit approval for the intended commercial, per-user publishing use
   case before treating app registration as sufficient.
2. Create a web app in [Reddit app preferences](https://www.reddit.com/prefs/apps)
   and register `{APP_ORIGIN}/oauth/reddit`.
3. Genfeed requests `identity`, `submit` and `edit` with permanent access. `edit` lets Genfeed change the body of a text post (`/api/editusertext`); an account that connected without it reconnects once to edit.
4. Set `REDDIT_CLIENT_ID`, `REDDIT_CLIENT_SECRET`, `REDDIT_REDIRECT_URI`, and
   an identifying `REDDIT_USER_AGENT`.

Reference: [Reddit Data API Terms](https://redditinc.com/policies/data-api-terms).

## Smoke-test contract

Run this once for each configured provider and environment:

1. Confirm the provider app has the exact callback and required products or
   scopes configured.
2. Confirm the deployment has every required environment key without printing
   its value. Sync and restart or roll the API after a change.
3. From a brand's Connect menu, select the provider. The browser must reach the
   provider consent screen with the intended app identity.
4. Approve with an eligible test or production account. The provider must
   return to `/oauth/{provider}` with `code` and `state`, and Genfeed must mark
   the brand credential connected.
5. Run one provider-specific proof:
   - Social/video publishing: publish a clearly identified test item and remove
     it afterward when the provider supports deletion.
   - Meta Ads: list accessible ad accounts through the Facebook credential.
   - Google Ads and YouTube Ads: list accessible customers with the developer
     token; do not create or spend against a campaign for this smoke test.
   - Restream: load the connected profile and open the authorized chat path.
   - Fanvue: load the connected creator profile before attempting a test post.
6. Record only the provider, environment, UTC timestamp, release SHA, account
   class, granted-scope result, and observable outcome. Never record app IDs,
   authorization codes, tokens, or secrets.

## Failure guide

- Immediate Genfeed `503`: a required setting is absent, blank, or a known
  placeholder. Fix the deployment configuration before retrying.
- Provider rejects the callback: compare the registered and generated redirect
  URI byte-for-byte.
- Consent is unavailable: confirm the operator is a provider-app tester or the
  app and scopes have passed the provider's production review.
- Verify fails after consent: start a new connection. Authorization codes are
  single-use; also confirm the same redirect URI was used for authorization
  and token exchange.
- OAuth succeeds but the proof call fails: compare the granted scopes with the
  current controller scope list and the provider product/access tier.
