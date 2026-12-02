import { ComponentSize } from '@genfeedai/contracts';
import { cn } from '@genfeedai/helpers/formatting/cn/cn.util';
import type { LoadingProps } from '@genfeedai/props/ui/feedback/loading.props';
import Spinner from '@ui/primitives/spinner';

/**
 * Centred loader for a region or a whole page: the shared spinner, with an
 * optional message. It is sized by its container, never by the viewport: a
 * viewport-tall box inside the app's content panel is taller than the panel and
 * makes it scroll. `isFullSize` (default) fills the space its parent gives it
 * (the page's content area); pass `isFullSize={false}` for a region inside a
 * page, which keeps a compact height of its own.
 *
 * Which loading component:
 * - `Spinner` (primitives): inline, inside a button or beside a label.
 * - `Loading`: a region or page with nothing to show yet.
 * - `LazyLoadingFallback`: the `Suspense` fallback of a lazy component.
 * - `LoadingOverlay` (primitives): covers content that is already shown while it reloads.
 * - `Skeleton` and its layouts: the shape of the content that is coming.
 */
export default function Loading({
  className = '',
  isFullSize = true,
  message,
}: LoadingProps) {
  const label = message ?? 'Loading';

  return (
    // Layout container only — the nested <Spinner> is the single status/live
    // region (role=status + aria-label). Making this wrapper an <output> too
    // would produce two nested status regions with the same label.
    <div
      className={cn(
        'flex items-center justify-center text-center',
        isFullSize ? 'h-full min-h-64 flex-1' : 'min-h-48',
        className,
      )}
    >
      <div className="flex max-w-md flex-col items-center gap-4 px-6">
        <Spinner
          ariaLabel={label}
          className="size-8 text-muted-foreground"
          size={ComponentSize.LG}
        />
        {message ? (
          <span className="text-sm text-muted-foreground">{message}</span>
        ) : null}
      </div>
    </div>
  );
}
