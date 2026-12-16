import {
  ContentFormat,
  ModelCategory,
  ModelProvider,
} from '@genfeedai/contracts';
import { CONTENT_LANGUAGES } from '@genfeedai/contracts/api-types/contracts/content-language.contract';
import { CURATED_MEDIA_MODELS } from '@genfeedai/contracts/constants/curated-media-models.constant';
import {
  POST_TRANSLATION_MAX_CHARACTERS,
  postTranslationCredits,
} from '@genfeedai/contracts/constants/post-translation.constant';
import { BRAND_INTERVIEW_CREDIT_COST } from '@genfeedai/contracts/constants/tool-credit.constant';
import {
  contentMixFromToolArguments,
  estimateTurboRunCredits,
  TURBO_RUN_CAPTION_BASE_CREDITS,
  TURBO_RUN_COUNT_MAXIMUM,
  turboRunItemCredits,
} from '@genfeedai/contracts/constants/turbo-run-pricing.constant';
import {
  describeCreditPricing,
  fixedCreditPricing,
  isSpendingCreditPricing,
  type ToolCreditPricing,
} from '@genfeedai/mcp-kit';
import type { CanonicalToolDefinition } from '../interfaces/tool-definition.interface';
import { isMcpApprovalScopeTool } from './agent-action-class';
import { getCuratedAction } from './curated-action-catalog';
import {
  getMediaGenerationCreditFloor,
  MEDIA_GENERATION_CREDIT_FLOORS,
  MEDIA_GENERATION_TOOL_NAME,
} from './media-generation';
import {
  getMediaTransformOperation,
  isFalTransform,
  isFreeMediaTransformOperation,
  MEDIA_TRANSFORM_TOOL_NAME,
} from './media-transform';

function floorBounds(): { maximum: number; minimum: number } {
  const floors = Object.values(MEDIA_GENERATION_CREDIT_FLOORS);
  return { maximum: Math.max(...floors), minimum: Math.min(...floors) };
}

function turboRunCreditRange(): { maximum: number; minimum: number } {
  const packaging = { includeMedia: false as const };
  const withMedia = {
    includeMedia: true as const,
    qualityTier: 'high_quality' as const,
  };
  let minimum = Number.POSITIVE_INFINITY;
  let itemMaximum = 0;
  for (const format of Object.values(ContentFormat)) {
    minimum = Math.min(
      minimum,
      turboRunItemCredits({ format, hasMedia: false }, packaging),
    );
    itemMaximum = Math.max(
      itemMaximum,
      turboRunItemCredits({ format, hasMedia: true }, withMedia),
    );
  }
  return {
    maximum: itemMaximum * TURBO_RUN_COUNT_MAXIMUM,
    minimum,
  };
}

/**
 * A HeyGen avatar clip holds its engine's per-second rate at the clip's
 * estimated length and settles to the rendered length; raw-cut clips and a
 * customer HeyGen key hold nothing. The ceiling is the dearest HeyGen avatar
 * row in the catalog.
 */
function avatarClipCreditRange(): { maximum: number; minimum: number } {
  const perSecond = CURATED_MEDIA_MODELS.flatMap((model) =>
    model.provider === ModelProvider.HEYGEN &&
    model.category === ModelCategory.AVATAR &&
    'costPerUnit' in model &&
    typeof model.costPerUnit === 'number'
      ? [model.costPerUnit]
      : [],
  );
  return { maximum: Math.max(...perSecond), minimum: 0 };
}

/**
 * What an avatar `generate` call costs, in words: HeyGen bills per second of
 * the rendered clip, so the price settles to the clip length instead of
 * being a frozen per-request quote.
 */
export function describeAvatarVideoPricing(): string {
  return describeCreditPricing({
    ...avatarClipCreditRange(),
    mode: 'variable',
    unit: 'second of avatar video',
  });
}

