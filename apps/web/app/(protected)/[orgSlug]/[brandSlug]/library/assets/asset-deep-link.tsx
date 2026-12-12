'use client';

import { Alert, AlertDescription } from '@ui/primitives/alert';
import { InlineMessage } from '@ui/primitives/inline-message';
import { useTranslations } from 'next-intl';
import { useIngredientDeepLink } from '@/features/ingredients/hooks/use-ingredient-deep-link/use-ingredient-deep-link';

export default function AssetDeepLink() {
  const translate = useTranslations('pages.library.assetDeepLink');
  const status = useIngredientDeepLink();
  if (!status) return null;
  if (status === 'unavailable') {
    return (
      <Alert variant="destructive" icon={false}>
        <AlertDescription>{translate('unavailable')}</AlertDescription>
      </Alert>
    );
  }
  return <InlineMessage tone="muted">{translate('opening')}</InlineMessage>;
}
