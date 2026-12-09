import type { MediaCreativeDirection } from '@api/services/prompt-enhancement/media-prompt-output.util';
import type { VideoStructuredPrompt } from '@genfeedai/contracts/api-types/contracts/structured-asset-prompt.contract';
import {
  humanizePromptToken,
  normalizeCanonicalStructuredPrompt,
} from '@genfeedai/harness';

/** The Studio picks that steer a clip, as the request carries them. */
export interface VideoDirectionInput {
  action?: string;
  blacklist?: string[];
  camera?: string;
  cameraMovement?: string;
  constraints?: string;
  continuity?: string;
  duration?: number;
  intent?: string;
  layout?: string;
  lens?: string;
  lighting?: string;
  mood?: string;
  pacing?: string;
  scale?: string;
  scene?: string;
  sounds?: string[];
  speech?: string;
  style?: string;
  subject?: string;
  theme?: string;
}

/** Brief fields a compiler appends after the objective, already labeled. */
export interface VideoBriefDirection {
  composition?: string;
  lighting?: string;
  motion?: string;
  scene?: string;
  subjects?: string[];
  visualDirection?: string;
}

export type VideoLockedSlots = Partial<
  Omit<VideoStructuredPrompt, 'assetType'>
>;

function clean(value: string | undefined): string | undefined {
  const trimmed = value?.trim();
  return trimmed ? trimmed : undefined;
}

/**
 * Studio element keys are slugs (`3d-animated`, `studio`). Sent as-is they read
 * as stray fragments in a prompt, so a slug becomes plain words.
 */
export function humanizeStudioToken(value: string): string {
  return humanizePromptToken(value);
}

function labeled(label: string, ...values: Array<string | undefined>) {
  const parts = values.map(clean).filter((part): part is string => !!part);
  return parts.length > 0
    ? `${label}: ${parts.map(humanizeStudioToken).join(', ')}`
    : undefined;
}

/**
 * One reading of the user's picks, used twice: bound into the enhancer so the
 * prose agrees with them, and appended after the prompt for models that take
 * no structured camera or style fields. Both carry the same words.
 */
export function buildVideoDirection(input: VideoDirectionInput): {
  brief: VideoBriefDirection;
  enhancer: MediaCreativeDirection;
  lockedSlots: VideoLockedSlots;
} {
  const normalized = normalizeCanonicalStructuredPrompt({
    action: input.action,
    assetType: 'video',
    avoid: input.blacklist,
    camera: input.camera,
    cameraMovement: input.cameraMovement,
    constraints: input.constraints,
    continuity: input.continuity,
    intent: input.intent,
    layout: input.layout,
    lens: input.lens,
    lighting: input.lighting,
    mood: input.mood,
    pacing: input.pacing,
    scale: input.scale,
    scene: input.scene,
    sounds: input.sounds,
    speech: input.speech,
    style: input.style,
    subject: input.subject,
    theme: input.theme,
  });
  const { assetType: _assetType, ...lockedSlots } = normalized;

  const subject = clean(input.subject);
  const subjectLine = labeled('Subject', input.subject);
  const actionLine = labeled('Action', input.action);
  const scene = labeled('Setting', input.scene);
  const composition = labeled('Camera', input.camera, input.lens);
  const cameraMovement = labeled('Camera movement', input.cameraMovement);
  // The subject's action and the camera's movement are both motion to a compiler.
  const motion =
    [actionLine, cameraMovement].filter(Boolean).join('. ') || undefined;
  const lighting = labeled('Lighting', input.lighting);
  const style = labeled('Style', input.style);
  const mood = labeled('Mood', input.mood);
  const theme = labeled('Theme', input.theme);
  const pacing = labeled('Pacing', input.pacing);
  const layout = labeled('Layout', input.layout);
  const scale = labeled('Scale', input.scale);
  const constraints = labeled('Constraints', input.constraints);
  const continuity = labeled('Continuity', input.continuity);
  const visualDirection = [style, mood].filter(Boolean).join('. ') || undefined;

  return {
    brief: {
      ...(composition ? { composition } : {}),
      ...(lighting ? { lighting } : {}),
      ...(motion ? { motion } : {}),
      ...(scene ? { scene } : {}),
      ...(subject ? { subjects: [subject] } : {}),
      ...(visualDirection ? { visualDirection } : {}),
    },
    enhancer: {
      lines: [
        subjectLine,
        actionLine,
        scene,
        layout,
        scale,
        constraints,
        continuity,
        composition,
        cameraMovement,
        pacing,
        lighting,
        style,
        mood,
        theme,
      ].filter((line): line is string => !!line),
      ...(input.duration ? { durationSeconds: input.duration } : {}),
    },
    lockedSlots,
  };
}
