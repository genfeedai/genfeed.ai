import type { CreateMusicDto } from '@api/collections/musics/dto/create-music.dto';
import type { MediaCreativeDirection } from '@api/services/prompt-enhancement/media-prompt-output.util';
import type { MusicStructuredPrompt } from '@genfeedai/contracts/api-types/contracts/structured-asset-prompt.contract';
import type { GenerationHarnessReceipt } from '@genfeedai/contracts/interfaces';
import {
  humanizePromptToken,
  keepWholeSentences,
  normalizeCanonicalStructuredPrompt,
  renderModelWirePrompt,
} from '@genfeedai/harness';

export type MusicLockedSlots = Partial<
  Omit<MusicStructuredPrompt, 'assetType'>
>;

function clean(value: string | undefined): string | undefined {
  const trimmed = value?.trim();
  return trimmed ? humanizePromptToken(trimmed) : undefined;
}

function labeled(label: string, value: string | undefined): string | undefined {
  const cleaned = clean(value);
  return cleaned ? `${label}: ${cleaned}` : undefined;
}

/**
 * Extract explicit user-provided music slots (slugs humanized, empty fields
 * omitted) plus binding enhancer direction lines — parity with Image and Video.
 */
export function buildMusicDirection(dto: CreateMusicDto): {
  enhancer: MediaCreativeDirection;
  lockedSlots: MusicLockedSlots;
} {
  const vocals = dto.instrumental ? 'Instrumental only' : dto.vocals;
  const genre = dto.genre?.trim() ? dto.genre : dto.style;
  const normalized = normalizeCanonicalStructuredPrompt({
    assetType: 'music',
    avoid: dto.avoid,
    genre,
    instruments: dto.instruments,
    intent: dto.intent,
    mood: dto.mood,
    structure: dto.structure,
    tempo: dto.tempo,
    vocals,
  });
  const musicNormalized: MusicStructuredPrompt =
    normalized.assetType === 'music' ? normalized : { assetType: 'music' };
  const { assetType: _assetType, ...lockedSlots } = musicNormalized;

  const lines = [
    labeled('Genre', genre),
    labeled('Mood', dto.mood),
    labeled('Tempo', dto.tempo),
    musicNormalized.instruments?.length
      ? `Instruments: ${musicNormalized.instruments.join(', ')}`
      : undefined,
    labeled('Structure', dto.structure),
    labeled('Vocals', vocals),
  ].filter((line): line is string => !!line);

  return {
    enhancer: {
      ...(dto.duration ? { durationSeconds: dto.duration } : {}),
      lines,
    },
    lockedSlots,
  };
}

const CLOSED_SENTENCE_PATTERN = /[.!?"]$/;
const LEADING_STOP_PATTERN = /^\.?\s*/;

/**
 * The typed text, exactly as typed, followed by the slots it does not already
 * mention. The typed text always leads: it can hold words to sing, and no slot
 * has room for those.
 */
function composeMusicText(
  dto: CreateMusicDto,
  slots: MusicLockedSlots | undefined,
): string {
  const render = (music: MusicLockedSlots) =>
    renderModelWirePrompt(
      { ...music, assetType: 'music' },
      { lead: dto.text, supportsNegativePrompt: false },
    ).prompt;
  const notes = render(slots ?? {})
    .slice(render({}).length)
    .replace(LEADING_STOP_PATTERN, '');
  // `genre` takes the genre slot, so a style chosen as well needs its own place.
  const style = dto.genre?.trim() ? clean(dto.style) : undefined;
  const isStyleMissing =
    style &&
    !`${dto.text} ${notes}`.toLowerCase().includes(style.toLowerCase());
  return joinMusicText(
    dto.text,
    [notes, isStyleMissing ? `Style: ${style}.` : ''].filter(Boolean).join(' '),
  );
}

function joinMusicText(text: string, notes: string): string {
  if (!notes) return text;
  const typed = text.trimEnd();
  return `${typed}${CLOSED_SENTENCE_PATTERN.test(typed) ? '' : '.'} ${notes}`;
}

/** The parts of a music prompt, kept apart until the model's limit is known. */
export interface MusicPromptParts {
  /** The typed text and the person's own picks: always sent whole. */
  own: string;
  /** `own` with what enhancement added. */
  enhanced: string;
  brandSound?: string;
}

/** The person's words lead; enhancement and brand only ever add to them. */
export function buildMusicPromptParts(
  dto: CreateMusicDto,
  receipt: GenerationHarnessReceipt,
): MusicPromptParts {
  const own = composeMusicText(dto, buildMusicDirection(dto).lockedSlots);
  if (
    receipt.status === 'skipped' ||
    receipt.enhancedPrompt.trim() === dto.text.trim()
  )
    return { enhanced: own, own };
  const isStructured =
    receipt.structuredPrompt?.assetType === 'music' &&
    Object.values(receipt.slotProvenance ?? {}).some(
      (source) => source !== 'user',
    );
  return {
    brandSound: receipt.brandSound,
    enhanced: isStructured
      ? composeMusicText(dto, receipt.structuredPrompt as MusicLockedSlots)
      : joinMusicText(own, receipt.enhancedPrompt),
    own,
  };
}

/**
 * The longest version that fits: brand sound shortens first, then enhancement
 * goes. The person's own part is never shortened; when even that is too long
 * it comes back whole and the provider check refuses it with a reason.
 */
export function fitMusicPrompt(
  { brandSound, enhanced, own }: MusicPromptParts,
  maxLength = Number.POSITIVE_INFINITY,
): { brandSound?: string; prompt: string } {
  const text = [enhanced, own].find(({ length }) => length <= maxLength);
  if (text === undefined) return { prompt: own };
  const sound = brandSound
    ? keepWholeSentences(brandSound, maxLength - text.length - 2)
    : '';
  return sound
    ? { brandSound: sound, prompt: `${text}\n\n${sound}` }
    : { prompt: text };
}
