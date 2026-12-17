'use client';

import {
  ButtonSize,
  ButtonVariant,
  CardGap,
  CardPadding,
  CardVariant,
} from '@genfeedai/contracts';
import {
  ONBOARDING_BRAND_INTERVIEW_OPTIONS,
  type OnboardingBrandInterviewField,
} from '@genfeedai/contracts/constants';
import { resolveAuthToken } from '@helpers/auth/auth.helper';
import { useAuthIdentity } from '@hooks/auth/use-auth-identity/use-auth-identity';
import { logger } from '@services/core/logger.service';
import { BrandsService } from '@services/social/brands.service';
import Card from '@ui/card/Card';
import { Button } from '@ui/primitives/button';
import { InlineMessage } from '@ui/primitives/inline-message';
import { Input } from '@ui/primitives/input';
import { Label } from '@ui/primitives/label';
import { Skeleton } from '@ui/primitives/skeleton';
import Spinner from '@ui/primitives/spinner';
import { Textarea } from '@ui/primitives/textarea';
import { Text } from '@ui/typography/text';
import { Check } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useId, useState } from 'react';
import type { OnboardingBrandKitTurnProps } from '@/features/onboarding/props/first-drafts.props';
import BrandKitCard from './brand-kit-card';

/**
 * Live Brand Kit surface rendered inside the onboarding conversation.
 * Section label sits outside the card (per UI rules), the card itself reuses
 * `BrandKitCard` (`BrandPreviewSurface`), and inline edits write straight back
 * through `BrandsService.patch` so the topbar and downstream drafts stay in sync.
 */
