'use client';

import { ButtonVariant } from '@genfeedai/contracts';
import type { ModalPostSimpleActionsProps } from '@genfeedai/props/modals/modal.props';
import ModalActions from '@ui/modals/actions/ModalActions';
import { Button } from '@ui/primitives/button';
import FormDateTimePicker from '@ui/primitives/date-time-picker';
import YouTubeUploadDeclaration from '@ui/publisher/YouTubeUploadDeclaration';
import { useTranslations } from 'next-intl';
import { useState } from 'react';

export default function ModalPostSimpleActions({
  isSubmitting,
  isOverLimit,
  isTitleError,
  isFormValid,
  isEditMode,
  isThreadReply,
  isHandoff = false,
  isThread = false,
  hasPublishChoices = false,
  hasAccount = false,
  browserTimezone,
  scheduledDate = '',
  onScheduledDateChange,
  onSaveDraft,
  onPublishNow,
  onSchedule,
  onContinue,
  composerStep,
  onComposerStepChange,
  showViewDetailsButton,
  onViewDetails,
  onViewDetailsClick,
  onCancel,
  youtubeUpload,
}: ModalPostSimpleActionsProps) {
  const translateText = useTranslations('ui.modalPostFields');

  const translate = useTranslations('ui.postComposer');
  const [isSchedulePickerOpen, setIsSchedulePickerOpen] = useState(false);
  const isBlocked = isSubmitting || isOverLimit || isTitleError || !isFormValid;
  const isChannelsStep = composerStep === 'channels';
  const submitLabel = (() => {
    if (isSubmitting) {
      return 'Saving…';
    }
    if (isEditMode) {
      return 'Save';
    }
    if (isThreadReply) {
      return 'Add Reply';
    }
    if (isThread) {
      return translate('createThread');
    }
    return translate('saveDraft');
  })();

  return (
    <ModalActions className="flex-col items-stretch">
      {hasPublishChoices &&
      !isHandoff &&
      !isChannelsStep &&
      isSchedulePickerOpen ? (
        <div className="w-full">
          <FormDateTimePicker
            label={translate('scheduleAt')}
            value={scheduledDate}
            timezone={browserTimezone}
            onChange={(value) =>
              onScheduledDateChange?.(value ? value.toISOString() : '')
            }
          />
        </div>
      ) : null}
      {hasPublishChoices && !isHandoff && !isChannelsStep && !hasAccount ? (
        <p className="w-full text-xs text-foreground/60">
          {translate('scheduleNeedsAccount')}
        </p>
      ) : null}
      {youtubeUpload && hasPublishChoices && !isHandoff && !isChannelsStep ? (
        <YouTubeUploadDeclaration
          isDisabled={isSubmitting}
          madeForKids={youtubeUpload.madeForKids}
          onMadeForKidsChange={youtubeUpload.onMadeForKidsChange}
        />
      ) : null}
      <div className="flex justify-between w-full">
        <div className="flex gap-2">
          {composerStep === 'content' ? (
            <Button
              type="button"
              label={translate('back')}
              variant={ButtonVariant.GHOST}
              onClick={() => onComposerStepChange?.('channels')}
              isDisabled={isSubmitting}
            />
          ) : null}
          {showViewDetailsButton && onViewDetails && (
            <Button
              type="button"
              label={translateText('viewDetails')}
              variant={ButtonVariant.SECONDARY}
              onClick={onViewDetailsClick}
              isDisabled={isSubmitting}
            />
          )}
        </div>

        <div className="flex gap-2">
          <Button
            type="button"
            label={translateText('cancel')}
            variant={ButtonVariant.SECONDARY}
            onClick={onCancel}
            isDisabled={isSubmitting}
          />

          {isHandoff ? (
            <Button
              type="button"
              label={translate('continue')}
              variant={ButtonVariant.DEFAULT}
              onClick={onContinue}
            />
          ) : isChannelsStep ? (
            <Button
              type="button"
              label={translate('nextStep')}
              variant={ButtonVariant.DEFAULT}
              onClick={() => onComposerStepChange?.('content')}
            />
          ) : hasPublishChoices ? (
            <>
              <Button
                type="button"
                label={translate('saveDraft')}
                variant={ButtonVariant.SECONDARY}
                onClick={onSaveDraft}
                isDisabled={isBlocked}
              />
              {isSchedulePickerOpen ? (
                <Button
                  type="button"
                  label={translate('confirmSchedule')}
                  variant={ButtonVariant.SECONDARY}
                  onClick={onSchedule}
                  isDisabled={isBlocked || !hasAccount || !scheduledDate}
                />
              ) : (
                <Button
                  type="button"
                  label={translate('schedule')}
                  variant={ButtonVariant.SECONDARY}
                  onClick={() => setIsSchedulePickerOpen(true)}
                  isDisabled={isBlocked || !hasAccount}
                />
              )}
              <Button
                type="button"
                label={translate('publishNow')}
                variant={ButtonVariant.DEFAULT}
                action="post.publish-now"
                onClick={onPublishNow}
                isDisabled={isBlocked || !hasAccount}
              />
            </>
          ) : (
            <Button
              type="submit"
              label={submitLabel}
              variant={ButtonVariant.DEFAULT}
              isDisabled={isBlocked}
            />
          )}
        </div>
      </div>
    </ModalActions>
  );
}
