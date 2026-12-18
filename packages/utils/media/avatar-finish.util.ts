import {
  EditorTrackType,
  FONT_FAMILY_METADATA,
  FontFamily,
  IngredientFormat,
} from '@genfeedai/contracts';
import type {
  AvatarFinishBrand,
  AvatarFinishInput,
  AvatarFinishProject,
  IEditorClip,
  IEditorTextOverlay,
  IEditorTrack,
  SpeechWord,
} from '@genfeedai/contracts/interfaces';

const FPS = 30;
/** Font sizes below are for a canvas whose short side is this many pixels. */
const BASE_SHORT_SIDE = 1080;

const DARK = '#111111';
const GRAY = '#737373';
const WHITE = '#FFFFFF';

const MAX_CAPTION_WORDS = 5;
/** The most that fits one line of a portrait video, so no word is left alone. */
const MAX_CAPTION_CHARACTERS = 24;
/** A pause this long ends the caption. */
const CAPTION_BREAK_SECONDS = 0.6;
/** A shorter pause keeps the words on screen, so they do not blink. */
const HOLD_SECONDS = 0.5;

const HOOK_SECONDS = 4;
const HOOK_FONT_SIZE = 52;
const HOOK_PADDING = 24;
/** The card starts here, in percent of the height, to stay above the face. */
const HOOK_TOP = 3;
const HOOK_WIDTH_SHARE = 0.82;
const HOOK_LINE_HEIGHT = 1.28;

const PUNCH_FONT_SIZE = 200;
const PUNCH_WIDTH_SHARE = 0.84;

const MIN_HOOK_WORDS = 3;
const MAX_HOOK_WORDS = 12;
const MAX_HOOK_CHARACTERS = 80;
const MAX_HOOKS = 6;
const FALLBACK_HOOK_WORDS = 8;

