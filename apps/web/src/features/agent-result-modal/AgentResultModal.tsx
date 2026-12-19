'use client';

import { Dialog, DialogContent } from '@ui/primitives/dialog';
import type { ReactElement } from 'react';
import MediaResultDetails from './MediaResultDetails';
import PostResultDetails from './PostResultDetails';
import { useAgentResultModal } from './use-agent-result-modal';

const EDITABLE_SELECTOR = 'input, textarea, [contenteditable="true"]';

/** Escape in a field leaves the field's edit, not the whole dialog. */
function keepOpenWhileEditing(event: KeyboardEvent): void {
  if (
    event.target instanceof Element &&
    event.target.closest(EDITABLE_SELECTOR)
  ) {
    event.preventDefault();
  }
}

/** The details of one agent result over the conversation that made it. */
export default function AgentResultModal(): ReactElement | null {
  const { close, target } = useAgentResultModal();

  if (!target) {
    return null;
  }

  return (
    <Dialog onOpenChange={(isOpen) => !isOpen && close()} open>
      <DialogContent
        aria-describedby={undefined}
        className="gap-0 overflow-hidden p-0"
        data-testid="agent-result-modal"
        onEscapeKeyDown={keepOpenWhileEditing}
        showCloseButton={false}
        size="lg"
      >
        {target.kind === 'post' ? (
          <PostResultDetails
            key={target.id}
            onClose={close}
            postId={target.id}
          />
        ) : (
          <MediaResultDetails
            assetId={target.id}
            key={target.id}
            onClose={close}
          />
        )}
      </DialogContent>
    </Dialog>
  );
}
