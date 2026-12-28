import type { ReactElement } from 'react';

/** Unsaved form edits, or a live video whose key and End button are open. */
type UnsavedChangesKind = 'edits' | 'live';

/**
 * Marks what is lost when its page goes away: a form that holds edits until
 * its Save button is pressed, or a running live video. The Settings window
 * asks before it leaves a page that has one. A field that saves when you leave
 * it needs none.
 */
export function UnsavedChanges({
  isDirty,
  kind = 'edits',
}: {
  isDirty: boolean;
  kind?: UnsavedChangesKind;
}): ReactElement | null {
  return isDirty ? <span data-unsaved-changes={kind} hidden /> : null;
}

/** What leaving the open window's page would lose, if anything. */
export function findUnsavedChanges(): UnsavedChangesKind | null {
  const marker = document.querySelector<HTMLElement>(
    '[role="dialog"] [data-unsaved-changes]',
  );
  if (!marker) {
    return null;
  }
  return marker.dataset.unsavedChanges === 'live' ? 'live' : 'edits';
}
