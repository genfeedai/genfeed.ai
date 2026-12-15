/**
 * The brief and the versions of a video or image request. A request shows a
 * brief card first and generates nothing until a button on it is pressed; the
 * versions card then carries one tile per version. The in-app card, the
 * local-turn card and the MCP card send the same prompts, so a press means the
 * same thing wherever it is made. No prompt here quotes a price.
 */

/** How many versions "Generate versions" makes unless the person asks for another number. */
export const BRIEF_DEFAULT_VERSION_COUNT = 3;

export const BRIEF_MAX_VERSION_COUNT = 4;

export const BRIEF_MAX_SCENES = 8;

export const BRIEF_FORMATS = ['video', 'image'] as const;

export type BriefFormat = (typeof BRIEF_FORMATS)[number];

/** Where a version stands. The same words the generation receipts use. */
export const BRIEF_VERSION_STATUSES = [
  'processing',
  'ready',
  'failed',
] as const;

export type BriefVersionStatus = (typeof BRIEF_VERSION_STATUSES)[number];

/** An id that is safe to put in a prompt: no spaces, quotes or markup. */
const BRIEF_ID_PATTERN = /^[A-Za-z0-9_-]{1,64}$/;

export function isBriefId(value: unknown): value is string {
  return typeof value === 'string' && BRIEF_ID_PATTERN.test(value);
}

/** The count a request may ask for: a whole number from one to the maximum. */
export function clampBriefVersionCount(value: unknown): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    return BRIEF_DEFAULT_VERSION_COUNT;
  }
  return Math.min(BRIEF_MAX_VERSION_COUNT, Math.max(1, Math.trunc(value)));
}

/** The `style` of a brief whose person wants no look suggested. */
export const BRIEF_STYLE_NONE = 'none';

/** The look the person picked on the brief card: one of their own assets. */
export interface BriefStylePick {
  assetId: string;
  kind: BriefFormat;
  /** Production vocabulary names that describe the look. */
  terms: readonly string[];
}

/**
 * What the person changed on the brief card before pressing the arrow. Each
 * value is optional: an absent one means the brief's own value stands, and no
 * model means the router picks one.
 */
export interface BriefGenerationOverrides {
  /** A model key from `get_generation_options`. */
  model?: string;
  /** An aspect ratio such as 9:16. */
  aspect?: string;
  lengthSeconds?: number;
  style?: BriefStylePick;
}

