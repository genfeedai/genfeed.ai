import { useBrand } from '@contexts/user/brand-context/brand-context';
import { useConfirmModal } from '@genfeedai/contexts/providers/global-modals/global-modals.hooks';
import { ButtonSize, ButtonVariant, CardGap } from '@genfeedai/contracts';
import {
  APP_ROUTES,
  isArticleDeliveryPlatform,
} from '@genfeedai/contracts/constants';
import type { ICredential } from '@genfeedai/contracts/interfaces';
import { toConnectedAccount } from '@helpers/publisher/connected-account.helper';
import { useAuthedService } from '@hooks/auth/use-authed-service/use-authed-service';
import { useOrgUrl } from '@hooks/navigation/use-org-url';
import { ArticlesService } from '@services/content/articles.service';
import { ClipboardService } from '@services/core/clipboard.service';
import { logger } from '@services/core/logger.service';
import { NotificationsService } from '@services/core/notifications.service';
import Card from '@ui/card/Card';
import ConnectedAccountAvatar from '@ui/display/connected-account/ConnectedAccountAvatar';
import { getConnectedAccountText } from '@ui/display/connected-account/connected-account.util';
import { Button } from '@ui/primitives/button';
import { Input } from '@ui/primitives/input';
import { Label } from '@ui/primitives/label';
import { Text } from '@ui/typography/text';
import { Clipboard, PlugZap } from 'lucide-react';
import NextLink from 'next/link';
import { useTranslations } from 'next-intl';
import { useCallback, useMemo, useState } from 'react';
import type { ArticleDeliveryCardProps } from '@/props/edit/long-form-delivery.props';
import ExternalUrlField from '../long-form-delivery/external-url-field';
import LongFormDeliveryHistory from '../long-form-delivery/long-form-delivery-history';
import { useSourceDeliveries } from '../long-form-delivery/use-source-deliveries';

const HTML_TAGS_PATTERN = /<[^>]*>/g;

/**
 * Article → connected Ghost / WordPress / Medium / Dev.to / X account. With no
 * account connected, the article stays workspace-only and can be copied out.
 */
