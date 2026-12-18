'use client';

import { ButtonVariant } from '@genfeedai/contracts';
import VideoPlayer from '@ui/display/video-player/VideoPlayer';
import { Alert, AlertDescription } from '@ui/primitives/alert';
import { Button } from '@ui/primitives/button';
import { Checkbox } from '@ui/primitives/checkbox';
import { Input } from '@ui/primitives/input';
import { Progress } from '@ui/primitives/progress';
import { useTranslations } from 'next-intl';
import { useCallback, useState } from 'react';
import {
  AVATAR_TWIN_MAX_BYTES,
  AVATAR_TWIN_MAX_SECONDS,
  AVATAR_TWIN_MIN_SECONDS,
} from './avatar-twin.constants';
import type {
  AvatarTwinEnrollment,
  AvatarTwinRecorderProps,
} from './props/avatar-twin.props';

type InviteProps = Omit<AvatarTwinRecorderProps, 'onSubmit'> &
  Pick<AvatarTwinEnrollment, 'submit'>;

export default function AvatarTwinInvite({
  onCancel,
  submit,
  submitPhase,
  uploadProgress,
}: InviteProps) {
  const t = useTranslations('pages.library.avatarTwin');
  const [name, setName] = useState('');
  const [recording, setRecording] = useState<File>();
  const [preview, setPreview] = useState('');
  const [valid, setValid] = useState(false);
  const [permission, setPermission] = useState(false);
  const [error, setError] = useState('');
  const busy = !!submitPhase;
  const mountPreview = useCallback(
    (element: HTMLDivElement | null) => {
      if (!element || !recording) return;
      const url = URL.createObjectURL(recording);
      setPreview(url);
      return () => URL.revokeObjectURL(url);
    },
    [recording],
  );

  const choose = (file?: File) => {
    setPermission(false);
    setValid(false);
    setPreview('');
    setRecording(undefined);
    setError('');
    if (!file) return;
    if (file.size > AVATAR_TWIN_MAX_BYTES)
      return setError(t('errors.tooLarge'));
    if (
      !file.size ||
      !['video/mp4', 'video/quicktime', 'video/webm'].includes(file.type)
    )
      return setError(t('invite.invalid'));
    setRecording(file);
  };

  const start = async () => {
    if (!recording || !valid || !permission || !name.trim() || busy) return;
    setError('');
    try {
      await submit({
        name: name.trim(),
        recording,
        subject: 'external',
        hasSubjectPermission: true,
        isRecordingKept: false,
      });
    } catch {
      setError(t('errors.submit'));
    }
  };

  return (
    <div className="grid gap-6 lg:grid-cols-2">
      <div className="flex flex-col gap-4">
        <Input
          label={t('invite.name')}
          disabled={busy}
          maxLength={64}
          value={name}
          onChange={(event) => {
            setName(event.target.value);
            setPermission(false);
          }}
        />

        <Input
          label={t('invite.file')}
          type="file"
          accept="video/mp4,video/quicktime,video/webm"
          disabled={busy}
          onChange={(event) => {
            choose(event.target.files?.[0]);
            event.target.value = '';
          }}
        />

        <p className="text-sm text-muted-foreground">{t('invite.guide')}</p>
        <Checkbox
          isChecked={permission}
          isDisabled={busy || !valid}
          label={t('invite.permission')}
          onCheckedChange={(value) => setPermission(value === true)}
        />
        <p className="text-sm text-muted-foreground">{t('invite.retention')}</p>
        {error ? (
          <Alert variant="destructive">
            <AlertDescription>{error}</AlertDescription>
          </Alert>
        ) : null}
        {submitPhase ? (
          <Progress
            isIndeterminate={submitPhase === 'starting'}
            value={uploadProgress}
          />
        ) : null}
        <div className="flex gap-2">
          <Button
            isDisabled={busy || !name.trim() || !valid || !permission}
            label={submitPhase ? t(`submit.${submitPhase}`) : t('invite.start')}
            onClick={() => void start()}
          />
          {onCancel ? (
            <Button
              isDisabled={busy}
              variant={ButtonVariant.GHOST}
              label={t('record.cancel')}
              onClick={onCancel}
            />
          ) : null}
        </div>
      </div>
      {recording ? (
        <div ref={mountPreview}>
          {preview ? (
            <VideoPlayer
              key={preview}
              className="aspect-video w-full overflow-hidden rounded-lg"
              ariaLabel={t('invite.file')}
              src={preview}
              mediaProps={{
                onError: () => {
                  setValid(false);
                  setError(t('invite.invalid'));
                },
                onLoadedMetadata: ({ currentTarget }) => {
                  const { duration, videoWidth } = currentTarget;
                  const ok =
                    videoWidth > 0 &&
                    duration >= AVATAR_TWIN_MIN_SECONDS &&
                    duration <= AVATAR_TWIN_MAX_SECONDS;
                  setValid(ok);
                  setError(ok ? '' : t('invite.invalid'));
                },
              }}
            />
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
