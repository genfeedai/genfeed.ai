'use client';

import {
  ButtonSize,
  ButtonVariant,
  ModalEnum,
  PostStatus,
} from '@genfeedai/contracts';
import { closeModal } from '@genfeedai/helpers/ui/modal/modal.helper';
import { useResetOnChange } from '@hooks/utils/use-reset-on-change/use-reset-on-change';
import InsetSurface from '@ui/display/inset-surface/InsetSurface';
import ModalActions from '@ui/modals/actions/ModalActions';
import Modal from '@ui/modals/modal/Modal';
import { Alert } from '@ui/primitives/alert';
import { Button } from '@ui/primitives/button';
import FormControl from '@ui/primitives/field';
import { Input } from '@ui/primitives/input';
import { Copy } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useCallback, useRef, useState } from 'react';
import LazyRichTextEditor from '@/components/editors/LazyRichTextEditor';
import { useModalAutoOpen } from '@/hooks/ui/use-modal-auto-open/use-modal-auto-open';
import type { ModalPostRemixProps } from '@/props/modals/modal-post-remix.props';

export default function ModalPostRemix({
  post,
  isOpen,
  openKey,
  onSubmit,
  onClose,
}: ModalPostRemixProps) {
  const translate = useTranslations('ui.modalPostRemix');

  useModalAutoOpen(ModalEnum.POST_REMIX, { isOpen, openKey });

  // Refs for callbacks to prevent re-renders
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;
  const onSubmitRef = useRef(onSubmit);
  onSubmitRef.current = onSubmit;

  const [form, setForm] = useState({
    description: post.description || '',
    label: `Remix: ${post.label || 'Untitled'}`,
  });
  const [isLoading, setIsLoading] = useState(false);

  // Reset form when post changes
  useResetOnChange([post.id], () => {
    setForm({
      description: post.description || '',
      label: `Remix: ${post.label || 'Untitled'}`,
    });
  });

  // Called when Cancel button is clicked - initiates the close
  const handleCancel = useCallback(() => {
    closeModal(ModalEnum.POST_REMIX);
    onCloseRef.current?.();
  }, []);

  // Called by Modal's onClose after modal is closed - just cleanup, no re-close
  const handleModalClosed = useCallback(() => {
    // Parent cleanup only, modal is already closed
    onCloseRef.current?.();
  }, []);

  const handleSubmit = useCallback(async () => {
    if (!form.description.trim()) {
      return;
    }

    try {
      setIsLoading(true);
      await onSubmitRef.current(form.description, form.label);
      handleCancel();
    } finally {
      setIsLoading(false);
    }
  }, [form, handleCancel]);

  return (
    <Modal
      id={ModalEnum.POST_REMIX}
      title={translate('createRemixPost')}
      onClose={handleModalClosed}
    >
      <div className="space-y-4">
        <InsetSurface
          className="flex items-center gap-2 text-sm text-foreground/70"
          density="compact"
          tone="muted"
        >
          <Copy className="size-5 text-primary" />
          <span>{translate('createAVariantOfThis')}</span>
        </InsetSurface>

        {post.status === PostStatus.PUBLIC && (
          <Alert size="sm" variant="success">
            {translate('originalPostStats', {
              likes: post.totalLikes || 0,
              views: post.totalViews || 0,
            })}
          </Alert>
        )}

        <FormControl label={translate('label')}>
          <Input
            name="remixLabel"
            value={form.label}
            onChange={(e) =>
              setForm((prev) => ({ ...prev, label: e.target.value }))
            }
            placeholder={translate('enterLabelForTheRemix')}
          />
        </FormControl>

        <FormControl label={translate('description')} isRequired>
          <LazyRichTextEditor
            value={form.description}
            onChange={(val) =>
              setForm((prev) => ({ ...prev, description: val }))
            }
            minHeight={{ desktop: 200, mobile: 150 }}
            placeholder={translate('enterNewDescriptionCaption')}
          />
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
            label={translate('createRemix')}
            variant={ButtonVariant.DEFAULT}
            size={ButtonSize.LG}
            onClick={handleSubmit}
            isLoading={isLoading}
            isDisabled={!form.description.trim()}
          />
        </ModalActions>
      </div>
    </Modal>
  );
}
