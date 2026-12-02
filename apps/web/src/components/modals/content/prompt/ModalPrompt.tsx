import { ButtonSize, ButtonVariant, ModalEnum } from '@genfeedai/contracts';
import { closeModal } from '@genfeedai/helpers/ui/modal/modal.helper';
import type { ModalPromptProps } from '@genfeedai/props/modals/modal.props';
import { ClipboardService } from '@genfeedai/services/core/clipboard.service';
import ModalActions from '@ui/modals/actions/ModalActions';
import Modal from '@ui/modals/modal/Modal';
import { Button } from '@ui/primitives/button';
import { Copy, Sparkles } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useModalAutoOpen } from '@/hooks/ui/use-modal-auto-open/use-modal-auto-open';

export default function ModalPrompt({
  originalPrompt,
  enhancedPrompt,
  style,
  mood,
  camera,
  fontFamily,
  blacklists,
  sounds,
  onClose,
  onUsePrompt,
  error,
  isOpen,
  openKey,
}: ModalPromptProps) {
  const translate = useTranslations('ui.modalPrompt');

  const clipboardService = ClipboardService.getInstance();
  const shouldAutoOpen =
    isOpen ?? Boolean(originalPrompt || enhancedPrompt || error);
  useModalAutoOpen(ModalEnum.PROMPT, { isOpen: shouldAutoOpen, openKey });

  const handleCopy = async (text: string) =>
    await clipboardService.copyToClipboard(text);

  const closeModalPrompt = () => {
    closeModal(ModalEnum.PROMPT);
    onClose?.();
  };

  const handleUsePrompt = () => {
    if (onUsePrompt) {
      // Use enhanced prompt if available, otherwise use original
      const textToUse = enhancedPrompt || originalPrompt || '';

      onUsePrompt({
        blacklists,
        camera,
        fontFamily,
        mood,
        sounds,
        style,
        text: textToUse,
      });

      closeModalPrompt();
    }
  };

  const rows = [
    {
      copyValue: originalPrompt,
      label: translate('originalPrompt'),
      value: originalPrompt || translate('noPromptAvailable'),
    },
    { label: translate('style'), value: style || translate('none') },
    { label: translate('mood'), value: mood || translate('none') },
    { label: translate('camera'), value: camera || translate('none') },
    { label: translate('fontFamily'), value: fontFamily || translate('none') },
    {
      label: translate('blacklists'),
      value:
        blacklists && blacklists.length > 0
          ? blacklists.join(', ')
          : translate('none'),
    },
    {
      label: translate('sounds'),
      value:
        sounds && sounds.length > 0 ? sounds.join(', ') : translate('none'),
    },
  ];

  return (
    <Modal
      id={ModalEnum.PROMPT}
      title={translate('promptDetails')}
      error={error}
    >
      <div className="space-y-6">
        <div>
          <div className="flex items-center justify-between mb-2">
            <h4 className="font-semibold">{rows[0].label}</h4>
            {rows[0].copyValue && (
              <Button
                label={<Copy />}
                variant={ButtonVariant.SECONDARY}
                size={ButtonSize.MICRO}
                tooltip={translate('copyPrompt')}
                onClick={() => handleCopy(rows[0].copyValue || '')}
              />
            )}
          </div>
          <p className="text-muted-foreground whitespace-pre-wrap">
            {rows[0].value}
          </p>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {rows.slice(1).map((row) => (
            <div key={row.label}>
              <div className="flex items-center justify-between mb-2">
                <h4 className="font-semibold">{row.label}</h4>
                {row.copyValue && (
                  <Button
                    label={<Copy />}
                    variant={ButtonVariant.SECONDARY}
                    size={ButtonSize.MICRO}
                    tooltip={translate('copyPrompt')}
                    onClick={() => handleCopy(row.copyValue || '')}
                  />
                )}
              </div>
              <p className="text-muted-foreground whitespace-pre-wrap">
                {row.value}
              </p>
            </div>
          ))}
        </div>
      </div>

      <ModalActions>
        <Button
          label={translate('close')}
          variant={ButtonVariant.SECONDARY}
          onClick={closeModalPrompt}
        />

        {onUsePrompt && (
          <Button
            label={translate('usePrompt')}
            variant={ButtonVariant.DEFAULT}
            onClick={handleUsePrompt}
            icon={<Sparkles />}
          />
        )}
      </ModalActions>
    </Modal>
  );
}
