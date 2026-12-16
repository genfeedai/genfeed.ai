import type { ReactElement } from 'react';
import { StudioPlaygroundResultsSkeleton } from '@/features/studio/playground/components/StudioPlaygroundResults';

/** The playground before its workspace renders, laid out as its gallery. */
export default function StudioPlaygroundSkeleton(): ReactElement {
  return (
    <div
      aria-busy="true"
      className="h-full overflow-hidden px-3 py-3 sm:px-4 sm:py-4"
    >
      <div className="mx-auto flex w-full max-w-7xl flex-col gap-4">
        <StudioPlaygroundResultsSkeleton />
      </div>
    </div>
  );
}
