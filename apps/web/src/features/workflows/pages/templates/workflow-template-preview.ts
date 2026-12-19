import { MediaType } from '@genfeedai/contracts';
import { WORKFLOW_PICTURE_SIZES } from '@genfeedai/contracts/constants';
import type { WorkflowTemplateExampleOutput } from '@genfeedai/contracts/interfaces';
import { cdnAsset } from '@helpers/media/cdn/cdn.helper';

type WorkflowIllustration = WorkflowTemplateExampleOutput & {
  aspectRatio: string;
};

const PREVIEW_ID_PREFIX = /^(?:system|template)-/;

/**
 * The workflow's own picture: an illustration of its result, never a verified
 * output. Only listed workflows have one, so an arbitrary key or workflow
 * metadata never turns into an asset URL.
 */
export function templateIllustration(
  previewId?: string,
): WorkflowIllustration | undefined {
  const workflowId = previewId?.replace(PREVIEW_ID_PREFIX, '');
  if (!workflowId || !Object.hasOwn(WORKFLOW_PICTURE_SIZES, workflowId)) {
    return undefined;
  }
  const [width, height] = WORKFLOW_PICTURE_SIZES[workflowId];
  return {
    aspectRatio: `${width} / ${height}`,
    mediaType: MediaType.IMAGE,
    url: cdnAsset(`/assets/workflow-previews/pictures/${workflowId}.webp`),
  };
}
