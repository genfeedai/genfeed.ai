'use client';

import { ButtonVariant, CardEmptySize } from '@genfeedai/contracts';
import { createPublishingCampaignRoute } from '@genfeedai/contracts/constants';
import { useSettingsModalHref } from '@genfeedai/hooks/navigation/use-settings-href';
import { toConnectedAccount } from '@helpers/publisher/connected-account.helper';
import { useAuthedService } from '@hooks/auth/use-authed-service/use-authed-service';
import { useOrgUrl } from '@hooks/navigation/use-org-url';
import { CampaignsService } from '@services/content/campaigns.service';
import { logger } from '@services/core/logger.service';
import { useQueryClient } from '@tanstack/react-query';
import ConnectedAccount from '@ui/display/connected-account/ConnectedAccount';
import Loading from '@ui/loading/default/Loading';
import { Alert, AlertActions, AlertDescription } from '@ui/primitives/alert';
import { Button } from '@ui/primitives/button';
import { Checkbox } from '@ui/primitives/checkbox';
import {
  Dialog,
  DialogBody,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@ui/primitives/dialog';
import { EmptyState } from '@ui/primitives/empty-state';
import { Plus } from 'lucide-react';
import Link from 'next/link';
import { useTranslations } from 'next-intl';
import { useRef, useState } from 'react';
import { summarizeCampaignLifecycleItems } from '@/features/campaigns/campaigns-status';
import { useCampaignAccounts } from '@/features/campaigns/hooks/use-campaign-accounts';
import type { CampaignGenerateDialogProps } from '@/features/campaigns/props/campaign-setup.props';

export default function CampaignGenerateDialog({
  campaign,
  onClose,
}: CampaignGenerateDialogProps) {
  const t = useTranslations('pages.publishing.campaigns');
  const { href } = useOrgUrl();
  const settingsModalHref = useSettingsModalHref();
  const queryClient = useQueryClient();
  const { eligibleAccounts, isPending, isError, refetch } = useCampaignAccounts(
    campaign.brandId,
  );
  const getService = useAuthedService((token: string) =>
    CampaignsService.getInstance(token),
  );
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [isGenerating, setIsGenerating] = useState(false);
  const [error, setError] = useState('');
  const [resultMessage, setResultMessage] = useState('');
  const [hasDrafts, setHasDrafts] = useState(false);
  const request = useRef({ fingerprint: '', key: '' });
  const isSubmitting = useRef(false);
  const credentialIds = selectedIds.filter((id) =>
    eligibleAccounts.some((account) => account.id === id),
  );

  async function generate() {
    if (isSubmitting.current || !credentialIds.length) return;
    isSubmitting.current = true;
    setIsGenerating(true);
    setError('');
    setResultMessage('');
    const fingerprint = JSON.stringify([...credentialIds].sort());
    if (request.current.fingerprint !== fingerprint)
      request.current = { fingerprint, key: crypto.randomUUID() };
    try {
      const service = await getService();
      const result = await service.generate(campaign.id, {
        credentialIds,
        idempotencyKey: request.current.key,
      });
      const summary = summarizeCampaignLifecycleItems(result.items);
      setHasDrafts(
        (current) => current || summary.succeeded > 0 || summary.skipped > 0,
      );
      if (summary.failed || summary.ineligible) {
        setError(t('accounts.partial', summary));
      } else if (summary.succeeded) {
        setResultMessage(t('accounts.generated', summary));
      } else {
        setResultMessage(t('accounts.alreadyGenerated'));
      }
      await queryClient.invalidateQueries({
        queryKey: ['publish-campaign', campaign.id],
      });
      await queryClient.invalidateQueries({
        queryKey: ['publishing-posts-library'],
      });
    } catch (cause) {
      logger.error('Campaign content generation failed', cause);
      setError(t('accounts.generateFailed'));
    } finally {
      isSubmitting.current = false;
      setIsGenerating(false);
    }
  }

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !isGenerating) onClose();
      }}
    >
      <DialogContent showCloseButton={!isGenerating} className="sm:max-w-xl">
        <DialogHeader>
          <DialogTitle>{t('generate')}</DialogTitle>
          <DialogDescription>
            {t('accounts.generateDescription')}
          </DialogDescription>
        </DialogHeader>
        <DialogBody className="flex flex-col gap-4">
          {isPending ? (
            <Loading isFullSize={false} message={t('accounts.loading')} />
          ) : isError ? (
            <Alert variant="destructive">
              <AlertDescription>{t('accounts.failed')}</AlertDescription>
              <AlertActions>
                <Button
                  onClick={() => void refetch()}
                  variant={ButtonVariant.SECONDARY}
                >
                  {t('accounts.retry')}
                </Button>
              </AlertActions>
            </Alert>
          ) : eligibleAccounts.length ? (
            <div className="flex flex-col gap-3">
              {eligibleAccounts.map((account) => (
                <Checkbox
                  key={account.id}
                  isDisabled={isGenerating}
                  isChecked={selectedIds.includes(account.id)}
                  label={
                    <ConnectedAccount
                      account={toConnectedAccount(account)}
                      size="sm"
                    />
                  }
                  onCheckedChange={(checked) =>
                    setSelectedIds((current) =>
                      checked === true
                        ? [...current, account.id]
                        : current.filter((id) => id !== account.id),
                    )
                  }
                />
              ))}
            </div>
          ) : (
            <EmptyState size={CardEmptySize.SM} title={t('accounts.empty')} />
          )}
          <Button asChild variant={ButtonVariant.LINK}>
            <Link href={settingsModalHref('brand/accounts')}>
              {t('accounts.manage')}
            </Link>
          </Button>
          {error ? (
            <Alert variant="destructive">
              <AlertDescription>{error}</AlertDescription>
            </Alert>
          ) : null}
          {resultMessage ? (
            <Alert variant="info">
              <AlertDescription>{resultMessage}</AlertDescription>
            </Alert>
          ) : null}
        </DialogBody>
        <DialogFooter>
          <Button
            variant={ButtonVariant.GHOST}
            isDisabled={isGenerating}
            onClick={onClose}
          >
            {t('accounts.close')}
          </Button>
          {hasDrafts ? (
            <Button asChild>
              <Link
                href={href(
                  createPublishingCampaignRoute(campaign.id, 'content'),
                )}
                onClick={onClose}
              >
                {t('accounts.review')}
              </Link>
            </Button>
          ) : null}
          <Button
            variant={
              hasDrafts ? ButtonVariant.SECONDARY : ButtonVariant.DEFAULT
            }
            isDisabled={
              isGenerating || isPending || isError || !credentialIds.length
            }
            onClick={() => void generate()}
          >
            <Plus className="size-4" />
            {t(isGenerating ? 'accounts.generating' : 'generate')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
