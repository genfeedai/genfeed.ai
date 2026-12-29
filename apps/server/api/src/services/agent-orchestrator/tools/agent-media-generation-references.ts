import type { ToolExecutionContext } from '@api/services/agent-orchestrator/tools/agent-tool-executor.service';
import {
  isFlux3ImageModel,
  MODEL_OUTPUT_CAPABILITIES,
} from '@genfeedai/contracts/constants';
import type {
  AgentToolResult,
  CharacterHandlePictures,
  CharacterHandleResolution,
} from '@genfeedai/contracts/interfaces';
import {
  allocateCharacterPictures,
  describeCutCharacterPictures,
  MAX_GENERATION_REFERENCES,
} from '@genfeedai/helpers/content/character-picture-allocation.util';

type CharacterHandleLookup = {
  resolveCharacterHandles: (input: {
    brandId?: string | null;
    handles: readonly string[];
    organizationId: string;
  }) => Promise<
    Pick<CharacterHandleResolution, 'characters' | 'unresolvedHandles'>
  >;
};

export function readMediaReferenceStrings(
  value: unknown,
  max: number,
): string[] {
  if (!Array.isArray(value)) {
    return [];
  }
  return value
    .filter((entry): entry is string => typeof entry === 'string')
    .map((entry) => entry.trim())
    .filter((entry) => entry.length > 0)
    .slice(0, max);
}

/** Most reference images the agent sends to the model. */
function maxMediaReferences(modelKey?: string): number {
  const catalogLimit =
    modelKey && modelKey in MODEL_OUTPUT_CAPABILITIES
      ? MODEL_OUTPUT_CAPABILITIES[
          modelKey as keyof typeof MODEL_OUTPUT_CAPABILITIES
        ].maxReferences
      : undefined;
  return typeof catalogLimit === 'number' && catalogLimit > 0
    ? Math.min(MAX_GENERATION_REFERENCES, catalogLimit)
    : 8;
}

export async function resolveGenerationReferences(params: {
  attachmentFallback?: string;
  ctx: ToolExecutionContext;
  explicitReferences?: unknown;
  handles?: unknown;
  modelKey?: string;
  personasService?: CharacterHandleLookup;
  /** Opening image of a clip, sent next to the references. */
  startFrame?: string;
}): Promise<{
  error?: AgentToolResult;
  /** What did not fit the model, one sentence each; shown with the result. */
  notices: string[];
  references: string[];
}> {
  const handles = readMediaReferenceStrings(params.handles, 4);
  const flux = params.modelKey && isFlux3ImageModel(params.modelKey);
  if (
    flux &&
    Array.isArray(params.explicitReferences) &&
    (params.explicitReferences.length > 10 ||
      params.explicitReferences.some(
        (value) => typeof value !== 'string' || !value.trim(),
      ))
  )
    return {
      error: {
        success: false,
        creditsUsed: 0,
        error: 'FLUX.3 accepts at most ten owned Library image IDs.',
      },
      notices: [],
      references: [],
    };
  const explicit = readMediaReferenceStrings(
    params.explicitReferences,
    Number.POSITIVE_INFINITY,
  );
  const unresolved: string[] = [];
  const characters: CharacterHandlePictures[] = [];

  if (handles.length > 0) {
    if (!params.personasService) {
      return {
        error: {
          creditsUsed: 0,
          error: `Unresolved character handles: ${handles.join(', ')}`,
          success: false,
        },
        notices: [],
        references: [],
      };
    }
    const resolvedHandles =
      await params.personasService.resolveCharacterHandles({
        brandId: params.ctx.brandId,
        handles,
        organizationId: params.ctx.organizationId,
      });
    unresolved.push(...resolvedHandles.unresolvedHandles);
    characters.push(...resolvedHandles.characters);
  }

  if (unresolved.length > 0) {
    return {
      error: {
        creditsUsed: 0,
        data: { unresolvedHandles: unresolved },
        error: `Unresolved character handles: ${unresolved.join(', ')}`,
        success: false,
      },
      notices: [],
      references: [],
    };
  }

  const supplied = [
    ...new Set([
      ...explicit,
      ...(params.attachmentFallback ? [params.attachmentFallback] : []),
    ]),
  ];
  const requiredCharacterCount = characters.filter(({ ingredientIds }) =>
    ingredientIds.some((id) => !supplied.includes(id)),
  ).length;
  if (flux && requiredCharacterCount + supplied.length > 10)
    return {
      error: {
        success: false,
        creditsUsed: 0,
        error: 'FLUX.3 accepts at most ten combined source images.',
      },
      notices: [],
      references: [],
    };

  // One picture of each character comes before the caller's own images; the
  // characters' further pictures fill the slots those leave.
  const modelLimit = maxMediaReferences(params.modelKey);
  // A model with one image slot opens on the start frame; nothing else fits.
  const maxReferences = params.startFrame && modelLimit === 1 ? 0 : modelLimit;
  const { cut, referenceIds } = allocateCharacterPictures({
    groups: characters.map(({ handle, ingredientIds }) => ({
      label: `@${handle}`,
      referenceIds: ingredientIds,
    })),
    sentReferenceIds: supplied,
    slots: Math.min(
      maxReferences,
      Math.max(maxReferences - supplied.length, requiredCharacterCount),
    ),
  });
  const sentSupplied = supplied.slice(0, maxReferences - referenceIds.length);
  const cutSupplied = supplied.length - sentSupplied.length;
  return {
    notices: [
      ...describeCutCharacterPictures(cut, 'The model', maxReferences),
      ...(cutSupplied > 0
        ? [
            `The model takes ${maxReferences} reference ${maxReferences === 1 ? 'image' : 'images'} here, so ${cutSupplied} of your other reference images ${cutSupplied === 1 ? 'was' : 'were'} not sent.`,
          ]
        : []),
    ],
    references: [...referenceIds, ...sentSupplied],
  };
}