export default function ArticleDeliveryCard({
  article,
  content,
  isDirty,
  isSavingExternalUrl,
  onDelivered,
  onSaveExternalUrl,
}: ArticleDeliveryCardProps) {
  const translate = useTranslations('common.longFormDelivery');
  const { credentials } = useBrand();
  const { activeHref } = useOrgUrl();
  const { openConfirm } = useConfirmModal();
  const [deliveringCredentialId, setDeliveringCredentialId] = useState<
    string | null
  >(null);
  const [scheduledAt, setScheduledAt] = useState('');
  const clipboardService = useMemo(() => ClipboardService.getInstance(), []);
  const notificationsService = useMemo(
    () => NotificationsService.getInstance(),
    [],
  );
  const getArticlesService = useAuthedService(
    useCallback((token: string) => ArticlesService.getInstance(token), []),
  );

  const accounts = useMemo(
    () =>
      credentials.filter(
        (credential) =>
          credential.isConnected &&
          isArticleDeliveryPlatform(credential.platform),
      ),
    [credentials],
  );

  const loadDeliveries = useCallback(
    async (signal: AbortSignal) => {
      const service = await getArticlesService();
      return service.findDeliveries(article.id, signal);
    },
    [article.id, getArticlesService],
  );
  const { reload, targets } = useSourceDeliveries(
    `article:${article.id}`,
    loadDeliveries,
  );

  const hasContent = content.replace(HTML_TAGS_PATTERN, '').trim().length > 0;
  const blockedReason = isDirty
    ? translate('saveFirst')
    : hasContent
      ? null
      : translate('addContentFirst');

  const isScheduledMode = scheduledAt.trim().length > 0;

  const deliver = useCallback(
    async (credential: ICredential) => {
      const account = getConnectedAccountText(
        toConnectedAccount(credential),
      ).primary;
      const parsedScheduledDate = isScheduledMode
        ? new Date(scheduledAt)
        : undefined;
      if (
        isScheduledMode &&
        (!parsedScheduledDate ||
          Number.isNaN(parsedScheduledDate.getTime()) ||
          parsedScheduledDate <= new Date())
      ) {
        notificationsService.error(translate('scheduleRequired'));
        return;
      }

      setDeliveringCredentialId(credential.id);
      try {
        const service = await getArticlesService();
        await service.deliver(
          article.id,
          parsedScheduledDate
            ? {
                credentialId: credential.id,
                mode: 'schedule',
                scheduledDate: parsedScheduledDate.toISOString(),
              }
            : { credentialId: credential.id },
        );
        notificationsService.success(
          parsedScheduledDate
            ? translate('scheduleQueued', { account })
            : translate('publishQueued', { account }),
        );
        if (parsedScheduledDate) {
          setScheduledAt('');
        }
        onDelivered();
        void reload();
      } catch (error) {
        logger.error('Failed to deliver article', error);
        notificationsService.error(translate('publishFailed', { account }));
      } finally {
        setDeliveringCredentialId(null);
      }
    },
    [
      article.id,
      getArticlesService,
      isScheduledMode,
      notificationsService,
      onDelivered,
      reload,
      scheduledAt,
      translate,
    ],
  );

  return (
    <Card gap={CardGap.LG}>
      <div className="space-y-1">
        <Text as="h3" variant="eyebrow" size="sm">
          {translate('title')}
        </Text>
        <p className="text-sm text-foreground/70">
          {accounts.length > 0
            ? translate('articleIntro')
            : translate('noArticleAccounts')}
        </p>
      </div>

      {accounts.length > 0 ? (
        <div className="space-y-3">
          <div className="space-y-1.5">
            <Label htmlFor="article-delivery-schedule-at">
              {translate('scheduleAtOptional')}
            </Label>
            <Input
              id="article-delivery-schedule-at"
              type="datetime-local"
              value={scheduledAt}
              onChange={(event) => setScheduledAt(event.target.value)}
            />
          </div>
          <div className="space-y-2">
            {accounts.map((credential) => {
              const connectedAccount = toConnectedAccount(credential);
              const account = getConnectedAccountText(connectedAccount).primary;
              return (
                <Button
                  key={credential.id}
                  ariaLabel={
                    isScheduledMode
                      ? translate('scheduleTo', { account })
                      : translate('publishTo', { account })
                  }
                  label={
                    isScheduledMode
                      ? translate('schedule')
                      : translate('publish')
                  }
                  variant={ButtonVariant.SECONDARY}
                  size={ButtonSize.SM}
                  className="w-full justify-start"
                  icon={
                    <ConnectedAccountAvatar
                      account={connectedAccount}
                      size="xs"
                    />
                  }
                  isLoading={deliveringCredentialId === credential.id}
                  isDisabled={
                    Boolean(blockedReason) || deliveringCredentialId !== null
                  }
                  onClick={() =>
                    openConfirm({
                      cancelLabel: 'Cancel',
                      confirmLabel: isScheduledMode
                        ? translate('schedule')
                        : translate('publish'),
                      label: isScheduledMode
                        ? translate('scheduleConfirmTitle', { account })
                        : translate('publishConfirmTitle', { account }),
                      message: isScheduledMode
                        ? translate('scheduleConfirmMessage', { account })
                        : translate('publishConfirmMessage', { account }),
                      onConfirm: () => deliver(credential),
                    })
                  }
                />
              );
            })}
            {blockedReason ? (
              <p className="text-xs text-foreground/60">{blockedReason}</p>
            ) : null}
          </div>
        </div>
      ) : (
        <div className="flex flex-wrap gap-2">
          <Button
            asChild
            size={ButtonSize.SM}
            variant={ButtonVariant.SECONDARY}
            withWrapper={false}
          >
            <NextLink href={activeHref(APP_ROUTES.SETTINGS.PROFILE)}>
              <PlugZap className="size-4" />
              {translate('connectAccounts')}
            </NextLink>
          </Button>
          <Button
            label={translate('copyHtml')}
            size={ButtonSize.SM}
            variant={ButtonVariant.SECONDARY}
            icon={<Clipboard className="size-4" />}
            isDisabled={!hasContent}
            onClick={() => void clipboardService.copyToClipboard(content)}
          />
        </div>
      )}

      <LongFormDeliveryHistory credentials={credentials} targets={targets} />

      <ExternalUrlField
        id="article-external-url"
        isSaving={isSavingExternalUrl}
        value={article.externalUrl}
        onSave={onSaveExternalUrl}
      />
    </Card>
  );
}
