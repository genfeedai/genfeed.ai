import { formatEnumLabel, formatPlatformLabel } from '@genfeedai/contracts';

// Baseline and breakout records contain identifiers but no post copy.
export function analyticsPostLabel(
  post: {
    platform: string;
    contentType?: string | null;
    publishedAt?: string | null;
  },
  locale?: string,
) {
  const date = post.publishedAt ? new Date(post.publishedAt) : null;
  return [
    formatPlatformLabel(post.platform),
    post.contentType && formatEnumLabel(post.contentType),
    date &&
      Number.isFinite(date.getTime()) &&
      date.toLocaleString(locale, { dateStyle: 'medium', timeStyle: 'short' }),
  ]
    .filter(Boolean)
    .join(' · ');
}
