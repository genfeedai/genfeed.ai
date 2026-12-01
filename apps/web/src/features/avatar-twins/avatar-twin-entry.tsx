'use client';

import { CardVariant } from '@genfeedai/contracts';
import {
  APP_ROUTES,
  LIBRARY_QUERY_KEYS,
  parseLibraryTypeKey,
} from '@genfeedai/contracts/constants';
import { useOrgUrl } from '@hooks/navigation/use-org-url';
import Card from '@ui/card/Card';
import { Button } from '@ui/primitives/button';
import { UserRound } from 'lucide-react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { useTranslations } from 'next-intl';

/**
 * The way into recording a digital twin, shown above the Library while it lists
 * avatars (`?type=avatar`).
 */
export default function AvatarTwinEntry() {
  const translate = useTranslations('pages.library.avatarTwin.entry');
  const { href } = useOrgUrl();
  const searchParams = useSearchParams();

  if (
    parseLibraryTypeKey(searchParams?.get(LIBRARY_QUERY_KEYS.TYPE)) !== 'avatar'
  ) {
    return null;
  }

  return (
    <Card
      bodyClassName="flex-row flex-wrap items-center"
      className="mb-4"
      variant={CardVariant.BORDERED}
    >
      <UserRound aria-hidden="true" className="size-5 shrink-0" />
      <div className="flex min-w-0 flex-1 flex-col">
        <p className="font-medium text-sm">{translate('title')}</p>
        <p className="text-muted-foreground text-sm">{translate('body')}</p>
      </div>
      <Button asChild withWrapper={false}>
        <Link href={href(APP_ROUTES.LIBRARY.AVATAR_TWIN)}>
          {translate('action')}
        </Link>
      </Button>
    </Card>
  );
}
