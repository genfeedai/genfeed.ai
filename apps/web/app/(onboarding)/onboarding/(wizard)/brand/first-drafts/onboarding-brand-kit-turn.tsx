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
import type {
  OnboardingBrandEdits,
  OnboardingBrandKitTurnProps,
} from '@/features/onboarding/props/first-drafts.props';
import BrandKitCard from './brand-kit-card';

/**
 * An untouched field follows the live Brand Kit value, so a rename in chat shows
 * up here while the editor is open. A save sends only the fields the user changed.
 */
function BrandKitInlineEditor({
  brandId,
  description,
  label,
  onClose,
  onRefreshBrand,
  onSavedBrandEdit,
}: {
  brandId: string;
  description: string;
  label: string;
  onClose: () => void;
  onRefreshBrand: () => Promise<void> | void;
  onSavedBrandEdit: (edits: OnboardingBrandEdits) => void;
}) {
  const t = useTranslations('pages.onboarding.firstDrafts');
  const { getToken } = useAuthIdentity();
  const nameId = useId();
  const descriptionId = useId();
  // `null` means the user has not changed the field.
  const [labelEdit, setLabelEdit] = useState<string | null>(null);
  const [descriptionEdit, setDescriptionEdit] = useState<string | null>(null);
  const draftLabel = labelEdit ?? label;
  const draftDescription = descriptionEdit ?? description;
  const [isSaving, setIsSaving] = useState(false);
  const [saveError, setSaveError] = useState(false);

  const handleSave = async () => {
    const trimmedLabel = draftLabel.trim();
    const trimmedDescription = draftDescription.trim();
    if (!trimmedLabel || isSaving) return;
    const edits: OnboardingBrandEdits = {
      ...(trimmedDescription !== description.trim()
        ? { description: trimmedDescription }
        : {}),
      ...(trimmedLabel !== label.trim() ? { label: trimmedLabel } : {}),
    };
    if (Object.keys(edits).length === 0) {
      onClose();
      return;
    }
    setIsSaving(true);
    setSaveError(false);
    try {
      const token = await resolveAuthToken(getToken);
      if (!token) throw new Error('Authentication unavailable');
      await BrandsService.getInstance(token).patch(brandId, edits);
    } catch (caught) {
      logger.error('Failed to save inline Brand Kit edit', caught);
      setSaveError(true);
      setIsSaving(false);
      return;
    }

    onSavedBrandEdit(edits);
    try {
      await onRefreshBrand();
    } catch (caught) {
      logger.warn('Brand Kit saved, but brand list refresh failed', caught);
    }
    setIsSaving(false);
    onClose();
  };

  return (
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
            onChange={(event) =>
              setLabelEdit(
                event.target.value === label ? null : event.target.value,
              )
            }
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
            onChange={(event) =>
              setDescriptionEdit(
                event.target.value === description ? null : event.target.value,
              )
            }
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
            onClick={onClose}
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
  );
}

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
  onSavedBrandEdit,
  summary,
  tone = '',
  understood,
}: OnboardingBrandKitTurnProps) {
  const t = useTranslations('pages.onboarding.firstDrafts');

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
              onClick={() => onEditingChange(!isEditing)}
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
        <div data-testid="onboarding-brand-kit-card">
          <BrandKitCard
            brandName={brandName}
            link={link}
            summary={summary}
            tone={tone}
          />
        </div>
      )}

      {isEditing && !isScanning ? (
        <BrandKitInlineEditor
          brandId={brandId}
          description={summary.description ?? ''}
          label={summary.name || brandName}
          onClose={() => onEditingChange(false)}
          onRefreshBrand={onRefreshBrand}
          onSavedBrandEdit={onSavedBrandEdit}
        />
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
