import { useBrand } from '@contexts/user/brand-context/brand-context';
import {
  ButtonSize,
  ButtonVariant,
  CardGap,
  CardVariant,
} from '@genfeedai/contracts';
import {
  isNewsletterDeliveryPlatform,
  NEWSLETTER_DELIVERY_MODES,
  type NewsletterDeliveryMode,
} from '@genfeedai/contracts/constants';
import { useSettingsModalHref } from '@genfeedai/hooks/navigation/use-settings-href';
import { toConnectedAccount } from '@helpers/publisher/connected-account.helper';
import { useAuthedService } from '@hooks/auth/use-authed-service/use-authed-service';
import { NewslettersService } from '@services/content/newsletters.service';
import { logger } from '@services/core/logger.service';
import { NotificationsService } from '@services/core/notifications.service';
import { CopyButton } from '@ui/buttons/CopyButton';
import Card from '@ui/card/Card';
import ConnectedAccount from '@ui/display/connected-account/ConnectedAccount';
import { Button } from '@ui/primitives/button';
import { Input } from '@ui/primitives/input';
import { Label } from '@ui/primitives/label';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@ui/primitives/select';
import { Text } from '@ui/typography/text';
import { PlugZap, Send } from 'lucide-react';
import NextLink from 'next/link';
import { useTranslations } from 'next-intl';
import { useCallback, useMemo, useState } from 'react';
import type { NewsletterDeliveryCardProps } from '@/props/edit/long-form-delivery.props';
import ExternalUrlField from '../long-form-delivery/external-url-field';
import LongFormDeliveryHistory from '../long-form-delivery/long-form-delivery-history';
import { useSourceDeliveries } from '../long-form-delivery/use-source-deliveries';

const MODE_LABEL_KEYS = {
  draft: 'modeDraft',
  schedule: 'modeSchedule',
  send: 'modeSend',
} as const satisfies Record<NewsletterDeliveryMode, string>;

/**
 * Newsletter → a connected Beehiiv publication. Sending to the brand's own
 * subscribers lives in the Newsletter send card.
 */
