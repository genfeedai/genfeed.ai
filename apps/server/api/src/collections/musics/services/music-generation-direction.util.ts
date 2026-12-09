import type { CreateMusicDto } from '@api/collections/musics/dto/create-music.dto';
import type { MediaCreativeDirection } from '@api/services/prompt-enhancement/media-prompt-output.util';
import type { MusicStructuredPrompt } from '@genfeedai/contracts/api-types/contracts/structured-asset-prompt.contract';
import type { GenerationHarnessReceipt } from '@genfeedai/contracts/interfaces';
import {
  humanizePromptToken,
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

/**
 * Raw-mode (`harness: false`) prompt for music: preserves explicit user
 * structured picks via `renderModelWirePrompt`, or falls back cleanly to raw
 * `text` when no structured slots were supplied.
 */
export function resolveRawMusicDispatchPrompt(
  dto: CreateMusicDto,
  receipt: GenerationHarnessReceipt,
): string {
  if (receipt.structuredPrompt) {
    return renderModelWirePrompt(receipt.structuredPrompt, {
      lead: dto.text,
      supportsNegativePrompt: false,
    }).prompt;
  }
  const trimmedStyle = dto.style?.trim();
  return trimmedStyle ? `${dto.text} (style: ${trimmedStyle})` : dto.text;
}
