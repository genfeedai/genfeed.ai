'use client';
import { APP_ROUTES } from '@genfeedai/contracts/constants';
import { useOrgUrl } from '@hooks/navigation/use-org-url';
import Link from 'next/link';
import { useTranslations } from 'next-intl';

export default function ScheduledPostLink({
  releaseId,
}: {
  releaseId: string;
}) {
  const { href } = useOrgUrl();
  const translate = useTranslations('pages.publishing.release');
  return (
    <Link
      className="text-foreground underline"
      href={href(
        `${APP_ROUTES.PUBLISHING.CALENDAR}?release=${encodeURIComponent(releaseId)}`,
      )}
    >
      {translate('openScheduledPost')}
    </Link>
  );
}
