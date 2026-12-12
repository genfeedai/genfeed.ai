'use client';

import { ButtonVariant } from '@genfeedai/contracts';
import type { IFacebookLiveVideo } from '@genfeedai/contracts/interfaces';
import { resolveAuthToken } from '@helpers/auth/auth.helper';
import { useAuthIdentity } from '@hooks/auth/use-auth-identity/use-auth-identity';
import type { FacebookLiveDialogProps } from '@props/pages/brand-integrations.props';
import { logger } from '@services/core/logger.service';
import { NotificationsService } from '@services/core/notifications.service';
import { ServicesService } from '@services/external/services.service';
import { CopyButton } from '@ui/buttons/CopyButton';
import { Alert, AlertDescription } from '@ui/primitives/alert';
import { Button } from '@ui/primitives/button';
import {
  Dialog,
  DialogBody,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogInlineProvider,
  DialogTitle,
} from '@ui/primitives/dialog';
import Field from '@ui/primitives/field';
import { Form } from '@ui/primitives/form';
import { Input, type InputProps } from '@ui/primitives/input';
import { Textarea } from '@ui/primitives/textarea';
import { useTranslations } from 'next-intl';
import { type FormEvent, useRef, useState } from 'react';

/**
 * A read-only value with its copy button. `Field` hands its id and help text
 * to this component, and they belong to the input.
 */
function CopyableInput({
  copiedLabel,
  copyLabel,
  value,
  ...inputProps
}: InputProps & { copiedLabel: string; copyLabel: string; value: string }) {
  return (
    <div className="flex items-center gap-2">
      <Input {...inputProps} isReadOnly value={value} />
      <CopyButton copiedLabel={copiedLabel} label={copyLabel} value={value} />
    </div>
  );
}

/**
 * Go live on a connected Facebook Page. Starting creates the live video and
 * shows the address and key to paste into an encoder; the key is held only in
 * this dialog's state and is gone once it closes. Ending stops the broadcast
 * and shows the link to the recording.
 */
