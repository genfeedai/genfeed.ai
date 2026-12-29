import type {
  ContentHarnessBrief,
  ContentKind,
  HarnessSourceRecord,
} from './types';

const ENDS_WITH_SENTENCE_PUNCTUATION_PATTERN = /[.!?]$/;
const SCREAMING_CASE_CUES_PATTERN = /\b[A-Z][A-Z0-9]*(?:_[A-Z0-9]+)+\b/g;
const BACKGROUND_WORD_PATTERN = /background/i;
const TRANSPARENT_WORD_PATTERN = /transparent/i;
const TRAILING_PERIOD_PATTERN = /\.$/;
const LINE_BREAK_PATTERN = /\r?\n/;
const LEADING_SENTENCES_PATTERN = /^[\s\S]*[.!?](?=\s)/;

const VISUAL_KINDS = new Set<ContentKind>([
  'ad-creative',
  'image',
  'ugc',
  'video',
]);

const MEDIA_KNOWLEDGE_SOURCE_LIMIT = 4;
const MEDIA_KNOWLEDGE_SOURCE_CHARS = 300;

function truncate(content: string, maxChars: number): string {
  return content.length > maxChars
    ? `${content.slice(0, maxChars - 1).trimEnd()}…`
    : content;
}

/** Whole sentences up to the limit; a cut word or clause reads as scene text. */
function truncateToSentence(content: string, maxChars: number): string {
  if (content.length <= maxChars) {
    return content;
  }
  const sentences = LEADING_SENTENCES_PATTERN.exec(
    content.slice(0, maxChars + 1),
  )?.[0];
  return sentences?.trimEnd() ?? truncate(content, maxChars);
}

function isCitedKnowledgeSource(source: HarnessSourceRecord): boolean {
  const citation = source.metadata?.citation;
  return typeof citation === 'object' && citation !== null;
}

/**
 * The cited Knowledge passages a media prompt folds in, bounded and trimmed
 * exactly as they appear in the prompt, so receipts built from this list name
 * only what the generation actually saw.
 */
export function selectMediaKnowledgeSources(
  brief: ContentHarnessBrief | null | undefined,
): HarnessSourceRecord[] {
  return (brief?.sources ?? [])
    .filter(isCitedKnowledgeSource)
    .slice(0, MEDIA_KNOWLEDGE_SOURCE_LIMIT)
    .map((source) => ({
      ...source,
      content: truncateToSentence(source.content, MEDIA_KNOWLEDGE_SOURCE_CHARS),
    }));
}

const MAX_VISUAL_CUES = 8;

/** Time-based media: a video model renders neither type nor hex codes. */
const MOTION_KINDS = new Set<ContentKind>(['ugc', 'video']);

/** Copy-voice and bookkeeping words: an image or video model renders them as scene content. */
const COPY_CUE =
  /\b(tone|voice|writing|write|written|sound like|persona|personality|audience|cadence|copy|headline|hooks?|captions?|messaging|beliefs|phrasing|phrases|wording|language|listicles?|motivational|harness|swear(?:ing|s)?|profanity|f-bombs?|line breaks?|sentences?|paragraphs?|emojis?|hashtags?)\b/i;

/** Directive openers that restate the request or the copy policy rather than the look. */
const NON_VISUAL_OPENER =
  /^(use this approved brand os|stay focused on the topic|keep the offer|description:|prompt\s*guidelines\s*:|center the message|reflect these brand values|primary audience|strategy|content types|never claim|never write|do not discuss)/i;

function isVisualCue(line: string): boolean {
  return !COPY_CUE.test(line) && !NON_VISUAL_OPENER.test(line.trim());
}

function toSentence(line: string): string {
  const trimmed = line.trim();
  return ENDS_WITH_SENTENCE_PUNCTUATION_PATTERN.test(trimmed)
    ? trimmed
    : `${trimmed}.`;
}

/** `Font family: MONTSERRAT_REGULAR` reads as `Font family: Montserrat Regular`. */
function humanizeCue(line: string): string {
  return line.replace(SCREAMING_CASE_CUES_PATTERN, (token) =>
    token
      .toLowerCase()
      .split('_')
      .map((word) => `${word.charAt(0).toUpperCase()}${word.slice(1)}`)
      .join(' '),
  );
}

