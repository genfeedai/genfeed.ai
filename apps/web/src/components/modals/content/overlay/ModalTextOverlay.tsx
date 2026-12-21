'use client';

import {
  ButtonVariant,
  FONT_FAMILY_METADATA,
  FontFamily,
  ModalEnum,
} from '@genfeedai/contracts';
import type { ITextOverlayErrors } from '@genfeedai/contracts/interfaces/ui/text-overlay-errors.interface';
import { closeModal } from '@genfeedai/helpers/ui/modal/modal.helper';
import { useAuthedService } from '@genfeedai/hooks/auth/use-authed-service/use-authed-service';
import type { ModalTextOverlayProps } from '@genfeedai/props/modals/modal.props';
import { logger } from '@genfeedai/services/core/logger.service';
import { NotificationsService } from '@genfeedai/services/core/notifications.service';
import { VideosService } from '@genfeedai/services/ingredients/videos.service';
import { getJsonApiErrorMessage } from '@services/core/json-api-error-message';
import ModalActions from '@ui/modals/actions/ModalActions';
import Modal from '@ui/modals/modal/Modal';
import { Button } from '@ui/primitives/button';
import FormControl from '@ui/primitives/field';
import { Input } from '@ui/primitives/input';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@ui/primitives/select';
import { useTranslations } from 'next-intl';
import { useState } from 'react';

/** Keeps the video's own font (the one picked in the prompt bar). */
const DEFAULT_FONT = 'default';

export default function ModalTextOverlay({
  video,
  onConfirm,
}: ModalTextOverlayProps) {
  const translate = useTranslations('ui.modalTextOverlay');

  const t = useTranslations('ui.textOverlayFields');
  const notificationsService = NotificationsService.getInstance();

  const getVideosService = useAuthedService((token: string) =>
    VideosService.getInstance(token),
  );

  const [text, setText] = useState('');
  const [position, setPosition] = useState('center');
  const [fontSize, setFontSize] = useState('medium');
  const [fontFamily, setFontFamily] = useState(DEFAULT_FONT);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [errors, setErrors] = useState<ITextOverlayErrors>({});
  const [error, setError] = useState<string | null>(null);

  const validateForm = () => {
    const newErrors: ITextOverlayErrors = {};
    if (!text.trim()) {
      newErrors.text = 'Text is required';
    }

    setErrors(newErrors);
    return Object.keys(newErrors).length === 0;
  };

  const handleSubmit = async () => {
    if (!validateForm()) {
      return;
    }

    setIsSubmitting(true);
    setError(null); // Clear any previous errors
    try {
      const service = (await getVideosService()) as VideosService;
      await service.postTextOverlay(video.id, {
        ...(fontFamily !== DEFAULT_FONT ? { fontFamily } : {}),
        fontSize,
        position,
        text: text.trim(),
      });

      notificationsService.success('Adding text overlay…');
      closeModalTextOverlay();
      onConfirm?.();
      setIsSubmitting(false);
    } catch (error) {
      logger.error('Failed to add text overlay', error);
      const errorMessage = getJsonApiErrorMessage(
        error,
        'Failed to add text overlay',
      );
      setError(errorMessage);
      setIsSubmitting(false);
    }
  };

  const closeModalTextOverlay = () => {
    closeModal(ModalEnum.TEXT_OVERLAY);
    setText('');
    setPosition('center');
    setFontSize('medium');
    setFontFamily(DEFAULT_FONT);
    setErrors({});
    setError(null); // Clear error when closing modal
  };

  return (
    <Modal
      id={ModalEnum.TEXT_OVERLAY}
      title={translate('addTextOverlay')}
      error={error}
      onClose={() => setError(null)}
    >
      <div className="space-y-4">
        <FormControl label={translate('text')} error={errors.text} isRequired>
          <Input
            name="text"
            type="text"
            placeholder={translate('enterTextToOverlayOn')}
            value={text}
            onChange={(e) => {
              setText(e.target.value);
              if (errors.text) {
                setErrors((previousErrors) => ({
                  ...previousErrors,
                  text: undefined,
                }));
              }
            }}
          />
        </FormControl>

        <FormControl label={translate('position')}>
          <Select value={position} onValueChange={setPosition}>
            <SelectTrigger>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="top">{translate('top')}</SelectItem>
              <SelectItem value="center">{translate('center')}</SelectItem>
              <SelectItem value="bottom">{translate('bottom')}</SelectItem>
              <SelectItem value="top-left">{translate('topLeft')}</SelectItem>
              <SelectItem value="top-right">{translate('topRight')}</SelectItem>
              <SelectItem value="bottom-left">
                {translate('bottomLeft')}
              </SelectItem>
              <SelectItem value="bottom-right">
                {translate('bottomRight')}
              </SelectItem>
            </SelectContent>
          </Select>
        </FormControl>

        <FormControl label={t('font')}>
          <Select value={fontFamily} onValueChange={setFontFamily}>
            <SelectTrigger aria-label={t('font')}>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={DEFAULT_FONT}>{t('fontDefault')}</SelectItem>
              {Object.values(FontFamily).map((font) => (
                <SelectItem key={font} value={FONT_FAMILY_METADATA[font].key}>
                  {FONT_FAMILY_METADATA[font].label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </FormControl>

        <FormControl label={translate('fontSize')}>
          <Select value={fontSize} onValueChange={setFontSize}>
            <SelectTrigger>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="small">{translate('small')}</SelectItem>
              <SelectItem value="medium">{translate('medium')}</SelectItem>
              <SelectItem value="large">{translate('large')}</SelectItem>
              <SelectItem value="extra-large">
                {translate('extraLarge')}
              </SelectItem>
            </SelectContent>
          </Select>
        </FormControl>
      </div>

      <ModalActions>
        <Button
          label={translate('cancel')}
          variant={ButtonVariant.GHOST}
          onClick={() => closeModalTextOverlay()}
          isDisabled={isSubmitting}
        />

        <Button
          label={translate('addText')}
          variant={ButtonVariant.DEFAULT}
          onClick={handleSubmit}
          isLoading={isSubmitting}
          isDisabled={!text.trim()}
        />
      </ModalActions>
    </Modal>
  );
}
