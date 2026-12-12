import { ComponentSize } from '@genfeedai/contracts';
import { cn } from '@genfeedai/helpers/formatting/cn/cn.util';
import type { LoadingProps } from '@genfeedai/props/ui/feedback/loading.props';
import Spinner from '@ui/primitives/spinner';

const CONTAINER_CLASSES = {
  block: 'flex items-center justify-center text-center',
  inline: 'flex items-center gap-2 text-sm text-muted-foreground',
  page: 'flex h-full min-h-64 flex-1 items-center justify-center text-center',
  region: 'flex min-h-48 items-center justify-center text-center',
} as const;

/**
 * Loader with the shared spinner and an optional message. It is sized by its
 * container, never by the viewport: a viewport-tall box inside the app's content
 * panel is taller than the panel and makes it scroll. `layout` picks the shape
 * (see `LoadingProps`); without it, `isFullSize` (default) fills the space the
 * parent gives it, and `isFullSize={false}` keeps a compact height.
 *
 * Which loading component:
 * - `Spinner` (primitives): inside a button, or a lone ring beside other content.
 * - `Loading`: a region, page or status row with nothing to show yet.
 * - `LazyLoadingFallback`: the `Suspense` fallback of a lazy component.
 * - `LoadingOverlay` (primitives): covers content that is already shown while it reloads.
 * - `Skeleton` and its layouts: the shape of the content that is coming.
 */
export default function Loading({
  ariaLabel,
  className = '',
  'data-testid': testId,
  isFullSize = true,
  layout = isFullSize ? 'page' : 'region',
  message,
  size,
  tone,
}: LoadingProps) {
  const isInline = layout === 'inline';

  // Layout container only — the nested <Spinner> is the single status/live
  // region (role=status + aria-label). Making this wrapper an <output> too
  // would produce two nested status regions with the same label.
  const content = (
    <>
      <Spinner
        ariaLabel={ariaLabel ?? message ?? 'Loading'}
        size={size ?? (isInline ? ComponentSize.SM : ComponentSize.XL)}
        tone={tone ?? (isInline ? 'current' : 'muted')}
      />
      {message ? (
        <span
          className={isInline ? undefined : 'text-sm text-muted-foreground'}
        >
          {message}
        </span>
      ) : null}
    </>
  );

  return (
    <div
      className={cn(CONTAINER_CLASSES[layout], className)}
      data-testid={testId}
    >
      {isInline ? (
        content
      ) : (
        <div
          className={cn(
            'flex flex-col items-center gap-4',
            layout !== 'block' && 'max-w-md px-6',
          )}
        >
          {content}
        </div>
      )}
    </div>
  );
}
