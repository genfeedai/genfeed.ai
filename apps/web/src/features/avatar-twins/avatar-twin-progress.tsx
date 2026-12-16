'use client';

import { useConfirmModal } from '@genfeedai/contexts/providers/global-modals/global-modals.hooks';
import {
  AvatarTwinPanelAction,
  AvatarTwinStatus,
  ButtonVariant,
  canUseAvatarTwinPanelAction,
} from '@genfeedai/contracts';
import { getJsonApiErrorMessage } from '@genfeedai/services/core/json-api-error-message';
import { logger } from '@services/core/logger.service';
import { Alert, AlertDescription } from '@ui/primitives/alert';
import { Button } from '@ui/primitives/button';
import { InlineMessage } from '@ui/primitives/inline-message';
import { Label } from '@ui/primitives/label';
import { Progress } from '@ui/primitives/progress';
import { RadioGroup, RadioGroupItem } from '@ui/primitives/radio-group';
import { ExternalLink } from 'lucide-react';
import Image from 'next/image';
import Link from 'next/link';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import type {
  AvatarTwinProgressProps,
  AvatarTwinVoiceChoice,
} from '@/features/avatar-twins/props/avatar-twin.props';
import { openInNewTab } from '@/lib/navigation/open-in-new-tab';
import AvatarTwinConsentShare from './avatar-twin-consent-share';

/**
 * Everything after the take is submitted: training, the consent step on the
 * provider's page, a rejected or failed outcome, and the finished twin.
 */
