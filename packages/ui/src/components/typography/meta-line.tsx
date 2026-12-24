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
 * A line of short facts spaced by layout gap rather than punctuation separators.
 * Empty items are dropped, so callers pass conditions straight in.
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
      data-slot="meta-line"
      className={cn(
        'inline-flex items-center gap-x-2.5 gap-y-0.5',
        isTruncated ? 'min-w-0 max-w-full overflow-hidden' : 'flex-wrap',
        className,
      )}
      {...props}
    >
      {shown.map((item, index) => (
        // biome-ignore lint/suspicious/noArrayIndexKey: a static line with no identity beyond position
        <Fragment key={index}>
          {index > 0 ? ' ' : null}
          <span className={cn(isTruncated && 'min-w-0 truncate')}>{item}</span>
        </Fragment>
      ))}
    </Text>
  );
}
MetaLine.displayName = 'MetaLine';

export { MetaLine };
