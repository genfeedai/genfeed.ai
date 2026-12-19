'use client';

import { Dialog } from '@ui/primitives/dialog';
import type { ReactElement } from 'react';
import MediaResultDetails from './MediaResultDetails';
import { useAgentResultModal } from './use-agent-result-modal';

/** The details of one agent result over the conversation that made it. */
export default function AgentResultModal(): ReactElement | null {
  const { close, target } = useAgentResultModal();

  if (!target) {
    return null;
  }

  return (
    <Dialog onOpenChange={(isOpen) => !isOpen && close()} open>
      <MediaResultDetails assetId={target.id} key={target.id} onClose={close} />
    </Dialog>
  );
}
