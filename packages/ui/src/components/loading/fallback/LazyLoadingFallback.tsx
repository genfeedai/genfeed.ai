import { ComponentSize, IngredientFormat } from '@genfeedai/contracts';
import { cn } from '@genfeedai/helpers/formatting/cn/cn.util';
import type { LazyLoadingFallbackProps } from '@genfeedai/props/ui/feedback/lazy-loading-fallback.props';
import CollectionGrid from '@ui/collection/CollectionGrid';
import { SkeletonCard } from '@ui/display/skeleton/skeleton';
import Loading from '@ui/loading/default/Loading';
import { Skeleton } from '@ui/primitives/skeleton';
import Spinner from '@ui/primitives/spinner';

/**
 * The `Suspense` fallback of a lazy component. `full` and `minimal` render
 * `Loading`; `skeleton` and `grid` render placeholder shapes. For a loading
 * state that is not a `Suspense` boundary use `Loading` or `Skeleton` directly.
 */
export default function LazyLoadingFallback({
  variant = 'skeleton',
  aspectRatio = IngredientFormat.SQUARE,
  isSpinnerEnabled = true,
  className = '',
}: LazyLoadingFallbackProps) {
  if (variant === 'full') {
    return <Loading isFullSize={true} />;
  }

  if (variant === 'minimal') {
    return <Loading isFullSize={false} />;
  }

  if (variant === 'grid') {
    return (
      <div
        className={cn(
          'container min-h-[calc(100vh-334px)] h-auto p-4',
          className,
        )}
      >
        <CollectionGrid maxColumns={3}>
          {Array.from({ length: 6 }).map((_, index) => (
            // biome-ignore lint/suspicious/noArrayIndexKey: Fixed layout slots have positional identity and no item state.
            <SkeletonCard key={index} />
          ))}
        </CollectionGrid>
      </div>
    );
  }

  // Default skeleton variant with optional spinner overlay
  function getAspectClass(): string {
    switch (aspectRatio) {
      case IngredientFormat.PORTRAIT:
        return 'aspect-[9/16]';
      case IngredientFormat.LANDSCAPE:
        return 'aspect-[16/9]';
      default:
        return 'aspect-square';
    }
  }
  const aspectClass = getAspectClass();

  return (
    <Skeleton
      aria-label="Loading content"
      className={cn('rounded-none', aspectClass, className)}
      role="status"
    >
      {isSpinnerEnabled && (
        <div
          className={
            'absolute inset-0 flex items-center justify-center bg-gray-alpha-100' /* design-system-allow-content-color -- media loading scrim */
          }
        >
          <Spinner size={ComponentSize.MD} className="text-foreground/70" />
        </div>
      )}
    </Skeleton>
  );
}
