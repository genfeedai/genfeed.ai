import type {
  IPublicYoutubeLongFormToolResult,
  PublicYoutubeLongFormOutputType,
} from '@genfeedai/contracts/interfaces';
import { loadPublicService } from '@website-src/api/load-public-service';

/**
 * The long-form tool's API calls, imported when the visitor submits.
 *
 * The page used to mount the Better Auth client to learn whether the visitor
 * was signed in, and import the API services, before anyone had chosen a video.
 * The session is read here instead, at the moment it decides which endpoint to
 * call: signed-in visitors keep their output in their workspace, everyone else
 * gets the free preview.
 */
async function loadSignedInService() {
  const { getSignedInBetterAuthToken } = await import('@genfeedai/auth-client');
  const token = await getSignedInBetterAuthToken();

  if (!token) {
    return null;
  }

  const { YoutubeLongFormService } = await import(
    '@services/content/youtube-long-form.service'
  );
  return YoutubeLongFormService.getInstance(token);
}

export async function createLongForm(
  uploadToken: string,
  outputType: PublicYoutubeLongFormOutputType,
): Promise<IPublicYoutubeLongFormToolResult> {
  const signedInService = await loadSignedInService();

  if (signedInService) {
    return signedInService.create(uploadToken, outputType);
  }

  return (await loadPublicService()).createPublicYoutubeLongForm(
    uploadToken,
    outputType,
  );
}
