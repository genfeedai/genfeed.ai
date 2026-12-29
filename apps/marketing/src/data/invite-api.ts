import { EnvironmentService } from '@services/core/environment.service';

/** The API address of a private link. The token is the credential: never log it. */
export function invitePreviewUrl(
  token: string,
  suffix: '' | '/claim' = '',
): string {
  return `${EnvironmentService.apiEndpoint}/public/previews/${encodeURIComponent(token)}${suffix}`;
}
