'use client';

import { formatPlatformLabel } from '@genfeedai/contracts';
import { cn } from '@genfeedai/helpers/formatting/cn/cn.util';
import type {
  PlatformPreviewAuthorRowProps,
  PlatformPreviewRendererProps,
  PlatformPreviewReplyProps,
  PlatformPreviewShellProps,
} from '@genfeedai/props/components/platform-preview.props';
import Card from '@ui/card/Card';
import ConnectedAccount from '@ui/display/connected-account/ConnectedAccount';
import ConnectedAccountAvatar from '@ui/display/connected-account/ConnectedAccountAvatar';
import { PreviewPresentation } from '@ui/posts/platform-preview/PlatformPreview.context';
import { resolveThreadReply } from '@ui/posts/platform-preview/PlatformPreview.data';
import CaptionText, {
  CharacterCounter,
  LinkPreviewCard,
  renderCaptionEntities,
} from '@ui/posts/platform-preview/PlatformPreviewCaption';
import MediaGrid from '@ui/posts/platform-preview/PlatformPreviewMedia';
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
  return (
    <article
      aria-label={translate('platformLabel', {
        platform: target.platformLabel,
      })}
    >
      <Card data-testid="preview-card" isHeaderInside className={className}>
        <PreviewAccountHeader accountMeta={accountMeta} target={target} />
        {children}
        <PreviewReplies target={target} />
      </Card>
    </article>
  );
}

/** Who posts it, and whether it can go out as it is. */
export function PreviewAccountHeader({
  accountMeta,
  target,
}: Pick<PlatformPreviewShellProps, 'accountMeta' | 'target'>) {
  const translate = useTranslations('ui.platformPreview');
  const { statusLabel, statusTone, headerAction, showValidation } =
    useContext(PreviewPresentation);
  const status = getPreviewStatus(target);
  return (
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
        ) : statusLabel ? (
          <Badge shape="text" variant="outline" className="status">
            {statusLabel}
          </Badge>
        ) : showValidation !== false && status ? (
          <Badge shape="text" variant={status.variant}>
            {translate(status.messageKey)}
          </Badge>
        ) : null}
        {headerAction}
      </div>
    </div>
  );
}

/**
 * The rest of the thread and the first comment, shown the way a network shows
 * them: as replies hanging off the post by a line.
 */
export function PreviewReplies({ target }: PlatformPreviewRendererProps) {
  const translate = useTranslations('ui.platformPreview');
  const replies = target.threadSegments.slice(1);
  const firstComment = target.firstComment?.trim();

  if (replies.length === 0 && !firstComment) {
    return null;
  }

  return (
    <div className="mt-3" data-testid="preview-replies">
      <div aria-hidden="true" className="ml-4 h-4 border-l border-border" />
      <ol>
        {replies.map((segment, index) => {
          const reply = resolveThreadReply(target, segment);
          return (
            <PreviewReply
              isLast={index === replies.length - 1 && !firstComment}
              key={segment.id}
              label={
                segment.label ?? translate('threadPost', { count: index + 2 })
              }
              target={reply}
              testId="preview-reply"
            >
              <CaptionText target={reply} />
              <div className="mt-2 empty:hidden">
                <MediaGrid target={reply} />
              </div>
              <LinkPreviewCard target={reply} />
              <div className="mt-1 flex justify-end empty:hidden">
                <CharacterCounter state={reply.captionState} />
              </div>
            </PreviewReply>
          );
        })}
        {firstComment ? (
          <PreviewReply
            isLast
            label={translate('firstComment')}
            target={target}
            testId="preview-first-comment"
          >
            <p className="whitespace-pre-wrap break-words text-sm leading-6 text-foreground/90">
              {renderCaptionEntities(firstComment)}
            </p>
          </PreviewReply>
        ) : null}
      </ol>
    </div>
  );
}

function PreviewReply({
  children,
  isLast,
  label,
  target,
  testId,
}: PlatformPreviewReplyProps) {
  return (
    <li data-testid={testId}>
      <AuthorRow meta={label} size="md" target={target} />
      <div
        className={cn(
          'ml-4 border-l pb-4 pl-7',
          isLast ? 'border-transparent pb-0' : 'border-border',
        )}
      >
        {children}
      </div>
    </li>
  );
}

export function AuthorRow({
  target,
  meta,
  size = 'lg',
}: PlatformPreviewAuthorRowProps) {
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
          size={size}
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
      size={size}
    />
  );
}