export default function FacebookLiveDialog({
  connection,
  onOpenChange,
  open,
}: FacebookLiveDialogProps) {
  const translate = useTranslations('pages.brandSocialMedia.facebookLive');
  const { getToken } = useAuthIdentity();
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [live, setLive] = useState<IFacebookLiveVideo | null>(null);
  const [isBusy, setIsBusy] = useState(false);
  const [hasError, setHasError] = useState(false);
  // The control that opened the dialog (Go live on a row). Radix returns focus
  // only to a DialogTrigger, and this dialog is opened by state.
  const openerRef = useRef<HTMLElement | null>(null);
  // Bumped when the dialog closes. The dialog is modal, so another Page can
  // only open it after that: a start or end still in flight then belongs to a
  // dialog that is gone, and its answer (a stream key above all) must not land
  // on the one showing now.
  const generationRef = useRef(0);

  if (!connection) {
    return null;
  }

  const service = async () =>
    new ServicesService('facebook', (await resolveAuthToken(getToken)) ?? '');

  const trackRequest = () => {
    const generation = generationRef.current;
    return () => generationRef.current === generation;
  };

  const handleOpenChange = (nextOpen: boolean) => {
    if (!nextOpen) {
      generationRef.current += 1;
      setTitle('');
      setDescription('');
      setLive(null);
      setHasError(false);
      setIsBusy(false);
    }
    onOpenChange(nextOpen);
  };

  const handleStart = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (title.trim() === '' || isBusy) {
      return;
    }
    const isCurrent = trackRequest();
    setIsBusy(true);
    setHasError(false);
    try {
      const started = await (await service()).postStartFacebookLive(
        connection.credentialId,
        {
          ...(description.trim() ? { description: description.trim() } : {}),
          title: title.trim(),
        },
      );
      if (isCurrent()) {
        setLive(started);
      }
    } catch (error) {
      logger.error('Failed to start a Facebook live video', error);
      if (isCurrent()) {
        setHasError(true);
      }
    } finally {
      if (isCurrent()) {
        setIsBusy(false);
      }
    }
  };

  const handleEnd = async () => {
    if (!live || isBusy) {
      return;
    }
    const isCurrent = trackRequest();
    setIsBusy(true);
    setHasError(false);
    try {
      const ended = await (await service()).postEndFacebookLive(
        connection.credentialId,
        live.postId,
      );
      if (ended.state === 'ended') {
        NotificationsService.getInstance().success(translate('ended'));
      }
      if (!isCurrent()) {
        return;
      }
      setLive({
        ...live,
        ...ended,
        streamKey: undefined,
        streamUrl: undefined,
      });
    } catch (error) {
      logger.error('Failed to end a Facebook live video', error);
      if (isCurrent()) {
        setHasError(true);
      }
    } finally {
      if (isCurrent()) {
        setIsBusy(false);
      }
    }
  };

  // Always a modal of its own, even on a Connectors page that renders its
  // other dialogs in place: the stream key belongs over the account table.
  return (
    <DialogInlineProvider isInline={false}>
      <Dialog onOpenChange={handleOpenChange} open={open}>
        <DialogContent
          onCloseAutoFocus={(event) => {
            const opener = openerRef.current;
            openerRef.current = null;
            if (opener?.isConnected) {
              event.preventDefault();
              opener.focus();
            }
          }}
          onOpenAutoFocus={() => {
            openerRef.current =
              document.activeElement instanceof HTMLElement
                ? document.activeElement
                : null;
          }}
        >
          <DialogHeader>
            <DialogTitle>{translate('title')}</DialogTitle>
            <DialogDescription>
              {translate('description', {
                page: connection.name ?? connection.label ?? '',
              })}
            </DialogDescription>
          </DialogHeader>

          <DialogBody>
            {live === null ? (
              <Form onSubmit={handleStart}>
                <Field
                  htmlFor="facebook-live-title"
                  isRequired
                  label={translate('titleLabel')}
                >
                  <Input
                    autoComplete="off"
                    name="title"
                    onChange={(event) => setTitle(event.target.value)}
                    value={title}
                  />
                </Field>
                <Field
                  htmlFor="facebook-live-description"
                  label={translate('descriptionLabel')}
                >
                  <Textarea
                    name="description"
                    onChange={(event) => setDescription(event.target.value)}
                    value={description}
                  />
                </Field>
                {hasError ? (
                  <Alert variant="destructive">{translate('startError')}</Alert>
                ) : null}
                <DialogFooter>
                  <Button
                    isDisabled={title.trim() === '' || isBusy}
                    isLoading={isBusy}
                    type="submit"
                    variant={ButtonVariant.DEFAULT}
                  >
                    {translate('start')}
                  </Button>
                </DialogFooter>
              </Form>
            ) : live.state === 'live' ? (
              <div className="flex flex-col gap-4">
                {live.streamUrl && live.streamKey ? (
                  <>
                    <Alert variant="note">
                      <AlertDescription>
                        {translate('encoderHelp')}
                      </AlertDescription>
                    </Alert>
                    <Field
                      htmlFor="facebook-live-stream-url"
                      label={translate('streamUrlLabel')}
                    >
                      <CopyableInput
                        copiedLabel={translate('copied')}
                        copyLabel={translate('copyUrl')}
                        value={live.streamUrl}
                      />
                    </Field>
                    <Field
                      helpText={translate('streamKeyHelp')}
                      htmlFor="facebook-live-stream-key"
                      label={translate('streamKeyLabel')}
                    >
                      <CopyableInput
                        copiedLabel={translate('copied')}
                        copyLabel={translate('copyKey')}
                        type="password"
                        value={live.streamKey}
                      />
                    </Field>
                  </>
                ) : null}
                {hasError ? (
                  <Alert variant="destructive">{translate('endError')}</Alert>
                ) : null}
                <DialogFooter>
                  <Button
                    isDisabled={isBusy}
                    isLoading={isBusy}
                    onClick={() => void handleEnd()}
                    variant={ButtonVariant.DESTRUCTIVE}
                  >
                    {translate('end')}
                  </Button>
                </DialogFooter>
              </div>
            ) : (
              <div className="flex flex-col gap-4">
                <Alert variant="info">
                  <AlertDescription>
                    {translate('endedDescription')}
                  </AlertDescription>
                </Alert>
                {live.permalinkUrl ? (
                  <Button
                    asChild
                    className="self-start"
                    variant={ButtonVariant.LINK}
                    withWrapper={false}
                  >
                    <a
                      href={live.permalinkUrl}
                      rel="noopener noreferrer"
                      target="_blank"
                    >
                      {translate('viewVideo')}
                    </a>
                  </Button>
                ) : null}
              </div>
            )}
          </DialogBody>
        </DialogContent>
      </Dialog>
    </DialogInlineProvider>
  );
}
