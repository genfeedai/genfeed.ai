import type { WorkflowTemplateExampleOutput } from '@genfeedai/contracts/interfaces';
import type { WorkflowCardPreviewProps } from './workflow-card-preview.props';

export interface WorkflowTemplateCardPreviewProps
  extends Pick<WorkflowCardPreviewProps, 'edges' | 'name' | 'nodes'> {
  previewId?: string;
  inDetails?: boolean;
  /** Takes the shape of the output itself instead of the 16:9 card cover. */
  isNaturalAspect?: boolean;
  /** Shown instead of the workflow graph when present (#5498). */
  exampleOutput?: WorkflowTemplateExampleOutput | null;
}

export interface WorkflowTemplateExampleVideoProps {
  exampleOutput: WorkflowTemplateExampleOutput;
  label: string;
  onAspect: (width: number, height: number) => void;
  onError: () => void;
  /** Reads the video's own size even when a poster covers it. */
  shouldLoadMetadata: boolean;
}
