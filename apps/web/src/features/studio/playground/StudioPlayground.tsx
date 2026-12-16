'use client';

import { type ReactElement, useDeferredValue } from 'react';
import StudioPlaygroundSkeleton from '@/features/studio/playground/components/StudioPlaygroundSkeleton';
import StudioPlaygroundWorkspace from '@/features/studio/playground/StudioPlaygroundWorkspace';

/**
 * Opens the playground at once. Rendering the whole workspace in the same pass
 * as the navigation kept the previous page on screen until it finished, so a
 * click looked ignored. The first pass paints the gallery placeholder and the
 * workspace follows in a background render that input can interrupt.
 */
export default function StudioPlayground(): ReactElement {
  const isWorkspaceReady = useDeferredValue(true, false);

  return isWorkspaceReady ? (
    <StudioPlaygroundWorkspace />
  ) : (
    <StudioPlaygroundSkeleton />
  );
}
