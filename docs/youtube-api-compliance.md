# YouTube API compliance

Genfeed uses the YouTube API Services. Google's [YouTube API Services terms][terms]
and [developer policies][policies] bind every feature here, self-hosted and desktop
builds included.

## When access ends

`YoutubeDataRetentionService` deletes what Genfeed stored from a channel (Developer
Policies III.D.2.3 and III.E.4.g). The sweep runs every 15 minutes.

- Disconnecting the channel, or deleting its brand, workspace or account, dates the
  deletion 6 days ahead. YouTube allows 7. The next sweep revokes the token at Google,
  and tries again when Google does not confirm.
- A request to delete an account covers the workspaces nobody else uses. A workspace with
  another active member keeps its channels.
- When Google answers `invalid_grant`, the deletion is dated 25 days ahead, and never more
  than 28 days after Google last accepted the token. YouTube allows 30 from the removal,
  not from the day Genfeed notices, so connected channels nobody used are checked daily.
  A channel already past that limit is deleted a day later.
- What members sent from Genfeed is not deleted: posts, replies and likes stay, with their
  text, video id and YouTube link. Their YouTube numbers go, and no job asks YouTube about them again.
  Comments, imported videos and numbers read from YouTube are emptied or deleted.
- Any other failure of that check dates nothing: Google being down, a missing token or a
  missing client setting. Operators are emailed. A disconnect keeps its date whatever
  Google answers.
- The same person connecting the channel again in the same brand clears the date at once.
  Another person or brand is a separate consent.
- A disconnect does not revoke at Google while the same channel is still connected somewhere
  else in Genfeed: revoking removes the whole Google grant and could end that connection.
  Genfeed still deletes its own copy of the token, and the data on its date.
- Operators are emailed when a deletion fails, and again when it is 6 hours late or when
  Google has not confirmed a channel for 21 days.

## Data Genfeed reads for research

YouTube allows 30 days for data that is not read again (III.E.4.c and III.E.4.d). The same
sweep acts 28 days after the last read, hidden and historical rows included:

- YouTube trends, trending videos and their source references are deleted. A video still
  trending is read again and stays.
- Videos of followed channels and listening evidence are emptied: the row stays, hidden,
  with no title, text, link, creator or numbers. Likes and replies members sent, their posts,
  and listening themes with their review stay.
- A followed channel whose videos were emptied reads its latest videos again on the next
  sync.

Copies inside remix runs are not covered yet.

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
