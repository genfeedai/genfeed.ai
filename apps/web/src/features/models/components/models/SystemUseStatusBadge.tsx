import { SystemModelPinStatus } from '@genfeedai/contracts';
import { Badge } from '@ui/primitives/badge';
import { useTranslations } from 'next-intl';

const STATUS_VARIANT = {
  [SystemModelPinStatus.UPGRADE]: 'destructive',
  [SystemModelPinStatus.REVIEW]: 'warning',
  [SystemModelPinStatus.UNVERIFIED]: 'secondary',
  [SystemModelPinStatus.CURRENT]: 'success',
} as const;

export default function SystemUseStatusBadge({
  status,
}: {
  status: SystemModelPinStatus;
}) {
  const translate = useTranslations('pages.models');

  return (
    <Badge variant={STATUS_VARIANT[status]}>
      {translate(`systemUse.${status}`)}
    </Badge>
  );
}
