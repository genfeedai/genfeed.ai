import {
  buildStudioProjectCard,
  countLabel,
  formatStudioDuration,
  type StudioProjectFollowUp,
} from '@api/services/agent-orchestrator/utils/studio-project-card.util';
import { storyboardRunStateSchema } from '@genfeedai/contracts/api-types/contracts/storyboard-run.contract';
import type {
  AgentStudioProjectCardAction,
  AgentStudioProjectPreview,
  AgentStudioProjectPreviewMedia,
  AgentStudioProjectState,
} from '@genfeedai/contracts/interfaces';
import { isRecord } from '@genfeedai/utils/data/extract.util';
import type { z } from 'zod';

type StoryboardRunState = z.infer<typeof storyboardRunStateSchema>;

const RUN_STATES: Record<StoryboardRunState, AgentStudioProjectState> = {
  analysing: 'running',
  approved: 'draft',
  assembling: 'running',
  awaiting_analysis: 'draft',
  blocked: 'failed',
  cancelled: 'cancelled',
  generating: 'running',
  partial_failure: 'failed',
  planning: 'draft',
  quoted: 'draft',
  ready: 'completed',
  storyboard: 'draft',
};

interface StoryboardUnits {
  aspect: 'landscape' | 'portrait';
  noun: string;
  previews: AgentStudioProjectPreview[];
}

function records(value: unknown): Record<string, unknown>[] {
  return Array.isArray(value) ? value.filter(isRecord) : [];
}

function text(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim() ? value.trim() : undefined;
}

function seconds(value: unknown): number | undefined {
  return typeof value === 'number' && value >= 0 ? value : undefined;
}

function aspectOf(format: unknown): 'landscape' | 'portrait' {
  return format === '9:16' || format === '4:5' ? 'portrait' : 'landscape';
}

function preview(
  id: unknown,
  caption: string | undefined,
  durationSeconds: number | undefined,
  index: number,
  media?: AgentStudioProjectPreviewMedia,
): AgentStudioProjectPreview {
  return {
    ...(caption ? { caption } : {}),
    ...(durationSeconds === undefined ? {} : { durationSeconds }),
    id: text(id) ?? `item-${index}`,
    ...(media ? { media } : {}),
  };
}

/** A slide's current still, once it is drawn. */
function stillMedia(
  state: unknown,
  assetId: unknown,
): AgentStudioProjectPreviewMedia | undefined {
  const ingredientId = text(assetId);
  return state === 'fresh' && ingredientId
    ? { ingredientId, kind: 'image' }
    : undefined;
}

/** A render that finished and is still current. */
function renderedAssetId(render: unknown): string | undefined {
  return isRecord(render) &&
    render.state === 'ready' &&
    render.isCurrent === true
    ? text(render.assetId)
    : undefined;
}

/**
 * What a shot tile plays: its final render, else its draft, else its still.
 * The viewer fetches its own short-lived grant, so no media URL is carried.
 */
function shotMedia(
  shot: Record<string, unknown>,
): AgentStudioProjectPreviewMedia | undefined {
  const clipId = renderedAssetId(shot.final) ?? renderedAssetId(shot.draft);
  return clipId
    ? { ingredientId: clipId, kind: 'video' }
    : stillMedia(shot.stillState, shot.stillAssetId);
}

/** The slides, segments or shots a run summary lists, whichever it has. */
function readUnits(data: Record<string, unknown>): StoryboardUnits | null {
  if (isRecord(data.slideshow)) {
    return {
      aspect: aspectOf(data.slideshow.format),
      noun: 'slide',
      previews: records(data.slideshow.slides).map((slide, index) =>
        preview(
          slide.id,
          text(slide.description),
          undefined,
          index,
          stillMedia(slide.imageState, slide.imageAssetId),
        ),
      ),
    };
  }
  if (isRecord(data.longForm)) {
    return {
      aspect: 'landscape',
      noun: 'segment',
      previews: records(data.longForm.segments).map((segment, index) =>
        preview(
          segment.id,
          text(segment.sectionLabel) ?? text(segment.narration),
          seconds(segment.estimatedSeconds),
          index,
        ),
      ),
    };
  }
  if (Array.isArray(data.shots)) {
    return {
      aspect: aspectOf(data.format),
      noun: 'shot',
      previews: records(data.shots).map((shot, index) =>
        preview(
          shot.id,
          text(shot.action),
          seconds(shot.durationSeconds),
          index,
          shotMedia(shot),
        ),
      ),
    };
  }
  return null;
}

function followUpsFor(
  runId: string,
  state: AgentStudioProjectState,
  isPlanApproved: boolean,
): StudioProjectFollowUp[] {
  if (state === 'running') {
    return [
      {
        label: 'Check progress',
        prompt: `How far along is storyboard ${runId}?`,
      },
    ];
  }
  if (state !== 'draft') return [];
  return isPlanApproved
    ? [
        {
          label: 'Render it',
          prompt: `Quote and render storyboard ${runId}.`,
        },
      ]
    : [
        {
          label: 'Approve the plan',
          prompt: `Approve the plan of storyboard ${runId}.`,
        },
      ];
}

/**
 * The thread card for a Storyboard run, read from the run summary the
 * storyboard tools return: its slides, segments or shots in order, their
 * total length, and the next step for its state. A quote or a saved post
 * carries no run summary and gets no card.
 */
export function storyboardRunCard(
  data: Record<string, unknown> | undefined,
): AgentStudioProjectCardAction | null {
  if (!data) return null;
  const runId = text(data.runId);
  const parsedState = storyboardRunStateSchema.safeParse(data.state);
  const units = readUnits(data);
  if (!runId || !parsedState.success || !units) return null;

  const state = RUN_STATES[parsedState.data];
  const totalSeconds = units.previews.reduce(
    (total, entry) => total + (entry.durationSeconds ?? 0),
    0,
  );
  return buildStudioProjectCard({
    app: 'storyboard',
    facts: [
      countLabel(units.previews.length, units.noun),
      totalSeconds > 0 ? formatStudioDuration(totalSeconds) : '',
    ],
    followUps: followUpsFor(runId, state, data.isPlanApproved === true),
    previewAspect: units.aspect,
    previews: units.previews,
    projectId: runId,
    projectState: state,
    title: text(data.title) ?? 'Storyboard',
  });
}
