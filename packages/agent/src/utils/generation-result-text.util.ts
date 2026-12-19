import type { AgentContentPreviewCardAction } from '@genfeedai/contracts/interfaces';

export type GenerationResultState = 'failed' | 'generated' | 'generating';

const SAVED_TITLE_PATTERN =
  /^(Image|Video|Identity video) (?:generating|generated)$/;
const SAVED_DESCRIPTION_PATTERN =
  /^(Image|Video|Avatar video) (?:is generating|generating|generated)(?=(?: from)?: ")/;
const SAVED_NARRATION_DESCRIPTION =
  'Generating an avatar video with saved narration.';

const TITLE_ENDINGS: Record<GenerationResultState, string> = {
  failed: 'generation failed',
  generated: 'generated',
  generating: 'generating',
};
const DESCRIPTION_VERBS: Record<GenerationResultState, string> = {
  failed: 'failed to generate',
  generated: 'generated',
  generating: 'is generating',
};

/**
 * A generation card is saved when the work starts, so its saved title and
 * description keep saying "generating". This words them for the current state.
 * Titles and descriptions written for a specific result stay as they are.
 */
export function resolveGenerationResultText(
  action: Pick<
    AgentContentPreviewCardAction,
    'assetKind' | 'description' | 'title'
  >,
  state: GenerationResultState,
): Pick<AgentContentPreviewCardAction, 'description' | 'title'> {
  const { assetKind, description, title } = action;
  if (assetKind !== 'image' && assetKind !== 'video') {
    return { description, title };
  }
  const verb = DESCRIPTION_VERBS[state];
  return {
    description:
      description === SAVED_NARRATION_DESCRIPTION
        ? `Avatar video ${verb} with saved narration.`
        : description?.replace(SAVED_DESCRIPTION_PATTERN, `$1 ${verb}`),
    title: title?.replace(SAVED_TITLE_PATTERN, `$1 ${TITLE_ENDINGS[state]}`),
  };
}
