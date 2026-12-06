import { getActionDefinition } from '@genfeedai/actions';
import { describe, expect, it } from 'vitest';
import {
  type ActionContractJsonSchema,
  type ActionContractProvenance,
  compileActionContract,
} from './action-contract';

const PROVENANCE: ActionContractProvenance = {
  nodeId: 'create-session',
  runId: 'run-1',
  workflowId: 'youtube-clipper',
  workflowVersionId: 'v1',
};

/** What PublicYoutubeClipperService.createSessionAction returns for a new session. */
const NEW_SESSION_ENVELOPE = {
  analysisJobs: [
    {
      highlightFallback: 'deterministic',
      highlightModel: 'fast-text',
      language: 'en',
      maxClips: 3,
      maxSourceDurationSeconds: 1800,
      minViralityScore: 0,
      orgId: 'org_public',
      projectId: 'project_1',
      userId: 'user_public',
      youtubeUrl: 'https://www.youtube.com/watch?v=jNQXAC9IVRw',
    },
  ],
  isNew: true,
  previewToken: 'token',
  session: {
    createdAt: '2026-12-05T23:01:35.000Z',
    expiresAt: '2026-12-06T23:01:35.000Z',
    highlights: [],
    id: 'session_1',
    language: 'en',
    preview: { status: 'available' },
    progress: 0,
    sourceFingerprint: 'fingerprint',
    sourceVideoUrl: 'https://www.youtube.com/watch?v=jNQXAC9IVRw',
    status: 'queued',
    transcriptSegments: [],
  },
  source: {
    title: 'Me at the zoo',
    videoId: 'jNQXAC9IVRw',
    youtubeUrl: 'https://www.youtube.com/watch?v=jNQXAC9IVRw',
  },
};

function compile(actionId: string) {
  const definition = getActionDefinition(actionId);
  if (!definition) throw new Error(`missing action: ${actionId}`);
  return compileActionContract(actionId, {
    inputSchema: definition.inputSchema as ActionContractJsonSchema,
    outputSchema: definition.outputSchema as ActionContractJsonSchema,
  });
}

describe('public YouTube clipper action contracts', () => {
  it('accepts the analysis job the public service creates, source cap included', () => {
    // The free-tool spend cap (#11329) added maxSourceDurationSeconds to the
    // job; the closed output schema refused it and a new session answered 500.
    expect(() =>
      compile('youtube.clipper.create-session').validateOutput(
        NEW_SESSION_ENVELOPE,
        PROVENANCE,
      ),
    ).not.toThrow();
  });

  it('still refuses a field the job does not declare', () => {
    const [job] = NEW_SESSION_ENVELOPE.analysisJobs;
    expect(() =>
      compile('youtube.clipper.create-session').validateOutput(
        { ...NEW_SESSION_ENVELOPE, analysisJobs: [{ ...job, extra: 1 }] },
        PROVENANCE,
      ),
    ).toThrow('must NOT have additional properties');
  });
});
