import { MediaType } from '@genfeedai/contracts';
import { SHOWCASE_WORKFLOW_TEMPLATE_IDS } from '@genfeedai/contracts/constants/showcase-workflow-template-ids.constant';
import type { WorkflowCatalogWorkflow } from '@genfeedai/contracts/constants/workflow-catalog.constant';
import type {
  AgentStartTechnique,
  Unshaped,
} from '@/features/agents/props/agent-start-screen.props';
import { templateIllustration } from '@/features/workflows/pages/templates/workflow-template-preview';
import type { WorkflowTemplate } from '@/features/workflows/services/workflow-api.types';
import { hasShape } from './picture-shape.util';

/** More than are shown at first: the wall takes the ones that fill it. */
const TECHNIQUE_LIMIT = 12;

/** A real example output first, then the workflow's own illustration. */
function techniquePicture(
  template: WorkflowTemplate,
): Omit<Unshaped<AgentStartTechnique>, 'template'> | null {
  const example = template.exampleOutput;
  if (example?.mediaType === MediaType.IMAGE) {
    return { pictureUrl: example.url };
  }
  if (example?.posterUrl) {
    return { pictureUrl: example.posterUrl, videoUrl: example.url };
  }
  const illustration = templateIllustration(template.id);
  return illustration
    ? { aspectRatio: illustration.aspectRatio, pictureUrl: illustration.url }
    : null;
}

/**
 * Curated templates first (by showcase rank), then the rest in API order. A
 * template with no picture of its result is left out.
 */
export function pickTechniques(
  templates: readonly WorkflowTemplate[],
): Unshaped<AgentStartTechnique>[] {
  return templates
    .flatMap((template, index) => {
      const picture = techniquePicture(template);
      return picture ? [{ index, picture, template }] : [];
    })
    .sort(
      (a, b) =>
        (a.template.featuredRank ?? Number.MAX_SAFE_INTEGER) -
          (b.template.featuredRank ?? Number.MAX_SAFE_INTEGER) ||
        a.index - b.index,
    )
    .slice(0, TECHNIQUE_LIMIT)
    .map(({ picture, template: { description, id, name } }) => ({
      ...picture,
      template: { description, id, name },
    }));
}

/**
 * The same choice from the public workflow catalog in this repository, for a
 * page nobody is signed in to: the templates API needs an account.
 */
export function pickCatalogTechniques(
  workflows: readonly WorkflowCatalogWorkflow[],
): AgentStartTechnique[] {
  const ranks = new Map<string, number>(
    SHOWCASE_WORKFLOW_TEMPLATE_IDS.map((id, index) => [id, index + 1]),
  );
  return pickTechniques(
    workflows.map(({ category, description, key, label }) => ({
      category,
      description,
      featuredRank: ranks.get(key),
      id: key,
      name: label,
    })),
  ).filter(hasShape);
}
