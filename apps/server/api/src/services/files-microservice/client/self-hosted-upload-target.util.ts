import { readFilesServiceKey } from '@libs/auth/files-service-key';
import {
  FILES_UPLOAD_TOKEN_QUERY_PARAM,
  type FilesUploadGrant,
  signFilesUploadToken,
} from '@libs/auth/files-upload-token';
import type { ConfigService } from '@libs/config/config.service';

/** The files service's JSON body limit, for an upload with no tighter cap. */
const SELF_HOSTED_UPLOAD_MAX_BYTES = 100 * 1024 * 1024;

/**
 * Where a client posts a self-hosted upload. The token signed into the URL is
 * what lets it in: the client holds no service key. None is added when no key
 * is configured, which the files service allows in development only.
 */
export function selfHostedUploadTarget(
  filesServiceUrl: string,
  configService: ConfigService,
  {
    maxBytes = SELF_HOSTED_UPLOAD_MAX_BYTES,
    ...upload
  }: Omit<FilesUploadGrant, 'maxBytes'> & { maxBytes?: number },
) {
  const localKey = `ingredients/${upload.type}/${upload.key}`;
  const uploadUrl = `${filesServiceUrl}/v1/files/upload`;
  const serviceKey = readFilesServiceKey((name) => configService.get(name));
  const query = serviceKey
    ? `?${FILES_UPLOAD_TOKEN_QUERY_PARAM}=${signFilesUploadToken({ ...upload, maxBytes }, serviceKey)}`
    : '';

  return {
    publicUrl: `/local/${localKey}`,
    s3Key: localKey,
    uploadMethod: 'POST_JSON' as const,
    uploadUrl: `${uploadUrl}${query}`,
  };
}