export default function AvatarTwinProgress({
  brandUsage,
  libraryHref,
  onApplyToBrand,
  onOpenConsent,
  onRemove,
  onRetake,
  studioHref,
  twin,
}: AvatarTwinProgressProps) {
  const translate = useTranslations('pages.library.avatarTwin');
  const { openConfirm } = useConfirmModal();
  const [isOpeningConsent, setIsOpeningConsent] = useState(false);
  const [hasOpenedConsent, setHasOpenedConsent] = useState(false);
  const [consentError, setConsentError] = useState<string | null>(null);
  const [isRemoving, setIsRemoving] = useState(false);
  const [removeError, setRemoveError] = useState<string | null>(null);
  const [voiceChoice, setVoiceChoice] = useState<AvatarTwinVoiceChoice>(
    twin.voiceId ? 'twin' : 'keep',
  );
  const [isApplying, setIsApplying] = useState(false);
  const [applyError, setApplyError] = useState<string | null>(null);

  const isConsentExpired =
    !!twin.consentLinkExpiresAt &&
    new Date(twin.consentLinkExpiresAt).getTime() <= Date.now();
  const accepted = twin.providerConsent === 'accepted';
  const canGiveConsent =
    !accepted &&
    canUseAvatarTwinPanelAction(
      twin.status,
      AvatarTwinPanelAction.OPEN_CONSENT,
    );
  const canInvite =
    twin.externalPermissionAt &&
    !accepted &&
    (canGiveConsent || twin.status === AvatarTwinStatus.TRAINING);
  const canRetake = canUseAvatarTwinPanelAction(
    twin.status,
    AvatarTwinPanelAction.RETAKE,
  );

  const handleOpenConsent = async () => {
    setConsentError(null);
    setIsOpeningConsent(true);
    try {
      await openInNewTab(async () => (await onOpenConsent()).consentUrl);
      setHasOpenedConsent(true);
    } catch (error: unknown) {
      logger.error('Avatar twin consent link failed', error);
      setConsentError(translate('consent.error'));
    } finally {
      setIsOpeningConsent(false);
    }
  };

  const handleApply = async () => {
    setApplyError(null);
    setIsApplying(true);
    try {
      await onApplyToBrand(voiceChoice);
    } catch (error: unknown) {
      logger.error('Avatar twin brand default failed', error);
      setApplyError(getJsonApiErrorMessage(error, translate('brand.error')));
    } finally {
      setIsApplying(false);
    }
  };

  const handleRemove = () => {
    openConfirm({
      confirmLabel: translate('remove.confirm'),
      isError: true,
      label: translate('remove.title'),
      message: translate('remove.message'),
      onConfirm: async () => {
        setRemoveError(null);
        setIsRemoving(true);
        try {
          await onRemove();
        } catch (error: unknown) {
          logger.error('Avatar twin delete failed', error);
          setRemoveError(
            error instanceof Error && error.message
              ? error.message
              : translate('remove.error'),
          );
        } finally {
          setIsRemoving(false);
        }
      },
    });
  };

  return (
    <div className="flex flex-col gap-4">
      <div className="flex items-start gap-4">
        {twin.previewImageUrl ? (
          <div className="relative size-24 shrink-0 overflow-hidden rounded-lg border border-border">
            <Image
              alt={twin.name}
              className="object-cover"
              fill
              sizes="6rem"
              src={twin.previewImageUrl}
              unoptimized
            />
          </div>
        ) : null}
        <div className="flex min-w-0 flex-col gap-1">
          <p className="font-medium">{twin.name}</p>
          <InlineMessage tone="muted">
            {accepted && twin.status === AvatarTwinStatus.AWAITING_CONSENT
              ? translate('status.TRAINING')
              : twin.externalPermissionAt &&
                  twin.status === AvatarTwinStatus.AWAITING_CONSENT
                ? translate('invite.waiting', { name: twin.name })
                : translate(`status.${twin.status}`)}
          </InlineMessage>
          {twin.failureMessage &&
          (twin.status === AvatarTwinStatus.FAILED ||
            twin.status === AvatarTwinStatus.CONSENT_REJECTED) ? (
            <p className="text-sm">
              {translate('reason', { reason: twin.failureMessage })}
            </p>
          ) : null}
        </div>
      </div>

      {twin.status === AvatarTwinStatus.UPLOADING ||
      twin.status === AvatarTwinStatus.TRAINING ? (
        <Progress isIndeterminate />
      ) : null}

      {canInvite ? (
        <AvatarTwinConsentShare twin={twin} onOpenConsent={onOpenConsent} />
      ) : canGiveConsent ? (
        <div className="flex flex-col gap-3">
          <p className="text-sm">{translate('consent.body')}</p>
          {consentError ? (
            <Alert variant="destructive">
              <AlertDescription>{consentError}</AlertDescription>
            </Alert>
          ) : null}
          <div className="flex flex-wrap items-center gap-2">
            <Button
              icon={<ExternalLink />}
              isLoading={isOpeningConsent}
              label={
                hasOpenedConsent ||
                isConsentExpired ||
                twin.status === AvatarTwinStatus.CONSENT_REJECTED
                  ? translate('consent.newLink')
                  : translate('consent.open')
              }
              onClick={() => {
                void handleOpenConsent();
              }}
            />
          </div>
          {hasOpenedConsent &&
          twin.status === AvatarTwinStatus.AWAITING_CONSENT ? (
            <p className="text-muted-foreground text-sm">
              {translate('consent.waiting')}
            </p>
          ) : null}
        </div>
      ) : null}

      {twin.status === AvatarTwinStatus.READY ? (
        <p className="text-sm">{translate('done.body')}</p>
      ) : null}

      {canUseAvatarTwinPanelAction(
        twin.status,
        AvatarTwinPanelAction.APPLY_TO_BRAND,
      ) && brandUsage ? (
        <section
          aria-label={translate('brand.label')}
          className="flex flex-col gap-3"
        >
          {brandUsage.isUsingTwin ? (
            <InlineMessage tone="muted">
              {translate('brand.using')}
            </InlineMessage>
          ) : (
            <>
              <p className="text-sm">{translate('brand.body')}</p>
              {twin.voiceId && brandUsage.hasVoice ? (
                <RadioGroup
                  aria-label={translate('brand.voiceLabel')}
                  className="flex flex-col gap-2"
                  onValueChange={(value) =>
                    setVoiceChoice(value as AvatarTwinVoiceChoice)
                  }
                  value={voiceChoice}
                >
                  <Label
                    className="flex cursor-pointer items-center gap-2 font-normal text-sm"
                    htmlFor="avatar-twin-voice-twin"
                  >
                    <RadioGroupItem id="avatar-twin-voice-twin" value="twin" />
                    <span>{translate('brand.voiceTwin')}</span>
                  </Label>
                  <Label
                    className="flex cursor-pointer items-center gap-2 font-normal text-sm"
                    htmlFor="avatar-twin-voice-keep"
                  >
                    <RadioGroupItem id="avatar-twin-voice-keep" value="keep" />
                    <span>{translate('brand.voiceKeep')}</span>
                  </Label>
                </RadioGroup>
              ) : null}
              {applyError ? (
                <Alert variant="destructive">
                  <AlertDescription>{applyError}</AlertDescription>
                </Alert>
              ) : null}
              <div>
                <Button
                  isLoading={isApplying}
                  label={translate('brand.apply')}
                  onClick={() => {
                    void handleApply();
                  }}
                />
              </div>
            </>
          )}
        </section>
      ) : null}

      {removeError ? (
        <Alert variant="destructive">
          <AlertDescription>{removeError}</AlertDescription>
        </Alert>
      ) : null}

      <div className="flex flex-wrap items-center gap-2">
        {twin.status === AvatarTwinStatus.READY ? (
          <>
            {studioHref ? (
              <Button
                asChild
                variant={ButtonVariant.SECONDARY}
                withWrapper={false}
              >
                <Link href={studioHref}>{translate('done.studio')}</Link>
              </Button>
            ) : null}
            <Button
              asChild
              variant={ButtonVariant.SECONDARY}
              withWrapper={false}
            >
              <Link href={libraryHref}>{translate('done.library')}</Link>
            </Button>
          </>
        ) : null}
        {canRetake ? (
          <Button
            label={
              twin.externalPermissionAt
                ? translate('invite.retry')
                : translate('newTake')
            }
            onClick={onRetake}
            variant={ButtonVariant.SECONDARY}
          />
        ) : null}
        <Button
          isLoading={isRemoving}
          label={translate('remove.action')}
          onClick={handleRemove}
          variant={ButtonVariant.GHOST}
        />
      </div>
    </div>
  );
}
