import type { SystemWorkflowGraphDefinition } from '@api/collections/workflows/system-workflow-runner.service';
import { SystemWorkflowRetention } from '@api/collections/workflows/workflow-execution-retention.contract';
import { createGenfeedActionNode } from '@genfeedai/actions';

export const CLIPPER_ANALYSIS_WORKFLOW_ID = 'clipper.analysis';
export const CLIPPER_ANALYSIS_FAILURE_WORKFLOW_ID = 'clipper.analysis.failure';

export const CLIPPER_ANALYSIS_ACTION_IDS = {
  DETECT_HIGHLIGHTS: 'clipper.analysis.detect-highlights',
  FAIL: 'clipper.analysis.fail',
  PERSIST: 'clipper.analysis.persist',
  PREPARE_SOURCE: 'clipper.analysis.prepare-source',
  REFERENCE_FRAMES: 'clipper.analysis.extract-reference-frames',
  TRANSCRIBE: 'clipper.analysis.transcribe',
} as const;

export function buildClipperAnalysisWorkflowDefinition(): SystemWorkflowGraphDefinition {
  return {
    canonicalId: CLIPPER_ANALYSIS_WORKFLOW_ID,
    failureWorkflowCanonicalId: CLIPPER_ANALYSIS_FAILURE_WORKFLOW_ID,
    definition: {
      edges: [
        {
          id: 'prepare-to-transcribe',
          source: 'prepare-source',
          target: 'transcribe',
          targetHandle: 'prepared',
        },
        {
          id: 'transcribe-to-highlights',
          source: 'transcribe',
          target: 'detect-highlights',
          targetHandle: 'transcribed',
        },
        {
          id: 'highlights-to-frames',
          source: 'detect-highlights',
          target: 'reference-frames',
          targetHandle: 'highlighted',
        },
        {
          id: 'frames-to-persist',
          source: 'reference-frames',
          target: 'persist-analysis',
          targetHandle: 'referenced',
        },
      ],
      inputVariables: [
        {
          key: 'job',
          label: 'Clip analysis request',
          required: true,
          type: 'json',
        },
      ],
      nodes: [
        createGenfeedActionNode({
          actionId: CLIPPER_ANALYSIS_ACTION_IDS.PREPARE_SOURCE,
          id: 'prepare-source',
          inputVariableKeys: ['job'],
          position: { x: 0, y: 0 },
        }),
        createGenfeedActionNode({
          actionId: CLIPPER_ANALYSIS_ACTION_IDS.TRANSCRIBE,
          id: 'transcribe',
          position: { x: 0, y: 160 },
        }),
        createGenfeedActionNode({
          actionId: CLIPPER_ANALYSIS_ACTION_IDS.DETECT_HIGHLIGHTS,
          id: 'detect-highlights',
          position: { x: 0, y: 320 },
        }),
        createGenfeedActionNode({
          actionId: CLIPPER_ANALYSIS_ACTION_IDS.REFERENCE_FRAMES,
          id: 'reference-frames',
          position: { x: 0, y: 480 },
        }),
        createGenfeedActionNode({
          actionId: CLIPPER_ANALYSIS_ACTION_IDS.PERSIST,
          id: 'persist-analysis',
          position: { x: 0, y: 640 },
        }),
      ],
    },
    description:
      'Prepares, transcribes, analyzes, enriches, and persists one clip source.',
    label: 'Clip Analysis',
    resultNodeId: 'persist-analysis',
    retention: SystemWorkflowRetention.KEPT,
    version: 1,
  };
}

export function buildClipperAnalysisFailureWorkflowDefinition(): SystemWorkflowGraphDefinition {
  return {
    canonicalId: CLIPPER_ANALYSIS_FAILURE_WORKFLOW_ID,
    definition: {
      edges: [],
      inputVariables: [
        {
          key: 'workflowError',
          label: 'Workflow failure',
          required: true,
          type: 'string',
        },
        {
          key: 'job',
          label: 'Failed clip analysis request',
          required: true,
          type: 'json',
        },
      ],
      nodes: [
        createGenfeedActionNode({
          actionId: CLIPPER_ANALYSIS_ACTION_IDS.FAIL,
          id: 'fail-analysis',
          inputVariableKeys: ['job', 'workflowError'],
          position: { x: 0, y: 0 },
        }),
      ],
    },
    description: 'Projects terminal failure for one clip analysis.',
    label: 'Fail Clip Analysis',
    resultNodeId: 'fail-analysis',
    retention: SystemWorkflowRetention.KEPT,
    version: 2,
  };
}
