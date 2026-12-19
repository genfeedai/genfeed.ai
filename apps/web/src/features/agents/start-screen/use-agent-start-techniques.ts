'use client';

import { MediaType } from '@genfeedai/contracts';
import { useAuthedQuery } from '@hooks/auth/use-authed-query/use-authed-query';
import type { AgentStartTechnique } from '@/features/agents/props/agent-start-screen.props';
import { templateIllustration } from '@/features/workflows/pages/templates/workflow-template-preview';
import {
  createWorkflowApiService,
  type WorkflowApiService,
  type WorkflowTemplate,
} from '@/features/workflows/services/workflow-api';

const TECHNIQUE_LIMIT = 8;
const NO_TECHNIQUES: AgentStartTechnique[] = [];

/** A real example output first, then the workflow's own illustration. */
function techniquePicture(template: WorkflowTemplate): string | undefined {
  const example = template.exampleOutput;
  const examplePicture =
    example?.mediaType === MediaType.IMAGE ? example.url : example?.posterUrl;
  return examplePicture || templateIllustration(template.id)?.url;
}

/**
 * Curated templates first (by showcase rank), then the rest in API order. A
 * template with no picture of its result is left out.
 */
export function pickTechniques(
  templates: readonly WorkflowTemplate[],
): AgentStartTechnique[] {
  return templates
    .flatMap((template, index) => {
      const pictureUrl = techniquePicture(template);
      return pictureUrl ? [{ index, pictureUrl, template }] : [];
    })
    .sort(
      (a, b) =>
        (a.template.featuredRank ?? Number.MAX_SAFE_INTEGER) -
          (b.template.featuredRank ?? Number.MAX_SAFE_INTEGER) ||
        a.index - b.index,
    )
    .slice(0, TECHNIQUE_LIMIT)
    .map(({ pictureUrl, template }) => ({ pictureUrl, template }));
}

/** The workflow templates the start screen offers as Techniques. */
export function useAgentStartTechniques() {
  const query = useAuthedQuery<WorkflowApiService, AgentStartTechnique[]>({
    queryFn: async (workflows) =>
      pickTechniques(await workflows.listTemplates()),
    queryKey: ['agent-start-techniques'],
    service: createWorkflowApiService,
  });

  return query.data ?? NO_TECHNIQUES;
}
