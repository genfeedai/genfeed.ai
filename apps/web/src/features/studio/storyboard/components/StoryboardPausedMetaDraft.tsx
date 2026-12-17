'use client';

import { ButtonSize, ButtonVariant } from '@genfeedai/contracts';
import {
  META_SPECIAL_AD_CATEGORIES,
  type MetaSpecialAdCategory,
} from '@genfeedai/contracts/constants/meta-special-ad-category.constant';
import { Button } from '@ui/primitives/button';
import { Megaphone } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { type ReactElement, useState } from 'react';
import type { StoryboardPausedMetaDraftProps } from '@/features/studio/props/storyboard.props';
import StoryboardSelect from '@/features/studio/storyboard/components/StoryboardSelect';

/** Nothing is preselected: Meta needs a person to state the category. */
export default function StoryboardPausedMetaDraft({
  isWorking,
  onPrepare,
}: StoryboardPausedMetaDraftProps): ReactElement {
  const translate = useTranslations('pages.studioStoryboard');
  const [category, setCategory] = useState<MetaSpecialAdCategory>();

  return (
    <div className="flex w-full flex-col gap-2">
      <p className="text-sm text-muted-foreground">
        {translate('run.specialAdCategory.help')}
      </p>
      <div className="flex flex-wrap items-center gap-2">
        <div className="w-full sm:w-72">
          <StoryboardSelect
            ariaLabel={translate('run.specialAdCategory.label')}
            isDisabled={isWorking}
            onChange={(value) =>
              setCategory(
                META_SPECIAL_AD_CATEGORIES.find((option) => option === value),
              )
            }
            options={META_SPECIAL_AD_CATEGORIES.map((value) => ({
              label: translate(`run.specialAdCategory.options.${value}`),
              value,
            }))}
            placeholder={translate('run.specialAdCategory.placeholder')}
            value={category}
          />
        </div>
        <Button
          icon={<Megaphone className="size-4" />}
          isDisabled={isWorking || !category}
          label={translate('run.preparePaidDraft')}
          onClick={() => {
            if (category) onPrepare?.([category]);
          }}
          size={ButtonSize.SM}
          variant={ButtonVariant.DEFAULT}
        />
      </div>
    </div>
  );
}