/** A vocabulary name that is safe to put in a prompt: one short phrase. */
const BRIEF_STYLE_TERM_PATTERN = /^[\p{L}\p{N}][\p{L}\p{N} '’/&-]{0,59}$/u;

/**
 * The sentence that carries the picked look; empty when there is none. An image
 * goes along as a style reference. A video cannot, so its terms carry the look.
 */
function styleInstruction(style: BriefStylePick | undefined): string {
  if (!style || !isBriefId(style.assetId)) return '';
  const terms = style.terms.filter((term) =>
    BRIEF_STYLE_TERM_PATTERN.test(term),
  );
  if (style.kind === 'video' && terms.length === 0) return '';
  const look = terms.length > 0 ? ` (${terms.join(', ')})` : '';
  const how =
    style.kind === 'image'
      ? `pass ${style.assetId} in references as a style reference`
      : 'describe that look in the prompt with those terms, and do not pass the video itself';
  return ` Use the look of my ${style.kind} ${style.assetId}${look} for every version: ${how}. Take only its style, camera, lens, light and colour; keep the brief's subject and scenes, and do not copy its footage or words.`;
}

/** A model key or aspect ratio that is safe to put in a prompt. */
const BRIEF_OVERRIDE_TOKEN_PATTERN = /^[A-Za-z0-9._:/-]{1,80}$/;

/** The sentence that carries the person's changes; empty when there are none. */
function overridesInstruction(overrides: BriefGenerationOverrides): string {
  const parts = [
    overrides.model && BRIEF_OVERRIDE_TOKEN_PATTERN.test(overrides.model)
      ? `model ${overrides.model}`
      : '',
    overrides.aspect && BRIEF_OVERRIDE_TOKEN_PATTERN.test(overrides.aspect)
      ? `aspect ratio ${overrides.aspect}`
      : '',
    typeof overrides.lengthSeconds === 'number' &&
    Number.isFinite(overrides.lengthSeconds) &&
    overrides.lengthSeconds > 0
      ? `length ${Math.trunc(overrides.lengthSeconds)} seconds`
      : '',
  ].filter(Boolean);
  return parts.length
    ? ` The only changes to the brief's settings: use ${parts.join(', ')} for every version.`
    : '';
}

export const BRIEF_GENERATE_VERSIONS_LABEL = 'Generate versions';
export const BRIEF_GENERATE_ONE_LABEL = 'Generate one';
export const BRIEF_EDIT_LABEL = 'Edit brief';
export const VERSIONS_MORE_LABEL = 'Generate more';

/**
 * The prompts name a brief by id only. The agent already holds the brief it
 * showed, so the prompt asks it to use that brief unchanged. Each version is a
 * separate `generate_media(action=media)` call, so every approval and brand
 * check a single generation has applies to each version; the versions card
 * then only shows the assets those calls made.
 */
function versionsInstruction(
  briefId: string,
  subject: string,
  round: number,
  overrides: BriefGenerationOverrides = {},
) {
  return `${subject}${overridesInstruction(overrides)}${styleInstruction(overrides.style)} Make each one with its own generate_media(action=media) call that passes briefId ${briefId} and uses the brief's hook, scenes, length and format and the brand kit, and vary only the camera and the pacing between versions. Then call generate_media(action=versions) with briefId ${briefId}, round ${round} and the asset ids, and show the versions card.`;
}

export function buildBriefGenerateVersionsPrompt(
  briefId: string,
  count: number = BRIEF_DEFAULT_VERSION_COUNT,
  overrides: BriefGenerationOverrides = {},
): string {
  if (!isBriefId(briefId)) return '';
  const total = clampBriefVersionCount(count);
  return versionsInstruction(
    briefId,
    `Generate ${total} versions of brief ${briefId} exactly as shown.`,
    1,
    overrides,
  );
}

export function buildBriefGenerateOnePrompt(
  briefId: string,
  overrides: BriefGenerationOverrides = {},
): string {
  if (!isBriefId(briefId)) return '';
  return versionsInstruction(
    briefId,
    `Generate one version of brief ${briefId} exactly as shown.`,
    1,
    overrides,
  );
}

export function buildBriefEditPrompt(
  briefId: string,
  style?: BriefStylePick,
): string {
  if (!isBriefId(briefId)) return '';
  return `I want to change brief ${briefId}.${styleInstruction(style)} Ask me what to change, then show the updated brief card. Do not generate anything until I press a generate button.`;
}

/** "Generate more" adds a round of versions of the same brief. */
export function buildVersionsMorePrompt(
  briefId: string,
  nextRound: number,
): string {
  if (!isBriefId(briefId)) return '';
  const round = Number.isInteger(nextRound) && nextRound > 1 ? nextRound : 2;
  return versionsInstruction(
    briefId,
    `Generate ${BRIEF_DEFAULT_VERSION_COUNT} more versions of brief ${briefId} exactly as shown, as round ${round}.`,
    round,
  );
}

/**
 * The rule every agent surface that creates video or images over MCP carries:
 * the MCP server instructions and the Desktop prompt use this sentence word
 * for word, and the public playbook (`genfeedai/agent`) carries it too. A test
 * keeps the copies in this repository in step with it.
 */
export const BRIEF_AGENT_INSTRUCTION =
  "Before generating a video or image, call generate_media(action=brief) with the hook, scenes with timing, length, format, reference if any, and the brand kit's requirements, and show the card. Generate nothing until the person presses Generate versions or Generate one. Then make each version with its own generate_media(action=media) call with briefId, call generate_media(action=versions) with the brief id and asset ids, and let the person pick one. For one result, make one. A video of more than one clip is a plan (plan_video, then start_video); a further clip with no approved plan is refused.";

/** What the brief card's plan button sends: plan the shots, render nothing yet. */
export function buildBriefPlanPrompt(briefId: string): string {
  if (!isBriefId(briefId)) return '';
  return `Plan brief ${briefId} as shots with generate_media(action=plan_video), using the scenes exactly as shown. Show me the shot plan and wait for my approval. Do not render any clip until I approve it.`;
}

export const BRIEF_PLAN_VIDEO_LABEL = 'Plan the shots';

export interface BriefOnBrandInput {
  brandMode?: string;
  kitRevision?: number;
  referenceId?: string;
  rulesApplied: readonly string[];
}

/**
 * Why a version is on brand, in one sentence, read from its generation
 * receipt. It claims only what the receipt holds: nothing without a receipt,
 * and "made without the brand kit" for a raw generation.
 */
export function buildOnBrandLine(
  onBrand: BriefOnBrandInput | undefined,
): string {
  if (!onBrand) return '';
  if (onBrand.brandMode === 'raw') return 'Made without the brand kit.';
  const parts: string[] = [];
  if (onBrand.kitRevision !== undefined) {
    parts.push(
      `${onBrand.brandMode === 'provisional_brand' ? 'provisional ' : ''}brand kit revision ${onBrand.kitRevision}`,
    );
  } else if (onBrand.brandMode === 'provisional_brand') {
    parts.push('a provisional brand kit');
  }
  if (onBrand.rulesApplied.length > 0) {
    parts.push(
      `${onBrand.rulesApplied.length === 1 ? 'rule' : 'rules'} ${onBrand.rulesApplied.join(', ')}`,
    );
  }
  if (onBrand.referenceId) parts.push(`reference ${onBrand.referenceId}`);
  return parts.length > 0 ? `On brand: ${parts.join('; ')}.` : '';
}
