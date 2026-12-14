import { readRecord } from '@genfeedai/utils/data/extract.util';
import {
  buildSystemEmailHtml,
  escapeSystemEmailHtml,
} from '@helpers/email/system-email.helper';

export type Brief = { hit: string; flop: string; nextPost: string };
export type MeasuredPost = {
  postId: string;
  totalComments: number;
  metricAvailability: unknown;
  post: { description: string; platform: string | null; category: string };
};

export function localClock(now: Date, timezone: string) {
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: timezone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(now);
  const part = (key: string) => parts.find((p) => p.type === key)?.value;
  return {
    day: `${part('year')}-${part('month')}-${part('day')}`,
    time: `${part('hour')}:${part('minute')}`,
  };
}

// Compare one signal shared by the networks. Missing measurements aren't zero.
export function buildDailyBrief(posts: MeasuredPost[]): Brief {
  const ranked = posts
    .filter((row) => {
      const availability = readRecord(row.metricAvailability).comments;
      return (
        (availability === undefined || availability === 'observed') &&
        row.totalComments >= 0
      );
    })
    .sort((a, b) => b.totalComments - a.totalComments);
  const first = ranked[0],
    last = ranked.at(-1);
  if (!first || !last)
    return {
      hit: 'No measured posts in the past day.',
      flop: 'There is no comparison yet.',
      nextPost: 'Ask your audience which problem they want you to solve next.',
    };
  const label = (row: MeasuredPost) =>
    `${row.post.platform ?? 'Post'} · ${row.post.description.trim().slice(0, 100) || row.post.category.toLowerCase()} (${row.totalComments} ${row.totalComments === 1 ? 'comment' : 'comments'})`;
  const tied = first.totalComments === last.totalComments;
  return {
    hit:
      first.totalComments > 0
        ? label(first)
        : 'No measured post received a comment.',
    flop:
      first === last
        ? 'Only one post has a comment count.'
        : tied
          ? 'The posts drew the same number of comments.'
          : label(last),
    nextPost:
      first.totalComments > 0
        ? `Try another ${first.post.category.toLowerCase()} post on ${first.post.platform ?? 'the same channel'}. Answer a question from the discussion and ask for another example.`
        : 'Try a specific question with two choices and ask readers to explain their pick.',
  };
}

export function dailyBriefEmail(brief: Brief, destinationUrl: string) {
  const bodyHtml = [
    ['What hit', brief.hit],
    ['What flopped', brief.flop],
    ['What to post next', brief.nextPost],
  ]
    .map(
      ([heading, text]) =>
        `<h3>${heading}</h3><p>${escapeSystemEmailHtml(text)}</p>`,
    )
    .join('');
  return buildSystemEmailHtml({
    title: "Today's brief",
    bodyHtml,
    action: { label: 'Open Analytics', url: destinationUrl },
    footerNote: 'Manage your daily brief in Analytics Overview.',
  }).replaceAll(escapeSystemEmailHtml(destinationUrl), '{{emailActionUrl}}');
}
