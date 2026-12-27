'use client';

import { ButtonSize, ButtonVariant } from '@genfeedai/contracts';
import { META_DRAFT_MAX_TEXTS } from '@genfeedai/contracts/constants/meta-draft-ads.constant';
import { Button } from '@ui/primitives/button';
import Field from '@ui/primitives/field';
import { Input } from '@ui/primitives/input';
import { Textarea } from '@ui/primitives/textarea';
import { Plus } from 'lucide-react';
import { useTranslations } from 'next-intl';
import {
  AD_DRAFT_LIMITS,
  checkAdText,
} from '@/features/ads/ads-create.helpers';
import type { AdsDraftTextListProps } from '@/features/ads/props/ads-create.props';

/** One headline or text, and more of them to try against each other. */
export default function AdsDraftTextList({
  field,
  hasSubmitted,
  onChange,
  values,
}: AdsDraftTextListProps) {
  const translate = useTranslations('pages.adsManager.create');
  const label = translate(field === 'headlines' ? 'headline' : 'body');

  return (
    <div className="space-y-3">
      {values.map((value, index) => {
        const id = `ads-create-${field}-${index}`;
        const error = hasSubmitted
          ? checkAdText(field, values, index)
          : undefined;
        const name = index === 0 ? label : `${label} ${index + 1}`;
        const shared = {
          id,
          maxLength: AD_DRAFT_LIMITS[field],
          value,
        };
        const change = (next: string) =>
          onChange(values.map((item, at) => (at === index ? next : item)));
        return (
          <div className="space-y-1" key={id}>
            <Field
              error={error && translate(`invalid.${error}`)}
              htmlFor={id}
              isRequired
              label={name}
            >
              {field === 'headlines' ? (
                <Input
                  {...shared}
                  onChange={(event) => change(event.target.value)}
                />
              ) : (
                <Textarea
                  {...shared}
                  onChange={(event) => change(event.target.value)}
                  rows={4}
                />
              )}
            </Field>
            {index > 0 ? (
              <Button
                label={translate('removeText', { name })}
                onClick={() => onChange(values.filter((_, at) => at !== index))}
                size={ButtonSize.SM}
                variant={ButtonVariant.GHOST}
              />
            ) : null}
          </div>
        );
      })}
      {values.length < META_DRAFT_MAX_TEXTS ? (
        <Button
          icon={<Plus aria-hidden="true" className="size-3.5" />}
          label={translate(field === 'headlines' ? 'addHeadline' : 'addBody')}
          onClick={() => onChange([...values, ''])}
          size={ButtonSize.SM}
          variant={ButtonVariant.SECONDARY}
        />
      ) : null}
    </div>
  );
}
