import type { NewsletterIssueMetaProps } from '@props/content/newsletter.props';
import { MetaLine } from '@ui/typography/meta-line';

const ISSUE_DATE_FORMAT = new Intl.DateTimeFormat('en-US', {
  day: 'numeric',
  month: 'long',
  timeZone: 'UTC',
  year: 'numeric',
});

const ACCESS_LABELS = {
  paid: 'Paid subscribers',
  public: null,
  subscribers: 'Subscribers',
} as const;

/** Date, reading time and, for gated issues, who the full issue is for. */
export default function NewsletterIssueMeta({
  issue,
}: NewsletterIssueMetaProps) {
  const accessLabel = ACCESS_LABELS[issue.accessLevel];

  return (
    <MetaLine
      as="p"
      size="sm"
      items={[
        <time dateTime={issue.publishedAt} key="published">
          {ISSUE_DATE_FORMAT.format(new Date(issue.publishedAt))}
        </time>,
        `${issue.readingMinutes} min read`,
        accessLabel,
      ]}
    />
  );
}
