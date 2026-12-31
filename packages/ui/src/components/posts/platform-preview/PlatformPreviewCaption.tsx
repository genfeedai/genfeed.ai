'use client';

import { ButtonVariant } from '@genfeedai/contracts';
import type { ChannelValidationIssue } from '@genfeedai/contracts/api-types/contracts';
import { cn } from '@genfeedai/helpers/formatting/cn/cn.util';
import type {
  PlatformPreviewCaptionBodyProps,
  PlatformPreviewCaptionProps,
  PlatformPreviewCharacterCounterProps,
  PlatformPreviewRendererProps,
} from '@genfeedai/props/components/platform-preview.props';
import { PreviewPresentation } from '@ui/posts/platform-preview/PlatformPreview.context';
import {
  extractFirstUrl,
  getUrlDomain,
} from '@ui/posts/platform-preview/platform-preview.helpers';
import { Button } from '@ui/primitives/button';
import { InlineMessage } from '@ui/primitives/inline-message';
import Image from 'next/image';
import { useTranslations } from 'next-intl';
import {
  type ReactNode,
  useContext,
  useLayoutEffect,
  useRef,
  useState,
} from 'react';

const ENTITY_PATTERN = /(https?:\/\/[^\s]+|[@#][A-Za-z0-9_]+)/g;

export function renderCaptionEntities(text: string): ReactNode[] {
  return text.split(ENTITY_PATTERN).map((part, index) => {
    const key = `${part}-${index}`;
    if (part.match(ENTITY_PATTERN)) {
      return (
        <span
          key={key}
          data-testid="preview-entity"
          className="font-medium text-primary"
        >
          {part}
        </span>
      );
    }

    return part;
  });
}

/**
 * The engagement icons a platform draws under a post (reply, repost, like,
 * save). They are a mock of the network's own controls and carry no numbers,
 * so a published post, whose real numbers sit in its Performance cards, does
 * not show them.
 */
export function PreviewEngagementRow({
  children,
  className,
}: {
  children: ReactNode;
  className?: string;
}) {
  const { isPublished } = useContext(PreviewPresentation);
  if (isPublished) {
    return null;
  }
  return <div className={className}>{children}</div>;
}

export function CharacterCounter({
  state,
}: PlatformPreviewCharacterCounterProps) {
  const { isPublished } = useContext(PreviewPresentation);
  // A published post cannot be edited, so its length is no longer a limit.
  if (isPublished) {
    return null;
  }
  const { ceiling, count, isThreadPost, maxLength } = state;
  // A thread post keeps the standard length. A stand-alone post on a channel
  // with a higher ceiling (X) is only counted until it passes that ceiling.
  const limit = isThreadPost ? maxLength : (ceiling ?? maxLength);
  const isCountOnly =
    !limit ||
    (!isThreadPost &&
      maxLength !== undefined &&
      limit > maxLength &&
      count <= limit);
  return (
    <InlineMessage
      as="span"
      className="tabular-nums"
      role="none"
      size="xs"
      tone={limit && count > limit ? 'error' : 'muted'}
    >
      {isCountOnly ? count : `${count}/${limit}`}
    </InlineMessage>
  );
}

/**
 * A caption's text. Where the preview can open the whole caption, a long one is
 * cut to a few lines and offers "Read more"; elsewhere it shows in full.
 */
export function CaptionBody({
  text,
  lead,
  className = 'text-sm leading-6 text-foreground/90',
  clampClassName = 'line-clamp-8',
  readMoreClassName,
}: PlatformPreviewCaptionBodyProps) {
  const translate = useTranslations('ui.platformPreview');
  const { onReadMore } = useContext(PreviewPresentation);
  const paragraph = useRef<HTMLParagraphElement>(null);
  const [isCut, setIsCut] = useState(false);
  const isClamped = Boolean(onReadMore);

  // How many lines a caption takes depends on the card's width.
  // biome-ignore lint/correctness/useExhaustiveDependencies: New text can overflow a box whose size did not change.
  useLayoutEffect(() => {
    const node = paragraph.current;
    if (!isClamped || !node) return;
    const measure = () => setIsCut(node.scrollHeight > node.clientHeight + 1);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(node);
    return () => observer.disconnect();
  }, [isClamped, text]);

  return (
    <div className="min-w-0">
      <p
        ref={paragraph}
        className={cn(
          'description whitespace-pre-wrap break-words',
          className,
          isClamped && clampClassName,
        )}
      >
        {lead}
        {renderCaptionEntities(text)}
      </p>
      {onReadMore && isCut ? (
        <Button
          variant={ButtonVariant.LINK}
          withWrapper={false}
          className={cn('mt-1 h-auto p-0 text-sm', readMoreClassName)}
          onClick={(event) => onReadMore(event.currentTarget)}
        >
          {translate('readMore')}
        </Button>
      ) : null}
    </div>
  );
}

export default function CaptionText({
  className,
  target,
  emptyMessage,
}: PlatformPreviewCaptionProps) {
  const translate = useTranslations('ui.platformPreview');
  const text = target.captionState.previewText.trim();

  if (!text) {
    return (
      <p className="text-sm text-muted-foreground">
        {emptyMessage ?? translate('emptyCaption')}
      </p>
    );
  }

  return <CaptionBody className={className} text={text} />;
}

export function ValidationIssues({ target }: PlatformPreviewRendererProps) {
  const translate = useTranslations('ui.platformPreview');
  const { showValidation } = useContext(PreviewPresentation);
  if (showValidation === false) return null;
  const issues: ChannelValidationIssue[] = [
    ...target.validation.errors,
    ...target.validation.warnings,
  ];

  if (issues.length === 0 && !target.captionState.isOverLimit) {
    return null;
  }

  return (
    <div
      className="mt-3 border-t border-border pt-3"
      role={target.validation.errors.length > 0 ? 'alert' : 'status'}
    >
      <ul className="grid gap-1 text-xs text-foreground/70">
        {target.captionState.isOverLimit && target.captionState.ceiling ? (
          <li className="text-destructive">
            {translate('truncated', { count: target.captionState.ceiling })}
          </li>
        ) : null}
        {issues.map((issue) => (
          <li
            key={`${issue.severity}-${issue.code}-${issue.field ?? 'target'}`}
            className={
              issue.severity === 'error' ? 'text-destructive' : 'text-warning'
            }
          >
            {issue.message}
          </li>
        ))}
      </ul>
    </div>
  );
}

export function LinkPreviewCard({ target }: PlatformPreviewRendererProps) {
  const url = target.linkPreview?.url ?? extractFirstUrl(target.caption);

  if (!url || !target.capability?.media.kinds.includes('link')) {
    return null;
  }

  const domain = target.linkPreview?.domain ?? getUrlDomain(url);

  return (
    <div
      className="mt-3 overflow-hidden rounded-lg border border-border bg-background/10"
      data-testid="preview-link-card"
    >
      {target.linkPreview?.imageUrl ? (
        // The picture sits on the linked site, so any host must be able to load.
        <Image
          src={target.linkPreview.imageUrl}
          alt=""
          width={640}
          height={320}
          unoptimized
          className="aspect-[2/1] w-full object-cover outline-media"
        />
      ) : null}
      <div className="grid gap-1 p-3">
        <p className="text-xs text-muted-foreground">{domain}</p>
        {target.linkPreview?.title ? (
          <p className="line-clamp-2 text-sm font-medium text-foreground">
            {target.linkPreview.title}
          </p>
        ) : null}
        {target.linkPreview?.description ? (
          <p className="line-clamp-2 text-xs text-foreground/60">
            {target.linkPreview.description}
          </p>
        ) : null}
      </div>
    </div>
  );
}
