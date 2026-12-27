'use client';

import { AvatarTwinStatus, ButtonVariant } from '@genfeedai/contracts';
import { APP_ROUTES } from '@genfeedai/contracts/constants';
import { useSettingsModalHref } from '@genfeedai/hooks/navigation/use-settings-href';
import { useOrgUrl } from '@hooks/navigation/use-org-url';
import Container from '@ui/layout/container/Container';
import { Alert, AlertDescription } from '@ui/primitives/alert';
import { Button } from '@ui/primitives/button';
import { Skeleton } from '@ui/primitives/skeleton';
import { Stepper } from '@ui/primitives/stepper';
import { UserRound } from 'lucide-react';
import { usePathname } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { useIsAppAvailable } from '@/components/shell/use-available-rail-apps';
import { AVATAR_TWIN_DEFAULT_NAME } from '@/features/avatar-twins/avatar-twin.constants';
import AvatarTwinConnectStep from '@/features/avatar-twins/avatar-twin-connect-step';
import AvatarTwinProgress from '@/features/avatar-twins/avatar-twin-progress';
import AvatarTwinRecorder from '@/features/avatar-twins/avatar-twin-recorder';
import { useAvatarTwinEnrollment } from '@/features/avatar-twins/hooks/use-avatar-twin-enrollment';
import AvatarTwinInvite from './avatar-twin-invite';

const STEP = { CONNECT: 0, CONSENT: 2, DONE: 3, RECORD: 1 } as const;

/**
 * Train from a self-recording or authorized footage. The step follows the stored enrollment, so a reload
 * or a closed tab resumes where the person left off.
 */
export default function AvatarTwinWizard() {
  const translate = useTranslations('pages.library.avatarTwin');
  const [external, setExternal] = useState(false);
  const pathname = usePathname();
  const { href } = useOrgUrl();
  const settingsModalHref = useSettingsModalHref();
  const isPlaygroundAvailable = useIsAppAvailable('playground');
  const {
    applyToBrand,
    brandUsage,
    connectionState,
    isLoading,
    isRetaking,
    loadError,
    openConsent,
    recheckConnection,
    remove,
    setIsRetaking,
    submit,
    submitPhase,
    twin,
    twins,
    selectTwin,
    uploadProgress,
  } = useAvatarTwinEnrollment();

  const isConnected = connectionState === 'connected';
  const isRecording = !twin || isRetaking;
  const currentStep = !isConnected
    ? STEP.CONNECT
    : isRecording || twin.status === AvatarTwinStatus.FAILED
      ? STEP.RECORD
      : twin.status === AvatarTwinStatus.READY
        ? STEP.DONE
        : STEP.CONSENT;

  const steps = [
    { id: 'connect', label: translate('steps.connect') },
    { id: 'record', label: translate('steps.record') },
    { id: 'consent', label: translate('steps.consent') },
    { id: 'done', label: translate('steps.done') },
  ];

  const renderStep = () => {
    if (isLoading) return <Skeleton className="h-64 w-full" />;
    if (loadError)
      return (
        <Alert variant="destructive">
          <AlertDescription>{translate('loadError')}</AlertDescription>
        </Alert>
      );
    if (!isConnected)
      return (
        <AvatarTwinConnectStep
          connectHref={settingsModalHref('organization/integrations')}
          isInvalid={connectionState === 'invalid'}
          onRecheck={() => {
            void recheckConnection();
          }}
        />
      );
    if (isRecording) {
      const cancel = twin ? () => setIsRetaking(false) : undefined;
      return (
        <>
          <div className="flex flex-wrap gap-2">
            <Button
              isDisabled={!!submitPhase}
              variant={
                external ? ButtonVariant.SECONDARY : ButtonVariant.DEFAULT
              }
              aria-pressed={!external}
              label={translate('invite.self')}
              onClick={() => setExternal(false)}
            />
            <Button
              isDisabled={!!submitPhase}
              variant={
                !external ? ButtonVariant.SECONDARY : ButtonVariant.DEFAULT
              }
              aria-pressed={external}
              label={translate('invite.other')}
              onClick={() => setExternal(true)}
            />
          </div>
          {external ? (
            <AvatarTwinInvite
              onCancel={cancel}
              submit={submit}
              submitPhase={submitPhase}
              uploadProgress={uploadProgress}
            />
          ) : (
            <AvatarTwinRecorder
              onCancel={cancel}
              onSubmit={(recording, isRecordingKept) =>
                submit({
                  isRecordingKept,
                  name: AVATAR_TWIN_DEFAULT_NAME,
                  recording,
                })
              }
              submitPhase={submitPhase}
              uploadProgress={uploadProgress}
            />
          )}
        </>
      );
    }
    return (
      <AvatarTwinProgress
        key={twin.id}
        brandUsage={brandUsage}
        libraryHref={href(APP_ROUTES.LIBRARY.AVATARS)}
        onApplyToBrand={(voice) => applyToBrand(twin, voice)}
        studioHref={
          isPlaygroundAvailable ? href(APP_ROUTES.STUDIO.PLAYGROUND) : undefined
        }
        onOpenConsent={() =>
          openConsent(
            twin.id,
            twin.externalPermissionAt
              ? undefined
              : `${pathname}?twinId=${encodeURIComponent(twin.id)}`,
          )
        }
        onRemove={() => remove(twin.id)}
        onRetake={() => {
          setExternal(!!twin.externalPermissionAt);
          setIsRetaking(true);
        }}
        twin={twin}
      />
    );
  };

  return (
    <Container icon={UserRound} label={translate('title')}>
      <div className="flex max-w-5xl flex-col gap-6">
        <p className="text-muted-foreground text-sm">{translate('subtitle')}</p>
        {isConnected && twin && !isRetaking ? (
          <div className="flex flex-wrap items-center gap-3">
            <select
              className="max-w-full rounded-md border border-border bg-background p-2 text-sm"
              aria-label={translate('invite.select')}
              value={twin.id}
              onChange={(event) => selectTwin(event.target.value)}
            >
              {twins.map((item) => (
                <option key={item.id} value={item.id}>
                  {item.name}
                </option>
              ))}
            </select>
            <Button
              label={translate('invite.add')}
              onClick={() => {
                setExternal(true);
                setIsRetaking(true);
              }}
            />
          </div>
        ) : null}
        <Stepper currentStep={currentStep} steps={steps} />
        {renderStep()}
      </div>
    </Container>
  );
}
