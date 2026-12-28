'use client';

import { ButtonVariant, IngredientCategory } from '@genfeedai/contracts';
import AppTable from '@ui/display/table/Table';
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
import { InlineMessage } from '@ui/primitives/inline-message';
import { useLocale, useTranslations } from 'next-intl';
import { getPostMediaUrl } from '@/components/modals/content/post/post-media.helper';
import AdsEntityName from '@/features/ads/AdsEntityName';
import { formatAdAge, listDraftAds } from '@/features/ads/ads-create.helpers';
import { formatAdMoney } from '@/features/ads/ads-manager.helpers';
import type { AdsCreateReviewProps } from '@/features/ads/props/ads-create.props';

/** Everything Meta is about to be sent, before anything is created. */
export default function AdsCreateReview({
  accountName,
  createdCount,
  currency,
  draft,
  isCreating,
  onClose,
  onConfirm,
  pixel,
}: AdsCreateReviewProps) {
  const translate = useTranslations('pages.adsManager.create');
  const locale = useLocale();
  const regions = new Intl.DisplayNames([locale], { type: 'region' });
  const ads = listDraftAds(draft);
  const count = ads.length;
  const facts = [
    {
      label: translate('goal.label'),
      value: draft.goal && translate(`goal.${draft.goal}.title`),
    },
    ...(pixel
      ? [
          {
            label: translate('pixel.label'),
            value:
              pixel.name === pixel.id
                ? pixel.id
                : `${pixel.name} (${pixel.id})`,
          },
        ]
      : []),
    { label: translate('review.account'), value: accountName },
    { label: translate('review.currency'), value: currency },
    { label: translate('review.ads'), value: translate('adCount', { count }) },
    { label: translate('name'), value: draft.name },
    ...(count === 1
      ? [
          { label: translate('headline'), value: draft.headlines[0] },
          { label: translate('body'), value: draft.bodies[0] },
        ]
      : []),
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
      <DialogContent size={count > 1 ? 'lg' : undefined}>
        <DialogHeader>
          <DialogTitle>{translate('review.title', { count })}</DialogTitle>
          <DialogDescription>
            {translate('review.description')}
          </DialogDescription>
        </DialogHeader>
        <DialogBody className="space-y-4">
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
          {count > 1 ? (
            <AppTable
              ariaLabel={translate('adCount', { count })}
              columns={[
                {
                  className: 'min-w-40',
                  header: translate('name'),
                  key: 'name',
                  render: (ad) => (
                    <AdsEntityName
                      row={{
                        creative: {
                          thumbnailUrl:
                            ad.media.thumbnailUrl ??
                            (ad.media.category === IngredientCategory.IMAGE
                              ? getPostMediaUrl(ad.media)
                              : undefined),
                        },
                        name: ad.name,
                      }}
                    />
                  ),
                  sortable: false,
                },
                {
                  className: 'min-w-32',
                  header: translate('headline'),
                  key: 'headline',
                  sortable: false,
                },
                {
                  className: 'min-w-48',
                  header: translate('body'),
                  key: 'body',
                  render: ({ body }) => (
                    <span className="whitespace-pre-wrap">{body}</span>
                  ),
                  sortable: false,
                },
              ]}
              getRowKey={({ name }) => name}
              items={ads}
            />
          ) : null}
          {isCreating && createdCount > 0 ? (
            <InlineMessage tone="muted">
              {translate('review.progress', {
                count: createdCount,
                total: count,
              })}
            </InlineMessage>
          ) : null}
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
