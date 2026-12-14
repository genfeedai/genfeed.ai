import type { FilesClientService } from '@api/services/files-microservice/client/files-client.service';
import type { AuthorizedMediaUrlService } from '@api/services/media-urls/authorized-media-url.service';
import type { ConfigService } from '@libs/config/config.service';
import { traced } from '@libs/tracing/traced';

interface ProcessingMediaUrlDeps {
  authorizedMediaUrls?: Pick<AuthorizedMediaUrlService, 'issueServerPublish'>;
  configService?: Pick<
    ConfigService,
    'ingredientsEndpoint' | 'isAuthorizedMediaDeliveryEnabled'
  >;
  filesClientService?: Pick<
    FilesClientService,
    'getPresignedDownloadUrl' | 'getPresignedDownloadUrlForObjectKey'
  >;
}

export interface ProcessingMediaAsset {
  id: string;
  objectKey?: string | null;
  storageKey: string;
  storageType: string;
}

async function issueAuthorizedUrls(
  authorizedMediaUrls: ProcessingMediaUrlDeps['authorizedMediaUrls'],
  organizationId: string,
  ingredientIds: readonly string[],
): Promise<Map<string, string>> {
  if (!authorizedMediaUrls)
    throw new Error('Authorized media issuer is unavailable');
  const urls = await authorizedMediaUrls.issueServerPublish(
    organizationId,
    ingredientIds,
  );
  if (ingredientIds.some((ingredientId) => !urls.get(ingredientId)))
    throw new Error('The source has no authorized media URL');
  return urls;
}

async function issueAuthorizedUrl(
  authorizedMediaUrls: ProcessingMediaUrlDeps['authorizedMediaUrls'],
  organizationId: string,
  ingredientId: string,
): Promise<string> {
  const urls = await issueAuthorizedUrls(authorizedMediaUrls, organizationId, [
    ingredientId,
  ]);
  return urls.get(ingredientId) as string;
}

function publicIngredientUrl(
  deps: ProcessingMediaUrlDeps,
  ingredientId: string,
  category: string,
): string {
  return `${deps.configService?.ingredientsEndpoint}/${category}/${ingredientId}`;
}

/**
 * URL a provider fetches an ingredient from: an authorized grant when
 * authorized delivery is on, the public ingredients endpoint otherwise.
 */
export async function resolveIngredientProcessingUrl(
  deps: ProcessingMediaUrlDeps,
  organizationId: string,
  ingredientId: string,
  category: string,
): Promise<string> {
  if (!deps.configService?.isAuthorizedMediaDeliveryEnabled)
    return publicIngredientUrl(deps, ingredientId, category);
  return issueAuthorizedUrl(
    deps.authorizedMediaUrls,
    organizationId,
    ingredientId,
  );
}

/**
 * The same URLs for a list of ingredients, keyed by id, with one grant read for
 * the whole list. `categories` maps each ingredient id to its plural category.
 */
export const resolveIngredientProcessingUrls = traced(
  'resolveIngredientProcessingUrls',
  async (
    deps: ProcessingMediaUrlDeps,
    organizationId: string,
    categories: ReadonlyMap<string, string>,
  ): Promise<Map<string, string>> => {
    if (categories.size === 0) return new Map();
    if (!deps.configService?.isAuthorizedMediaDeliveryEnabled)
      return new Map(
        [...categories].map(([ingredientId, category]) => [
          ingredientId,
          publicIngredientUrl(deps, ingredientId, category),
        ]),
      );
    return issueAuthorizedUrls(deps.authorizedMediaUrls, organizationId, [
      ...categories.keys(),
    ]);
  },
);

/**
 * URL a provider fetches a stored asset from: an authorized grant when
 * authorized delivery is on, a presigned storage URL otherwise.
 */
export async function resolveAssetProcessingUrl(
  deps: ProcessingMediaUrlDeps,
  organizationId: string,
  asset: ProcessingMediaAsset,
): Promise<string> {
  if (deps.configService?.isAuthorizedMediaDeliveryEnabled)
    return issueAuthorizedUrl(
      deps.authorizedMediaUrls,
      organizationId,
      asset.id,
    );
  if (!deps.filesClientService)
    throw new Error('File storage service is unavailable');
  return asset.objectKey
    ? deps.filesClientService.getPresignedDownloadUrlForObjectKey(
        asset.objectKey,
      )
    : deps.filesClientService.getPresignedDownloadUrl(
        asset.storageKey,
        asset.storageType,
      );
}
