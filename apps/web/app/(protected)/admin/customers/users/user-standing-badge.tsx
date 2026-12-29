import type { IUser } from '@genfeedai/contracts/interfaces';
import { Badge } from '@ui/primitives/badge';
import { useTranslations } from 'next-intl';
import { getUserStanding, type UserStanding } from './user-standing.helpers';

const STANDING_VARIANT = {
  active: 'success',
  banned: 'destructive',
  churned: 'secondary',
} as const satisfies Record<UserStanding, string>;

export default function UserStandingBadge({ user }: { user: IUser }) {
  const translate = useTranslations('pages.adminUsers.standing');
  const standing = getUserStanding(user);
  return (
    <span className="inline-flex flex-wrap gap-1">
      <Badge variant={STANDING_VARIANT[standing]}>{translate(standing)}</Badge>
      {user.deletionRequestedAt ? (
        <Badge variant="destructive">{translate('deletionRequested')}</Badge>
      ) : null}
    </span>
  );
}
