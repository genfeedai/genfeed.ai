'use client';

import { useAuthedQuery } from '@hooks/auth/use-authed-query/use-authed-query';
import {
  createWorkflowApiService,
  type WorkflowApiService,
  type WorkflowTemplate,
} from '@/features/workflows/services/workflow-api';

const TECHNIQUE_LIMIT = 8;
const NO_TECHNIQUES: WorkflowTemplate[] = [];

/** Curated templates first (by showcase rank), then the rest in API order. */
export function pickTechniques(
  templates: readonly WorkflowTemplate[],
): WorkflowTemplate[] {
  return templates
    .map((template, index) => ({ index, template }))
    .sort(
      (a, b) =>
        (a.template.featuredRank ?? Number.MAX_SAFE_INTEGER) -
          (b.template.featuredRank ?? Number.MAX_SAFE_INTEGER) ||
        a.index - b.index,
    )
    .slice(0, TECHNIQUE_LIMIT)
    .map(({ template }) => template);
}

/** The workflow templates the start screen offers as Techniques. */
export function useAgentStartTechniques(isEnabled: boolean) {
  const query = useAuthedQuery<WorkflowApiService, WorkflowTemplate[]>({
    enabled: isEnabled,
    queryFn: async (workflows) =>
      pickTechniques(await workflows.listTemplates()),
    queryKey: ['agent-start-techniques'],
    service: createWorkflowApiService,
  });

  return query.data ?? NO_TECHNIQUES;
}
