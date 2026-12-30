import type { WorkflowEngineExecutorHelperService } from '@api/collections/workflows/services/workflow-engine-executor-helper.service';
import { NotFoundException } from '@api/exceptions/not-found.exception';
import { IngredientCategory } from '@genfeedai/contracts';
import { MODEL_KEYS } from '@genfeedai/contracts/constants';
import { traced } from '@libs/tracing/traced';

const HTTP_REFERENCE = /^https?:\/\//i;
const LIBRARY_ID = /^[a-zA-Z0-9_-]+$/;

export interface WorkflowReferenceScope {
  organizationId: string;
  brandId: string;
  availableAvatarIds: ReadonlySet<string>;
  isDeliveryAuthorized: boolean;
}

/**
 * The stable URL a prepared input names a Library asset by. With authorized
 * delivery on, the dispatch signs it for the asset id in it. With it off, the
 * provider fetches this URL as it is, so it names the stored file, which for an
 * upload is not called after the asset id.
 */
export function workflowLibraryMediaUrl(
  helper: WorkflowEngineExecutorHelperService,
  asset: Pick<
    Awaited<
      ReturnType<WorkflowEngineExecutorHelperService['requireMediaAsset']>
    >,
    'category' | 'id' | 'storageKey' | 'storageType'
  >,
  isDeliveryAuthorized: boolean,
): string {
  return isDeliveryAuthorized
    ? helper.buildMediaIngredientUrl(asset.id, asset.category)
    : helper.buildIngredientUrl(asset.storageKey, asset.storageType);
}

const IMAGE_CATEGORIES: readonly IngredientCategory[] = [
  IngredientCategory.IMAGE,
  IngredientCategory.AVATAR,
];

/**
 * An unsigned Library image link may name an upload by its asset id, where no
 * file is stored. With authorized delivery off nothing signs it later, so it
 * becomes the link of the stored file. Any other link, and one whose asset
 * cannot be used, stays as it is.
 */
async function resolveImageLink(
  helper: WorkflowEngineExecutorHelperService,
  scope: WorkflowReferenceScope,
  link: string,
): Promise<string> {
  const name = helper.extractIngredientId(link);
  if (
    scope.isDeliveryAuthorized ||
    !name ||
    link !== helper.buildMediaIngredientUrl(name, IngredientCategory.IMAGE)
  )
    return link;
  const asset = await helper
    .requireMediaAsset(name, scope.organizationId, IMAGE_CATEGORIES)
    .catch(() => undefined);
  return asset ? workflowLibraryMediaUrl(helper, asset, false) : link;
}

/** Resolve only Library ids. Stable URLs participate in the quote hash,
 * and authorized delivery replaces internal URLs at dispatch. */
export const resolveWorkflowMediaReference = traced(
  'resolveWorkflowMediaReference',
  async (
    helper: WorkflowEngineExecutorHelperService,
    scope: WorkflowReferenceScope,
    value: string,
    category: IngredientCategory.IMAGE | IngredientCategory.VIDEO,
  ): Promise<string> => {
    const reference = value.trim();
    if (HTTP_REFERENCE.test(reference) && URL.canParse(reference))
      return category === IngredientCategory.IMAGE
        ? resolveImageLink(helper, scope, reference)
        : reference;
    if (!LIBRARY_ID.test(reference))
      throw new NotFoundException('Reference media');
    const asset = await helper.requireMediaAsset(
      reference,
      scope.organizationId,
      category === IngredientCategory.IMAGE
        ? IMAGE_CATEGORIES
        : [IngredientCategory.VIDEO],
    );
    if (
      asset.brandId !== scope.brandId &&
      !scope.availableAvatarIds.has(asset.id)
    )
      throw new NotFoundException('Reference media');
    return workflowLibraryMediaUrl(helper, asset, scope.isDeliveryAuthorized);
  },
);

export const resolveWorkflowImageReferences = traced(
  'resolveWorkflowImageReferences',
  async (
    helper: WorkflowEngineExecutorHelperService,
    scope: WorkflowReferenceScope,
    references: unknown,
  ) => {
    if (!Array.isArray(references)) return undefined;
    return Promise.all(
      readStrings(references).map((value) =>
        resolveWorkflowMediaReference(
          helper,
          scope,
          value,
          IngredientCategory.IMAGE,
        ),
      ),
    );
  },
);

export function readStrings(value: unknown): string[] {
  return Array.isArray(value)
    ? value.filter((entry): entry is string => typeof entry === 'string')
    : [];
}

export function replaceReferenceTokens(
  value: unknown,
  replacements: ReadonlyMap<string, string>,
): unknown {
  if (typeof value === 'string') {
    return replacements.get(value) ?? value;
  }
  if (Array.isArray(value)) {
    return value.map((entry) => replaceReferenceTokens(entry, replacements));
  }
  if (value && typeof value === 'object') {
    return Object.fromEntries(
      Object.entries(value).map(([key, entry]) => [
        key,
        replaceReferenceTokens(entry, replacements),
      ]),
    );
  }
  return value;
}

/**
 * Nano Banana models take source and reference images as an `image_input`
 * array; every other image model keeps the single `image` field.
 */
const IMAGE_INPUT_ARRAY_MODELS: ReadonlySet<string> = new Set([
  MODEL_KEYS.REPLICATE_GOOGLE_NANO_BANANA,
  MODEL_KEYS.REPLICATE_GOOGLE_NANO_BANANA_PRO,
  MODEL_KEYS.REPLICATE_GOOGLE_NANO_BANANA_2,
  MODEL_KEYS.REPLICATE_GOOGLE_NANO_BANANA_2_1,
  MODEL_KEYS.REPLICATE_GOOGLE_NANO_BANANA_2_LITE,
  MODEL_KEYS.REPLICATE_GOOGLE_NANO_BANANA_3,
]);
const IMAGE_INPUT_ARRAY_MAX = 14;

export function workflowImageReferenceFields(
  model: string,
  references?: readonly string[],
) {
  if (!references?.[0]) return {};
  return IMAGE_INPUT_ARRAY_MODELS.has(model)
    ? { image_input: references.slice(0, IMAGE_INPUT_ARRAY_MAX) }
    : { image: references[0] };
}
