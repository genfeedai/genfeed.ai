import type { ReactElement } from 'react';

/**
 * Marks a form that holds edits until its Save button is pressed. The Settings
 * window asks before it leaves a page that has one. A field that saves when
 * you leave it needs none.
 */
export function UnsavedChanges({
  isDirty,
}: {
  isDirty: boolean;
}): ReactElement | null {
  return isDirty ? <span data-unsaved-changes="" hidden /> : null;
}

/** Whether the open window holds edits that were not saved. */
export function hasUnsavedChanges(): boolean {
  return (
    document.querySelector('[role="dialog"] [data-unsaved-changes]') !== null
  );
}
