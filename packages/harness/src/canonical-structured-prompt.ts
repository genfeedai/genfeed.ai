import type {
  CanonicalStructuredPrompt,
  ImageStructuredPrompt,
  MusicStructuredPrompt,
  StructuredPromptAssetType,
  StructuredPromptSlotProvenance,
  StructuredPromptSlotSource,
  VideoStructuredPrompt,
  VoiceStructuredPrompt,
} from '@genfeedai/contracts/api-types/contracts/structured-asset-prompt.contract';
import {
  MAX_STRUCTURED_LIST_ITEMS,
  MAX_STRUCTURED_SLOT_CHARS,
  MAX_VOICE_SCRIPT_CHARS,
} from '@genfeedai/contracts/api-types/contracts/structured-asset-prompt.contract';
import { stripHtmlTags } from '@genfeedai/contracts/constants';
import {
  normalizeStructuredPrompt,
  type StructuredPrompt,
} from './structured-prompt';

const WHITESPACE_RUNS_PATTERN = /\s+/g;
const SLUG_TOKEN_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)+$/i;
const THREE_D_WORD_PATTERN = /\b3d\b/gi;
const CLOSED_SENTENCE_PATTERN = /[.!?"]$/;
const STRAY_SYNTAX_PATTERN = /[<>{}`]/g;
const MARKDOWN_STRONG_PATTERN = /(\*\*|__)(.*?)\1/g;
const LEADING_UPPER_LABEL_PATTERN = /^(?:[A-Z][A-Z0-9/& -]{1,24})\s*:\s*/;
const SPEED_MULTIPLIER_PATTERN = /\b([01]\.\d+|2(?:\.0+)?)\s*x\b/i;
const MOOD_DESCRIPTOR_PATTERN = /\b(mood|atmosphere|tone|vibe)\b/i;
const THEME_DESCRIPTOR_PATTERN = /\b(palette|colou?rs?|theme|motif)\b/i;

const NAMED_VOICE_PACING_SPEED: Readonly<Record<string, number>> = {
  brisk: 1.1,
  calm: 0.9,
  energetic: 1.1,
  fast: 1.2,
  measured: 0.95,
  normal: 1.0,
  relaxed: 0.9,
  slow: 0.85,
  steady: 1.0,
};

/**
 * Studio element keys arrive as slugs (`3d-animated`, `golden-hour`).
 * Convert pure slug tokens to plain words while leaving natural prose
 * (including hyphenated compounds inside sentences) untouched.
 */
export function humanizePromptToken(value: string): string {
  const trimmed = value.trim();
  const text = SLUG_TOKEN_PATTERN.test(trimmed)
    ? trimmed.replaceAll('-', ' ')
    : trimmed;
  return text.replace(THREE_D_WORD_PATTERN, '3D');
}

function cleanSlotText(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined;
  const collapsed = value.replace(WHITESPACE_RUNS_PATTERN, ' ').trim();
  if (!collapsed) return undefined;
  return humanizePromptToken(collapsed).slice(0, MAX_STRUCTURED_SLOT_CHARS);
}

function cleanSlotList(value: unknown): string[] | undefined {
  if (!Array.isArray(value)) return undefined;
  const items = [
    ...new Set(
      value
        .map(cleanSlotText)
        .filter((item): item is string => item !== undefined),
    ),
  ].slice(0, MAX_STRUCTURED_LIST_ITEMS);
  return items.length > 0 ? items : undefined;
}

function cleanVoiceScript(value: unknown, isVerbatim: boolean): string {
  if (typeof value !== 'string') return '';
  if (isVerbatim) {
    return value.slice(0, MAX_VOICE_SCRIPT_CHARS);
  }
  return value.trim().slice(0, MAX_VOICE_SCRIPT_CHARS);
}

function sanitizeWireFragment(value: string): string {
  return stripHtmlTags(value, ' ')
    .replace(MARKDOWN_STRONG_PATTERN, '$2')
    .replace(STRAY_SYNTAX_PATTERN, ' ')
    .replace(LEADING_UPPER_LABEL_PATTERN, '')
    .replace(WHITESPACE_RUNS_PATTERN, ' ')
    .trim();
}

function capitalize(text: string): string {
  return text ? `${text.charAt(0).toUpperCase()}${text.slice(1)}` : '';
}

function closeSentence(text: string): string {
  const trimmed = text.trim();
  if (!trimmed) return '';
  return CLOSED_SENTENCE_PATTERN.test(trimmed) ? trimmed : `${trimmed}.`;
}

function toSentence(text: string): string {
  const cleaned = sanitizeWireFragment(text);
  return cleaned ? closeSentence(capitalize(cleaned)) : '';
}

function mentions(haystack: string, needle: string): boolean {
  const cleanNeedle = sanitizeWireFragment(needle).toLowerCase();
  return cleanNeedle.length > 0 && haystack.toLowerCase().includes(cleanNeedle);
}

/**
 * Normalize a loose or partially-filled canonical prompt into its strict,
 * bounded, slug-humanized form. Voice scripts stay untouched when `isVerbatim`
 * is true (the default).
 */
export function normalizeCanonicalStructuredPrompt(
  input:
    | (Partial<Record<string, unknown>> & {
        assetType: StructuredPromptAssetType;
      })
    | CanonicalStructuredPrompt,
): CanonicalStructuredPrompt {
  const raw = input as Record<string, unknown>;
  switch (input.assetType) {
    case 'image': {
      const normalized: ImageStructuredPrompt = { assetType: 'image' };
      const textFields = [
        'intent',
        'subject',
        'action',
        'scene',
        'camera',
        'lens',
        'lighting',
        'style',
        'mood',
        'theme',
        'visibleText',
        'layout',
        'scale',
        'constraints',
        'continuity',
      ] as const;
      for (const field of textFields) {
        const value = cleanSlotText(raw[field]);
        if (value) normalized[field] = value;
      }
      const avoid = cleanSlotList(raw.avoid);
      if (avoid) normalized.avoid = avoid;
      return normalized;
    }
    case 'video': {
      const normalized: VideoStructuredPrompt = { assetType: 'video' };
      const textFields = [
        'intent',
        'subject',
        'action',
        'scene',
        'camera',
        'cameraMovement',
        'lens',
        'lighting',
        'style',
        'mood',
        'theme',
        'pacing',
        'speech',
        'layout',
        'scale',
        'constraints',
        'continuity',
      ] as const;
      for (const field of textFields) {
        const value = cleanSlotText(raw[field]);
        if (value) normalized[field] = value;
      }
      const sounds = cleanSlotList(raw.sounds);
      if (sounds) normalized.sounds = sounds;
      const avoid = cleanSlotList(raw.avoid);
      if (avoid) normalized.avoid = avoid;
      return normalized;
    }
    case 'music': {
      const normalized: MusicStructuredPrompt = { assetType: 'music' };
      const textFields = [
        'intent',
        'genre',
        'mood',
        'tempo',
        'structure',
        'vocals',
      ] as const;
      for (const field of textFields) {
        const value = cleanSlotText(raw[field]);
        if (value) normalized[field] = value;
      }
      const instruments = cleanSlotList(raw.instruments);
      if (instruments) normalized.instruments = instruments;
      const avoid = cleanSlotList(raw.avoid);
      if (avoid) normalized.avoid = avoid;
      return normalized;
    }
    case 'voice': {
      const isVerbatim = raw.isVerbatim !== false;
      const normalized: VoiceStructuredPrompt = {
        assetType: 'voice',
        isVerbatim,
        script: cleanVoiceScript(raw.script, isVerbatim),
      };
      const textFields = ['intent', 'delivery', 'pacing'] as const;
      for (const field of textFields) {
        const value = cleanSlotText(raw[field]);
        if (value) normalized[field] = value;
      }
      const emphasis = cleanSlotList(raw.emphasis);
      if (emphasis) normalized.emphasis = emphasis;
      return normalized;
    }
  }
}

export interface MergedCanonicalPrompt {
  prompt: CanonicalStructuredPrompt;
  provenance: StructuredPromptSlotProvenance;
}

function isFilledSlotValue(value: unknown): boolean {
  if (typeof value === 'string') return value.trim().length > 0;
  if (Array.isArray(value)) return value.length > 0;
  return false;
}

/**
 * Merge a locked layer (typically explicit user picks) over a candidate layer
 * (typically LLM-enhanced or brand-derived slots).
 *
 * Precedence is enforced in code: any non-empty slot in `locked` always wins
 * over `candidate`. For Voice prompts with `isVerbatim !== false`, `script` is
 * unconditionally locked to `locked.script`.
 */
export function mergeCanonicalStructuredPrompts(
  locked:
    | (Partial<Record<string, unknown>> & {
        assetType: StructuredPromptAssetType;
      })
    | CanonicalStructuredPrompt,
  candidate:
    | (Partial<Record<string, unknown>> & {
        assetType: StructuredPromptAssetType;
      })
    | CanonicalStructuredPrompt,
  options?: {
    candidateSource?: StructuredPromptSlotSource;
    lockedSource?: StructuredPromptSlotSource;
  },
): MergedCanonicalPrompt {
  if (locked.assetType !== candidate.assetType) {
    throw new Error(
      `Cannot merge structured prompts of different asset types: ${locked.assetType} vs ${candidate.assetType}`,
    );
  }
  const lockedSource = options?.lockedSource ?? 'user';
  const candidateSource = options?.candidateSource ?? 'enhanced';

  const normalizedLocked = normalizeCanonicalStructuredPrompt(locked);
  const normalizedCandidate = normalizeCanonicalStructuredPrompt(candidate);

  const merged: Record<string, unknown> = {
    assetType: normalizedLocked.assetType,
  };
  const provenance: StructuredPromptSlotProvenance = {};

  const lockedRecord = normalizedLocked as Record<string, unknown>;
  const candidateRecord = normalizedCandidate as Record<string, unknown>;

  const keys = new Set([
    ...Object.keys(candidateRecord),
    ...Object.keys(lockedRecord),
  ]);
  keys.delete('assetType');

  for (const key of keys) {
    if (key === 'isVerbatim') {
      merged.isVerbatim = lockedRecord.isVerbatim !== false;
      continue;
    }
    if (
      normalizedLocked.assetType === 'voice' &&
      key === 'script' &&
      normalizedLocked.isVerbatim !== false
    ) {
      merged.script = normalizedLocked.script;
      if (isFilledSlotValue(normalizedLocked.script)) {
        provenance.script = lockedSource;
      }
      continue;
    }
    if (isFilledSlotValue(lockedRecord[key])) {
      merged[key] = lockedRecord[key];
      provenance[key] = lockedSource;
    } else if (isFilledSlotValue(candidateRecord[key])) {
      merged[key] = candidateRecord[key];
      provenance[key] = candidateSource;
    }
  }

  return {
    prompt: normalizeCanonicalStructuredPrompt(
      merged as CanonicalStructuredPrompt,
    ),
    provenance,
  };
}

/**
 * Project an image or video canonical prompt onto the 12 legacy visual columns
 * stored on `Prompt` and read by `LearningPromptSlotOutcomeService` (#8168).
 */
export function toLegacyStructuredPromptSlots(
  canonical: CanonicalStructuredPrompt,
): StructuredPrompt {
  const normalized = normalizeCanonicalStructuredPrompt(canonical);
  if (normalized.assetType === 'image') {
    return normalizeStructuredPrompt({
      action: normalized.action,
      avoid: normalized.avoid,
      camera: normalized.camera,
      lens: normalized.lens,
      lighting: normalized.lighting,
      mood: normalized.mood,
      scene: normalized.scene,
      style: normalized.style,
      subject: normalized.subject,
    });
  }
  if (normalized.assetType === 'video') {
    return normalizeStructuredPrompt({
      action: normalized.action,
      avoid: normalized.avoid,
      camera: normalized.camera,
      cameraMovement: normalized.cameraMovement,
      lens: normalized.lens,
      lighting: normalized.lighting,
      mood: normalized.mood,
      scene: normalized.scene,
      sounds: normalized.sounds,
      speech: normalized.speech,
      style: normalized.style,
      subject: normalized.subject,
    });
  }
  return {};
}

export interface HumanPromptSection {
  key: string;
  heading: string;
  value: string;
  source?: StructuredPromptSlotSource;
}

export interface HumanStructuredPromptView {
  assetType: StructuredPromptAssetType;
  sections: HumanPromptSection[];
  text: string;
}

function pickSource(
  provenance: StructuredPromptSlotProvenance | undefined,
  keys: readonly string[],
): StructuredPromptSlotSource | undefined {
  if (!provenance) return undefined;
  for (const key of keys) {
    if (provenance[key] === 'user') return 'user';
  }
  for (const key of keys) {
    if (provenance[key] === 'brand') return 'brand';
  }
  for (const key of keys) {
    if (provenance[key]) return provenance[key];
  }
  return undefined;
}

function joinPair(a?: string, b?: string): string | undefined {
  const parts = [a, b].filter((part): part is string => Boolean(part));
  return parts.length > 0 ? parts.join(', ') : undefined;
}

/**
 * Render a canonical structured prompt into scannable ALL-CAPS category blocks
 * for humans (UI receipts, editors, copy-paste, and run-to-run diffs).
 *
 * NEVER send this output to an image, video or music model — use
 * `renderModelWirePrompt` for model dispatch.
 */
export function renderHumanStructuredPrompt(
  input: CanonicalStructuredPrompt,
  provenance?: StructuredPromptSlotProvenance,
): HumanStructuredPromptView {
  const canonical = normalizeCanonicalStructuredPrompt(input);
  const sections: HumanPromptSection[] = [];

  const push = (
    key: string,
    heading: string,
    value: string | undefined,
    sourceKeys: readonly string[] = [key],
  ) => {
    if (!value) return;
    const source = pickSource(provenance, sourceKeys);
    sections.push({
      heading,
      key,
      ...(source ? { source } : {}),
      value,
    });
  };

  switch (canonical.assetType) {
    case 'image':
      push('intent', 'INTENT', canonical.intent);
      push('subject', 'SUBJECT', canonical.subject);
      push('action', 'ACTION', canonical.action);
      push('scene', 'SCENE', canonical.scene);
      push('layout', 'LAYOUT', canonical.layout);
      push('scale', 'SCALE', canonical.scale);
      push('constraints', 'CONSTRAINTS', canonical.constraints);
      push('continuity', 'CONTINUITY', canonical.continuity);
      push('camera', 'CAMERA', joinPair(canonical.camera, canonical.lens), [
        'camera',
        'lens',
      ]);
      push('lighting', 'LIGHTING', canonical.lighting);
      push(
        'styleMood',
        'STYLE & MOOD',
        joinPair(canonical.style, canonical.mood),
        ['style', 'mood'],
      );
      push('theme', 'THEME', canonical.theme);
      push('visibleText', 'VISIBLE TEXT', canonical.visibleText);
      push('avoid', 'AVOID', canonical.avoid?.join(', '));
      break;
    case 'video':
      push('intent', 'INTENT', canonical.intent);
      push('subject', 'SUBJECT', canonical.subject);
      push('action', 'ACTION', canonical.action);
      push('scene', 'SCENE', canonical.scene);
      push('layout', 'LAYOUT', canonical.layout);
      push('scale', 'SCALE', canonical.scale);
      push('constraints', 'CONSTRAINTS', canonical.constraints);
      push('continuity', 'CONTINUITY', canonical.continuity);
      push('camera', 'CAMERA', joinPair(canonical.camera, canonical.lens), [
        'camera',
        'lens',
      ]);
      push('cameraMovement', 'CAMERA MOVEMENT', canonical.cameraMovement);
      push('pacing', 'PACING', canonical.pacing);
      push('lighting', 'LIGHTING', canonical.lighting);
      push(
        'styleMood',
        'STYLE & MOOD',
        joinPair(canonical.style, canonical.mood),
        ['style', 'mood'],
      );
      push('theme', 'THEME', canonical.theme);
      push('sounds', 'AUDIO', canonical.sounds?.join(', '));
      push('speech', 'SPEECH', canonical.speech);
      push('avoid', 'AVOID', canonical.avoid?.join(', '));
      break;
    case 'music':
      push('intent', 'INTENT', canonical.intent);
      push('genre', 'GENRE', canonical.genre);
      push('mood', 'MOOD', canonical.mood);
      push('tempo', 'TEMPO', canonical.tempo);
      push('instruments', 'INSTRUMENTS', canonical.instruments?.join(', '));
      push('structure', 'STRUCTURE', canonical.structure);
      push('vocals', 'VOCALS', canonical.vocals);
      push('avoid', 'AVOID', canonical.avoid?.join(', '));
      break;
    case 'voice':
      push('intent', 'INTENT', canonical.intent);
      push('mode', 'MODE', canonical.isVerbatim ? 'Verbatim' : 'Enhanced');
      push('script', 'SCRIPT', canonical.script);
      push('delivery', 'DELIVERY', canonical.delivery);
      push('pacing', 'PACING', canonical.pacing);
      push('emphasis', 'EMPHASIS', canonical.emphasis?.join(', '));
      break;
  }

  const text = sections
    .map((section) => `${section.heading}\n${section.value}`)
    .join('\n\n');

  return {
    assetType: canonical.assetType,
    sections,
    text,
  };
}

export interface HumanPromptSectionDiff {
  key: string;
  heading: string;
  before?: string;
  after?: string;
  status: 'added' | 'changed' | 'removed' | 'unchanged';
}

/**
 * Compare two canonical prompts section-by-section so UI and evals can inspect
 * exactly which category changed between two outputs.
 */
export function diffHumanStructuredPrompts(
  before: CanonicalStructuredPrompt,
  after: CanonicalStructuredPrompt,
): HumanPromptSectionDiff[] {
  const left = renderHumanStructuredPrompt(before).sections;
  const right = renderHumanStructuredPrompt(after).sections;
  const leftMap = new Map(left.map((section) => [section.key, section]));
  const rightMap = new Map(right.map((section) => [section.key, section]));
  const orderedKeys = [...new Set([...leftMap.keys(), ...rightMap.keys()])];

  return orderedKeys.map((key) => {
    const prev = leftMap.get(key);
    const next = rightMap.get(key);
    const heading = next?.heading ?? prev?.heading ?? key.toUpperCase();
    if (!prev && next) {
      return { after: next.value, heading, key, status: 'added' };
    }
    if (prev && !next) {
      return { before: prev.value, heading, key, status: 'removed' };
    }
    if (prev && next && prev.value !== next.value) {
      return {
        after: next.value,
        before: prev.value,
        heading,
        key,
        status: 'changed',
      };
    }
    return {
      after: next?.value,
      before: prev?.value,
      heading,
      key,
      status: 'unchanged',
    };
  });
}

export interface ModelWirePromptOptions {
  /** Optional free-text lead written by the user; kept first without repeating covered slots. */
  lead?: string;
  /** Video only: whether the model generates audio. Sounds and speech drop when false. */
  hasAudio?: boolean;
  /** Whether the target model exposes a native negative_prompt field. Defaults to true. */
  supportsNegativePrompt?: boolean;
  /** Voice only: whether the target TTS model supports expression tags/emphasis cues. */
  supportsExpressionTags?: boolean;
}

export interface OmittedWireSlot {
  slot: string;
  reason: string;
}

export interface CompiledVoiceSettings {
  delivery?: string;
  pacing?: string;
  speed?: number;
}

export interface CompiledModelWirePrompt {
  assetType: StructuredPromptAssetType;
  prompt: string;
  negativePrompt?: string;
  voiceSettings?: CompiledVoiceSettings;
  usedSlots: string[];
  omittedSlots: OmittedWireSlot[];
}

function parseVoiceSpeed(pacing: string | undefined): number | undefined {
  if (!pacing) return undefined;
  const multiplierMatch = SPEED_MULTIPLIER_PATTERN.exec(pacing);
  if (multiplierMatch?.[1]) {
    const parsed = Number.parseFloat(multiplierMatch[1]);
    if (Number.isFinite(parsed)) {
      return Math.min(2.0, Math.max(0.5, parsed));
    }
  }
  const lower = pacing.toLowerCase();
  for (const [token, speed] of Object.entries(NAMED_VOICE_PACING_SPEED)) {
    if (lower.includes(token)) return speed;
  }
  return undefined;
}

function formatMoodPhrase(mood: string): string {
  const cleaned = sanitizeWireFragment(mood);
  if (!cleaned) return '';
  return MOOD_DESCRIPTOR_PATTERN.test(cleaned) ? cleaned : `${cleaned} mood`;
}

function formatThemePhrase(theme: string): string {
  const cleaned = sanitizeWireFragment(theme);
  if (!cleaned) return '';
  return THEME_DESCRIPTOR_PATTERN.test(cleaned)
    ? cleaned
    : `Color palette of ${cleaned}`;
}

function compileVisualPrompt(
  canonical: ImageStructuredPrompt | VideoStructuredPrompt,
  options: ModelWirePromptOptions,
): CompiledModelWirePrompt {
  const lead = options.lead ? sanitizeWireFragment(options.lead) : '';
  const hasAudio = canonical.assetType === 'video' && options.hasAudio === true;
  const supportsNegativePrompt = options.supportsNegativePrompt !== false;

  const sentences: string[] = [];
  const usedSlots: string[] = [];
  const omittedSlots: OmittedWireSlot[] = [];

  const fresh = (value: string | undefined): string | undefined => {
    if (!value) return undefined;
    const cleaned = sanitizeWireFragment(value);
    if (!cleaned) return undefined;
    return lead && mentions(lead, cleaned) ? undefined : cleaned;
  };

  if (canonical.intent) {
    omittedSlots.push({ reason: 'non_visual_metadata', slot: 'intent' });
  }

  const subject = fresh(canonical.subject);
  const action = fresh(canonical.action);
  if (subject || action) {
    if (subject) usedSlots.push('subject');
    if (action) usedSlots.push('action');
    const joined =
      subject && action
        ? CLOSED_SENTENCE_PATTERN.test(subject)
          ? `${subject} ${capitalize(action)}`
          : `${subject} ${action}`
        : (subject ?? action ?? '');
    const line = toSentence(joined);
    if (line) sentences.push(line);
  }

  const scene = fresh(canonical.scene);
  if (scene) {
    usedSlots.push('scene');
    sentences.push(toSentence(scene));
  }

  // Scene facts state who is where, how big things are and what must hold.
  // On a video model the layout leads the prompt, followed by the camera lines.
  const layout = fresh(canonical.layout);
  const layoutLeads = canonical.assetType === 'video' && Boolean(layout);
  const leadingSentences: string[] = [];
  if (layout) {
    usedSlots.push('layout');
    (layoutLeads ? leadingSentences : sentences).push(toSentence(layout));
  }
  for (const slot of ['scale', 'constraints', 'continuity'] as const) {
    const fact = fresh(canonical[slot]);
    if (fact) {
      usedSlots.push(slot);
      sentences.push(toSentence(fact));
    }
  }

  const cameraLines = layoutLeads ? leadingSentences : sentences;
  const camera = fresh(canonical.camera);
  const lens = fresh(canonical.lens);
  if (camera || lens) {
    if (camera) usedSlots.push('camera');
    if (lens) usedSlots.push('lens');
    cameraLines.push(toSentence([camera, lens].filter(Boolean).join(', ')));
  }

  if (canonical.assetType === 'video') {
    const movement = fresh(canonical.cameraMovement);
    if (movement) {
      usedSlots.push('cameraMovement');
      cameraLines.push(toSentence(movement));
    }
    const pacing = fresh(canonical.pacing);
    if (pacing) {
      usedSlots.push('pacing');
      sentences.push(toSentence(pacing));
    }
  }

  const lighting = fresh(canonical.lighting);
  if (lighting) {
    usedSlots.push('lighting');
    sentences.push(toSentence(lighting));
  }

  const style = fresh(canonical.style);
  const mood = fresh(canonical.mood);
  if (style || mood) {
    if (style) usedSlots.push('style');
    if (mood) usedSlots.push('mood');
    const parts = [style, mood ? formatMoodPhrase(mood) : undefined].filter(
      Boolean,
    );
    sentences.push(toSentence(parts.join(', ')));
  }

  const theme = fresh(canonical.theme);
  if (theme) {
    usedSlots.push('theme');
    sentences.push(toSentence(formatThemePhrase(theme)));
  }

  if (canonical.assetType === 'image') {
    const visibleText = fresh(canonical.visibleText);
    if (visibleText) {
      usedSlots.push('visibleText');
      sentences.push(
        `Featuring the exact text "${visibleText.replaceAll('"', "'")}".`,
      );
    }
  }

  if (canonical.assetType === 'video') {
    const rawSounds = (canonical.sounds ?? [])
      .map(sanitizeWireFragment)
      .filter(Boolean);
    if (rawSounds.length > 0) {
      if (hasAudio) {
        const sounds = rawSounds.filter((sound) => !mentions(lead, sound));
        if (sounds.length > 0) {
          usedSlots.push('sounds');
          sentences.push(toSentence(`Ambient audio of ${sounds.join(', ')}`));
        }
      } else {
        omittedSlots.push({ reason: 'model_has_no_audio', slot: 'sounds' });
      }
    }
    const rawSpeech = canonical.speech
      ? sanitizeWireFragment(canonical.speech)
      : undefined;
    if (rawSpeech) {
      if (hasAudio) {
        if (!mentions(lead, rawSpeech)) {
          usedSlots.push('speech');
          sentences.push(
            `The subject speaks the line "${rawSpeech.replaceAll('"', "'")}".`,
          );
        }
      } else {
        omittedSlots.push({ reason: 'model_has_no_audio', slot: 'speech' });
      }
    }
  }

  const avoid = (canonical.avoid ?? [])
    .map(sanitizeWireFragment)
    .filter(Boolean);
  let negativePrompt: string | undefined;
  if (avoid.length > 0) {
    if (supportsNegativePrompt) {
      negativePrompt = avoid.join(', ');
    } else {
      omittedSlots.push({
        reason: 'model_has_no_negative_prompt',
        slot: 'avoid',
      });
    }
  }

  const ordered = [...leadingSentences, ...sentences];
  const prompt = [
    ordered.length > 0 && lead ? closeSentence(lead) : lead,
    ...ordered,
  ]
    .filter(Boolean)
    .join(' ');

  return {
    assetType: canonical.assetType,
    ...(negativePrompt ? { negativePrompt } : {}),
    omittedSlots,
    prompt,
    usedSlots,
  };
}

function compileMusicPrompt(
  canonical: MusicStructuredPrompt,
  options: ModelWirePromptOptions,
): CompiledModelWirePrompt {
  const lead = options.lead ? sanitizeWireFragment(options.lead) : '';
  const supportsNegativePrompt = options.supportsNegativePrompt !== false;
  const sentences: string[] = [];
  const usedSlots: string[] = [];
  const omittedSlots: OmittedWireSlot[] = [];

  const fresh = (value: string | undefined): string | undefined => {
    if (!value) return undefined;
    const cleaned = sanitizeWireFragment(value);
    if (!cleaned) return undefined;
    return lead && mentions(lead, cleaned) ? undefined : cleaned;
  };

  if (canonical.intent) {
    omittedSlots.push({ reason: 'non_audio_metadata', slot: 'intent' });
  }

  const genre = fresh(canonical.genre);
  const mood = fresh(canonical.mood);
  const tempo = fresh(canonical.tempo);
  if (genre || mood || tempo) {
    if (genre) usedSlots.push('genre');
    if (mood) usedSlots.push('mood');
    if (tempo) usedSlots.push('tempo');
    const opener = [
      genre,
      mood ? formatMoodPhrase(mood) : undefined,
      tempo,
    ].filter(Boolean);
    sentences.push(toSentence(opener.join(', ')));
  }

  const instruments = (canonical.instruments ?? [])
    .map(sanitizeWireFragment)
    .filter((item) => item.length > 0 && !mentions(lead, item));
  if (instruments.length > 0) {
    usedSlots.push('instruments');
    sentences.push(toSentence(`Featuring ${instruments.join(', ')}`));
  }

  const structure = fresh(canonical.structure);
  if (structure) {
    usedSlots.push('structure');
    sentences.push(toSentence(structure));
  }

  const vocals = fresh(canonical.vocals);
  if (vocals) {
    usedSlots.push('vocals');
    sentences.push(toSentence(vocals));
  }

  const avoid = (canonical.avoid ?? [])
    .map(sanitizeWireFragment)
    .filter(Boolean);
  let negativePrompt: string | undefined;
  if (avoid.length > 0) {
    if (supportsNegativePrompt) {
      negativePrompt = avoid.join(', ');
    } else {
      omittedSlots.push({
        reason: 'model_has_no_negative_prompt',
        slot: 'avoid',
      });
    }
  }

  const prompt = [
    sentences.length > 0 && lead ? closeSentence(lead) : lead,
    ...sentences,
  ]
    .filter(Boolean)
    .join(' ');

  return {
    assetType: 'music',
    ...(negativePrompt ? { negativePrompt } : {}),
    omittedSlots,
    prompt,
    usedSlots,
  };
}

function compileVoicePrompt(
  canonical: VoiceStructuredPrompt,
  options: ModelWirePromptOptions,
): CompiledModelWirePrompt {
  const usedSlots: string[] = [];
  const omittedSlots: OmittedWireSlot[] = [];

  if (canonical.intent) {
    omittedSlots.push({ reason: 'non_speech_metadata', slot: 'intent' });
  }
  if (canonical.script) {
    usedSlots.push('script');
  }

  const speed = parseVoiceSpeed(canonical.pacing);
  const voiceSettings: CompiledVoiceSettings = {};
  if (canonical.delivery) {
    voiceSettings.delivery = canonical.delivery;
    usedSlots.push('delivery');
  }
  if (canonical.pacing) {
    voiceSettings.pacing = canonical.pacing;
    usedSlots.push('pacing');
  }
  if (speed !== undefined) {
    voiceSettings.speed = speed;
  }

  if (canonical.emphasis?.length) {
    if (options.supportsExpressionTags) {
      usedSlots.push('emphasis');
    } else {
      omittedSlots.push({
        reason: 'provider_does_not_support_expression_tags',
        slot: 'emphasis',
      });
    }
  }

  return {
    assetType: 'voice',
    omittedSlots,
    prompt: canonical.script,
    usedSlots,
    ...(Object.keys(voiceSettings).length > 0 ? { voiceSettings } : {}),
  };
}

/**
 * Compile a canonical structured prompt into a model-safe wire prompt.
 *
 * Guarantees:
 * - Zero XML tags, JSON braces, markdown or ALL-CAPS category headers in
 *   image/video/music wire text.
 * - `intent` is never sent to any media provider.
 * - Audio slots drop when `hasAudio` is false; `avoid` routes strictly to
 *   `negativePrompt` when supported and never into positive prose.
 * - Voice `script` stays byte-for-byte verbatim when `isVerbatim !== false`.
 */
export function renderModelWirePrompt(
  input: CanonicalStructuredPrompt,
  options: ModelWirePromptOptions = {},
): CompiledModelWirePrompt {
  const canonical = normalizeCanonicalStructuredPrompt(input);
  switch (canonical.assetType) {
    case 'image':
    case 'video':
      return compileVisualPrompt(canonical, options);
    case 'music':
      return compileMusicPrompt(canonical, options);
    case 'voice':
      return compileVoicePrompt(canonical, options);
  }
}
