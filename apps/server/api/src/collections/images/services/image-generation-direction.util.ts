import { omitMentionedText } from '@api/services/generation-brief/omit-mentioned-text.util';
import type { MediaCreativeDirection } from '@api/services/prompt-enhancement/media-prompt-output.util';
import type { ImageStructuredPrompt } from '@genfeedai/contracts/api-types/contracts/structured-asset-prompt.contract';
import {
  humanizePromptToken,
  normalizeCanonicalStructuredPrompt,
} from '@genfeedai/harness';

/** The Studio picks that steer a still, as the request carries them. */
export interface ImageDirectionInput {
  action?: string;
  blacklist?: string[];
  camera?: string;
  intent?: string;
  lens?: string;
  lighting?: string;
  mood?: string;
  scene?: string;
  style?: string;
  subject?: string;
  theme?: string;
}

/** Brief fields a compiler appends after the objective. */
export interface ImageBriefDirection {
  composition: string;
  subjects?: string[];
  visualDirection?: string;
}

export type ImageLockedSlots = Partial<
  Omit<ImageStructuredPrompt, 'assetType'>
>;

function clean(value: string | undefined): string | undefined {
  const trimmed = value?.trim();
  return trimmed ? humanizePromptToken(trimmed) : undefined;
}

function labeled(label: string, ...values: Array<string | undefined>) {
  const parts = values.map(clean).filter((part): part is string => !!part);
  return parts.length > 0 ? `${label}: ${parts.join(', ')}` : undefined;
}

/**
 * Extract explicit user-provided structured image slots (slugs humanized,
 * empty fields omitted) plus binding enhancer direction lines — matching
 * `buildVideoDirection` so Image and Video enhancement honor user picks equally.
 */
export function buildImageDirection(input: ImageDirectionInput): {
  enhancer: MediaCreativeDirection;
  lockedSlots: ImageLockedSlots;
} {
  const normalized = normalizeCanonicalStructuredPrompt({
    action: input.action,
    assetType: 'image',
    avoid: input.blacklist,
    camera: input.camera,
    intent: input.intent,
    lens: input.lens,
    lighting: input.lighting,
    mood: input.mood,
    scene: input.scene,
    style: input.style,
    subject: input.subject,
    theme: input.theme,
  });
  const { assetType: _assetType, ...lockedSlots } = normalized;

  const lines = [
    labeled('Subject', input.subject),
    labeled('Action', input.action),
    labeled('Setting', input.scene),
    labeled('Camera', input.camera, input.lens),
    labeled('Lighting', input.lighting),
    labeled('Style', input.style),
    labeled('Mood', input.mood),
    labeled('Theme', input.theme),
  ].filter((line): line is string => !!line);

  return {
    enhancer: { lines },
    lockedSlots,
  };
}

/**
 * The subject (with what it does) and the look the person picked, minus
 * whatever the objective already says in its own words.
 */
export function buildImageBriefDirection(
  input: ImageDirectionInput,
  objective: string,
): ImageBriefDirection {
  const subject = omitMentionedText(objective, [
    clean(input.subject),
    clean(input.action),
  ])
    .join(' ')
    .trim();
  const mood = omitMentionedText(objective, [clean(input.mood)])[0];
  const visualDirection = [
    clean(input.style),
    mood ? `${mood} mood` : undefined,
  ]
    .filter((part): part is string => !!part)
    .join(', ');

  const composition = [clean(input.camera), clean(input.lens)]
    .filter((part): part is string => !!part)
    .join(', ');

  return {
    composition,
    ...(subject ? { subjects: [subject] } : {}),
    ...(visualDirection ? { visualDirection } : {}),
  };
}
