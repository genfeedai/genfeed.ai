'use client';

import {
  ButtonSize,
  ButtonVariant,
  CredentialPlatform,
} from '@genfeedai/contracts';
import { IS_FACEBOOK_LIVE_OFFERED } from '@genfeedai/contracts/constants';
import type { AccountRowDetailProps } from '@props/pages/brand-integrations.props';
import { ClipboardService } from '@services/core/clipboard.service';
import { Button } from '@ui/primitives/button';
import { Copy, ExternalLink, Radio, RefreshCw, Settings } from 'lucide-react';
import Link from 'next/link';
import { useTranslations } from 'next-intl';
import {
  getAccountConnectionStatus,
  getReconnectReason,
  needsDirectMessageReconnect,
  RECONNECT_REASON_MESSAGE_KEYS,
} from './account-connection-status.util';
import {
  buildPublishingReadinessSummary,
  describeNextStep,
  isConnectedWithoutScheduling,
  READINESS_CHECKS,
} from './publishing-readiness.util';

/**
 * What an account's row opens: what to do next in full, the checks behind its
 * status, and its actions. Disconnect lives in the account's settings.
 */
export default function AccountRowDetail({
  connection,
  context,
  hasReadinessFailed,
  isReconnectDisabled,
  isReconnecting,
  onGoLive,
  onOpenSettings,
  onReconnect,
}: AccountRowDetailProps) {
  const translate = useTranslations('pages.brandSocialMedia');
  const reconnectReason = getReconnectReason(connection);
  const isAdsOnly = getAccountConnectionStatus(connection) === 'adsOnly';
  const needsMessages = needsDirectMessageReconnect(connection);
  const nextStep = reconnectReason
    ? translate(RECONNECT_REASON_MESSAGE_KEYS[reconnectReason])
    : isAdsOnly
      ? translate('adsOnlyDescription')
      : context && isConnectedWithoutScheduling(context.readiness)
        ? translate('readiness.noScheduling')
        : context
          ? describeNextStep(context) || translate('readiness.readyToPublish')
          : translate(
              hasReadinessFailed
                ? 'readiness.couldNotBeLoaded'
                : 'readiness.status.checking',
            );

  return (
    <div className="flex flex-col gap-3 text-sm">
      <p className="max-w-prose text-pretty">{nextStep}</p>
      {needsMessages && !reconnectReason ? (
        <p className="max-w-prose text-pretty">
          {translate('dmReconnectHint')}
        </p>
      ) : null}
      {context ? (
        <ul className="flex flex-wrap gap-x-5 gap-y-1 text-muted-foreground">
          {READINESS_CHECKS.map(([key, label]) => (
            <li key={key}>
              {translate(`readiness.checks.${label}`)}:{' '}
              {translate(`readiness.checkStatus.${context.readiness[key]}`)}
            </li>
          ))}
        </ul>
      ) : null}
      <div className="flex flex-wrap gap-2">
        <Button
          icon={<RefreshCw aria-hidden="true" className="size-3.5" />}
          isDisabled={isReconnectDisabled}
          isLoading={isReconnecting}
          label={translate('reconnect')}
          onClick={() => onReconnect(connection)}
          size={ButtonSize.SM}
          variant={
            reconnectReason || needsMessages
              ? ButtonVariant.DEFAULT
              : ButtonVariant.SECONDARY
          }
        />
        <Button
          icon={<Settings aria-hidden="true" className="size-3.5" />}
          label={translate('readiness.accountSettings')}
          onClick={() => onOpenSettings(connection)}
          size={ButtonSize.SM}
          variant={ButtonVariant.SECONDARY}
        />
        {connection.url ? (
          <Button
            asChild
            icon={<ExternalLink aria-hidden="true" className="size-3.5" />}
            size={ButtonSize.SM}
            variant={ButtonVariant.SECONDARY}
          >
            <Link
              href={connection.url}
              rel="noopener noreferrer"
              target="_blank"
            >
              {translate('openProfile')}
            </Link>
          </Button>
        ) : null}
        {/* Live video needs `publish_video`, which only a Facebook Page
            connection requests. The dialog explains a refused grant. */}
        {IS_FACEBOOK_LIVE_OFFERED &&
        connection.platform === CredentialPlatform.FACEBOOK &&
        !isAdsOnly &&
        !reconnectReason ? (
          <Button
            icon={<Radio aria-hidden="true" className="size-3.5" />}
            label={translate('goLive')}
            onClick={() => onGoLive(connection)}
            size={ButtonSize.SM}
            variant={ButtonVariant.SECONDARY}
          />
        ) : null}
        {context ? (
          <Button
            icon={<Copy aria-hidden="true" className="size-3.5" />}
            label={translate('readiness.copyDiagnostics')}
            onClick={() =>
              void ClipboardService.getInstance().copyToClipboard(
                buildPublishingReadinessSummary(context),
              )
            }
            size={ButtonSize.SM}
            variant={ButtonVariant.GHOST}
          />
        ) : null}
      </div>
    </div>
  );
}
