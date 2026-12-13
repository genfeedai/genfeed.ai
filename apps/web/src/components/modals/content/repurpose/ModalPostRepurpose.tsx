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
import InsetSurface from '@ui/display/inset-surface/InsetSurface';
import ModalActions from '@ui/modals/actions/ModalActions';
import Modal from '@ui/modals/modal/Modal';
import { Button } from '@ui/primitives/button';
import FormControl from '@ui/primitives/field';
import { OptionTile, OptionTileGroup } from '@ui/primitives/option-tile';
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

  // Keyed by its trigger, so the modal remounts per open and the initial
  // value is read fresh each time.
  const [platform, setPlatform] = useState<Platform | null>(() =>
    platformOptions.some((option) => option.platform === source.initialPlatform)
      ? (source.initialPlatform ?? null)
      : null,
  );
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
        <InsetSurface
          className="flex items-center gap-2 text-sm text-foreground/70"
          density="compact"
          tone="muted"
        >
          <Repeat2 className="size-5 text-primary" />
          <span>
            {translate('repurposeHint', {
              label: source.label || translate('thisPost'),
            })}
          </span>
        </InsetSurface>

        <FormControl label={translate('targetChannel')} isRequired>
          <OptionTileGroup
            ariaLabel={translate('targetChannel')}
            columns={2}
            isDisabled={isLoading}
            onValueChange={(value) => setPlatform(value as Platform)}
            value={platform ?? undefined}
          >
            {platformOptions.map((option) => {
              const Icon = getPlatformIconComponent(option.platform);
              return (
                <OptionTile
                  icon={Icon ? <Icon aria-hidden className="size-4" /> : null}
                  key={option.platform}
                  size="sm"
                  title={option.label}
                  value={option.platform}
                />
              );
            })}
          </OptionTileGroup>
        </FormControl>

        <FormControl label={translate('howToAdaptTheContent')}>
          <OptionTileGroup
            ariaLabel={translate('howToAdaptTheContent')}
            columns={1}
            isDisabled={isLoading}
            onValueChange={(value) => setMode(value as PostRepurposeMode)}
            value={effectiveMode}
          >
            {MODE_OPTIONS.map((option) => {
              const isUnavailable =
                option.mode === PostRepurposeMode.AGENT && !isAgentAvailable;
              return (
                <OptionTile
                  description={
                    isUnavailable
                      ? translate('notAvailableForThisChannel')
                      : translate(option.descriptionKey)
                  }
                  isUnavailable={isUnavailable}
                  key={option.mode}
                  title={translate(option.labelKey)}
                  value={option.mode}
                />
              );
            })}
          </OptionTileGroup>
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
