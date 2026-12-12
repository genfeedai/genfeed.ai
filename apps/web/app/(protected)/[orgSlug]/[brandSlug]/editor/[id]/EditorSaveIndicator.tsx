'use client';

import { InlineMessage } from '@ui/primitives/inline-message';
import { useTranslations } from 'next-intl';
import type { EditorSaveIndicatorProps } from '@/features/studio/props/editor-save-indicator.props';

/**
 * Saving / saved / failed state of the Editor autosave. A polite live region,
 * so a screen reader hears a failure without losing focus.
 */
export default function EditorSaveIndicator({
  isDirty,
  saveStatus,
}: EditorSaveIndicatorProps) {
  const translate = useTranslations('pages.studioEditor.toolbar');

  let label: string | null = null;
  if (saveStatus === 'failed') {
    label = translate('saveFailed');
  } else if (saveStatus === 'saving') {
    label = translate('saving');
  } else if (isDirty) {
    label = translate('unsaved');
  } else if (saveStatus === 'saved') {
    label = translate('saved');
  }

  return (
    <InlineMessage
      as="span"
      data-save-status={saveStatus}
      data-testid="editor-save-status"
      role="status"
      size="xs"
      tone={saveStatus === 'failed' ? 'error' : 'muted'}
    >
      {label}
    </InlineMessage>
  );
}
