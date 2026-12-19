'use client';

import {
  AGENT_RESULT_ANALYTICS_DAYS,
  type AgentResultTarget,
} from '@genfeedai/contracts/constants';
import { Dialog, DialogContent } from '@ui/primitives/dialog';
import type { ReactElement } from 'react';
import AnalyticsResultDetails from './AnalyticsResultDetails';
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

function ResultDetails({
  onClose,
  target,
}: {
  onClose: () => void;
  target: AgentResultTarget;
}): ReactElement {
  switch (target.kind) {
    case 'analytics':
      return (
        <AnalyticsResultDetails
          days={AGENT_RESULT_ANALYTICS_DAYS[target.id]}
          onClose={onClose}
        />
      );
    case 'media':
      return <MediaResultDetails assetId={target.id} onClose={onClose} />;
    case 'post':
      return <PostResultDetails onClose={onClose} postId={target.id} />;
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
        size={target.kind === 'analytics' ? 'xl' : 'lg'}
      >
        <ResultDetails
          key={`${target.kind}:${target.id}`}
          onClose={close}
          target={target}
        />
      </DialogContent>
    </Dialog>
  );
}
