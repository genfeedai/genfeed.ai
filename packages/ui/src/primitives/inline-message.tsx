import { cn } from '@genfeedai/helpers';
import type { VariantProps } from 'class-variance-authority';
import type { ComponentPropsWithoutRef, ReactNode } from 'react';
import { inlineMessageVariants } from './inline-message.variants';

export type InlineMessageTone = NonNullable<
  VariantProps<typeof inlineMessageVariants>['tone']
>;
export type InlineMessageSize = NonNullable<
  VariantProps<typeof inlineMessageVariants>['size']
>;

export interface InlineMessageProps
  extends Omit<ComponentPropsWithoutRef<'p'>, 'children' | 'role'> {
  children?: ReactNode;
  /**
   * `span` for a message inside a line of other inline content (a table cell,
   * a row of meta text), where a `<p>` would be invalid. @default 'p'
   */
  as?: 'p' | 'span';
  /**
   * Live-region role. Defaults to `alert` for `tone="error"` and `status`
   * otherwise; `none` renders a static line with no role (help text, a hint
   * already referenced by `aria-describedby`).
   */
  role?: 'alert' | 'status' | 'none';
  /** @default 'sm' */
  size?: InlineMessageSize;
  /** @default 'default' */
  tone?: InlineMessageTone;
  /** Layout classes only (margin, width, alignment, truncation). */
  className?: string;
}

/**
 * The one line of status, help or error copy: a form error, a "Saving…"
 * status, a muted hint or a warning under a control. Colour and type size come
 * from `tone` and `size`. A notice with a title or actions is `Alert`; a whole
 * empty or loading region is `EmptyState` or `Loading`.
 */
export function InlineMessage({
  as: Component = 'p',
  children,
  className,
  role,
  size = 'sm',
  tone = 'default',
  ...props
}: InlineMessageProps) {
  const liveRole = role ?? (tone === 'error' ? 'alert' : 'status');

  return (
    <Component
      className={cn(inlineMessageVariants({ size, tone }), className)}
      role={liveRole === 'none' ? undefined : liveRole}
      {...props}
    >
      {children}
    </Component>
  );
}
