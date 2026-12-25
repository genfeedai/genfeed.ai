import type { FilesClientService } from '@api/services/files-microservice/client/files-client.service';
import { traced } from '@libs/tracing/traced';

const PROVIDER_SOURCE_KEY_PREFIX = 'provider-inputs';

type NamedSourceFiles = Pick<
  FilesClientService,
  'copyInS3' | 'getPresignedDownloadUrlForObjectKey'
>;

export interface ProviderVideoSourceAsset {
  id: string;
  objectKey?: string | null;
  storageKey: string;
  storageType: string;
}

async function presignNamedCopy(
  files: NamedSourceFiles,
  asset: ProviderVideoSourceAsset,
  namedKey: string,
): Promise<string> {
  if (asset.objectKey) {
    await files.copyInS3(asset.objectKey, namedKey);
  } else {
    await files.copyInS3(asset.storageKey, namedKey, asset.storageType);
  }
  return files.getPresignedDownloadUrlForObjectKey(namedKey);
}

/**
 * A presigned URL for an `.mp4`-named copy of a stored video.
 *
 * Topaz and Kling read the source container from the URL path. Stored videos
 * live under extensionless keys, so Topaz rejects them with
 * "`source.container` is required" and Kling with "Got no extension". A
 * Replicate Files-API URL is rejected too. The copy keeps the stored content
 * type, and its key is deterministic, so repeat runs overwrite one object per
 * video.
 */
export const presignNamedProviderVideoSource = traced(
  'presignNamedProviderVideoSource',
  (files: NamedSourceFiles, asset: ProviderVideoSourceAsset): Promise<string> =>
    presignNamedCopy(
      files,
      asset,
      `${PROVIDER_SOURCE_KEY_PREFIX}/videos/${asset.id}.mp4`,
    ),
);

/** The same for a stored voice or sound, named after the format it is stored in. */
export const presignNamedProviderAudioSource = traced(
  'presignNamedProviderAudioSource',
  (
    files: NamedSourceFiles,
    asset: ProviderVideoSourceAsset,
    extension: 'mp3' | 'wav',
  ): Promise<string> =>
    presignNamedCopy(
      files,
      asset,
      `${PROVIDER_SOURCE_KEY_PREFIX}/audios/${asset.id}.${extension}`,
    ),
);
