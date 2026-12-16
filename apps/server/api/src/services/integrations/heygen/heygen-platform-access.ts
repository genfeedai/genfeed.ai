import { isSelfHostedDeployment } from '@genfeedai/config';

/**
 * On Genfeed Cloud, HeyGen runs on each organization's own connected key. The
 * shared platform key path stays in the code but takes no new work while this
 * is `false`; renders it already accepted are still polled to completion.
 */
const CLOUD_PLATFORM_KEY_ENABLED: boolean = false;

/** On a self-hosted install `HEYGEN_KEY` is the operator's own key. */
export function isHeyGenPlatformKeyEnabled(): boolean {
  return CLOUD_PLATFORM_KEY_ENABLED || isSelfHostedDeployment();
}

export const HEYGEN_NOT_CONNECTED_MESSAGE =
  'Connect your HeyGen account in Settings → Integrations to use HeyGen.';
