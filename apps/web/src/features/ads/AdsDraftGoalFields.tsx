'use client';

import { ButtonSize, ButtonVariant } from '@genfeedai/contracts';
import { META_DRAFT_GOALS } from '@genfeedai/contracts/constants/meta-draft-ads.constant';
import {
  Alert,
  AlertActions,
  AlertDescription,
  AlertTitle,
} from '@ui/primitives/alert';
import { Button } from '@ui/primitives/button';
import { InlineMessage } from '@ui/primitives/inline-message';
import { OptionTile, OptionTileGroup } from '@ui/primitives/option-tile';
import { SelectField } from '@ui/primitives/select';
import { useLocale, useTranslations } from 'next-intl';
import { getDraftPixel } from '@/features/ads/ads-create.helpers';
import type { AdsDraftGoalFieldsProps } from '@/features/ads/props/ads-create.props';

/** What the ad is for and, for sales, the pixel that reports the purchases. */
export default function AdsDraftGoalFields({
  draft,
  errors,
  isReloading,
  onChange,
  onReload,
  pixels,
}: AdsDraftGoalFieldsProps) {
  const translate = useTranslations('pages.adsManager.create');
  const locale = useLocale();
  const pixel = getDraftPixel(draft, pixels);

  function renderPixel() {
    if (!pixels)
      return (
        <Alert variant="warning">
          <AlertTitle>{translate('pixel.unavailable.title')}</AlertTitle>
          <AlertDescription>
            {translate('pixel.unavailable.description')}
          </AlertDescription>
          <AlertActions>
            <Button
              isLoading={isReloading}
              label={translate('pixel.unavailable.retry')}
              onClick={onReload}
              size={ButtonSize.SM}
              variant={ButtonVariant.SECONDARY}
            />
          </AlertActions>
        </Alert>
      );
    if (pixels.length === 0)
      return (
        <Alert variant="warning">
          <AlertTitle>{translate('pixel.none.title')}</AlertTitle>
          <AlertDescription>
            {translate('pixel.none.description')}
          </AlertDescription>
        </Alert>
      );
    return (
      <div className="space-y-1.5">
        <SelectField
          error={errors.pixelId && translate(`invalid.${errors.pixelId}`)}
          isRequired
          isTextCaseKept
          label={translate('pixel.label')}
          name="pixelId"
          onChange={(event) => onChange({ pixelId: event.target.value })}
          placeholder={translate('pixel.placeholder')}
          value={pixel?.id ?? ''}
        >
          {pixels.map(({ id, name }) => (
            <option key={id} value={id}>
              {name === id ? id : `${name} (${id})`}
            </option>
          ))}
        </SelectField>
        <InlineMessage tone="muted">{translate('pixel.help')}</InlineMessage>
        {pixel ? (
          <InlineMessage tone={pixel.lastEventAt ? 'muted' : 'warning'}>
            {pixel.lastEventAt
              ? translate('pixel.lastEvent', {
                  date: new Intl.DateTimeFormat(locale, {
                    dateStyle: 'medium',
                    timeStyle: 'short',
                  }).format(new Date(pixel.lastEventAt)),
                })
              : translate('pixel.noEvent')}
          </InlineMessage>
        ) : null}
      </div>
    );
  }

  return (
    <>
      <div className="space-y-1.5">
        <OptionTileGroup
          ariaLabel={translate('goal.label')}
          className="sm:grid-cols-2"
          columns={1}
          onValueChange={(goal) => onChange({ goal })}
          value={draft.goal || undefined}
        >
          {META_DRAFT_GOALS.map((goal) => (
            <OptionTile
              description={translate(`goal.${goal}.description`)}
              key={goal}
              title={translate(`goal.${goal}.title`)}
              value={goal}
            />
          ))}
        </OptionTileGroup>
        {errors.goal ? (
          <InlineMessage tone="error">
            {translate(`invalid.${errors.goal}`)}
          </InlineMessage>
        ) : null}
      </div>
      {draft.goal === 'SALES' ? renderPixel() : null}
    </>
  );
}
