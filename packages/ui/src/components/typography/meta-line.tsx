import { cn } from '@genfeedai/helpers/formatting/cn/cn.util';
import type { MetaLineProps } from '@genfeedai/props/ui/typography/meta-line.props';
import { Fragment, type ReactNode } from 'react';
import { Text } from './text';

function hasContent(item: ReactNode): boolean {
  if (typeof item === 'string') {
    return item.trim() !== '';
  }
  return item !== null && item !== undefined && typeof item !== 'boolean';
}

/**
 * A line of short facts joined by a dot: `Image · 1080×1350 · 2 days ago`.
 * Empty items are dropped, so callers pass conditions straight in. The dot is
 * hidden from screen readers.
 */
function MetaLine({
  items,
  as,
  size,
  color,
  isInline = false,
  isTruncated = false,
  className,
  ...props
}: MetaLineProps) {
  const shown = items.filter(hasContent);
  if (shown.length === 0) {
    return null;
  }

  return (
    <Text
      as={as}
      size={size ?? (isInline ? null : 'xs')}
      color={color ?? (isInline ? 'inherit' : 'muted')}
      weight={null}
      className={cn(isTruncated && 'block min-w-0 truncate', className)}
      {...props}
    >
      {shown.map((item, index) => (
        // biome-ignore lint/suspicious/noArrayIndexKey: a static line with no identity beyond position
        <Fragment key={index}>
          {index > 0 ? (
            <>
              {' '}
              <span aria-hidden="true">·</span>{' '}
            </>
          ) : null}
          {item}
        </Fragment>
      ))}
    </Text>
  );
}
MetaLine.displayName = 'MetaLine';

export { MetaLine };
