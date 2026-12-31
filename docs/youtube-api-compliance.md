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

[terms]: https://developers.google.com/youtube/terms/api-services-terms-of-service
[policies]: https://developers.google.com/youtube/terms/developer-policies
