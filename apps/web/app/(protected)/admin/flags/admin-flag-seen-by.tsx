'use client';

import { ButtonSize, ButtonVariant } from '@genfeedai/contracts';
import { APP_ROUTES } from '@genfeedai/contracts/constants';
import { Avatar } from '@ui/primitives/avatar';
import { Badge } from '@ui/primitives/badge';
import { Button } from '@ui/primitives/button';
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from '@ui/primitives/popover';
import Link from 'next/link';
import { useTranslations } from 'next-intl';
import type { AdminFlagSeenByProps } from '@/features/admin/props/admin-flags.props';

/** Organization avatars shown on the trigger; the rest are in the list. */
const STACK_SIZE = 3;

/**
 * Who sees a flag: "No one" while it is off, every cloud organization once it
 * is released, and the preview organizations in between. The trigger opens the
 * organizations, each with why it sees the flag.
 */
export default function AdminFlagSeenBy({
  access,
  audience,
  row,
}: AdminFlagSeenByProps) {
  const translate = useTranslations('pages.adminFlags');

  if (access === 'off') {
    return (
      <span className="text-muted-foreground">{translate('seenBy.noOne')}</span>
    );
  }
  // The row's own switches are known; the organizations come from a second read.
  if (audience === null) {
    return <span className="text-muted-foreground">-</span>;
  }

  const isReleased = access === 'released';
  const organizations = audience.previewOrganizations;
  const label = isReleased
    ? translate('seenBy.everyOrganization', {
        count: audience.organizationCount,
      })
    : translate('seenBy.organizations', { count: organizations.length });

  return (
    <Popover>
      <PopoverTrigger asChild>
        <Button
          ariaLabel={`${translate(`flags.${row.flagKey}.label`)}: ${label}`}
          className="justify-start gap-2"
          size={ButtonSize.SM}
          variant={ButtonVariant.GHOST}
          withWrapper={false}
        >
          {isReleased ? null : (
            <span className="flex gap-1">
              {organizations.slice(0, STACK_SIZE).map((organization) => (
                <Avatar
                  key={organization.id}
                  name={organization.label}
                  size="xs"
                />
              ))}
            </span>
          )}
          <span>{label}</span>
        </Button>
      </PopoverTrigger>
      <PopoverContent align="start" className="w-[26rem] p-2">
        <div className="flex flex-col gap-1">
          <span className="px-2 py-1 text-xs font-medium text-muted-foreground">
            {isReleased
              ? translate('seenBy.releasedTitle', {
                  count: audience.organizationCount,
                })
              : translate('seenBy.previewTitle')}
          </span>
          {isReleased
            ? null
            : organizations.map((organization) => (
                <div
                  className="flex items-center gap-2 rounded px-2 py-1.5"
                  key={organization.id}
                >
                  <Avatar name={organization.label} size="xs" />
                  <span className="flex-1 truncate text-sm">
                    {organization.label}
                  </span>
                  <Badge variant="secondary">
                    {translate(`seenBy.reason.${organization.reason}`)}
                  </Badge>
                </div>
              ))}
          {!isReleased && organizations.length === 0 ? (
            <span className="px-2 py-1 text-sm text-muted-foreground">
              {translate('seenBy.nobodyInPreview')}
            </span>
          ) : null}
          <Button
            asChild
            size={ButtonSize.SM}
            variant={ButtonVariant.SECONDARY}
          >
            <Link href={APP_ROUTES.ADMIN.ORGANIZATIONS}>
              {translate('manageOrganizations')}
            </Link>
          </Button>
        </div>
      </PopoverContent>
    </Popover>
  );
}
