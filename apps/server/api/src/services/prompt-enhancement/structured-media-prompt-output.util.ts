import {
  type CanonicalStructuredPrompt,
  canonicalStructuredPromptSchema,
  getStructuredPromptJsonSchema,
  type ImageStructuredPrompt,
  type MusicStructuredPrompt,
  type ReportedVocabularyTerm,
  type StructuredPromptAssetType,
  type StructuredPromptJsonSchemaSpec,
  type StructuredPromptSlotProvenance,
  type VideoStructuredPrompt,
  type VoiceStructuredPrompt,
} from '@genfeedai/contracts/api-types/contracts/structured-asset-prompt.contract';
import {
  type CompiledVoiceSettings,
  mergeCanonicalStructuredPrompts,
  normalizeCanonicalStructuredPrompt,
  renderModelWirePrompt,
} from '@genfeedai/harness';

const JSON_FENCE_PATTERN = /^```(?:json)?\s*([\s\S]*?)\s*```$/i;

export type StructuredMediaContentType = StructuredPromptAssetType;

export type StructuredMediaLockedSlots =
  | Partial<Omit<ImageStructuredPrompt, 'assetType'>>
  | Partial<Omit<VideoStructuredPrompt, 'assetType'>>
  | Partial<Omit<MusicStructuredPrompt, 'assetType'>>
  | Partial<Omit<VoiceStructuredPrompt, 'assetType'>>;

export const STRUCTURED_IMAGE_PROMPT_CONTRACT = `Structured output contract (overrides any output format described above):
Return ONLY a valid JSON object matching the structured_image_prompt schema. No markdown, commentary or prose outside the JSON.
Fill the visual categories accurately from the user's request and any brand brief:
- intent: concise 1-sentence goal for humans and evaluations (never depicted literally).
- subject: concrete core identity, age, expression, clothing or primary object.
- action: pose, gesture or interaction (null if static object).
- scene: concrete setting, environment and background details.
- layout: who or what stands where (sides, positions, relative placement), ONLY from facts the user or a reference states, otherwise null.
- scale: real sizes of the named subjects and props relative to each other, ONLY from sizes the user or a reference states, otherwise null. Never invent a measurement.
- constraints: invariants the user stated (object counts, contact rules, what may not pass through what), otherwise null.
- continuity: what must match the start frame or the previous clip, ONLY when one is attached, otherwise null.
- camera: shot size, camera angle, framing and composition.
- lens: focal length, depth of field or camera/device look when helpful (null if unneeded).
- lighting: light source, quality and shadow character.
- style: visual medium or aesthetic.
- mood: emotional atmosphere.
- theme: plain color words from the brand palette when applicable (never hex codes).
- visibleText: exact text to render ONLY when the user explicitly asked for text in the image, otherwise null.
- avoid: array of concrete visual defects/artifacts to exclude, or null when nothing needs excluding.
- vocabulary: array of {term, heard} for professional terms you wrote in the fields above in place of the user's plain words. term is a name from the production vocabulary; heard is the user's exact words, copied from their request. null when you translated nothing.
Respect every locked user pick verbatim and never contradict it. Never mention model names, aspect ratios, resolution, steps, CFG or sampler settings.`;

export const STRUCTURED_VIDEO_PROMPT_CONTRACT = `Structured output contract (overrides any output format described above):
Return ONLY a valid JSON object matching the structured_video_prompt schema. No markdown, commentary or prose outside the JSON.
Describe one continuous clip whose combined visual fields read naturally in 80 to 140 words:
- intent: concise 1-sentence goal for humans and evaluations (never depicted literally).
- subject: concrete who or what is on screen.
- action: one continuous beat from the first second to the last that fits the clip length.
- scene: concrete setting and environment.
- layout: who or what stands where (sides, positions, relative placement), ONLY from facts the user or a reference states, otherwise null.
- scale: real sizes of the named subjects and props relative to each other, ONLY from sizes the user or a reference states, otherwise null. Never invent a measurement.
- constraints: invariants the user stated (object counts, contact rules, what may not pass through what), otherwise null.
- continuity: what must match the start frame or the previous clip, ONLY when one is attached, otherwise null.
- camera: one shot size and framing.
- cameraMovement: exactly ONE camera movement (never add a second move).
- lens: optional focal/device look only when useful (never invent aperture or f-stop numbers; film grain only when the user asks for a film look).
- lighting: one clear lighting setup.
- style: one visual aesthetic.
- mood: emotional atmosphere.
- theme: plain color words from the brand palette when applicable (never hex codes).
- pacing: tempo/rhythm suited to the clip length.
- sounds: array of concrete ambient audio/SFX cues, or null when silent.
- speech: spoken line ONLY when the user requested dialogue, otherwise null.
- avoid: array of concrete artifacts/defects to exclude, or null when nothing needs excluding.
- vocabulary: array of {term, heard} for professional terms you wrote in the fields above in place of the user's plain words. term is a name from the production vocabulary; heard is the user's exact words, copied from their request. null when you translated nothing.
Stay strictly on what the user asked for. Respect every locked user pick verbatim and never contradict it. Never mention model names, aspect ratios, resolution or generation settings.`;

