'use client';

import { Badge } from '@ui/primitives/badge';
import { useTranslations } from 'next-intl';
import type { ReactElement } from 'react';

interface MixedBadgeProps {
  testId?: string;
}

/**
 * Marks a setting whose value differs across the organizations in scope when
 * "All organizations" is selected (#12762).
 */
export default function MixedBadge({ testId }: MixedBadgeProps): ReactElement {
  const translate = useTranslations('common.settings.multiOrg');

  return (
    <Badge
      className="shrink-0"
      data-testid={testId ?? 'mixed-value-badge'}
      variant="secondary"
    >
      {translate('mixed')}
    </Badge>
  );
}