function isTransparentBackground(line: string): boolean {
  return (
    BACKGROUND_WORD_PATTERN.test(line) && TRANSPARENT_WORD_PATTERN.test(line)
  );
}

function toVisualCues(lines: string[]): string[] {
  const cues = lines
    .filter(isVisualCue)
    .filter((line) => !POLICY_BOILERPLATE.test(line.trim()))
    .filter((line) => !isTransparentBackground(line))
    .map((line) => toSentence(humanizeCue(line)));
  return [...new Set(cues)];
}

/**
 * The owner's art direction is visual by authorship: it skips the copy-word
 * filter, so one sentence that says "write" or "copy" costs only itself, and
 * it leads the cues so the 8-cue cap never drops it for a generic directive.
 */
function toVisualDirectionCues(brief: ContentHarnessBrief): string[] {
  const cues = (brief.visualDirections ?? [])
    .map((line) => line.trim())
    .filter(Boolean)
    .map((line) => toSentence(humanizeCue(line)));
  return [...new Set(cues)];
}

function selectVisualCues(brief: ContentHarnessBrief): string[] {
  return [
    ...new Set([
      ...toVisualDirectionCues(brief),
      ...toVisualCues([
        ...brief.styleDirectives,
        ...brief.systemDirectives,
        ...brief.guardrails,
      ]),
    ]),
  ].slice(0, MAX_VISUAL_CUES);
}

/**
 * The few lines of brand a visual model can use, in the order a prompt reads:
 * palette in plain words, look, facts, then the subject lock. Voice, copy
 * rules, type, hex codes and policy stay out: a model renders them as scene
 * content. Video passes no subject lock for the same reason.
 */
function buildVisualHarnessSuffix(
  brief: ContentHarnessBrief,
  subjectLock?: string,
): string {
  const parts: string[] = [];
  const palette = selectPaletteWords(brief);
  if (palette.length > 0) {
    parts.push(`Brand palette: ${joinWords(palette)}.`);
  }
  const cues = withoutPaletteAndFont(selectVisualCues(brief));
  if (cues.length > 0) {
    parts.push(`Brand look: ${cues.join(' ')}`);
  }
  const facts = selectMediaKnowledgeSources(brief).map((source) =>
    toSentence(source.content),
  );
  if (facts.length > 0) {
    parts.push(`Brand facts: ${facts.join(' ')}`);
  }
  if (subjectLock?.trim()) {
    parts.push(subjectLock.trim());
  }
  return parts.join(' ');
}

/** Built-in copy and evaluation policy that reads as scene content to a media model. */
const POLICY_BOILERPLATE =
  /^(prefer distinctive brand-native|when confidence in brand fidelity|lead with a strong|favor distinctive|if you cannot sound|reject generic|avoid bland|prefer specificity|brand fidelity:|use internet-native|keep messaging compact)/i;

const PALETTE_LINE =
  /^(?:primary|secondary|accent|background) colou?r\s*:\s*(.+)$/i;
const FONT_LINE = /^font(?: family)?\s*:/i;
const HEX_COLOR = /^#(?:[0-9a-f]{3}|[0-9a-f]{6})$/i;

const HUE_NAMES: ReadonlyArray<readonly [number, string]> = [
  [15, 'red'],
  [40, 'orange'],
  [65, 'yellow'],
  [165, 'green'],
  [195, 'teal'],
  [255, 'blue'],
  [290, 'purple'],
  [345, 'pink'],
  [360, 'red'],
];

/** `#000000` reads as `black`: a diffusion video model has no use for the code. */
export function describeHexColor(hex: string): string | undefined {
  const value = hex.trim();
  if (!HEX_COLOR.test(value)) {
    return undefined;
  }
  const digits = value.slice(1);
  const full =
    digits.length === 3
      ? digits
          .split('')
          .map((digit) => `${digit}${digit}`)
          .join('')
      : digits;
  const [red, green, blue] = [0, 2, 4].map(
    (offset) => Number.parseInt(full.slice(offset, offset + 2), 16) / 255,
  );
  const max = Math.max(red, green, blue);
  const min = Math.min(red, green, blue);
  const lightness = (max + min) / 2;
  const delta = max - min;
  if (lightness <= 0.1) return 'black';
  if (lightness >= 0.93) return 'white';
  const saturation =
    delta === 0 ? 0 : delta / (1 - Math.abs(2 * lightness - 1));
  if (saturation < 0.12) {
    return lightness < 0.4
      ? 'charcoal'
      : lightness > 0.7
        ? 'light gray'
        : 'gray';
  }
  let hue: number;
  if (max === red) hue = ((green - blue) / delta + (green < blue ? 6 : 0)) * 60;
  else if (max === green) hue = ((blue - red) / delta + 2) * 60;
  else hue = ((red - green) / delta + 4) * 60;
  const name = HUE_NAMES.find(([limit]) => hue < limit)?.[1] ?? 'red';
  if (lightness < 0.3) return `dark ${name}`;
  if (lightness > 0.75) return `light ${name}`;
  return name;
}