const STRUCTURED_MUSIC_PROMPT_CONTRACT = `Structured output contract (overrides any output format described above):
Return ONLY a valid JSON object matching the structured_music_prompt schema. No markdown, commentary or prose outside the JSON.
Fill the musical categories cleanly from the user's request and any advisory sound guidance:
- intent: concise 1-sentence goal for humans and evaluations (never sung or spoken).
- genre: primary genre and sub-genre in concrete musical terms.
- mood: emotional tone and energy level.
- tempo: BPM and rhythmic feel (e.g., "118 BPM, steady driving pulse").
- instruments: array of specific instruments and sonic textures.
- structure: arrangement arc suited to the track duration (intro, build, hook/chorus, outro).
- vocals: "Instrumental only" when no vocals are requested, or concrete vocal style/character.
- avoid: array of sonic clichés or artifacts to avoid, or null.
The user's genre, mood, lyrics and instrumental choices always take precedence. Respect every locked user pick verbatim and never invent brand names in lyrics.`;

const STRUCTURED_VOICE_PROMPT_CONTRACT = `Structured output contract (overrides any output format described above):
Return ONLY a valid JSON object matching the structured_voice_prompt schema. No markdown, commentary or prose outside the JSON.
Fill the voiceover/TTS categories cleanly from the user's request:
- intent: concise 1-sentence goal for humans and evaluations (never spoken aloud).
- script: the spoken words. When isVerbatim is true, return the user's script verbatim without changing a single word or punctuation mark. Only polish phrasing and natural spoken cadence when isVerbatim is explicitly false.
- isVerbatim: boolean matching the caller's verbatim setting (true by default).
- delivery: concrete vocal tone and emotion (e.g., "warm, conversational, confident").
- pacing: speaking pace (e.g., "measured 0.95x", "natural 1.0x", "energetic 1.1x").
- emphasis: array of key words or short phrases to stress, or null.
Respect every locked user pick verbatim and never add meta-commentary or stage directions inside the script.`;

const STRUCTURED_PROMPT_CONTRACTS: Readonly<
  Record<StructuredMediaContentType, string>
> = {
  image: STRUCTURED_IMAGE_PROMPT_CONTRACT,
  music: STRUCTURED_MUSIC_PROMPT_CONTRACT,
  video: STRUCTURED_VIDEO_PROMPT_CONTRACT,
  voice: STRUCTURED_VOICE_PROMPT_CONTRACT,
};

export function resolveStructuredMediaPromptContract(
  contentType: StructuredMediaContentType,
): string {
  return STRUCTURED_PROMPT_CONTRACTS[contentType];
}

export function resolveStructuredMediaJsonSchema(
  contentType: StructuredMediaContentType,
): StructuredPromptJsonSchemaSpec {
  return getStructuredPromptJsonSchema(contentType);
}

export interface ParsedStructuredMediaPrompt {
  prompt: string;
  negativePrompt?: string;
  voiceSettings?: CompiledVoiceSettings;
  structuredPrompt: CanonicalStructuredPrompt;
  slotProvenance: StructuredPromptSlotProvenance;
  /** Terms the enhancer says it translated. Unverified. */
  vocabulary: ReportedVocabularyTerm[];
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

function parseReportedVocabulary(value: unknown): ReportedVocabularyTerm[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((entry: unknown) => {
    if (!entry || typeof entry !== 'object') return [];
    const { heard, term } = entry as Partial<
      Record<keyof ReportedVocabularyTerm, unknown>
    >;
    return typeof heard === 'string' && typeof term === 'string'
      ? [{ heard, term }]
      : [];
  });
}

/**
 * Parse a structured JSON enhancement reply, hard-lock explicit user picks
 * server-side (including verbatim voice scripts), validate against the
 * canonical schema, and compile a clean, header-free wire prompt for the
 * target model.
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
    supportsExpressionTags?: boolean;
  },
): ParsedStructuredMediaPrompt | null {
  const parsedObject = tryParseJsonObject(raw);
  if (!parsedObject) {
    return null;
  }

  const { vocabulary, ...slots } = parsedObject;
  const candidate = normalizeCanonicalStructuredPrompt({
    ...slots,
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
    supportsExpressionTags: options?.supportsExpressionTags ?? false,
    supportsNegativePrompt: true,
  });
  if (!compiled.prompt) {
    return null;
  }

  return {
    ...(compiled.negativePrompt
      ? { negativePrompt: compiled.negativePrompt }
      : {}),
    ...(compiled.voiceSettings
      ? { voiceSettings: compiled.voiceSettings }
      : {}),
    prompt: compiled.prompt,
    slotProvenance: merged.provenance,
    structuredPrompt: validated.data,
    vocabulary: parseReportedVocabulary(vocabulary),
  };
}
