'use client';

import {
  AGENT_RESULT_ANALYTICS_DAYS,
  type AgentResultTarget,
} from '@genfeedai/contracts/constants';
import { Dialog } from '@ui/primitives/dialog';
import type { ReactElement } from 'react';
import AnalyticsResultDetails from './AnalyticsResultDetails';
import MediaResultDetails from './MediaResultDetails';
import PostResultDetails from './PostResultDetails';
import TrendsResultDetails from './TrendsResultDetails';
import { useAgentResultModal } from './use-agent-result-modal';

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
    case 'trends':
      return <TrendsResultDetails onClose={onClose} platform={target.id} />;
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
      <ResultDetails
        key={`${target.kind}:${target.id}`}
        onClose={close}
        target={target}
      />
    </Dialog>
  );
}