const MAX_PALETTE_WORDS = 5;

/** `black`, `black and white`, `black, white and red`. */
function joinWords(words: string[]): string {
  return words.length < 3
    ? words.join(' and ')
    : `${words.slice(0, -1).join(', ')} and ${words[words.length - 1]}`;
}

/**
 * The brand colours as plain words, typed palette first (primary, then the
 * named colours), then any colour line a pack wrote as text. A model gets
 * `black`, never `#000000`, which it draws or prints.
 */
function selectPaletteWords(brief: ContentHarnessBrief): string[] {
  const names: string[] = [];
  const add = (hex: string | undefined) => {
    const name = hex ? describeHexColor(hex) : undefined;
    if (name && !names.includes(name)) {
      names.push(name);
    }
  };
  for (const color of brief.palette ?? []) {
    add(color.hex);
  }
  for (const line of [...brief.styleDirectives, ...brief.systemDirectives]) {
    const value = PALETTE_LINE.exec(line.trim())?.[1];
    add(value?.replace(TRAILING_PERIOD_PATTERN, ''));
  }
  return names.slice(0, MAX_PALETTE_WORDS);
}

function withoutPaletteAndFont(cues: string[]): string[] {
  return cues.filter(
    (line) => !PALETTE_LINE.test(line) && !FONT_LINE.test(line),
  );
}

/**
 * What a finished prompt still needs from the brand: what to avoid, cited facts
 * and, for a still, the subject lock. Palette, look and composition stay out:
 * the author already directed the shot and a second direction contradicts it.
 */
function buildKeptWordingSuffix(
  brief: ContentHarnessBrief,
  subjectLock: string | undefined,
): string {
  const constraints = withoutPaletteAndFont(
    toVisualCues(brief.guardrails),
  ).slice(0, MAX_VISUAL_CUES);
  const facts = selectMediaKnowledgeSources(brief).map((source) =>
    toSentence(source.content),
  );
  const lock = MOTION_KINDS.has(brief.metadata.contentType)
    ? undefined
    : subjectLock?.trim();
  return [
    constraints.length > 0 ? `Brand constraints: ${constraints.join(' ')}` : '',
    facts.length > 0 ? `Brand facts: ${facts.join(' ')}` : '',
    lock ?? '',
  ]
    .filter(Boolean)
    .join(' ');
}

function buildGenericHarnessSuffix(
  brief: ContentHarnessBrief,
  options: { maxSourceChars: number; maxSources: number },
): string {
  const lines: string[] = [];
  const sections: Array<[string, string[]]> = [
    ['Brand system directives:', brief.systemDirectives],
    ['Brand style directives:', brief.styleDirectives],
    ['Brand guardrails:', brief.guardrails],
  ];
  for (const [title, directives] of sections) {
    if (directives.length > 0) {
      lines.push(title, ...directives.map((line) => `- ${line}`));
    }
  }

  const knowledgeSources = selectMediaKnowledgeSources(brief);
  if (knowledgeSources.length > 0) {
    lines.push('Brand knowledge:');
    for (const source of knowledgeSources) {
      lines.push(`- ${source.content}`);
    }
  }

  const exampleSources = brief.sources
    .filter(
      (source) =>
        !isCitedKnowledgeSource(source) &&
        (source.kind === 'brand_example' ||
          source.kind === 'anti_example' ||
          source.kind === 'performance_winner'),
    )
    .slice(0, options.maxSources);
  if (exampleSources.length > 0) {
    lines.push('Brand reference signals:');
    for (const source of exampleSources) {
      lines.push(
        `- [${source.kind}] ${truncate(source.content, options.maxSourceChars)}`,
      );
    }
  }

  return lines.length > 0
    ? `Apply the following brand harness to generation.\n${lines.join('\n')}`
    : '';
}

