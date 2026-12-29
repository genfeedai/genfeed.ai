'use client';

import Card from '@ui/card/Card';
import { InlineMessage } from '@ui/primitives/inline-message';
import { SelectField } from '@ui/primitives/select';
import { useTranslations } from 'next-intl';
import type { AdsAccountChoiceProps } from '@/features/ads/props/ads-create.props';

/** Asks which ad account a new ad belongs to, before there is a form. */
export default function AdsAccountChoice({
  accounts,
  onChoose,
}: AdsAccountChoiceProps) {
  const translate = useTranslations('pages.adsManager.create.account');
  return (
    <Card as="section" className="max-w-2xl" label={translate('title')}>
      <div className="space-y-1.5">
        <SelectField
          isRequired
          isTextCaseKept
          label={translate('label')}
          name="account"
          onChange={(event) => onChoose(event.target.value)}
          placeholder={translate('placeholder')}
          value=""
        >
          {accounts.map(({ currency, id, name }) => (
            <option key={id} value={id}>
              {translate('option', { currency, name: name || id })}
            </option>
          ))}
        </SelectField>
        <InlineMessage tone="muted">{translate('help')}</InlineMessage>
      </div>
    </Card>
  );
}
