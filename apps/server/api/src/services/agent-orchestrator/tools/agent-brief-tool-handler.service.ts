import { randomBytes } from 'node:crypto';
import { BrandOsRevisionsService } from '@api/collections/brands/services/brand-os-revisions.service';
import { IngredientsService } from '@api/collections/ingredients/services/ingredients.service';
import type { ToolExecutionContext } from '@api/services/agent-orchestrator/tools/agent-tool-executor.service';
import { readOptionalString } from '@api/services/agent-orchestrator/tools/agent-tool-parameter-readers';
import { BriefStyleOptionsService } from '@api/services/agent-orchestrator/tools/brief-style-options.service';
import {
  type ReferenceScene,
  ReferenceSceneReadService,
} from '@api/services/agent-orchestrator/tools/reference-scene-read.service';
import {
  BRIEF_DEFAULT_VERSION_COUNT,
  BRIEF_FORMATS,
  BRIEF_MAX_SCENES,
  BRIEF_MAX_VERSION_COUNT,
  clampBriefVersionCount,
  isBriefId,
  isWhatWorkedId,
  WHAT_WORKED_SOURCES,
} from '@genfeedai/contracts/constants';
import type {
  AgentBriefScene,
  AgentToolResult,
  AgentVersionOnBrand,
  AgentVersionTile,
  GenerationHarnessReceipt,
} from '@genfeedai/contracts/interfaces';
import { IngredientCategory, IngredientStatus } from '@genfeedai/prisma';
import { Traced } from '@libs/tracing/traced';
import { Injectable } from '@nestjs/common';

const MAX_HOOK_CHARS = 300;
const MAX_SCENE_TITLE_CHARS = 80;
const MAX_SCENE_TEXT_CHARS = 240;
const MAX_REFERENCE_TITLE_CHARS = 120;
const MAX_RULE_CHARS = 160;
const MAX_RULES = 8;
const MAX_SCENE_SECONDS = 600;
const MAX_LENGTH_SECONDS = 1800;

const STYLE_OPTIONS_NOTE =
  "No look was named, so the card also offers looks from the brand's own posts. Picking one is optional. If the card is not visible to the person, list the looks in words with their terms. Ask once: when you show this brief again, pass style with the look they picked, or none when they passed.";

function clip(value: string, max: number): string {
  return value.length > max ? `${value.slice(0, max - 3)}...` : value;
}

function readPositiveSeconds(value: unknown, max: number): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) && value > 0
    ? Math.min(max, Math.round(value * 10) / 10)
    : undefined;
}

interface BrandRuleSource {
  avoid?: Array<{ text: string }>;
  mandatory?: Array<{ text: string }>;
  video?: {
    captions?: { position: string; style: string };
    motionStyle?: { style: string };
    pacing?: { tempo: string };
    shotRules?: Array<{ text: string }>;
  };
}

/** The kit's rules as short lines the brief card can show. Own brand data only. */
export function summarizeBrandRules(
  content: BrandRuleSource | undefined,
): string[] {
  if (!content) return [];
  const video = content.video;
  const lines = [
    ...(content.mandatory ?? []).map((rule) => rule.text),
    ...(content.avoid ?? []).map((rule) => `Avoid: ${rule.text}`),
    ...(video?.shotRules ?? []).map((rule) => rule.text),
    ...(video?.motionStyle ? [`Motion: ${video.motionStyle.style}`] : []),
    ...(video?.pacing ? [`Pacing: ${video.pacing.tempo}`] : []),
    ...(video?.captions && video.captions.style !== 'none'
      ? [`Captions: ${video.captions.style}, ${video.captions.position}`]
      : []),
  ];
  return lines
    .map((line) => line.trim())
    .filter((line) => line.length > 0)
    .slice(0, MAX_RULES)
    .map((line) => clip(line, MAX_RULE_CHARS));
}

function readScenes(value: unknown): AgentBriefScene[] {
  if (!Array.isArray(value)) return [];
  const scenes: AgentBriefScene[] = [];
  for (const entry of value.slice(0, BRIEF_MAX_SCENES)) {
    if (!entry || typeof entry !== 'object') continue;
    const record = entry as Record<string, unknown>;
    const title = readOptionalString(record.title);
    if (!title) continue;
    const description = readOptionalString(record.description);
    const durationSeconds = readPositiveSeconds(
      record.durationSeconds,
      MAX_SCENE_SECONDS,
    );
    scenes.push({
      ...(description
        ? { description: clip(description, MAX_SCENE_TEXT_CHARS) }
        : {}),
      ...(durationSeconds !== undefined ? { durationSeconds } : {}),
      id: `scene-${scenes.length + 1}`,
      title: clip(title, MAX_SCENE_TITLE_CHARS),
    });
  }
  return scenes;
}

function toBriefScenes(read: ReferenceScene[]): AgentBriefScene[] {
  return read.slice(0, BRIEF_MAX_SCENES).map((scene, index) => ({
    description: clip(scene.description, MAX_SCENE_TEXT_CHARS),
    durationSeconds: scene.durationSeconds,
    endSeconds: scene.endSeconds,
    fromReference: true,
    id: `scene-${index + 1}`,
    startSeconds: scene.startSeconds,
    title: clip(scene.title, MAX_SCENE_TITLE_CHARS),
  }));
}

