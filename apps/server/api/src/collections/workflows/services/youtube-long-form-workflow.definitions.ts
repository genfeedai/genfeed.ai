import { WORKFLOW_ARTIFACT_ACTION_IDS } from '@api/collections/workflows/services/workflow-artifact-lifecycle.service';
import {
  YOUTUBE_LONG_FORM_ACTION_IDS,
  YOUTUBE_LONG_FORM_OUTPUT_TYPES,
  YOUTUBE_LONG_FORM_WORKFLOW_ID,
} from '@api/collections/workflows/services/youtube-long-form-workflow.constants';
import type { SystemWorkflowRunnerService } from '@api/collections/workflows/system-workflow-runner.service';
import { SystemWorkflowRetention } from '@api/collections/workflows/workflow-execution-retention.contract';
import { createGenfeedActionNode } from '@genfeedai/actions';

export function registerYoutubeLongFormWorkflowDefinitions(
  runner: SystemWorkflowRunnerService,
): void {
  runner.registerWorkflow({
    canonicalId: YOUTUBE_LONG_FORM_WORKFLOW_ID,
    changeSummary:
      'Read one uploaded video instead of downloading a pasted YouTube link.',
    definition: {
      edges: [
        {
          id: 'source-to-extraction',
          source: 'resolve-source',
          target: 'extract-audio',
          targetHandle: 'source',
        },
        {
          id: 'transcript-to-transform',
          source: 'transcribe-audio',
          target: 'transform-text',
          targetHandle: 'transcript',
        },
        {
          id: 'audio-to-register',
          source: 'extract-audio',
          sourceHandle: 'audioStorageKey',
          target: 'register-audio',
          targetHandle: 'storageKey',
        },
        {
          id: 'extraction-to-transcription',
          source: 'extract-audio',
          target: 'transcribe-audio',
          targetHandle: 'media',
        },
        {
          id: 'audio-registration-to-transcription',
          source: 'register-audio',
          target: 'transcribe-audio',
          targetHandle: 'audioArtifact',
        },
        {
          id: 'transform-to-persist',
          source: 'transform-text',
          target: 'persist-output',
          targetHandle: 'document',
        },
        {
          id: 'audio-registration-to-persist',
          source: 'register-audio',
          target: 'persist-output',
          targetHandle: 'audioArtifact',
        },
      ],
      inputVariables: [
        {
          description: 'Token of an uploaded video with spoken audio.',
          key: 'uploadToken',
          label: 'Uploaded video',
          required: true,
          type: 'string',
        },
        {
          defaultValue: 'article',
          description: 'Long-form output format to persist.',
          key: 'outputType',
          label: 'Output format',
          required: true,
          type: 'enum',
          validation: { options: [...YOUTUBE_LONG_FORM_OUTPUT_TYPES] },
        },
        {
          defaultValue: 'account',
          key: 'persistence',
          label: 'Persistence',
          required: true,
          type: 'string',
          validation: { options: ['account', 'preview'] },
        },
        {
          key: 'brandId',
          label: 'Brand ID',
          required: false,
          type: 'string',
        },
      ],
      nodes: [
        actionNode(
          'resolve-source',
          YOUTUBE_LONG_FORM_ACTION_IDS.RESOLVE_SOURCE,
          'Read uploaded video',
          ['uploadToken'],
          0,
        ),
        actionNode(
          'extract-audio',
          YOUTUBE_LONG_FORM_ACTION_IDS.EXTRACT_AUDIO,
          'Extract audio',
          [],
          280,
        ),
        actionNode(
          'register-audio',
          WORKFLOW_ARTIFACT_ACTION_IDS.REGISTER,
          'Register temporary audio',
          [],
          560,
          {
            kind: 'audio',
            producerNodeId: 'extract-audio',
            retentionPolicy: 'terminal',
          },
        ),
        actionNode(
          'transcribe-audio',
          YOUTUBE_LONG_FORM_ACTION_IDS.TRANSCRIBE_AUDIO,
          'Transcribe audio',
          [],
          840,
        ),
        actionNode(
          'transform-text',
          YOUTUBE_LONG_FORM_ACTION_IDS.TRANSFORM_TEXT,
          'Transform long-form text',
          ['outputType'],
          1120,
        ),
        actionNode(
          'persist-output',
          YOUTUBE_LONG_FORM_ACTION_IDS.PERSIST_OUTPUT,
          'Persist selected output',
          ['brandId', 'persistence'],
          1400,
        ),
      ],
    },
    description:
      'Transforms one uploaded video into a preview or tenant-owned long-form text output.',
    label: 'Video to Long-form Text',
    resultNodeId: 'persist-output',
    retention: SystemWorkflowRetention.KEPT,
    version: 3,
  });

}

function actionNode(
  id: string,
  actionId: string,
  label: string,
  inputVariableKeys: string[],
  x: number,
  parameters?: Record<string, unknown>,
) {
  return createGenfeedActionNode({
    actionId,
    id,
    inputVariableKeys,
    label,
    parameters,
    position: { x, y: 120 },
  });
}
