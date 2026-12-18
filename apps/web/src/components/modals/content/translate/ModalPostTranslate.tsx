'use client';

import { ButtonSize, ButtonVariant, ModalEnum } from '@genfeedai/contracts';
import type { ContentLanguage } from '@genfeedai/contracts/api-types/contracts/content-language.contract';
import { POST_TRANSLATION_CHARACTERS_PER_CREDIT } from '@genfeedai/contracts/constants/post-translation.constant';
import { closeModal } from '@genfeedai/helpers/ui/modal/modal.helper';
import type { ModalPostTranslateProps } from '@genfeedai/props/modals/modal-post-translate.props';
import ContentLanguagePicker from '@ui/content/language-picker/ContentLanguagePicker';
import InsetSurface from '@ui/display/inset-surface/InsetSurface';
import ModalActions from '@ui/modals/actions/ModalActions';
import Modal from '@ui/modals/modal/Modal';
import { Button } from '@ui/primitives/button';
import FormControl from '@ui/primitives/field';
import { Languages } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useCallback, useRef, useState } from 'react';
import { useModalAutoOpen } from '@/hooks/ui/use-modal-auto-open/use-modal-auto-open';

export default function ModalPostTranslate({
  source,
  isOpen,
  openKey,
  onSubmit,
  onClose,
}: ModalPostTranslateProps) {
  const translate = useTranslations('ui.modalPostTranslate');

  useModalAutoOpen(ModalEnum.POST_TRANSLATE, { isOpen, openKey });

  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;
  const onSubmitRef = useRef(onSubmit);
  onSubmitRef.current = onSubmit;

  const [languages, setLanguages] = useState<ContentLanguage[]>([]);
  const [isLoading, setIsLoading] = useState(false);

  const handleCancel = useCallback(() => {
    closeModal(ModalEnum.POST_TRANSLATE);
    onCloseRef.current?.();
  }, []);

  const handleModalClosed = useCallback(() => {
    onCloseRef.current?.();
  }, []);

  const handleSubmit = useCallback(async () => {
    setIsLoading(true);
    try {
      await onSubmitRef.current(languages);
      handleCancel();
    } catch {
      // The opener has told the user why; the dialog stays open with the
      // languages still picked so they can try again.
    } finally {
      setIsLoading(false);
    }
  }, [languages, handleCancel]);

  return (
    <Modal
      id={ModalEnum.POST_TRANSLATE}
      title={translate('title')}
      onClose={handleModalClosed}
    >
      <div className="space-y-4">
        <InsetSurface
          className="flex items-center gap-2 text-sm text-foreground/70"
          density="compact"
          tone="muted"
        >
          <Languages aria-hidden className="size-5 shrink-0 text-primary" />
          <span>
            {translate('hint', {
              label: source.label || translate('thisPost'),
            })}
          </span>
        </InsetSurface>

        <FormControl label={translate('languages')} isRequired>
          <ContentLanguagePicker
            ariaLabel={translate('languages')}
            excludedLanguage={source.language}
            isDisabled={isLoading}
            languages={languages}
            onChange={setLanguages}
          />
        </FormControl>

        <p className="text-sm text-muted-foreground">
          {translate('cost', {
            characters: POST_TRANSLATION_CHARACTERS_PER_CREDIT,
            credits: 1,
          })}
        </p>

        <ModalActions>
          <Button
            label={translate('cancel')}
            variant={ButtonVariant.GHOST}
            size={ButtonSize.LG}
            onClick={handleCancel}
            isDisabled={isLoading}
          />

          <Button
            label={translate('submit', { count: languages.length })}
            variant={ButtonVariant.DEFAULT}
            size={ButtonSize.LG}
            onClick={handleSubmit}
            isLoading={isLoading}
            isDisabled={languages.length === 0}
          />
        </ModalActions>
      </div>
    </Modal>
  );
}
