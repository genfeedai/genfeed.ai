# YouTube API compliance

Genfeed uses the YouTube API Services. Google's [YouTube API Services terms][terms]
and [developer policies][policies] bind every feature here, self-hosted and desktop
builds included.

## No downloading from YouTube

Genfeed never downloads, extracts or clips YouTube video from a link. This holds for
every caller: members, the Genfeed agent, MCP clients and API keys. Do not add it
back, not even behind a flag.

- yt-dlp accepts TikTok and Instagram only (`assertYtDlpSource` in the files service).
- Clipping and reference frames work from files in Genfeed storage.
- The Genfeed agent says it can't download from YouTube and asks for the video file.
  It does not reach for another tool or tell someone else how to download it.

Publishing, analytics, comments and embedded players use the official API and stay.

## No metrics of our own from YouTube data

Google does not let an API client create metrics from YouTube data (Developer Policies
III.E.4.h) without the audited Analytics & Reporting amendment (III.L, #11639). A member
signing in with Google is not that permission.

- `areDerivedMetricsPermitted` in `@genfeedai/contracts/analytics` is the one switch. For
  YouTube it turns off engagement rate, typical views, outlier multiples, winners,
  breakouts, performance and virality scores, engagement per hour and content learning.
  Database reads use the matching filters in the API's `derived-metrics.policy.ts`.
- Values stored before the rule are not served either, and a migration clears them.
- YouTube's own counters, their sums, and lists sorted by views or likes stay.
- Turn it on only when the signed amendment is on file.

## The browser extension

The extension reads no YouTube video tiles and puts no badges on YouTube. The release
workflow opens the packed extension on synthetic YouTube, X, Instagram and TikTok pages
(`apps/extension/scripts/verify-store-package.mjs`) and stops if it does.

[terms]: https://developers.google.com/youtube/terms/api-services-terms-of-service
[policies]: https://developers.google.com/youtube/terms/developer-policies
