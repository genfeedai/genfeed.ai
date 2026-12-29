import { loadPublicService } from '@website-src/api/load-public-service';

/**
 * Uploads one visitor video for a free tool and returns the token that names
 * it. Both clients load on submit, keeping them off the page's first load.
 */
export async function uploadToolVideo(
  file: File,
  onProgress: (percent: number) => void,
): Promise<string> {
  const [publicService, { uploadFileToSignedUrl }] = await Promise.all([
    loadPublicService(),
    import('@services/content/signed-upload'),
  ]);
  const upload = await publicService.createPublicToolUpload(file);
  await uploadFileToSignedUrl(file, upload.uploadUrl, onProgress, {
    key: upload.id,
    type: 'videos',
  });
  return upload.uploadToken;
}
