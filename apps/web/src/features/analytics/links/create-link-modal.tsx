'use client';

import { ButtonSize, ButtonVariant } from '@genfeedai/contracts';
import { getApiErrorMessage } from '@genfeedai/utils/error/error-handler.util';
import { useAuthedService } from '@hooks/auth/use-authed-service/use-authed-service';
import { TrackedLinksService } from '@services/analytics/tracked-links.service';
import { Alert, AlertDescription } from '@ui/primitives/alert';
import { Button } from '@ui/primitives/button';
import {
  Dialog,
  DialogBody,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@ui/primitives/dialog';
import Field from '@ui/primitives/field';
import { Form } from '@ui/primitives/form';
import { Input } from '@ui/primitives/input';
import { useTranslations } from 'next-intl';
import { type FormEvent, useState } from 'react';
import type { CreateLinkModalProps } from '@/features/analytics/props/analytics-links.props';

export default function CreateLinkModal({
  brandId,
  onClose,
  onCreated,
}: CreateLinkModalProps) {
  const translate = useTranslations('pages.analytics.links.create');
  const [url, setUrl] = useState('');
  const [campaignName, setCampaignName] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const getService = useAuthedService((token: string) =>
    TrackedLinksService.getInstance(token),
  );

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (isSubmitting) return;
    setError(null);
    setIsSubmitting(true);
    try {
      const service = await getService();
      const link = await service.createLink({
        url: url.trim(),
        ...(brandId ? { brandId } : {}),
        ...(campaignName.trim() ? { campaignName: campaignName.trim() } : {}),
      });
      onCreated(link);
      onClose();
    } catch (failure) {
      setError(getApiErrorMessage(failure, translate('error')));
    } finally {
      setIsSubmitting(false);
    }
  }

  return (
    <Dialog
      open
      onOpenChange={(isOpen) => {
        if (!isOpen && !isSubmitting) onClose();
      }}
    >
      <DialogContent size="md">
        <DialogHeader>
          <DialogTitle>{translate('title')}</DialogTitle>
          <DialogDescription>{translate('description')}</DialogDescription>
        </DialogHeader>
        <DialogBody>
          <Form onSubmit={submit}>
            <Field label={translate('url')} isRequired>
              <Input
                name="url"
                type="url"
                value={url}
                onChange={(event) => {
                  setUrl(event.target.value);
                  setError(null);
                }}
                placeholder={translate('urlPlaceholder')}
                isRequired
                isDisabled={isSubmitting}
                maxLength={2048}
                autoFocus
              />
            </Field>
            <Field
              label={translate('campaign')}
              helpText={translate('campaignHelp')}
            >
              <Input
                name="campaignName"
                value={campaignName}
                onChange={(event) => setCampaignName(event.target.value)}
                isDisabled={isSubmitting}
                maxLength={100}
              />
            </Field>
            {error ? (
              <Alert variant="destructive">
                <AlertDescription>{error}</AlertDescription>
              </Alert>
            ) : null}
            <DialogFooter>
              <Button
                type="button"
                label={translate('cancel')}
                variant={ButtonVariant.SECONDARY}
                size={ButtonSize.SM}
                isDisabled={isSubmitting}
                onClick={onClose}
              />
              <Button
                type="submit"
                label={translate('submit')}
                size={ButtonSize.SM}
                isLoading={isSubmitting}
                isDisabled={isSubmitting || !url.trim()}
              />
            </DialogFooter>
          </Form>
        </DialogBody>
      </DialogContent>
    </Dialog>
  );
}
