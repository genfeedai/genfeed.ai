'use client';

import { ButtonVariant } from '@genfeedai/contracts';
import { Button } from '@ui/primitives/button';
import {
  DefinitionDetail,
  DefinitionList,
  DefinitionRow,
  DefinitionTerm,
} from '@ui/primitives/definition-list';
import {
  Dialog,
  DialogBody,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@ui/primitives/dialog';
import { useLocale, useTranslations } from 'next-intl';
import { formatAdAge } from '@/features/ads/ads-create.helpers';
import { formatAdMoney } from '@/features/ads/ads-manager.helpers';
import type { AdsCreateReviewProps } from '@/features/ads/props/ads-create.props';

/** Everything Meta is about to be sent, before anything is created. */
export default function AdsCreateReview({
  accountName,
  currency,
  draft,
  isCreating,
  onClose,
  onConfirm,
}: AdsCreateReviewProps) {
  const translate = useTranslations('pages.adsManager.create');
  const locale = useLocale();
  const regions = new Intl.DisplayNames([locale], { type: 'region' });
  const count = draft.media.length;
  const facts = [
    { label: translate('review.account'), value: accountName },
    { label: translate('review.ads'), value: translate('adCount', { count }) },
    { label: translate('name'), value: draft.name },
    { label: translate('headline'), value: draft.headline },
    { label: translate('body'), value: draft.body },
    { label: translate('linkUrl'), value: draft.linkUrl },
    {
      label: translate('category'),
      value: draft.category && translate(`categories.${draft.category}`),
    },
    {
      label: translate('review.budget'),
      value: translate('review.budgetValue', {
        amount: formatAdMoney(Number(draft.dailyBudget), currency, locale),
      }),
    },
    {
      label: translate('countries.label'),
      value: new Intl.ListFormat(locale).format(
        draft.countries.map((code) => regions.of(code) ?? code),
      ),
    },
    {
      label: translate('review.ages'),
      value: `${draft.ageMin}–${formatAdAge(draft.ageMax)}`,
    },
  ];

  return (
    <Dialog onOpenChange={(isOpen) => !isOpen && !isCreating && onClose()} open>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{translate('review.title')}</DialogTitle>
          <DialogDescription>
            {translate('review.description')}
          </DialogDescription>
        </DialogHeader>
        <DialogBody>
          <DefinitionList variant="properties">
            {facts.map(({ label, value }) => (
              <DefinitionRow key={label}>
                <DefinitionTerm>{label}</DefinitionTerm>
                <DefinitionDetail className="whitespace-pre-wrap break-words">
                  {value}
                </DefinitionDetail>
              </DefinitionRow>
            ))}
          </DefinitionList>
        </DialogBody>
        <DialogFooter>
          <Button
            isDisabled={isCreating}
            label={translate('review.back')}
            onClick={onClose}
            variant={ButtonVariant.SECONDARY}
            withWrapper={false}
          />
          <Button
            isDisabled={isCreating}
            isLoading={isCreating}
            label={translate('review.confirm', { count })}
            onClick={onConfirm}
            variant={ButtonVariant.DEFAULT}
            withWrapper={false}
          />
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
