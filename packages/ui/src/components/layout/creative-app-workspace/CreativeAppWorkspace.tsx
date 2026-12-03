'use client';

import type { CreativeAppWorkspaceProps } from '@genfeedai/props/ui/layout/creative-app-layout.props';
import AgentOutputShell from '@ui/layout/agent-output-layout/AgentOutputShell';
import { CreativeProjectsStateContext } from '@ui/layout/creative-app-workspace/creative-projects-state.context';
import { type ReactElement, useState } from 'react';

/**
 * Turbo, Clipper, Motion, Editor and Storyboard with no project open: the New
 * pane on the left and the brand's projects on the right. A brand with no
 * project at all gets the New pane alone, full width; the projects list stays
 * mounted behind it and comes back the moment the first project exists.
 */
export default function CreativeAppWorkspace({
  agent,
  agentTitle,
  children,
  outputLabel,
}: CreativeAppWorkspaceProps): ReactElement {
  const [hasNoProjects, setHasNoProjects] = useState(false);

  return (
    <CreativeProjectsStateContext.Provider value={setHasNoProjects}>
      <AgentOutputShell
        agent={agent}
        agentTitle={agentTitle}
        isOutputHidden={hasNoProjects}
        outputLabel={outputLabel}
      >
        {children}
      </AgentOutputShell>
    </CreativeProjectsStateContext.Provider>
  );
}
