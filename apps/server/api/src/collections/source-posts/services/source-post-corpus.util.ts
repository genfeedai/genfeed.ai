import type { SourcePostDocument } from '@api/collections/source-posts/schemas/source-post.schema';

/** One collected item as a numbered entry of the weekly corpus prompt. */
export function formatCorpusPost(
  post: SourcePostDocument,
  index: number,
): string {
  const metrics = post.metrics ?? {};
  const metricText = [
    typeof metrics.likes === 'number' ? `${metrics.likes} likes` : undefined,
    typeof metrics.comments === 'number'
      ? `${metrics.comments} comments`
      : undefined,
    typeof metrics.shares === 'number' ? `${metrics.shares} shares` : undefined,
    typeof metrics.views === 'number' ? `${metrics.views} views` : undefined,
  ]
    .filter(Boolean)
    .join(', ');

  return [
    `${index}. ${post.platform} @${post.authorHandle ?? 'unknown'}${
      post.publishedAt
        ? ` (${new Date(post.publishedAt).toISOString().slice(0, 10)})`
        : ''
    }`,
    post.text?.trim() || '(media-only post)',
    metricText ? `Metrics: ${metricText}` : undefined,
    post.sourceUrl ? `Source: ${post.sourceUrl}` : undefined,
  ]
    .filter((line): line is string => Boolean(line))
    .join('\n');
}
