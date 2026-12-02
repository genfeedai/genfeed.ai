'use client';

import {
  ButtonSize,
  ButtonVariant,
  ModalEnum,
  Platform,
  PostRepurposeMode,
} from '@genfeedai/contracts';
import { closeModal } from '@genfeedai/helpers/ui/modal/modal.helper';
import { getPlatformIconComponent } from '@genfeedai/helpers/ui/platform-icon/platform-icon.helper';
import type { ModalPostRepurposeProps } from '@genfeedai/props/modals/modal-post-repurpose.props';
import ModalActions from '@ui/modals/actions/ModalActions';
import Modal from '@ui/modals/modal/Modal';
import { Button } from '@ui/primitives/button';
import FormControl from '@ui/primitives/field';
import { Label } from '@ui/primitives/label';
import { RadioGroup, RadioGroupItem } from '@ui/primitives/radio-group';
import { Repeat2 } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useCallback, useMemo, useRef, useState } from 'react';
import { useModalAutoOpen } from '@/hooks/ui/use-modal-auto-open/use-modal-auto-open';

/**
 * Channels the scheduler catalog lists as `supported`
 * (PRODUCTIZED_SCHEDULER_PLATFORMS in the channel-capabilities contract).
 * A per-feature options array, matching how other pickers enumerate
 * platforms; the API re-validates against the live catalog either way.
 */
const PLATFORM_OPTIONS = [
  { label: 'YouTube', platform: Platform.YOUTUBE },
  { label: 'TikTok', platform: Platform.TIKTOK },
  { label: 'Instagram', platform: Platform.INSTAGRAM },
  { label: 'X (Twitter)', platform: Platform.TWITTER },
  { label: 'LinkedIn', platform: Platform.LINKEDIN },
] as const;

/**
 * The content engine only writes for these channels today; other targets fall
 * back to deterministic mode (mirrors the server-side gate in
 * PostRepurposeService).
 */
const AGENT_MODE_PLATFORMS = new Set<string>([
  Platform.INSTAGRAM,
  Platform.LINKEDIN,
  Platform.TIKTOK,
  Platform.TWITTER,
]);

const MODE_OPTIONS = [
  {
    descriptionKey: 'adaptAsIsDescription',
    labelKey: 'adaptAsIs',
    mode: PostRepurposeMode.DETERMINISTIC,
  },
  {
    descriptionKey: 'rewriteWithAiDescription',
    labelKey: 'rewriteWithAi',
    mode: PostRepurposeMode.AGENT,
  },
] as const;

export default function ModalPostRepurpose({
  source,
  isOpen,
  openKey,
  onSubmit,
  onClose,
}: ModalPostRepurposeProps) {
  const translate = useTranslations('ui.modalPostRepurpose');

  useModalAutoOpen(ModalEnum.POST_REPURPOSE, { isOpen, openKey });

  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;
  const onSubmitRef = useRef(onSubmit);
  onSubmitRef.current = onSubmit;

  const platformOptions = useMemo(
    () =>
      PLATFORM_OPTIONS.filter((option) => option.platform !== source.platform),
    [source.platform],
  );

  const [platform, setPlatform] = useState<Platform | null>(null);
  const [mode, setMode] = useState<PostRepurposeMode>(
    PostRepurposeMode.DETERMINISTIC,
  );
  const [isLoading, setIsLoading] = useState(false);

  const isAgentAvailable = platform ? AGENT_MODE_PLATFORMS.has(platform) : true;
  const effectiveMode = isAgentAvailable
    ? mode
    : PostRepurposeMode.DETERMINISTIC;

  const handleCancel = useCallback(() => {
    closeModal(ModalEnum.POST_REPURPOSE);
    onCloseRef.current?.();
  }, []);

  const handleModalClosed = useCallback(() => {
    onCloseRef.current?.();
  }, []);

  const handleSubmit = useCallback(async () => {
    if (!platform) {
      return;
    }

    try {
      setIsLoading(true);
      await onSubmitRef.current(platform, effectiveMode);
      handleCancel();
    } finally {
      setIsLoading(false);
    }
  }, [platform, effectiveMode, handleCancel]);

  return (
    <Modal
      id={ModalEnum.POST_REPURPOSE}
      title={translate('repurposePost')}
      onClose={handleModalClosed}
    >
      <div className="space-y-4">
        <div className="flex items-center gap-2 text-sm text-foreground/70 bg-background/50 p-3">
          <Repeat2 className="size-5 text-primary" />
          <span>
            {translate('repurposeHint', {
              label: source.label || translate('thisPost'),
            })}
          </span>
        </div>

        <FormControl label={translate('targetChannel')} isRequired>
          <RadioGroup
            className="flex flex-wrap gap-4"
            value={platform ?? ''}
            onValueChange={(value) => setPlatform(value as Platform)}
          >
            {platformOptions.map((option) => {
              const Icon = getPlatformIconComponent(option.platform);
              return (
                <Label
                  key={option.platform}
                  className={`flex items-center gap-2 cursor-pointer p-2 border font-normal leading-normal ${
                    platform === option.platform
                      ? 'border-primary bg-primary/10'
                      : 'border-border'
                  }`}
                >
                  <RadioGroupItem
                    value={option.platform}
                    disabled={isLoading}
                  />
                  {Icon && <Icon className="size-4" />}
                  <span className="text-sm">{option.label}</span>
                </Label>
              );
            })}
          </RadioGroup>
        </FormControl>

        <FormControl label={translate('howToAdaptTheContent')}>
          <RadioGroup
            className="flex flex-col gap-2"
            value={effectiveMode}
            onValueChange={(value) => setMode(value as PostRepurposeMode)}
          >
            {MODE_OPTIONS.map((option) => {
              const isDisabled =
                isLoading ||
                (option.mode === PostRepurposeMode.AGENT && !isAgentAvailable);
              return (
                <Label
                  key={option.mode}
                  className={`flex items-start gap-3 p-3 border font-normal leading-normal ${
                    isDisabled ? 'opacity-50' : 'cursor-pointer'
                  } ${
                    effectiveMode === option.mode
                      ? 'border-primary bg-primary/10'
                      : 'border-border'
                  }`}
                >
                  <RadioGroupItem
                    className="mt-0.5"
                    value={option.mode}
                    disabled={isDisabled}
                  />
                  <span className="flex flex-col gap-0.5">
                    <span className="text-sm font-medium">
                      {translate(option.labelKey)}
                    </span>
                    <span className="text-xs text-foreground/60">
                      {option.mode === PostRepurposeMode.AGENT &&
                      !isAgentAvailable
                        ? translate('notAvailableForThisChannel')
                        : translate(option.descriptionKey)}
                    </span>
                  </span>
                </Label>
              );
            })}
          </RadioGroup>
        </FormControl>

        <ModalActions>
          <Button
            label={translate('cancel')}
            variant={ButtonVariant.GHOST}
            size={ButtonSize.LG}
            onClick={handleCancel}
            isDisabled={isLoading}
          />

          <Button
            label={translate('createDraft')}
            variant={ButtonVariant.DEFAULT}
            size={ButtonSize.LG}
            onClick={handleSubmit}
            isLoading={isLoading}
            isDisabled={!platform}
          />
        </ModalActions>
      </div>
    </Modal>
  );
}
