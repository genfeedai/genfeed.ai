import { ButtonSize, ButtonVariant } from '@genfeedai/contracts';
import {
  CLIPPER_SOURCE_NO_SPEECH_FAILURE,
  CLIPPER_SOURCE_TOO_LONG_CODE,
} from '@genfeedai/contracts/interfaces';
import { Button } from '@ui/primitives/button';
import { InlineMessage } from '@ui/primitives/inline-message';
import { Input } from '@ui/primitives/input';
import { Progress } from '@ui/primitives/progress';
import { Upload } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useRef } from 'react';
import type { ClipperSourceFailureActionsProps } from '@/props/studio/clipper.props';

/**
 * What to do about a source that failed: run it again when that can help, and
 * for an old YouTube-link project upload the file, which starts a new project with the same
 * settings.
 */
export default function ClipperSourceFailureActions({
  error,
  isSubmitting,
  mode,
  onRetrySource,
  onUploadInstead,
  source,
  uploadProgress,
}: ClipperSourceFailureActionsProps) {
  const t = useTranslations('pages.studioClipper');
  const fileInputRef = useRef<HTMLInputElement>(null);
  // A YouTube source is from before links were refused; it cannot run again.
  const isYoutubeSource = source.kind === 'youtube';
  const isRetryable = !isYoutubeSource && source.failure?.retryable === true;
  const isRetryExhausted = source.retryCount >= source.maxRetries;
  // The same video as a file is still too long, or still silent.
  const canUploadInstead =
    isYoutubeSource &&
    source.failure?.code !== CLIPPER_SOURCE_TOO_LONG_CODE &&
    source.failure?.code !== CLIPPER_SOURCE_NO_SPEECH_FAILURE.code;
  // Raw cuts are cut from the picture, so the API refuses audio for them.
  const isVideoOnly = mode === 'raw-cut';

  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center gap-2">
        {canUploadInstead ? (
          <>
            <Input
              ref={fileInputRef}
              accept={isVideoOnly ? 'video/*' : 'audio/*,video/*'}
              aria-hidden="true"
              className="sr-only"
              data-testid="clipper-upload-instead"
              onChange={(event) => {
                const file = event.target.files?.[0];
                event.target.value = '';
                if (file) onUploadInstead(file);
              }}
              tabIndex={-1}
              type="file"
            />
            <Button
              icon={<Upload className="size-3.5" />}
              isDisabled={isSubmitting}
              onClick={() => fileInputRef.current?.click()}
              size={ButtonSize.SM}
              variant={
                isRetryable ? ButtonVariant.SECONDARY : ButtonVariant.DEFAULT
              }
              withWrapper={false}
            >
              {t(isVideoOnly ? 'uploadVideo' : 'uploadAudioOrVideo')}
            </Button>
          </>
        ) : null}
        {isRetryable ? (
          <Button
            isDisabled={isSubmitting || isRetryExhausted}
            onClick={onRetrySource}
            size={ButtonSize.SM}
            variant={ButtonVariant.SECONDARY}
            withWrapper={false}
          >
            {t('retrySourceProcessing')}
          </Button>
        ) : null}
      </div>
      {isRetryable && isRetryExhausted ? (
        <InlineMessage size="xs" tone="muted">
          {t('sourceRetryLimitReached')}
        </InlineMessage>
      ) : null}
      {isSubmitting && uploadProgress > 0 ? (
        <div>
          <Progress
            aria-label={t('uploadProgressAria', { progress: uploadProgress })}
            size="sm"
            value={uploadProgress}
          />
          <p className="mt-1 text-xs text-muted-foreground">
            {t('uploadingSource', { progress: uploadProgress })}
          </p>
        </div>
      ) : null}
      {error ? <InlineMessage tone="error">{error}</InlineMessage> : null}
    </div>
  );
}
