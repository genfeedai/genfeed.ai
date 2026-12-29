'use client';

import { ButtonVariant } from '@genfeedai/contracts';
import Card from '@ui/card/Card';
import { Alert } from '@ui/primitives/alert';
import { Button } from '@ui/primitives/button';
import { Form } from '@ui/primitives/form';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import AdsCreateResult from '@/features/ads/AdsCreateResult';
import AdsCreateReview from '@/features/ads/AdsCreateReview';
import AdsDraftContentFields from '@/features/ads/AdsDraftContentFields';
import AdsDraftDeliveryFields from '@/features/ads/AdsDraftDeliveryFields';
import AdsDraftGoalFields from '@/features/ads/AdsDraftGoalFields';
import {
  checkAdDraft,
  getDraftPixel,
  patchAdDraft,
  toAdDraft,
  toReviewedAdDraft,
} from '@/features/ads/ads-create.helpers';
import type {
  AdDraft,
  AdsCreateFormProps,
} from '@/features/ads/props/ads-create.props';
import { useAdsCreate } from '@/features/ads/use-ads-create';

/** One new ad for one ad account: fill in, review, create paused. */
export default function AdsCreateForm({
  account,
  defaults,
  isReloading,
  onReload,
  onStartOver,
  scope,
}: AdsCreateFormProps) {
  const translate = useTranslations('pages.adsManager.create');
  const [draft, setDraft] = useState(() => toAdDraft(defaults));
  const [hasSubmitted, setHasSubmitted] = useState(false);
  const [isReviewing, setIsReviewing] = useState(false);
  const { create, createdCount, isCreating, outcome, retry, total } =
    useAdsCreate(scope);
  const errors = checkAdDraft(draft, defaults);
  // An empty form is not yet a mistake.
  const shownErrors = hasSubmitted ? errors : {};

  function change(patch: Partial<AdDraft>): void {
    setDraft((current) => patchAdDraft(current, patch));
  }

  async function confirm(): Promise<void> {
    const { goal } = draft;
    if (!goal) return;
    await create(toReviewedAdDraft({ ...draft, goal }, scope, defaults.pixels));
    setIsReviewing(false);
  }

  // Once Meta may have the ad, changing the form would create a second one.
  if (outcome && outcome.status !== 'refused' && !isReviewing)
    return (
      <AdsCreateResult
        isRetrying={isCreating}
        onRetry={() => void retry()}
        onStartOver={onStartOver}
        outcome={outcome}
        scope={scope}
        total={total}
      />
    );

  const accountName = account.name || account.id;
  const fields = {
    accountName,
    currency: defaults.currency,
    draft,
    errors: shownErrors,
    hasSubmitted,
    minDailyBudget: defaults.minDailyBudget,
    onChange: change,
  };
  return (
    <Form
      className="max-w-2xl"
      noValidate
      onSubmit={(event) => {
        event.preventDefault();
        setHasSubmitted(true);
        if (Object.keys(errors).length === 0) setIsReviewing(true);
      }}
      spacing="section"
    >
      <Card as="section" label={translate('goal.label')}>
        <div className="space-y-4">
          <AdsDraftGoalFields
            draft={draft}
            errors={shownErrors}
            isReloading={isReloading}
            onChange={change}
            onReload={onReload}
            pixels={defaults.pixels}
          />
        </div>
      </Card>
      <Card as="section" label={translate('sections.content')}>
        <div className="space-y-4">
          <AdsDraftContentFields {...fields} />
        </div>
      </Card>
      <Card as="section" label={translate('sections.delivery')}>
        <div className="space-y-4">
          <AdsDraftDeliveryFields {...fields} />
        </div>
      </Card>
      {outcome?.status === 'refused' && !isReviewing ? (
        <Alert variant="destructive">
          {outcome.message || translate('refused')}
        </Alert>
      ) : null}
      {hasSubmitted && Object.keys(errors).length > 0 ? (
        <Alert variant="destructive">{translate('incomplete')}</Alert>
      ) : null}
      <Button
        label={translate('submit')}
        type="submit"
        variant={ButtonVariant.DEFAULT}
      />
      {isReviewing ? (
        <AdsCreateReview
          accountName={accountName}
          createdCount={createdCount}
          currency={defaults.currency}
          draft={draft}
          isCreating={isCreating}
          onClose={() => setIsReviewing(false)}
          onConfirm={() => void confirm()}
          pixel={getDraftPixel(draft, defaults.pixels)}
        />
      ) : null}
    </Form>
  );
}
