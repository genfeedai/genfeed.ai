import {
  SocialSourcePlatform,
  type STREAMER_CHANNELS,
} from '@genfeedai/contracts';
import { parseXQuotedPostId } from '@genfeedai/contracts/api-types/contracts/x-quote-post.contract';
import type { ISourcePost } from '@genfeedai/contracts/interfaces';

const DAY = 86400000;
const VIDEO_ID = /^[\w-]{11}$/;
const TOPIC =
  /\b(?:AI|agents?|ChatGPT|Claude|Roblox|vibe coding|Codex|Grok|Gemini)\b/gi;
type Post = Pick<
  ISourcePost,
  'externalId' | 'platform' | 'publishedAt' | 'text' | 'metrics' | 'sourceUrl'
>;
type Channel = (typeof STREAMER_CHANNELS)[number];

function age(post: Post, now: number) {
  return now - Date.parse(post.publishedAt ?? '');
}

// Compare with older uploads on the same channel. A young upload must already
// beat the typical total, without extrapolating its first few minutes.
export function rankUploads(channel: Channel, posts: Post[], now: number) {
  const seen = new Set<string>();
  const uploads = posts
    .flatMap((post) => {
      const views = post.metrics?.views;
      const elapsed = age(post, now);
      if (
        post.platform !== SocialSourcePlatform.YOUTUBE ||
        !VIDEO_ID.test(post.externalId) ||
        seen.has(post.externalId) ||
        views === undefined ||
        !Number.isFinite(views) ||
        views < 0 ||
        !(elapsed >= 0 && elapsed < 30 * DAY)
      )
        return [];
      seen.add(post.externalId);
      return [
        {
          id: post.externalId,
          views,
          elapsed,
          title: post.text?.split('\n')[0]?.trim() || post.externalId,
        },
      ];
    })
    .sort((a, b) => a.elapsed - b.elapsed);
  return uploads
    .filter((video) => video.elapsed < 3 * DAY)
    .map((video) => {
      const prior = uploads
        .filter(
          (other) => other.elapsed > video.elapsed && other.elapsed >= DAY,
        )
        .slice(0, 20)
        .map((other) => other.views)
        .sort((a, b) => a - b);
      const mid = Math.floor(prior.length / 2);
      const median =
        prior.length < 5
          ? 0
          : ((prior[mid] ?? 0) +
              (prior[Math.floor((prior.length - 1) / 2)] ?? 0)) /
            2;
      return {
        ...video,
        channel,
        ratio: median > 0 ? video.views / median : null,
        url: `https://www.youtube.com/watch?v=${video.id}`,
      };
    });
}

export type StreamerVideo = ReturnType<typeof rankUploads>[number];

export function quoteOptions(video: StreamerVideo, posts: Post[], now: number) {
  const creator = video.channel.creator;
  const terms = [...new Set(video.title.toLowerCase().match(TOPIC) ?? [])];
  const matches = posts
    .flatMap((post) => {
      const elapsed = age(post, now);
      const id = parseXQuotedPostId(post.sourceUrl);
      const body = post.text?.toLowerCase() ?? '';
      if (
        !id ||
        post.platform !== SocialSourcePlatform.TWITTER ||
        !(elapsed >= 0 && elapsed < 2 * DAY) ||
        !body.includes(creator.toLowerCase())
      )
        return [];
      const topics: string[] = body.match(TOPIC) ?? [];
      const overlap = terms.filter((term) => topics.includes(term)).length;
      if (terms.length && !overlap) return [];
      return [
        {
          elapsed,
          overlap,
          url: `https://x.com/i/status/${id}`,
          text: post.text?.slice(0, 120),
        },
      ];
    })
    .sort((a, b) => b.overlap - a.overlap || a.elapsed - b.elapsed);
  const query = [
    creator,
    ...terms.slice(0, 2),
    '-filter:retweets',
    `since:${new Date(now - 2 * DAY).toISOString().slice(0, 10)}`,
  ].join(' ');
  return {
    suggestion: matches[0],
    search: `https://x.com/search?f=live&q=${encodeURIComponent(query)}`,
  };
}

export function blenderBrief(
  video: StreamerVideo,
  quote: string,
  start: number,
  end: number,
) {
  const quotedPost = parseXQuotedPostId(quote);
  if (
    (quote.trim() && !quotedPost) ||
    !Number.isFinite(start) ||
    !Number.isFinite(end) ||
    start < 0 ||
    end <= start
  )
    return null;
  return {
    source: {
      title: video.title,
      url: video.url,
      channel: video.channel.name,
      startSeconds: start,
      endSeconds: end,
    },
    render: {
      engine: 'CYCLES',
      width: 720,
      height: 1280,
      fps: 24,
      samples: 6,
      denoise: true,
    },
    footage:
      'Attach the reviewed source footage locally before animating. Check audio rights before release.',
    x: { settings: quotedPost ? { quotedPost } : {} },
  };
}