const SENTENCE_END = /[.!?…。！？]["'”’)\]]*$/u;
const EDGE_PUNCTUATION = /^[^\p{L}\p{N}$€£#@]+|[^\p{L}\p{N}%$€£]+$/gu;

const HEX_COLOR = /^#[0-9a-f]{6}$/iu;

const ZOOM = {
  clean: 1,
  hook: 1.04,
  original: 1,
  punch: 1.25,
  split: 1,
  showcase: 1,
} as const;

interface TimedWord {
  endFrame: number;
  startFrame: number;
  text: string;
}

interface CaptionColors {
  background: string;
  highlight: string;
  text: string;
}

function rgb(hex: string): [number, number, number] {
  const value = Number.parseInt(hex.slice(1), 16);
  return [(value >> 16) & 255, (value >> 8) & 255, value & 255];
}

function luminance(hex: string): number {
  const [red, green, blue] = rgb(hex).map((channel) => {
    const share = channel / 255;
    return share <= 0.03928 ? share / 12.92 : ((share + 0.055) / 1.055) ** 2.4;
  }) as [number, number, number];
  return 0.2126 * red + 0.7152 * green + 0.0722 * blue;
}

function contrast(first: string, second: string): number {
  const [low, high] = [luminance(first), luminance(second)].sort(
    (a, b) => a - b,
  ) as [number, number];
  return (high + 0.05) / (low + 0.05);
}

function colorDistance(first: string, second: string): number {
  const from = rgb(first);
  const to = rgb(second);
  return Math.hypot(
    ...from.map((channel, index) => channel - (to[index] ?? 0)),
  );
}

function brandColors(brand: AvatarFinishBrand | undefined): string[] {
  return [brand?.primaryColor, brand?.secondaryColor].filter(
    (color): color is string =>
      typeof color === 'string' && HEX_COLOR.test(color),
  );
}

/**
 * The pill, its text and the spoken word. The spoken word takes a brand colour
 * that can be read on the pill and told apart from the other words.
 */
function captionColors(brand: AvatarFinishBrand | undefined): CaptionColors {
  const pills = [
    { background: WHITE, text: DARK },
    { background: WHITE, text: GRAY },
    { background: DARK, text: WHITE },
  ];
  for (const highlight of brandColors(brand)) {
    const pill = pills.find(
      ({ background, text }) =>
        contrast(highlight, background) >= 3 &&
        colorDistance(highlight, text) >= 120,
    );
    if (pill) return { ...pill, highlight };
  }
  return { background: WHITE, highlight: DARK, text: GRAY };
}

function findFont(name: string | undefined): FontFamily | undefined {
  return Object.values(FontFamily).find(
    (font) => font === name || FONT_FAMILY_METADATA[font].key === name,
  );
}

/**
 * The brand's caption font, else its main font, else the style's own. Every
 * brand starts with Montserrat Black, so that main font is not a choice.
 */
function pickFont(
  brand: AvatarFinishBrand | undefined,
  fallback: FontFamily,
): FontFamily {
  const caption = brand?.fontRoles?.caption;
  const mainFont = findFont(brand?.fontFamily);
  return (
    (caption?.source === 'preset' ? findFont(caption.fontFamily) : undefined) ??
    (mainFont === FontFamily.MONTSERRAT_BLACK ? undefined : mainFont) ??
    fallback
  );
}

function fontStyle(
  font: FontFamily,
): Pick<IEditorTextOverlay, 'fontFamily' | 'fontWeight'> {
  const { cssFamily, cssWeight } = FONT_FAMILY_METADATA[font];
  return { fontFamily: cssFamily, fontWeight: cssWeight };
}

/** Words in whole frames: in order, inside the video, none sharing a start. */
function toFrames(
  words: readonly SpeechWord[],
  totalFrames: number,
): TimedWord[] {
  const timed: TimedWord[] = [];
  for (const { endSeconds, startSeconds, text } of words) {
    const startFrame = Math.max(
      Math.round(startSeconds * FPS),
      (timed.at(-1)?.startFrame ?? -1) + 1,
    );
    if (startFrame >= totalFrames) break;
    const endFrame = Math.min(
      totalFrames,
      Math.max(startFrame + 1, Math.round(endSeconds * FPS)),
    );
    timed.push({ endFrame, startFrame, text });
  }
  return timed;
}

function chunkWords(words: readonly TimedWord[]): TimedWord[][] {
  const chunks: TimedWord[][] = [];
  for (const word of words) {
    const chunk = chunks.at(-1);
    const previous = chunk?.at(-1);
    const length = chunk?.map(({ text }) => text).join(' ').length ?? 0;
    if (
      !chunk ||
      !previous ||
      chunk.length >= MAX_CAPTION_WORDS ||
      length + 1 + word.text.length > MAX_CAPTION_CHARACTERS ||
      SENTENCE_END.test(previous.text) ||
      word.startFrame - previous.endFrame > CAPTION_BREAK_SECONDS * FPS
    ) {
      chunks.push([word]);
    } else {
      chunk.push(word);
    }
  }
  return chunks;
}

/** Until the next text when it follows closely, else until the last word. */
function clipEnd(last: TimedWord, next: TimedWord | undefined): number {
  return next && next.startFrame - last.endFrame < HOLD_SECONDS * FPS
    ? next.startFrame
    : last.endFrame;
}

function textClip(
  id: string,
  startFrame: number,
  endFrame: number,
  textOverlay: IEditorTextOverlay,
): IEditorClip {
  const durationFrames = endFrame - startFrame;
  return {
    durationFrames,
    effects: [],
    id,
    ingredientId: '',
    ingredientUrl: '',
    sourceEndFrame: durationFrames,
    sourceStartFrame: 0,
    startFrame,
    textOverlay,
  };
}

function track(
  id: string,
  type: EditorTrackType,
  name: string,
  clips: IEditorClip[],
): IEditorTrack {
  return {
    clips,
    id,
    isLocked: false,
    isMuted: false,
    name,
    type,
    volume: 100,
  };
}

function captionClips(
  words: readonly TimedWord[],
  brand: AvatarFinishBrand | undefined,
  scale: number,
  captionY: number,
): IEditorClip[] {
  const colors = captionColors(brand);
  const font = fontStyle(pickFont(brand, FontFamily.MONTSERRAT_BOLD));
  const chunks = chunkWords(words);
  return chunks.flatMap((chunk, index) => {
    const first = chunk[0];
    const last = chunk.at(-1);
    if (!first || !last) return [];
    return textClip(
      `caption-${index + 1}`,
      first.startFrame,
      clipEnd(last, chunks[index + 1]?.[0]),
      {
        ...font,
        backgroundColor: colors.background,
        borderRadius: Math.round(28 * scale),
        color: colors.text,
        fontSize: Math.round(60 * scale),
        highlightColor: colors.highlight,
        layout: 'caption',
        padding: Math.round(18 * scale),
        position: { x: 50, y: captionY },
        text: chunk.map(({ text }) => text).join(' '),
        wordStartFrames: chunk.map(
          ({ startFrame }) => startFrame - first.startFrame,
        ),
      },
    );
  });
}

function punchClips(
  words: readonly TimedWord[],
  brand: AvatarFinishBrand | undefined,
  scale: number,
  width: number,
): IEditorClip[] {
  const font = pickFont(brand, FontFamily.ANTON);
  const isCondensed =
    font === FontFamily.ANTON || font === FontFamily.BEBAS_NEUE;
  const characterWidth = isCondensed ? 0.5 : 0.8;
  // Bare text over footage: only a bright brand colour stays readable.
  const color =
    brandColors(brand).find((candidate) => luminance(candidate) >= 0.4) ??
    WHITE;
  const spoken = words
    .map((word) => ({
      ...word,
      text: word.text.replace(EDGE_PUNCTUATION, '').toUpperCase(),
    }))
    .filter(({ text }) => text.length > 0);
  return spoken.map((word, index) =>
    textClip(
      `punch-${index + 1}`,
      word.startFrame,
      clipEnd(word, spoken[index + 1]),
      {
        ...fontStyle(font),
        color,
        fontSize: Math.floor(
          Math.min(
            PUNCH_FONT_SIZE * scale,
            (width * PUNCH_WIDTH_SHARE) / (word.text.length * characterWidth),
          ),
        ),
        layout: 'caption',
        padding: 0,
        position: { x: 50, y: 76 },
        text: word.text,
      },
    ),
  );
}

function hookClip(
  hook: string,
  brand: AvatarFinishBrand | undefined,
  scale: number,
  canvas: { height: number; width: number },
  totalFrames: number,
): IEditorClip {
  const backgroundColor = brandColors(brand)[0] ?? DARK;
  const fontSize = Math.round(HOOK_FONT_SIZE * scale);
  const padding = Math.round(HOOK_PADDING * scale);
  const charactersPerLine = Math.max(
    1,
    Math.floor(
      (canvas.width * HOOK_WIDTH_SHARE - padding * 2) / (fontSize * 0.62),
    ),
  );
  const lines = Math.ceil(hook.length / charactersPerLine);
  const height = lines * fontSize * HOOK_LINE_HEIGHT + padding * 2;
  return textClip('hook-1', 0, Math.min(totalFrames, HOOK_SECONDS * FPS), {
    ...fontStyle(pickFont(brand, FontFamily.MONTSERRAT_BLACK)),
    backgroundColor,
    borderRadius: Math.round(28 * scale),
    color:
      contrast(WHITE, backgroundColor) >= contrast(DARK, backgroundColor)
        ? WHITE
        : DARK,
    fontSize,
    layout: 'card',
    padding,
    position: {
      x: 50,
      y: Math.round((HOOK_TOP + (height / canvas.height) * 50) * 10) / 10,
    },
    text: hook,
  });
}

/**
 * Titles for the hook card, taken from what the video says: its short
 * sentences in order, or its first words when every sentence is long.
 */
export function buildAvatarHookOptions(words: readonly SpeechWord[]): string[] {
  const sentences: string[][] = [[]];
  for (const { text } of words) {
    sentences.at(-1)?.push(text);
    if (SENTENCE_END.test(text)) sentences.push([]);
  }
  const hooks = sentences
    .filter(
      (sentence) =>
        sentence.length >= MIN_HOOK_WORDS && sentence.length <= MAX_HOOK_WORDS,
    )
    .map((sentence) => sentence.join(' '))
    .filter((sentence) => sentence.length <= MAX_HOOK_CHARACTERS);
  if (hooks.length > 0) return [...new Set(hooks)].slice(0, MAX_HOOKS);

  const opening = words
    .slice(0, FALLBACK_HOOK_WORDS)
    .map(({ text }) => text)
    .join(' ');
  return opening ? [opening] : [];
}

/**
 * Turns a finished avatar video into an editor timeline in the chosen style.
 * The footage, the captions and the hook are separate tracks, so each stays
 * editable.
 */
export function buildAvatarFinishProject({
  brand,
  hook,
  style,
  shots = [],
  video,
  words,
}: AvatarFinishInput): AvatarFinishProject {
  const withShots =
    (style === 'split' || style === 'showcase') && shots.length > 0;
  const { height, width } = withShots ? { height: 1920, width: 1080 } : video;
  const totalFrames = Math.max(1, Math.round(video.durationSeconds * FPS));
  const scale = Math.min(width, height) / BASE_SHORT_SIDE;
  const timed = toFrames(words, totalFrames);
  const zoom = ZOOM[style];

  const cutaways: IEditorClip[] = [];
  if (withShots) {
    let startFrame = 0;
    while (startFrame < totalFrames) {
      const shot = shots[cutaways.length % shots.length];
      if (!shot) break;
      const durationFrames = Math.min(
        totalFrames - startFrame,
        Math.max(1, Math.floor(Math.min(4, shot.durationSeconds ?? 4) * FPS)),
      );
      cutaways.push({
        id: `shot-${cutaways.length + 1}`,
        ingredientId: shot.id,
        ingredientUrl: shot.url,
        durationFrames,
        startFrame,
        sourceStartFrame: 0,
        sourceEndFrame: durationFrames,
        effects: [],
        volume: 0,
        placement: style === 'split' ? 'top' : 'fill',
        ...(shot.durationSeconds === undefined
          ? { mediaType: 'image' as const }
          : {}),
      });
      startFrame += durationFrames;
    }
  }
  const captionY = withShots
    ? style === 'split'
      ? 50
      : 55
    : height > width
      ? 80
      : 86;
  const captions =
    style === 'original'
      ? []
      : style === 'punch'
        ? punchClips(timed, brand, scale, width)
        : captionClips(timed, brand, scale, captionY);
  const title = style === 'hook' ? hook?.trim() : undefined;

  return {
    settings: {
      backgroundColor: '#000000',
      format:
        width === height
          ? IngredientFormat.SQUARE
          : width > height
            ? IngredientFormat.LANDSCAPE
            : IngredientFormat.PORTRAIT,
      fps: FPS,
      height,
      width,
    },
    totalDurationFrames: totalFrames,
    tracks: [
      ...(withShots
        ? [track('b-roll', EditorTrackType.VIDEO, 'B-roll', cutaways)]
        : []),
      track('video', EditorTrackType.VIDEO, 'Video', [
        {
          durationFrames: totalFrames,
          effects: [],
          id: 'video-1',
          ingredientId: video.id,
          ingredientUrl: video.url,
          sourceEndFrame: totalFrames,
          sourceStartFrame: 0,
          startFrame: 0,
          volume: 100,
          ...(withShots
            ? {
                placement:
                  style === 'split' ? ('bottom' as const) : ('corner' as const),
              }
            : {}),
          ...(zoom > 1 ? { zoom } : {}),
        },
      ]),
      ...(captions.length > 0
        ? [track('captions', EditorTrackType.TEXT, 'Captions', captions)]
        : []),
      ...(title
        ? [
            track('hook', EditorTrackType.TEXT, 'Hook', [
              hookClip(title, brand, scale, video, totalFrames),
            ]),
          ]
        : []),
    ],
  };
}