function readReference(
  value: unknown,
): { id: string; source: 'own' | 'outlier'; title?: string } | undefined {
  if (!value || typeof value !== 'object') return undefined;
  const record = value as Record<string, unknown>;
  const source = WHAT_WORKED_SOURCES.find((entry) => entry === record.source);
  if (!source || !isWhatWorkedId(record.id)) return undefined;
  const title = readOptionalString(record.title);
  return {
    id: record.id,
    source,
    ...(title ? { title: clip(title, MAX_REFERENCE_TITLE_CHARS) } : {}),
  };
}

function mapStatus(status: IngredientStatus): AgentVersionTile['status'] {
  switch (status) {
    case IngredientStatus.GENERATED:
    case IngredientStatus.VALIDATED:
    case IngredientStatus.UPLOADED:
      return 'ready';
    case IngredientStatus.FAILED:
    case IngredientStatus.REJECTED:
    case IngredientStatus.ARCHIVED:
      return 'failed';
    default:
      return 'processing';
  }
}

/** Why a version is on brand, from its own generation receipt and nothing else. */
export function readOnBrand(
  receipt: GenerationHarnessReceipt | null | undefined,
  referenceId: string | undefined,
): AgentVersionOnBrand | undefined {
  if (!receipt) return undefined;
  const rulesApplied = (receipt.appliedPacks ?? []).map((pack) => pack.id);
  return {
    ...(receipt.brandMode ? { brandMode: receipt.brandMode } : {}),
    ...(receipt.brandRevisionVersion !== undefined
      ? { kitRevision: receipt.brandRevisionVersion }
      : {}),
    ...(referenceId ? { referenceId } : {}),
    rulesApplied,
  };
}

/**
 * The brief and the versions of a video or image request. Neither tool
 * generates: the brief is shown first, each version is then made by its own
 * `generate` call (so every approval and brand check of a single generation
 * applies to each), and the versions card reads back what those calls made.
 */
@Traced()
@Injectable()
export class AgentBriefToolHandler {
  constructor(
    private readonly revisions: BrandOsRevisionsService,
    private readonly ingredients: IngredientsService,
    private readonly referenceScenes: ReferenceSceneReadService,
    private readonly styleOptions: BriefStyleOptionsService,
  ) {}

  async proposeBrief(
    params: Record<string, unknown>,
    ctx: ToolExecutionContext,
  ): Promise<AgentToolResult> {
    const hook = readOptionalString(params.hook);
    if (!hook) {
      return { creditsUsed: 0, error: 'hook is required', success: false };
    }
    const proposedScenes = readScenes(params.scenes);
    if (proposedScenes.length === 0) {
      return {
        creditsUsed: 0,
        error: 'scenes needs at least one scene with a title',
        success: false,
      };
    }
    const format =
      BRIEF_FORMATS.find((value) => value === params.format) ?? 'video';
    const reference = readReference(params.reference);
    const brandId =
      readOptionalString(params.brandId) ??
      ctx.validatedScope?.brandId ??
      ctx.brandId;
    const referenceRead =
      reference?.source === 'own' && format === 'video'
        ? await this.referenceScenes.read(
            {
              brandId,
              organizationId: ctx.organizationId,
              userId: ctx.userId,
            },
            reference.id,
          )
        : undefined;
    const referenceScenesRead =
      referenceRead?.status === 'read' ? referenceRead : undefined;
    const referenceUnavailable =
      referenceRead?.status === 'unavailable'
        ? referenceRead.reason
        : undefined;
    const scenes = referenceScenesRead
      ? toBriefScenes(referenceScenesRead.scenes)
      : proposedScenes;
    const summedSeconds = scenes.every(
      (scene) => scene.durationSeconds !== undefined,
    )
      ? scenes.reduce((sum, scene) => sum + (scene.durationSeconds ?? 0), 0)
      : undefined;
    const lengthSeconds =
      format === 'video'
        ? (readPositiveSeconds(params.lengthSeconds, MAX_LENGTH_SECONDS) ??
          summedSeconds)
        : undefined;
    const aspect = readOptionalString(params.aspectRatio);
    const versionCount = clampBriefVersionCount(
      params.versionCount ?? BRIEF_DEFAULT_VERSION_COUNT,
    );

    const style = await this.styleOptions.resolve(
      {
        brandId,
        format,
        hasReference: reference !== undefined,
        hook,
        scenes,
        style: readOptionalString(params.style),
      },
      ctx,
    );
    const approved = brandId
      ? await this.revisions.findApproved(ctx.organizationId, brandId)
      : null;
    const content = approved?.content;
    const brandRules = summarizeBrandRules(
      content
        ? {
            avoid: content.generationRules?.avoid,
            mandatory: content.generationRules?.mandatory,
            video: content.video ?? content.generationRules?.video,
          }
        : undefined,
    );
    const kitRevision = approved?.version;
    const briefId = `brief_${randomBytes(6).toString('hex')}`;
    const card = {
      ...(aspect ? { aspect } : {}),
      brandRules,
      briefId,
      description:
        'Nothing is generated until you press Generate versions or Generate one.',
      format,
      hook: clip(hook, MAX_HOOK_CHARS),
      id: `brief-${briefId}`,
      ...(kitRevision !== undefined ? { kitRevision } : {}),
      ...(lengthSeconds !== undefined ? { lengthSeconds } : {}),
      ...(reference ? { reference } : {}),
      scenes,
      ...style,
      title: 'Brief',
      type: 'brief_card' as const,
      versionCount,
    };

    return {
      creditsUsed: 0,
      data: {
        briefId,
        brandRules,
        format,
        hook: card.hook,
        ...(kitRevision !== undefined ? { kitRevision } : {}),
        ...(lengthSeconds !== undefined ? { lengthSeconds } : {}),
        note:
          format === 'video' && scenes.length > 1
            ? 'Nothing is generated yet. Wait for the person to press a button on the brief card, or to reply generate one or generate versions in words. If the card is not visible to the person, write the brief out as text and ask for that reply. A plain yes agrees to the brief, not to the shots. If the scenes are more than one clip, plan them with generate_media(action=plan_video) instead of separate media calls, and render only once the person approves that plan; if they fit one clip, generate it here with this briefId. A further clip with no approved plan is refused.'
            : 'Nothing is generated yet. Wait for the person to press Generate versions or Generate one on the brief card, or to reply generate one or generate versions in words. A plain yes to the brief means the same: generate it here with this briefId. If the card is not visible to the person, write the brief out as text (hook, scenes, length, format) and ask for that reply.',
        ...(referenceScenesRead
          ? {
              referenceScenes: `The scenes follow the reference video: ${scenes.length} scenes, ${referenceScenesRead.durationSeconds} seconds. Your own scenes were replaced; do not rewrite them.`,
            }
          : referenceUnavailable
            ? {
                referenceScenes: `The reference video's scenes could not be read (${referenceUnavailable}), so the scenes are your own.`,
              }
            : {}),
        ...(reference ? { reference } : {}),
        scenes,
        ...style,
        ...(style.styleOptions ? { styleNote: STYLE_OPTIONS_NOTE } : {}),
        versionCount,
      },
      nextActions: [card],
      success: true,
    };
  }

