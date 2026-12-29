'use client';

import { useLocale, useTranslations } from 'next-intl';
import IngredientThumbnail from '@/components/ingredients/ingredient-thumbnail/IngredientThumbnail';
import AdMultiplierConnectNotice from '@/features/ad-multiplier/AdMultiplierConnectNotice';
import AdMultiplierSection from '@/features/ad-multiplier/AdMultiplierSection';
import AdMultiplierVoiceSelect from '@/features/ad-multiplier/AdMultiplierVoiceSelect';
import type { AdMultiplierVoicesFieldProps } from '@/features/ad-multiplier/props/ad-multiplier.props';

/** One voice choice for every new person. */
export default function AdMultiplierVoicesField({
  hasError,
  images,
  isLoading,
  missingSuppliers,
  onChange,
  people,
  voiceIds,
  voices,
}: AdMultiplierVoicesFieldProps) {
  const translate = useTranslations('pages.adMultiplier');
  const locale = useLocale();
  return (
    <AdMultiplierSection title={translate('voices')}>
      <ul className="flex flex-col divide-y divide-border">
        {people.map((person) => {
          const voiceId = voiceIds.get(person.imageId);
          return (
            <li className="flex items-center gap-3 py-2" key={person.imageId}>
              <IngredientThumbnail
                alt=""
                className="size-9 rounded-md object-cover"
                ingredient={images.get(person.imageId)}
                size={36}
              />
              <div className="min-w-0 flex-1">
                <p className="truncate text-sm font-medium">{person.name}</p>
                {voiceId && voiceId === person.ownVoiceId ? (
                  <p className="truncate text-xs text-muted-foreground">
                    {translate('savedVoice')}
                  </p>
                ) : null}
              </div>
              <AdMultiplierVoiceSelect
                hasError={hasError}
                isLoading={isLoading}
                onChange={(next) => onChange(person.imageId, next)}
                person={person}
                voiceId={voiceId}
                voices={voices}
              />
            </li>
          );
        })}
      </ul>
      {missingSuppliers.length > 0 ? (
        <AdMultiplierConnectNotice>
          {translate('voicesNeedAccount', {
            suppliers: new Intl.ListFormat(locale, {
              type: 'disjunction',
            }).format(missingSuppliers),
          })}
        </AdMultiplierConnectNotice>
      ) : null}
    </AdMultiplierSection>
  );
}
