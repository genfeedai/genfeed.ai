import { Badge } from '@ui/primitives/badge';
import { useTranslations } from 'next-intl';

export const CURRENT_RING = 'ring-1 ring-border-strong';

export default function CurrentBadge() {
  const translate = useTranslations('common.onboarding');

  return (
    <Badge
      className="absolute right-3 bottom-full z-10 translate-y-1.5"
      variant="secondary"
    >
      {translate('current')}
    </Badge>
  );
}
