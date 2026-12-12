import { cn } from '@genfeedai/helpers/formatting/cn/cn.util';
import { hoverRevealClassName } from '@ui/styles/hover-reveal';
import { MetaLine } from '@ui/typography/meta-line';
import { Text } from '@ui/typography/text';
import type { ReactNode } from 'react';

interface AssetHoverDetailsProps {
  actions?: ReactNode;
  /** A status the reader must not miss, shown beside the type and metadata. */
  badge?: ReactNode;
  className?: string;
  metadata?: string;
  typeLabel?: string;
}

/**
 * Media-first card metadata. The asset stays visually quiet at rest, while
 * pointer and keyboard focus reveal the context needed to identify or act on
 * it. Semantic surface tokens keep the treatment coherent in every theme.
 */
export default function AssetHoverDetails({
  actions,
  badge,
  className,
  metadata,
  typeLabel,
}: AssetHoverDetailsProps) {
  const hasEyebrow = Boolean(typeLabel || metadata);

  return (
    <div
      className={cn(
        'absolute inset-x-0 bottom-0 z-30 bg-background/90 px-3 py-2 text-foreground backdrop-blur-sm transition-opacity duration-200',
        hoverRevealClassName(),
        className,
      )}
      data-asset-hover-details
    >
      {hasEyebrow || badge ? (
        <div className="flex min-w-0 items-center gap-2">
          {hasEyebrow ? (
            <Text as="p" variant="eyebrow" className="truncate">
              <MetaLine isInline items={[typeLabel, metadata]} />
            </Text>
          ) : null}
          {badge}
        </div>
      ) : null}
      {actions ? (
        <div className="mt-2 flex items-center gap-1">{actions}</div>
      ) : null}
    </div>
  );
}