  async showVersions(
    params: Record<string, unknown>,
    ctx: ToolExecutionContext,
  ): Promise<AgentToolResult> {
    const briefId = params.briefId;
    if (!isBriefId(briefId)) {
      return {
        creditsUsed: 0,
        error: 'briefId must be the id propose_brief returned',
        success: false,
      };
    }
    const assetIds = Array.isArray(params.assetIds)
      ? [...new Set(params.assetIds.filter(isBriefId))].slice(
          0,
          BRIEF_MAX_VERSION_COUNT,
        )
      : [];
    if (assetIds.length === 0) {
      return {
        creditsUsed: 0,
        error: 'assetIds needs the asset ids the generate calls returned',
        success: false,
      };
    }
    const round =
      typeof params.round === 'number' &&
      Number.isInteger(params.round) &&
      params.round > 0
        ? params.round
        : 1;
    const referenceId = isWhatWorkedId(params.referenceId)
      ? params.referenceId
      : undefined;

    const versions: AgentVersionTile[] = [];
    const missing: string[] = [];
    for (const assetId of assetIds) {
      // Fail closed: only an asset of the caller's own organization is shown.
      const ingredient = await this.ingredients.findOneSelect(
        { id: assetId, isDeleted: false, organizationId: ctx.organizationId },
        { category: true, generationHarness: true, id: true, status: true },
      );
      if (!ingredient) {
        missing.push(assetId);
        continue;
      }
      const onBrand = readOnBrand(
        ingredient.generationHarness as GenerationHarnessReceipt | null,
        referenceId,
      );
      versions.push({
        assetId: ingredient.id,
        assetKind:
          ingredient.category === IngredientCategory.VIDEO ? 'video' : 'image',
        id: `${briefId}-r${round}-${versions.length + 1}`,
        label: `Version ${versions.length + 1}`,
        ...(onBrand ? { onBrand } : {}),
        round,
        status: mapStatus(ingredient.status),
      });
    }
    if (versions.length === 0) {
      return {
        creditsUsed: 0,
        error: `No asset of this organization matches ${assetIds.join(', ')}`,
        success: false,
      };
    }

    return {
      creditsUsed: 0,
      data: {
        briefId,
        ...(missing.length > 0 ? { missing } : {}),
        round,
        versions: versions.map((version) => ({
          assetId: version.assetId,
          kind: version.assetKind,
          label: version.label,
          status: version.status,
        })),
      },
      nextActions: [
        {
          briefId,
          id: `versions-${briefId}-r${round}`,
          rounds: round,
          title: round > 1 ? `Versions, round ${round}` : 'Versions',
          type: 'versions_card' as const,
          versions,
        },
      ],
      success: true,
    };
  }
}
