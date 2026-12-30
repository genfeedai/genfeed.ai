import { NotFoundException } from '@api/exceptions/not-found.exception';
import type { FilesClientService } from '@api/services/files-microservice/client/files-client.service';
import { trustedAssetKey } from '@api/services/media-urls/asset-storage-key.util';
import type { AuthorizedMediaUrlService } from '@api/services/media-urls/authorized-media-url.service';
import type { StoredMedia } from '@api/services/media-urls/media-source-read.util';
import type { ConfigService } from '@libs/config/config.service';
import { buildMediaUrl } from '@libs/media/media-url.util';
import { traced } from '@libs/tracing/traced';

/** The stable URL of a Library asset: nothing after the id, so not yet signed. */
const LIBRARY_MEDIA_PATH_PATTERN =
  /^\/(images|videos|musics|audios|voices|avatars)\/([a-zA-Z0-9_-]+)$/;

interface ProcessingMediaUrlDeps {
  authorizedMediaUrls?: Pick<
    AuthorizedMediaUrlService,
    'findStoredMedia' | 'issueServerPublish'
  >;
  configService?: Pick<
    ConfigService,
    'cdnUrl' | 'ingredientsEndpoint' | 'isAuthorizedMediaDeliveryEnabled'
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

async function issueAuthorizedUrl(
  authorizedMediaUrls: ProcessingMediaUrlDeps['authorizedMediaUrls'],
  organizationId: string,
  ingredientId: string,
): Promise<string> {
  if (!authorizedMediaUrls)
    throw new Error('Authorized media issuer is unavailable');
  const urls = await authorizedMediaUrls.issueServerPublish(organizationId, [
    ingredientId,
  ]);
  const url = urls.get(ingredientId);
  if (!url) throw new Error('The source has no authorized media URL');
  return url;
}

/**
 * The public link to the file an asset stores. An asset without a stored key
 * keeps the link named after its id.
 */
function storedMediaUrl(
  configService: ProcessingMediaUrlDeps['configService'],
  media: StoredMedia,
  category: string,
): string {
  const objectKey = trustedAssetKey(media.objectKey);
  return configService && objectKey
    ? buildMediaUrl(objectKey, { cdnUrl: configService.cdnUrl })
    : `${configService?.ingredientsEndpoint}/${category}/${media.id}`;
}

/**
 * URL a provider fetches an ingredient from: an authorized grant when
 * authorized delivery is on, the public link to its stored file otherwise.
 */
export async function resolveIngredientProcessingUrl(
  deps: ProcessingMediaUrlDeps,
  organizationId: string,
  ingredientId: string,
  category: string,
): Promise<string> {
  if (!deps.configService?.isAuthorizedMediaDeliveryEnabled) {
    if (!deps.authorizedMediaUrls)
      throw new Error('Stored media lookup is unavailable');
    const media = await deps.authorizedMediaUrls.findStoredMedia(
      organizationId,
      ingredientId,
    );
    if (!media) throw new NotFoundException('Media', ingredientId);
    return storedMediaUrl(deps.configService, media, category);
  }
  return issueAuthorizedUrl(
    deps.authorizedMediaUrls,
    organizationId,
    ingredientId,
  );
}

/**
 * URL a provider fetches workflow media from. Nodes pass Library media around
 * under its stable URL, which is not downloadable while authorized delivery is
 * on. The URL can name the asset or, for an upload, its stored file. A URL that
 * is already signed, or is not ours, is returned unchanged.
 */
export const resolveLibraryMediaUrl = traced(
  'resolveLibraryMediaUrl',
  async (
    deps: ProcessingMediaUrlDeps,
    organizationId: string,
    mediaUrl: string,
  ): Promise<string> => {
    const endpoint = deps.configService?.ingredientsEndpoint;
    if (!endpoint || !mediaUrl.startsWith(endpoint)) return mediaUrl;
    const [, category, name] =
      LIBRARY_MEDIA_PATH_PATTERN.exec(mediaUrl.slice(endpoint.length)) ?? [];
    if (!category || !name) return mediaUrl;
    const media = await deps.authorizedMediaUrls?.findStoredMedia(
      organizationId,
      name,
      `ingredients/${category}/${name}`,
    );
    if (deps.configService?.isAuthorizedMediaDeliveryEnabled)
      return issueAuthorizedUrl(
        deps.authorizedMediaUrls,
        organizationId,
        media?.id ?? name,
      );
    return media
      ? storedMediaUrl(deps.configService, media, category)
      : mediaUrl;
  },
);

/**
 * URL a provider fetches a stored asset from: an authorized grant when
 * authorized delivery is on, a storage URL from the files client otherwise.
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

/**
 * URL our own services read a stored object from. Its public URL answers 403
 * while authorized delivery is on, so the exact key is signed; otherwise the
 * public URL is kept, because a self-hosted storage host may not be reachable.
 */
export const resolveStoredObjectUrl = traced(
  'resolveStoredObjectUrl',
  async (
    configService: Pick<ConfigService, 'isAuthorizedMediaDeliveryEnabled'>,
    filesClientService: Pick<
      FilesClientService,
      'getPresignedDownloadUrlForObjectKey'
    >,
    objectKey: string,
    publicUrl: string,
  ): Promise<string> =>
    configService.isAuthorizedMediaDeliveryEnabled
      ? filesClientService.getPresignedDownloadUrlForObjectKey(objectKey)
      : publicUrl,
);