export default function NewsletterDeliveryCard({
  isDirty,
  isSavingExternalUrl,
  newsletter,
  onDelivered,
  onSaveExternalUrl,
}: NewsletterDeliveryCardProps) {
  const translate = useTranslations('common.longFormDelivery');
  const { credentials } = useBrand();
  const settingsModalHref = useSettingsModalHref();
  const notificationsService = useMemo(
    () => NotificationsService.getInstance(),
    [],
  );
  const getNewslettersService = useAuthedService(
    useCallback((token: string) => NewslettersService.getInstance(token), []),
  );

  const accounts = useMemo(
    () =>
      credentials.filter(
        (credential) =>
          credential.isConnected &&
          isNewsletterDeliveryPlatform(credential.platform),
      ),
    [credentials],
  );
  const [selectedCredentialId, setSelectedCredentialId] = useState('');
  const [mode, setMode] = useState<NewsletterDeliveryMode>('send');
  const [sendAt, setSendAt] = useState('');
  const [isDelivering, setIsDelivering] = useState(false);

  const credentialId = selectedCredentialId || accounts[0]?.id || '';

  const loadDeliveries = useCallback(
    async (signal: AbortSignal) => {
      const service = await getNewslettersService();
      return service.findDeliveries(newsletter.id, signal);
    },
    [getNewslettersService, newsletter.id],
  );
  const { reload, targets } = useSourceDeliveries(
    `newsletter:${newsletter.id}`,
    loadDeliveries,
  );

  const hasContent = Boolean(newsletter.content?.trim());
  const blockedReason = isDirty
    ? translate('saveFirst')
    : hasContent
      ? null
      : translate('addContentFirst');

  const handleDeliver = useCallback(async () => {
    const scheduledDate =
      mode === 'schedule' && sendAt ? new Date(sendAt) : undefined;
    if (
      mode === 'schedule' &&
      (!scheduledDate ||
        Number.isNaN(scheduledDate.getTime()) ||
        scheduledDate <= new Date())
    ) {
      notificationsService.error(translate('scheduleRequired'));
      return;
    }

    setIsDelivering(true);
    try {
      const service = await getNewslettersService();
      await service.deliver(newsletter.id, {
        credentialId,
        mode,
        ...(scheduledDate
          ? { scheduledDate: scheduledDate.toISOString() }
          : {}),
      });
      notificationsService.success(translate('deliverQueued'));
      void reload();
      await onDelivered();
    } catch (error) {
      logger.error('Failed to deliver newsletter', error);
      notificationsService.error(translate('deliverFailed'));
    } finally {
      setIsDelivering(false);
    }
  }, [
    credentialId,
    getNewslettersService,
    mode,
    newsletter.id,
    notificationsService,
    onDelivered,
    reload,
    sendAt,
    translate,
  ]);

  const hasExternalHistory =
    targets.length > 0 || Boolean(newsletter.externalUrl?.trim());
  if (accounts.length === 0 && !hasExternalHistory) {
    return null;
  }

  return (
    <Card variant={CardVariant.INSET} gap={CardGap.LG}>
      <div className="space-y-1">
        <Text as="h3" variant="eyebrow" size="sm">
          {translate('title')}
        </Text>
        <p className="text-sm text-foreground/70">
          {accounts.length > 0
            ? translate('newsletterIntro')
            : translate('noNewsletterAccounts')}
        </p>
      </div>

      {accounts.length > 0 ? (
        <div className="space-y-3">
          {accounts.length > 1 ? (
            <div className="space-y-1.5">
              <Label htmlFor="newsletter-delivery-account">
                {translate('account')}
              </Label>
              <Select
                value={credentialId}
                onValueChange={setSelectedCredentialId}
              >
                <SelectTrigger id="newsletter-delivery-account">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {accounts.map((credential) => (
                    <SelectItem key={credential.id} value={credential.id}>
                      <ConnectedAccount
                        account={toConnectedAccount(credential)}
                        size="xs"
                      />
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          ) : null}

          <div className="space-y-1.5">
            <Label htmlFor="newsletter-delivery-mode">
              {translate('mode')}
            </Label>
            <Select
              value={mode}
              onValueChange={(value) =>
                setMode(value as NewsletterDeliveryMode)
              }
            >
              <SelectTrigger id="newsletter-delivery-mode">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {NEWSLETTER_DELIVERY_MODES.map((option) => (
                  <SelectItem key={option} value={option}>
                    {translate(MODE_LABEL_KEYS[option])}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>

          {mode === 'schedule' ? (
            <div className="space-y-1.5">
              <Label htmlFor="newsletter-delivery-send-at">
                {translate('sendAt')}
              </Label>
              <Input
                id="newsletter-delivery-send-at"
                type="datetime-local"
                value={sendAt}
                onChange={(event) => setSendAt(event.target.value)}
              />
            </div>
          ) : null}

          <Button
            label={translate('deliver')}
            variant={ButtonVariant.DEFAULT}
            size={ButtonSize.SM}
            icon={<Send className="size-4" />}
            isLoading={isDelivering}
            isDisabled={Boolean(blockedReason) || isDelivering || !credentialId}
            onClick={() => void handleDeliver()}
          />
          {blockedReason ? (
            <p className="text-xs text-foreground/60">{blockedReason}</p>
          ) : null}
        </div>
      ) : (
        <div className="flex flex-wrap gap-2">
          <Button
            asChild
            size={ButtonSize.SM}
            variant={ButtonVariant.SECONDARY}
            withWrapper={false}
          >
            <NextLink href={settingsModalHref('brand/accounts')}>
              <PlugZap className="size-4" />
              {translate('connectAccounts')}
            </NextLink>
          </Button>
          <CopyButton
            copiedLabel={translate('copyMarkdown')}
            isDisabled={!hasContent}
            label={translate('copyMarkdown')}
            showLabel
            size={ButtonSize.SM}
            value={newsletter.content}
            variant={ButtonVariant.SECONDARY}
          />
        </div>
      )}

      <LongFormDeliveryHistory credentials={credentials} targets={targets} />

      <ExternalUrlField
        id="newsletter-external-url"
        isSaving={isSavingExternalUrl}
        value={newsletter.externalUrl}
        onSave={onSaveExternalUrl}
      />
    </Card>
  );
}
