'use client';

import {
  META_AD_AGE,
  META_SPECIAL_AD_CATEGORIES,
} from '@genfeedai/contracts/constants/meta-special-ad-category.constant';
import Field from '@ui/primitives/field';
import { InlineMessage } from '@ui/primitives/inline-message';
import { Input } from '@ui/primitives/input';
import { SelectField } from '@ui/primitives/select';
import { useLocale, useTranslations } from 'next-intl';
import AdsCountryPicker from '@/features/ads/AdsCountryPicker';
import { formatAdAge, hasLockedAges } from '@/features/ads/ads-create.helpers';
import { formatAdMoney } from '@/features/ads/ads-manager.helpers';
import type { AdsDraftFieldsProps } from '@/features/ads/props/ads-create.props';

const AGES = Array.from(
  { length: META_AD_AGE.MAX - META_AD_AGE.MIN + 1 },
  (_, index) => META_AD_AGE.MIN + index,
);

/** Who sees the ad and what it may cost a day. */
export default function AdsDraftDeliveryFields({
  accountName,
  currency,
  draft,
  errors,
  minDailyBudget,
  onChange,
}: AdsDraftFieldsProps) {
  const translate = useTranslations('pages.adsManager.create');
  const locale = useLocale();
  const isAgeLocked = hasLockedAges(draft.category);
  const minimum =
    minDailyBudget === undefined
      ? undefined
      : formatAdMoney(minDailyBudget, currency, locale);

  function errorFor(field: keyof typeof errors): string | undefined {
    const error = errors[field];
    return error && translate(`invalid.${error}`, { minimum: minimum ?? '' });
  }

  function renderAge(field: 'ageMax' | 'ageMin') {
    return (
      <SelectField
        error={errorFor(field)}
        isDisabled={isAgeLocked}
        label={translate(field)}
        name={field}
        onChange={(event) => onChange({ [field]: Number(event.target.value) })}
        value={draft[field]}
      >
        {AGES.map((age) => (
          <option key={age} value={age}>
            {formatAdAge(age)}
          </option>
        ))}
      </SelectField>
    );
  }

  return (
    <>
      <div className="space-y-1.5">
        <SelectField
          error={errorFor('category')}
          isRequired
          label={translate('category')}
          name="category"
          onChange={(event) =>
            onChange({
              category:
                META_SPECIAL_AD_CATEGORIES.find(
                  (category) => category === event.target.value,
                ) ?? '',
            })
          }
          placeholder={translate('categoryPlaceholder')}
          value={draft.category}
        >
          {META_SPECIAL_AD_CATEGORIES.map((category) => (
            <option key={category} value={category}>
              {translate(`categories.${category}`)}
            </option>
          ))}
        </SelectField>
        <InlineMessage tone="muted">{translate('categoryHelp')}</InlineMessage>
      </div>
      <Field
        error={errorFor('dailyBudget')}
        helpText={[
          translate('budgetAccount', { account: accountName, currency }),
          minimum && translate('budgetHelp', { minimum }),
        ]
          .filter(Boolean)
          .join(' ')}
        htmlFor="ads-create-budget"
        isRequired
        label={translate('dailyBudget', { currency })}
      >
        <Input
          id="ads-create-budget"
          min={0}
          onChange={(event) => onChange({ dailyBudget: event.target.value })}
          step="any"
          type="number"
          value={draft.dailyBudget}
        />
      </Field>
      <Field
        error={errorFor('countries')}
        htmlFor="ads-create-countries"
        isRequired
        label={translate('countries.label')}
      >
        <AdsCountryPicker
          id="ads-create-countries"
          onChange={(countries) => onChange({ countries })}
          value={draft.countries}
        />
      </Field>
      <div className="space-y-1.5">
        <div className="grid gap-4 sm:grid-cols-2">
          {renderAge('ageMin')}
          {renderAge('ageMax')}
        </div>
        {isAgeLocked ? (
          <InlineMessage tone="muted">{translate('agesLocked')}</InlineMessage>
        ) : null}
      </div>
    </>
  );
}
