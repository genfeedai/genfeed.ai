import {
  buildStudioProjectCard,
  formatStudioDuration,
} from '@api/services/agent-orchestrator/utils/studio-project-card.util';
import { VisualCodeStatus } from '@genfeedai/contracts';
import type {
  AgentStudioProjectCardAction,
  AgentStudioProjectPreview,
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
 * One tile per finished output of the revision that reached the Library: the
 * rendered video, or a still. The viewer fetches its own short-lived grant,
 * so the card never carries the output's URL.
 */
function readOutputs(
  value: unknown,
  durationSeconds: number | undefined,
): AgentStudioProjectPreview[] {
  if (!Array.isArray(value)) return [];
  return value.filter(isRecord).flatMap((output, index) => {
    if (typeof output.ingredientId !== 'string' || !output.ingredientId) {
      return [];
    }
    const isVideo = output.format === 'mp4';
    return [
      {
        ...(isVideo && durationSeconds !== undefined
          ? { durationSeconds }
          : {}),
        id: `output-${index}`,
        media: {
          ingredientId: output.ingredientId,
          kind: isVideo ? ('video' as const) : ('image' as const),
        },
      },
    ];
  });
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
  const outputs = readOutputs(revision?.outputs, duration);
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
    ...(outputs.length > 0 ? { previews: outputs } : {}),
    projectId: data.id,
    projectState: state,
    title:
      typeof data.label === 'string' && data.label.trim()
        ? data.label.trim()
        : 'Motion project',
  });
}
