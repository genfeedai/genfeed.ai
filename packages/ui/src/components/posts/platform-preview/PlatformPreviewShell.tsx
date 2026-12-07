'use client';

import { formatPlatformLabel } from '@genfeedai/contracts';
import type {
  PlatformPreviewAuthorRowProps,
  PlatformPreviewShellProps,
} from '@genfeedai/props/components/platform-preview.props';
import Card from '@ui/card/Card';
import ConnectedAccount from '@ui/display/connected-account/ConnectedAccount';
import ConnectedAccountAvatar from '@ui/display/connected-account/ConnectedAccountAvatar';
import { PreviewPresentation } from '@ui/posts/platform-preview/PlatformPreview.context';
import { renderCaptionEntities } from '@ui/posts/platform-preview/PlatformPreviewCaption';
import {
  getAuthorName,
  getPreviewStatus,
} from '@ui/posts/platform-preview/platform-preview.helpers';
import { Badge } from '@ui/primitives/badge';
import { useTranslations } from 'next-intl';
import { useContext } from 'react';

export default function PreviewShell({
  target,
  accountMeta,
  children,
  className,
}: PlatformPreviewShellProps) {
  const translate = useTranslations('ui.platformPreview');
  const { statusLabel, statusTone, headerAction, showValidation } =
    useContext(PreviewPresentation);
  const status = getPreviewStatus(target);
  return (
    <article
      aria-label={translate('platformLabel', {
        platform: target.platformLabel,
      })}
    >
      <Card data-testid="preview-card" isHeaderInside className={className}>
        <div
          className="flex items-center justify-between gap-3"
          data-testid="preview-account-header"
        >
          <AuthorRow meta={accountMeta} target={target} />
          <div className="flex shrink-0 items-center gap-1.5">
            {statusLabel && statusTone ? (
              <span className="status inline-flex items-center gap-1.5 text-xs font-medium text-foreground">
                <Badge aria-hidden="true" isDot variant={statusTone} />
                {statusLabel}
              </span>
            ) : showValidation === false && !statusLabel ? null : (
              <Badge
                variant="outline"
                className={statusLabel ? 'status' : status.className}
              >
                {statusLabel || translate(status.messageKey)}
              </Badge>
            )}
            {headerAction}
          </div>
        </div>
        {children}
        {target.firstComment?.trim() ? (
          <div
            className="mt-3 border-t border-border pt-3"
            data-testid="preview-first-comment"
          >
            <p className="mb-1 text-xs font-medium text-muted-foreground">
              {translate('firstComment')}
            </p>
            <p className="whitespace-pre-wrap text-sm text-foreground">
              {renderCaptionEntities(target.firstComment)}
            </p>
          </div>
        ) : null}
      </Card>
    </article>
  );
}

export function AuthorRow({ target, meta }: PlatformPreviewAuthorRowProps) {
  const { accountLinks } = useContext(PreviewPresentation);
  const hasAuthor = Boolean(
    target.author?.name?.trim() ||
      target.author?.handle?.trim() ||
      target.author?.avatarUrl,
  );

  // No account is known: show the platform logo as the avatar rather than a
  // made-up "Your Account" with initials.
  if (!hasAuthor) {
    return (
      <span className="flex min-w-0 items-center gap-3">
        <ConnectedAccountAvatar
          account={{ platform: target.platform }}
          isDecorative
          size="lg"
        />
        <span className="min-w-0 text-left leading-tight">
          <span className="block truncate text-sm font-medium">
            {formatPlatformLabel(target.platform) ?? target.platform}
          </span>
          {meta ? (
            <span className="block truncate text-xs text-muted-foreground">
              {meta}
            </span>
          ) : null}
        </span>
      </span>
    );
  }

  return (
    <ConnectedAccount
      account={{
        avatarUrl: target.author?.avatarUrl,
        handle: target.author?.handle,
        name: getAuthorName(target),
        platform: target.platform,
      }}
      handleHref={accountLinks?.handleHref}
      layout="stacked"
      meta={meta}
      nameHref={accountLinks?.nameHref}
      size="lg"
    />
  );
}
