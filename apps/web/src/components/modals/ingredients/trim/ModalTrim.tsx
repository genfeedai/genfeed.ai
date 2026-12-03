'use client';

import { ButtonVariant } from '@genfeedai/contracts';
import { closeModal } from '@genfeedai/helpers/ui/modal/modal.helper';
import type { ModalTrimProps } from '@genfeedai/props/modals/modal.props';
import VideoPlayer from '@ui/display/video-player/VideoPlayer';
import VideoTrimTimeline from '@ui/display/video-trim-timeline/VideoTrimTimeline';
import ModalActions from '@ui/modals/actions/ModalActions';
import Modal from '@ui/modals/modal/Modal';
import { Alert } from '@ui/primitives/alert';
import { Button } from '@ui/primitives/button';
import { Play, X } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useVideoTrim } from '@/hooks/media/use-video-trim/use-video-trim';

export default function ModalTrim({
  videoUrl,
  videoId,
  videoDuration,
  onConfirm,
  onClose,
}: ModalTrimProps) {
  const translate = useTranslations('ui.modalTrim');

  const modalId = `modal-trim-${videoId}`;

  const {
    videoRef,
    startTime,
    endTime,
    trimDuration,
    thumbnails,
    isGeneratingThumbnails,
    error,
    isValid,
    handleRangeChange,
    playTrimmedPortion,
  } = useVideoTrim({
    maxDuration: 15,
    minDuration: 2,
    videoDuration,
  });

  const handleConfirm = () => {
    if (isValid) {
      onConfirm(startTime, endTime);
      closeModal(modalId);
    }
  };

  const handleClose = () => {
    closeModal(modalId);
    onClose();
  };

  return (
    <Modal
      id={modalId}
      title={translate('trimVideo')}
      isFullScreen
      onClose={handleClose}
      modalBoxClassName="p-6"
    >
      <div className="flex flex-col h-full gap-6">
        {/* Video Player Section */}
        <div className="flex-1 min-h-0 flex items-center justify-center bg-background overflow-hidden">
          <div className="relative size-full max-h-full">
            <VideoPlayer
              videoRef={videoRef}
              src={videoUrl}
              config={{
                autoPlay: false,
                controls: true,
                loop: false,
                muted: false,
                playsInline: true,
                preload: 'metadata',
              }}
            />
          </div>
        </div>

        {/* Timeline Section */}
        <div className="flex-shrink-0 space-y-4">
          <VideoTrimTimeline
            videoDuration={videoDuration}
            startTime={startTime}
            endTime={endTime}
            thumbnails={thumbnails}
            isGeneratingThumbnails={isGeneratingThumbnails}
            onRangeChange={handleRangeChange}
          />

          {/* Error Display */}
          {error && <Alert variant="destructive">{error}</Alert>}

          {/* Action Buttons */}
          <ModalActions className="justify-between gap-4">
            <div className="flex items-center gap-2">
              <Button
                label={translate('previewClip')}
                icon={<Play />}
                onClick={playTrimmedPortion}
                variant={ButtonVariant.SECONDARY}
                isDisabled={!isValid}
                tooltip={translate('playTheSelectedClip')}
              />
            </div>

            <div className="flex items-center gap-2">
              <Button
                label={translate('cancel')}
                icon={<X />}
                onClick={handleClose}
                variant={ButtonVariant.SECONDARY}
              />
              <Button
                label={translate('confirm')}
                onClick={handleConfirm}
                variant={ButtonVariant.DEFAULT}
                isDisabled={!isValid}
                tooltip={
                  !isValid
                    ? 'Please select a clip between 2-15 seconds'
                    : `Trim video to ${Math.floor(trimDuration)}s clip`
                }
              />
            </div>
          </ModalActions>
        </div>
      </div>
    </Modal>
  );
}
