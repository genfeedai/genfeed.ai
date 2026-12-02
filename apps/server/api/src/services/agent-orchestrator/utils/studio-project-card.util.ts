import { APP_ROUTES } from '@genfeedai/contracts/constants';
import type {
  AgentStudioProjectApp,
  AgentStudioProjectCardAction,
  AgentStudioProjectPreview,
  AgentStudioProjectState,
} from '@genfeedai/contracts/interfaces';

const APP_ROOTS: Record<AgentStudioProjectApp, string> = {
  clipper: APP_ROUTES.STUDIO.CLIPPER,
  editor: APP_ROUTES.STUDIO.EDITOR,
  motion: APP_ROUTES.STUDIO.MOTION,
  storyboard: APP_ROUTES.STUDIO.STORYBOARD,
};

/** The app-relative page of one project, e.g. `/editor/<id>`. */
export function studioProjectPath(
  app: AgentStudioProjectApp,
  projectId: string,
): string {
  return `${APP_ROOTS[app]}/${encodeURIComponent(projectId)}`;
}

export interface StudioProjectFollowUp {
  label: string;
  prompt: string;
}

export interface StudioProjectCardInput {
  app: AgentStudioProjectApp;
  description?: string;
  facts?: readonly string[];
  followUps?: readonly StudioProjectFollowUp[];
  previewAspect?: 'landscape' | 'portrait';
  previews?: readonly AgentStudioProjectPreview[];
  progress?: number;
  projectId: string;
  projectState: AgentStudioProjectState;
  title: string;
}

/**
 * The thread card for a project the agent made or changed in a creative app.
 * Its id is stable per project, so a later read of the same project replaces
 * the card rather than stacking a second one.
 */
export function buildStudioProjectCard(
  input: StudioProjectCardInput,
): AgentStudioProjectCardAction {
  const followUps = input.followUps ?? [];
  const previews = input.previews ?? [];
  const facts = (input.facts ?? []).filter((fact) => fact.length > 0);
  return {
    app: input.app,
    ...(followUps.length > 0
      ? {
          ctas: followUps.map((followUp) => ({
            action: 'send_prompt',
            label: followUp.label,
            payload: { prompt: followUp.prompt },
          })),
        }
      : {}),
    ...(input.description ? { description: input.description } : {}),
    ...(facts.length > 0 ? { facts } : {}),
    id: `studio-project-${input.app}-${input.projectId}`,
    openHref: studioProjectPath(input.app, input.projectId),
    ...(input.previewAspect ? { previewAspect: input.previewAspect } : {}),
    ...(previews.length > 0 ? { previews: [...previews] } : {}),
    ...(input.progress === undefined
      ? {}
      : { progress: Math.min(100, Math.max(0, Math.round(input.progress))) }),
    projectId: input.projectId,
    projectState: input.projectState,
    title: input.title,
    type: 'studio_project_card',
  };
}

/** `m:ss`, the way the apps show a duration. */
export function formatStudioDuration(seconds: number): string {
  const total = Math.max(0, Math.round(seconds));
  return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, '0')}`;
}

/** "1 clip", "3 clips". */
export function countLabel(count: number, noun: string): string {
  return `${count} ${noun}${count === 1 ? '' : 's'}`;
}
