'use client';

import { useAuthedQuery } from '@hooks/auth/use-authed-query/use-authed-query';
import type { AgentStartTechnique } from '@/features/agents/props/agent-start-screen.props';
import {
  createWorkflowApiService,
  type WorkflowApiService,
} from '@/features/workflows/services/workflow-api';
import { pickTechniques } from './pick-techniques.util';
import { withPictureShapes } from './picture-shape.util';

const NO_TECHNIQUES: AgentStartTechnique[] = [];

/** The workflow templates the start screen offers as Techniques. */
export function useAgentStartTechniques() {
  const query = useAuthedQuery<WorkflowApiService, AgentStartTechnique[]>({
    queryFn: async (workflows) =>
      withPictureShapes(pickTechniques(await workflows.listTemplates())),
    queryKey: ['agent-start-techniques'],
    service: createWorkflowApiService,
  });

  return query.data ?? NO_TECHNIQUES;
}