/** Identity bookkeeping a music model cannot use and could sing. */
const MUSIC_BOOKKEEPING =
  /^(?:brand|organi[sz]ation|company|audience|values|messaging pillars)\s*:/i;

/** The Brand OS field label in front of the guidelines text; not a note. */
const MUSIC_FIELD_LABEL = /^prompt guidelines\s*:\s*/i;

/** Rules for whoever writes the brand's text; a music model has no use for them. */
const MUSIC_COPY_RULE =
  /\b(writ(?:e|es|ing|ten)|copy(?:writing)?|headlines?|captions?|messaging|phras(?:es?|ing)|wording|words?|sentences?|paragraphs?|emojis?|hashtags?|listicles?|posts?|audience|cta|call to action)\b/i;

/** Music models ignore negation, so a named "never" pulls the sound towards it. */
const MUSIC_NEGATION = /\b(never|not|don['’]t|avoid|without|no)\b/i;

const SENTENCE_GAP_PATTERN = /(?<=[.!?])\s+/;
const MAX_MUSIC_BRAND_SOUND_CHARS = 400;

/** Whole sentences that fit the limit, or nothing: a cut sentence is not a note. */
export function keepWholeSentences(text: string, maxChars: number): string {
  let kept = '';
  for (const sentence of text.split(SENTENCE_GAP_PATTERN)) {
    const next = kept ? `${kept} ${sentence}` : sentence;
    if (next.length > maxChars) break;
    kept = next;
  }
  return kept;
}

/**
 * How the brand sounds, as short descriptions a music model can follow. A music
 * provider may sing whatever text it receives, so copy rules, exclusions, brand
 * facts, sample copy and notes to the model stay out.
 */
export function buildMusicBrandSound(brief: ContentHarnessBrief): string {
  const notes = new Map<string, string>();
  for (const line of [
    ...brief.styleDirectives,
    ...brief.systemDirectives,
  ].flatMap((value) => value.split(LINE_BREAK_PATTERN))) {
    for (const sentence of line
      .trim()
      .replace(MUSIC_FIELD_LABEL, '')
      .split(SENTENCE_GAP_PATTERN)) {
      if (
        !sentence ||
        MUSIC_BOOKKEEPING.test(sentence) ||
        MUSIC_COPY_RULE.test(sentence) ||
        MUSIC_NEGATION.test(sentence)
      )
        continue;
      const note = toSentence(sentence);
      const key = note.toLowerCase();
      if (!notes.has(key)) notes.set(key, note);
    }
  }
  return keepWholeSentences(
    [...notes.values()].join(' '),
    MAX_MUSIC_BRAND_SOUND_CHARS,
  );
}

const MAX_ENHANCER_LOOK_CUES = 8;
const MAX_ENHANCER_AVOID_CUES = 6;
const MAX_ENHANCER_SHOT_RULES = 4;
const MAX_ENHANCER_VIDEO_NOTE_CHARS = 200;

/**
 * The owner's video identity as the enhancer needs it: how the brand moves.
 * Captions, logo placement and thumbnails are applied by the renderer, so they
 * stay out. `BrandVideoRulesV1` is assignable to this.
 */
export interface MediaEnhancerVideoRules {
  motionStyle?: { notes?: string; style: string };
  pacing?: { averageShotSeconds?: number; tempo: string };
  shotRules: ReadonlyArray<{ text: string }>;
}

function buildEnhancerVideoSection(video: MediaEnhancerVideoRules | undefined) {
  if (!video) return '';
  const motion = video.motionStyle
    ? [
        `Motion: ${video.motionStyle.style}.`,
        video.motionStyle.notes
          ? truncate(
              video.motionStyle.notes.trim(),
              MAX_ENHANCER_VIDEO_NOTE_CHARS,
            )
          : '',
      ]
        .filter(Boolean)
        .join(' ')
    : '';
  const pacing = video.pacing
    ? `Pacing: ${video.pacing.tempo}${
        video.pacing.averageShotSeconds
          ? `, about ${video.pacing.averageShotSeconds} seconds per shot`
          : ''
      }.`
    : '';
  const shots = video.shotRules
    .map((rule) => truncate(rule.text.trim(), MAX_ENHANCER_VIDEO_NOTE_CHARS))
    .filter(Boolean)
    .slice(0, MAX_ENHANCER_SHOT_RULES);
  return [
    motion,
    pacing,
    shots.length > 0
      ? `Shots:\n${shots.map((line) => `- ${line}`).join('\n')}`
      : '',
  ]
    .filter(Boolean)
    .join('\n');
}

/**
 * The media-relevant part of a brief, for the enhancer's system content: the
 * palette in plain colour words, the authored look, and what to avoid. Voice,
 * copy rules, hex codes and fonts stay out, as in the prompt suffix, so the
 * rewrite is written with the brand in view without a model rendering copy
 * guidance as scene content. Empty when the brief has nothing visual.
 */
export function buildMediaEnhancerBrief(
  brief: ContentHarnessBrief | null | undefined,
  video?: MediaEnhancerVideoRules,
): string {
  if (!brief || brief.metadata.contentType === 'music') return '';
  const palette = selectPaletteWords(brief);
  const isLookLine = (line: string) =>
    !PALETTE_LINE.test(line) && !FONT_LINE.test(line);
  const look = [
    ...new Set([
      ...toVisualDirectionCues(brief),
      ...toVisualCues([...brief.styleDirectives, ...brief.systemDirectives]),
    ]),
  ]
    .filter(isLookLine)
    .slice(0, MAX_ENHANCER_LOOK_CUES);
  const avoid = toVisualCues(brief.guardrails)
    .filter((line) => isLookLine(line) && !look.includes(line))
    .slice(0, MAX_ENHANCER_AVOID_CUES);
  const sections = [
    palette.length > 0 ? `Palette: ${joinWords(palette)}.` : '',
    look.length > 0
      ? `Look:\n${look.map((line) => `- ${line}`).join('\n')}`
      : '',
    MOTION_KINDS.has(brief.metadata.contentType)
      ? buildEnhancerVideoSection(video)
      : '',
    avoid.length > 0
      ? `Avoid:\n${avoid.map((line) => `- ${line}`).join('\n')}`
      : '',
  ].filter(Boolean);
  return sections.length > 0
    ? [
        'Brand brief for this media (let it shape the look of the scene; never quote it or render it as text):',
        ...sections,
      ].join('\n')
    : '';
}

/**
 * Fold a harness brief into a media/generation prompt.
 *
 * Always keeps the operator prompt first; harness is advisory context so the
 * model still follows the user's creative intent while locking brand fidelity.
 * Visual kinds get a short brand look and the subject lock, not the whole
 * brief. Video and ugc get a palette in plain words and the authored look: the
 * subject lock steers the enhancer instead (see `MediaPromptEnhancementService`).
 * A visual prompt whose wording is kept gets the brand's constraints and facts
 * only, never its look. Music has its own `buildMusicBrandSound`.
 */
export function buildMediaPromptFromHarness(
  userPrompt: string,
  brief: ContentHarnessBrief | null | undefined,
  options?: {
    isWordingKept?: boolean;
    maxSourceChars?: number;
    maxSources?: number;
    subjectLock?: string;
  },
): string {
  const prompt = userPrompt.trim();
  if (!brief) {
    return prompt;
  }

  const { contentType } = brief.metadata;
  let suffix: string;
  if (options?.isWordingKept && VISUAL_KINDS.has(contentType)) {
    suffix = buildKeptWordingSuffix(brief, options.subjectLock);
  } else if (MOTION_KINDS.has(contentType)) {
    suffix = buildVisualHarnessSuffix(brief);
  } else if (VISUAL_KINDS.has(contentType)) {
    suffix = buildVisualHarnessSuffix(brief, options?.subjectLock);
  } else {
    suffix = buildGenericHarnessSuffix(brief, {
      maxSourceChars: options?.maxSourceChars ?? 200,
      maxSources: options?.maxSources ?? 4,
    });
  }

  if (!suffix) {
    return prompt;
  }

  return prompt ? `${prompt}\n\n${suffix}` : suffix;
}

export function isVisualContentKind(kind: ContentKind): boolean {
  return VISUAL_KINDS.has(kind);
}
