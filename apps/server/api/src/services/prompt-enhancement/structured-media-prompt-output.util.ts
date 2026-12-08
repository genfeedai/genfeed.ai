import {
  type CanonicalStructuredPrompt,
  canonicalStructuredPromptSchema,
  getStructuredPromptJsonSchema,
  type ImageStructuredPrompt,
  type StructuredPromptJsonSchemaSpec,
  type StructuredPromptSlotProvenance,
  type VideoStructuredPrompt,
} from '@genfeedai/contracts/api-types/contracts/structured-asset-prompt.contract';
import {
  mergeCanonicalStructuredPrompts,
  normalizeCanonicalStructuredPrompt,
  renderModelWirePrompt,
} from '@genfeedai/harness';

const JSON_FENCE_PATTERN = /^```(?:json)?\s*([\s\S]*?)\s*```$/i;

export type StructuredMediaContentType = 'image' | 'video';

export type StructuredMediaLockedSlots =
  | Partial<Omit<ImageStructuredPrompt, 'assetType'>>
  | Partial<Omit<VideoStructuredPrompt, 'assetType'>>;

export const STRUCTURED_IMAGE_PROMPT_CONTRACT = `Structured output contract (overrides any output format described above):
Return ONLY a valid JSON object matching the structured_image_prompt schema. No markdown, commentary or prose outside the JSON.
Fill the visual categories accurately from the user's request and any brand brief:
- intent: concise 1-sentence goal for humans and evaluations (never depicted literally).
- subject: concrete core identity, age, expression, clothing or primary object.
- action: pose, gesture or interaction (null if static object).
- scene: concrete setting, environment and background details.
- camera: shot size, camera angle, framing and composition.
- lens: focal length, depth of field or camera/device look when helpful (null if unneeded).
- lighting: light source, quality and shadow character.
- style: visual medium or aesthetic.
- mood: emotional atmosphere.
- theme: plain color words from the brand palette when applicable (never hex codes).
- visibleText: exact text to render ONLY when the user explicitly asked for text in the image, otherwise null.
- avoid: array of concrete visual defects/artifacts to exclude, or null when nothing needs excluding.
Respect every locked user pick verbatim and never contradict it. Never mention model names, aspect ratios, resolution, steps, CFG or sampler settings.`;

export const STRUCTURED_VIDEO_PROMPT_CONTRACT = `Structured output contract (overrides any output format described above):
Return ONLY a valid JSON object matching the structured_video_prompt schema. No markdown, commentary or prose outside the JSON.
Describe one continuous clip whose combined visual fields read naturally in 80 to 140 words:
- intent: concise 1-sentence goal for humans and evaluations (never depicted literally).
- subject: concrete who or what is on screen.
- action: one continuous beat from the first second to the last that fits the clip length.
- scene: concrete setting and environment.
- camera: one shot size and framing.
- cameraMovement: exactly ONE camera movement (never add a second move).
- lens: optional focal/device look only when useful (do not invent aperture/f-stops/film grain).
- lighting: one clear lighting setup.
- style: one visual aesthetic.
- mood: emotional atmosphere.
- theme: plain color words from the brand palette when applicable (never hex codes).
- pacing: tempo/rhythm suited to the clip length.
- sounds: array of concrete ambient audio/SFX cues, or null when silent.
- speech: spoken line ONLY when the user requested dialogue, otherwise null.
- avoid: array of concrete artifacts/defects to exclude, or null when nothing needs excluding.
Stay strictly on what the user asked for. Respect every locked user pick verbatim and never contradict it. Never mention model names, aspect ratios, resolution or generation settings.`;

export function resolveStructuredMediaPromptContract(
  contentType: StructuredMediaContentType,
): string {
  return contentType === 'video'
    ? STRUCTURED_VIDEO_PROMPT_CONTRACT
    : STRUCTURED_IMAGE_PROMPT_CONTRACT;
}

export function resolveStructuredMediaJsonSchema(
  contentType: StructuredMediaContentType,
): StructuredPromptJsonSchemaSpec {
  return getStructuredPromptJsonSchema(contentType);
}

export interface ParsedStructuredMediaPrompt {
  prompt: string;
  negativePrompt?: string;
  structuredPrompt: CanonicalStructuredPrompt;
  slotProvenance: StructuredPromptSlotProvenance;
}

function tryParseJsonObject(raw: string): Record<string, unknown> | null {
  const trimmed = raw.trim();
  const unwrapped = JSON_FENCE_PATTERN.exec(trimmed)?.[1]?.trim() ?? trimmed;
  if (!unwrapped.startsWith('{') || !unwrapped.endsWith('}')) {
    return null;
  }
  try {
    const parsed: unknown = JSON.parse(unwrapped);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return null;
    }
    return parsed as Record<string, unknown>;
  } catch {
    return null;
  }
}

/**
 * Parse a structured JSON enhancement reply, hard-lock explicit user picks
 * server-side, validate against the canonical schema, and compile a clean,
 * header-free wire prompt for the target model.
 *
 * Returns `null` when the raw reply is not a JSON object (allowing callers to
 * fall back cleanly to legacy prose parsing).
 */
export function parseStructuredMediaPromptResponse(
  raw: string,
  contentType: StructuredMediaContentType,
  options?: {
    hasAudio?: boolean;
    lockedSlots?: StructuredMediaLockedSlots;
  },
): ParsedStructuredMediaPrompt | null {
  const parsedObject = tryParseJsonObject(raw);
  if (!parsedObject) {
    return null;
  }

  const candidate = normalizeCanonicalStructuredPrompt({
    ...parsedObject,
    assetType: contentType,
  });

  const locked = normalizeCanonicalStructuredPrompt({
    ...(options?.lockedSlots ?? {}),
    assetType: contentType,
  });

  const merged = mergeCanonicalStructuredPrompts(locked, candidate, {
    candidateSource: 'enhanced',
    lockedSource: 'user',
  });

  const validated = canonicalStructuredPromptSchema.safeParse(merged.prompt);
  if (!validated.success) {
    return null;
  }

  const compiled = renderModelWirePrompt(validated.data, {
    hasAudio: contentType === 'video' ? (options?.hasAudio ?? true) : false,
    supportsNegativePrompt: true,
  });
  if (!compiled.prompt) {
    return null;
  }

  return {
    ...(compiled.negativePrompt
      ? { negativePrompt: compiled.negativePrompt }
      : {}),
    prompt: compiled.prompt,
    slotProvenance: merged.provenance,
    structuredPrompt: validated.data,
  };
}
