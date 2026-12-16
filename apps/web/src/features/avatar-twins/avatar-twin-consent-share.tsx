'use client';

import { AvatarTwinStatus } from '@genfeedai/contracts';
import type { IAvatarTwinConsentLink } from '@genfeedai/contracts/interfaces';
import { ClipboardService } from '@services/core/clipboard.service';
import { Button } from '@ui/primitives/button';
import { InlineMessage } from '@ui/primitives/inline-message';
import { Input } from '@ui/primitives/input';
import { useLocale, useTranslations } from 'next-intl';
import { QRCodeSVG } from 'qrcode.react';
import { useState } from 'react';
import type { AvatarTwinProgressProps } from './props/avatar-twin.props';

export default function AvatarTwinConsentShare({
  twin,
  onOpenConsent,
}: Pick<AvatarTwinProgressProps, 'twin' | 'onOpenConsent'>) {
  const locale = useLocale();
  const t = useTranslations('pages.library.avatarTwin');
  const [link, setLink] = useState<IAvatarTwinConsentLink>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [copied, setCopied] = useState(false);
  const active = link && twin.status !== AvatarTwinStatus.CONSENT_REJECTED;
  const issue = async () => {
    setBusy(true);
    setError('');
    setCopied(false);
    try {
      const next = await onOpenConsent();
      if (
        !(Date.parse(next.expiresAt) > Date.now()) ||
        new URL(next.consentUrl).protocol !== 'https:'
      )
        throw new Error();
      setLink(next);
    } catch {
      setError(t('consent.error'));
    } finally {
      setBusy(false);
    }
  };
  const copy = async () => {
    if (!link || Date.parse(link.expiresAt) <= Date.now()) return;
    const ok = await ClipboardService.getInstance().copyToClipboard(
      link.consentUrl,
      { isSilent: true },
    );
    setCopied(ok);
    setError(ok ? '' : t('invite.copyError'));
  };
  return (
    <section
      className="ph-no-capture ph-mask flex flex-col items-start gap-3"
      data-sentry-mask=""
    >
      <p className="text-sm">{t('invite.share', { name: twin.name })}</p>
      {active ? (
        <div
          className="flex w-full flex-col items-start gap-3"
          ref={(element) => {
            if (!element) return;
            const timer = setTimeout(
              () => setLink(undefined),
              Date.parse(link.expiresAt) - Date.now(),
            );
            return () => clearTimeout(timer);
          }}
        >
          <QRCodeSVG
            value={link.consentUrl}
            size={192}
            marginSize={4}
            title={t('invite.qr', { name: twin.name })}
          />
          <Input
            className="w-full"
            aria-label={t('invite.link')}
            isReadOnly
            value={link.consentUrl}
            onFocus={(event) => event.target.select()}
          />
          <p className="text-sm text-muted-foreground">
            {t('invite.expires', {
              time: new Date(link.expiresAt).toLocaleString(locale),
            })}
          </p>
          <Button
            label={copied ? t('invite.copied') : t('invite.copy')}
            onClick={() => void copy()}
          />
        </div>
      ) : (
        <Button
          isLoading={busy}
          label={
            twin.consentLinkExpiresAt
              ? t('consent.newLink')
              : t('invite.create')
          }
          onClick={() => void issue()}
        />
      )}
      {error ? <InlineMessage tone="error">{error}</InlineMessage> : null}
    </section>
  );
}
