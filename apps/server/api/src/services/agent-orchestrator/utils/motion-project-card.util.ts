import {
  buildStudioProjectCard,
  formatStudioDuration,
} from '@api/services/agent-orchestrator/utils/studio-project-card.util';
import { VisualCodeStatus } from '@genfeedai/contracts';
import type {
  AgentStudioProjectCardAction,
  AgentStudioProjectState,
} from '@genfeedai/contracts/interfaces';
import { isRecord } from '@genfeedai/utils/data/extract.util';

const REVISION_STATES: Record<VisualCodeStatus, AgentStudioProjectState> = {
  [VisualCodeStatus.AUTHORING]: 'running',
  [VisualCodeStatus.CANCELLED]: 'cancelled',
  [VisualCodeStatus.CHECKING]: 'running',
  [VisualCodeStatus.COMPLETED]: 'completed',
  [VisualCodeStatus.FAILED]: 'failed',
  [VisualCodeStatus.QUEUED]: 'running',
  [VisualCodeStatus.RENDERING]: 'running',
};

function readRevisionState(value: unknown): AgentStudioProjectState {
  const status = Object.values(VisualCodeStatus).find(
    (known) => known === value,
  );
  return status ? REVISION_STATES[status] : 'running';
}

function readDurationSeconds(settings: unknown): number | undefined {
  if (!isRecord(settings)) return undefined;
  const { durationFrames, fps } = settings;
  return typeof durationFrames === 'number' &&
    typeof fps === 'number' &&
    fps > 0
    ? durationFrames / fps
    : undefined;
}

/**
 * The thread card for a Motion project, read from the project data every
 * visual-code action returns: its current revision's status and progress,
 * and its length. Reads that return no project (catalog, quote) get none.
 */
export function motionProjectCard(
  data: Record<string, unknown> | undefined,
): AgentStudioProjectCardAction | null {
  if (!data || typeof data.id !== 'string' || !Array.isArray(data.revisions)) {
    return null;
  }
  const revisions = data.revisions.filter(isRecord);
  const revision =
    revisions.find((entry) => entry.number === data.currentRevision) ??
    revisions[0];
  const state = readRevisionState(revision?.status);
  const duration = readDurationSeconds(revision?.settings);
  const revisionNumber =
    typeof revision?.number === 'number' ? revision.number : undefined;
  return buildStudioProjectCard({
    app: 'motion',
    facts: [
      revisionNumber ? `Revision ${revisionNumber}` : '',
      duration === undefined ? '' : formatStudioDuration(duration),
    ],
    followUps:
      state === 'running'
        ? [
            {
              label: 'Check progress',
              prompt: `How far along is Motion project ${data.id}?`,
            },
          ]
        : [],
    ...(state === 'running' && typeof revision?.progress === 'number'
      ? { progress: revision.progress }
      : {}),
    projectId: data.id,
    projectState: state,
    title:
      typeof data.label === 'string' && data.label.trim()
        ? data.label.trim()
        : 'Motion project',
  });
}
