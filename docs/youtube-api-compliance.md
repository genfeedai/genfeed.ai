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

## When access ends

`YoutubeDataRetentionService` deletes what Genfeed stored from a channel (Developer
Policies III.D.2.3 and III.E.4.g). The sweep runs every 15 minutes.

- Disconnecting the channel, or deleting its brand, workspace or account, dates the
  deletion 6 days ahead. YouTube allows 7. The token is revoked at Google, and the sweep
  tries again when Google does not confirm.
- When Google answers `invalid_grant`, the deletion is dated 25 days ahead, and never more
  than 28 days after Google last accepted the token. YouTube allows 30 from the removal,
  not from the day Genfeed notices, so connected channels nobody used are checked daily.
  A channel already past that limit is deleted a day later.
- Any other failure dates nothing: Google being down, a missing token or a missing client
  setting. Operators are emailed.
- The same person connecting the channel again in the same brand clears the date at once.
  Another person or brand is a separate consent, and revoking one leaves the other alone
  unless Google ended both.
- Operators are emailed when a deletion fails, and again when it is 6 hours late or when
  Google has not confirmed a channel for 21 days.

[terms]: https://developers.google.com/youtube/terms/api-services-terms-of-service
[policies]: https://developers.google.com/youtube/terms/developer-policies