export function toolCreditPricingFor(
  name: string,
  creditCost: number,
): ToolCreditPricing {
  const quoteTool = getCuratedAction(name)?.quoteTool;
  if (quoteTool) return { mode: 'quote', quoteTool };
  if (name === MEDIA_GENERATION_TOOL_NAME) {
    const bounds = floorBounds();
    return { mode: 'variable', unit: 'generation', ...bounds };
  }
  if (name === 'generate_turbo_content') {
    const bounds = turboRunCreditRange();
    return { mode: 'variable', unit: 'Turbo run', ...bounds };
  }
  if (name === MEDIA_TRANSFORM_TOOL_NAME) {
    return {
      maximum: MEDIA_GENERATION_CREDIT_FLOORS.video,
      minimum: 0,
      mode: 'variable',
      unit: 'transform',
    };
  }
  if (name === 'repurpose_post') {
    return {
      maximum: TURBO_RUN_CAPTION_BASE_CREDITS,
      minimum: 0,
      mode: 'variable',
      unit: 'repurpose',
    };
  }
  if (name === 'translate_post') {
    return {
      maximum: postTranslationCredits(
        POST_TRANSLATION_MAX_CHARACTERS,
        CONTENT_LANGUAGES.length,
      ),
      minimum: postTranslationCredits(1, 1),
      mode: 'variable',
      unit: 'translation',
    };
  }
  if (
    name === 'create_clipper_project_from_youtube' ||
    name === 'run_clipper'
  ) {
    return {
      ...avatarClipCreditRange(),
      mode: 'variable',
      unit: 'second of HeyGen avatar clip',
    };
  }
  if (name === 'render_3d') {
    // Frozen quotes: angle sheet 50, GLB build 27 standard or 134 high, so 77 or 184 together (#9835).
    return { maximum: 184, minimum: 50, mode: 'variable', unit: '3D render' };
  }
  if (name === 'start_brand_interview') {
    return fixedCreditPricing(BRAND_INTERVIEW_CREDIT_COST);
  }
  return fixedCreditPricing(creditCost);
}

/**
 * `/mcp` confirms posting and media generation, even when the shared catalog
 * leaves the tool `direct`, so in-app auto and plan can still run that tool.
 * Every other tool runs without an approval, however it is declared or priced.
 */
export function requiresMcpApproval(
  tool:
    | Pick<
        CanonicalToolDefinition,
        'creditCost' | 'creditPricing' | 'mutationPolicy' | 'name'
      >
    | undefined,
): boolean {
  if (!tool || !isMcpApprovalScopeTool(tool.name)) return false;
  if (tool.mutationPolicy === 'approval-required') return true;
  const creditCost = tool.creditCost ?? 0;
  if (!tool.creditPricing) return creditCost > 0;
  return isSpendingCreditPricing(tool.creditPricing, creditCost);
}

function quoteAmount(args: Record<string, unknown>): number | null {
  const amount = args.maximumCredits;
  return typeof amount === 'number' && Number.isFinite(amount) && amount >= 0
    ? amount
    : null;
}

/**
 * Estimated credits for one call, from the same helpers the debit path uses.
 * `null` means the amount is a persisted quote that is not on these arguments.
 * This does not debit.
 */
export function estimateToolCreditCost(
  name: string,
  parameters: unknown,
  pricing?: ToolCreditPricing,
): number | null {
  const args: Record<string, unknown> = {};
  if (
    parameters !== null &&
    typeof parameters === 'object' &&
    !Array.isArray(parameters)
  ) {
    Object.assign(args, parameters);
  }
  const resolved = pricing ?? fixedCreditPricing(0);
  if (name === MEDIA_GENERATION_TOOL_NAME) {
    return getMediaGenerationCreditFloor(args);
  }
  if (name === 'generate_turbo_content') {
    const requested =
      typeof args.count === 'number' && args.count > 0
        ? Math.floor(args.count)
        : 10;
    return estimateTurboRunCredits(
      {
        contentMix: contentMixFromToolArguments(args.contentMix),
        count: Math.min(requested, TURBO_RUN_COUNT_MAXIMUM),
      },
      { includeMedia: false },
    );
  }
  if (name === MEDIA_TRANSFORM_TOOL_NAME) {
    const operation = getMediaTransformOperation(name, args);
    if (!operation) return null;
    if (
      isFalTransform(operation) &&
      operation !== 'transform_status' &&
      args.maximumCredits !== undefined
    )
      return quoteAmount(args);
    if (isFalTransform(operation) || isFreeMediaTransformOperation(operation))
      return 0;
    // A video upscale is billed per second of the stored source at the target
    // resolution and frame rate, so only upscale_quote can name the amount.
    if (operation === 'upscale' && typeof args.videoId === 'string')
      return null;
    // A translation is billed per second of the stored source, per language.
    if (operation === 'translate') return null;
    return MEDIA_GENERATION_CREDIT_FLOORS.image;
  }
  if (name === 'repurpose_post') {
    return args.mode === 'agent' ? TURBO_RUN_CAPTION_BASE_CREDITS : 0;
  }
  // A clip's hold is priced from its script when it dispatches.
  if (
    name === 'create_clipper_project_from_youtube' ||
    name === 'run_clipper'
  ) {
    return null;
  }
  if (resolved.mode === 'fixed') return resolved.amount;
  if (resolved.mode === 'quote') return quoteAmount(args);
  return null;
}