export default function OnboardingBrandKitTurn({
  brandId,
  brandName,
  canEdit,
  interviewAnswers,
  isEditing,
  isScanning,
  link = '',
  onEditingChange,
  onRefreshBrand,
  summary,
  tone = '',
  understood,
}: OnboardingBrandKitTurnProps) {
  const t = useTranslations('pages.onboarding.firstDrafts');
  const { getToken } = useAuthIdentity();
  const nameId = useId();
  const descriptionId = useId();
  const [draftLabel, setDraftLabel] = useState(summary.name || brandName);
  const [draftDescription, setDraftDescription] = useState(
    summary.description ?? '',
  );
  const [isSaving, setIsSaving] = useState(false);
  const [saveError, setSaveError] = useState(false);

  const openEditor = () => {
    setDraftLabel(summary.name || brandName);
    setDraftDescription(summary.description ?? '');
    setSaveError(false);
    onEditingChange(true);
  };

  const handleSave = async () => {
    const trimmedLabel = draftLabel.trim();
    const trimmedDescription = draftDescription.trim();
    if (!trimmedLabel || isSaving) return;
    setIsSaving(true);
    setSaveError(false);
    try {
      const token = await resolveAuthToken(getToken);
      if (!token) throw new Error('Authentication unavailable');
      await BrandsService.getInstance(token).patch(brandId, {
        description: trimmedDescription,
        label: trimmedLabel,
      });
      await onRefreshBrand();
      onEditingChange(false);
    } catch (caught) {
      logger.error('Failed to save inline Brand Kit edit', caught);
      setSaveError(true);
    } finally {
      setIsSaving(false);
    }
  };

  const resolveInterviewLabel = (
    field: OnboardingBrandInterviewField,
    value: string | string[] | undefined,
  ): string => {
    if (!value) return '';
    const list = Array.isArray(value) ? value : [value];
    const options: readonly string[] =
      ONBOARDING_BRAND_INTERVIEW_OPTIONS[field];
    return list
      .map((item) => {
        const index = options.indexOf(item);
        return index < 0
          ? item
          : t(`interview.fields.${field}.options.${index}`);
      })
      .join(', ');
  };

  const profileEntries = [
    {
      label: t('conversation.brandKit.audience'),
      value:
        resolveInterviewLabel('audience', interviewAnswers.audience) ||
        understood?.audience ||
        '',
    },
    {
      label: t('conversation.brandKit.voice'),
      value:
        resolveInterviewLabel('tone', interviewAnswers.tone) ||
        tone.trim() ||
        '',
    },
    {
      label: t('conversation.brandKit.offer'),
      value: understood?.offer || '',
    },
    {
      label: t('conversation.brandKit.goals'),
      value: resolveInterviewLabel('goals', interviewAnswers.goals),
    },
  ].filter((entry) => entry.value.length > 0);

  const hasLink = link.trim().length > 0;
  const statusLine = isScanning
    ? hasLink
      ? t('trial.kitReading', { link })
      : t('trial.kitReadingManual')
    : hasLink
      ? t('trial.kitRead', { link })
      : t('trial.kitManual');

  return (
    <div className="mt-2 flex w-full flex-col gap-2">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="text-xs font-medium text-muted-foreground">
          {t('trial.kitLabel')}
        </span>
        <div className="flex items-center gap-2">
          <InlineMessage
            as="span"
            className="flex items-center gap-1.5"
            size="xs"
            tone="muted"
          >
            {isScanning ? (
              <Spinner />
            ) : (
              <Check aria-hidden="true" className="size-3.5 text-success" />
            )}
            {statusLine}
          </InlineMessage>
          {canEdit && !isScanning ? (
            <Button
              label={t(
                isEditing
                  ? 'conversation.brandKit.closeEdit'
                  : 'conversation.brandKit.editInline',
              )}
              onClick={() =>
                isEditing ? onEditingChange(false) : openEditor()
              }
              size={ButtonSize.XS}
              variant={ButtonVariant.GHOST}
              withWrapper={false}
            />
          ) : null}
        </div>
      </div>

      {isScanning ? (
        <Skeleton className="aspect-video w-full" />
      ) : (
        <BrandKitCard
          brandName={brandName}
          link={link}
          summary={summary}
          tone={tone}
        />
      )}

      {isEditing && !isScanning ? (
        <Card
          gap={CardGap.NONE}
          padding={CardPadding.MD}
          variant={CardVariant.INSET}
        >
          <div className="flex flex-col gap-3">
            <div className="flex flex-col gap-1.5">
              <Label htmlFor={nameId}>
                <Text variant="eyebrow">
                  {t('conversation.brandKit.nameLabel')}
                </Text>
              </Label>
              <Input
                id={nameId}
                isDisabled={isSaving}
                onChange={(event) => setDraftLabel(event.target.value)}
                value={draftLabel}
              />
            </div>
            <div className="flex flex-col gap-1.5">
              <Label htmlFor={descriptionId}>
                <Text variant="eyebrow">
                  {t('conversation.brandKit.descriptionLabel')}
                </Text>
              </Label>
              <Textarea
                id={descriptionId}
                isDisabled={isSaving}
                onChange={(event) => setDraftDescription(event.target.value)}
                rows={2}
                value={draftDescription}
              />
            </div>
            {saveError ? (
              <InlineMessage size="xs" tone="error">
                {t('conversation.brandKit.saveError')}
              </InlineMessage>
            ) : null}
            <div className="flex items-center justify-end gap-2">
              <Button
                isDisabled={isSaving}
                label={t('conversation.brandKit.cancel')}
                onClick={() => onEditingChange(false)}
                size={ButtonSize.SM}
                variant={ButtonVariant.GHOST}
                withWrapper={false}
              />
              <Button
                isDisabled={!draftLabel.trim() || isSaving}
                isLoading={isSaving}
                label={t('conversation.brandKit.save')}
                onClick={() => void handleSave()}
                size={ButtonSize.SM}
                variant={ButtonVariant.DEFAULT}
                withWrapper={false}
              />
            </div>
          </div>
        </Card>
      ) : null}

      {!isScanning && profileEntries.length > 0 ? (
        <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
          {profileEntries.map((entry) => (
            <Card
              gap={CardGap.NONE}
              key={entry.label}
              padding={CardPadding.SM}
              variant={CardVariant.INSET}
            >
              <Text as="p" variant="eyebrow">
                {entry.label}
              </Text>
              <p className="mt-1 text-sm text-foreground">{entry.value}</p>
            </Card>
          ))}
        </div>
      ) : null}
    </div>
  );
}
