import { ButtonVariant, ModalEnum } from '@genfeedai/contracts';
import { closeModal } from '@genfeedai/helpers/ui/modal/modal.helper';
import type { ModalPromptProps } from '@genfeedai/props/modals/modal.props';
import { CopyButton } from '@ui/buttons/CopyButton';
import ModalActions from '@ui/modals/actions/ModalActions';
import Modal from '@ui/modals/modal/Modal';
import { Button } from '@ui/primitives/button';
import {
  DefinitionDetail,
  DefinitionList,
  DefinitionRow,
  DefinitionTerm,
} from '@ui/primitives/definition-list';
import { Sparkles } from 'lucide-react';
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

  const shouldAutoOpen =
    isOpen ?? Boolean(originalPrompt || enhancedPrompt || error);
  useModalAutoOpen(ModalEnum.PROMPT, { isOpen: shouldAutoOpen, openKey });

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
      <DefinitionList variant="properties">
        {rows.map((row) => (
          <DefinitionRow key={row.label}>
            <DefinitionTerm>{row.label}</DefinitionTerm>
            <DefinitionDetail className="flex items-start justify-between gap-2">
              <span className="whitespace-pre-wrap">{row.value}</span>
              {row.copyValue ? (
                <CopyButton
                  label={translate('copyPrompt')}
                  value={row.copyValue}
                />
              ) : null}
            </DefinitionDetail>
          </DefinitionRow>
        ))}
      </DefinitionList>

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
