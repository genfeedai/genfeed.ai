import { isPaidStartEnforced } from '@api/collections/credits/services/never-paid-state.util';
import type { PlatformSettingsService } from '@api/collections/platform-settings/services/platform-settings.service';
import { AGENT_SIGNUP_FEATURE_FLAG } from '@genfeedai/contracts/constants';
import { traced } from '@libs/tracing/traced';

/**
 * Whether agents may open workspaces and be given payment links: only where a
 * first payment exists, and only once an operator opens it. Closed while new
 * accounts need an invitation, because the person who pays may need one.
 */
export const isAgentSignupOpen = traced(
  'isAgentSignupOpen',
  async (
    platformSettings: Pick<PlatformSettingsService, 'getFeatureSettingsState'>,
  ): Promise<boolean> => {
    if (!isPaidStartEnforced()) {
      return false;
    }
    const { isResolved, settings } =
      await platformSettings.getFeatureSettingsState();
    return (
      isResolved &&
      !settings.isSignupInviteOnly &&
      settings.flags[AGENT_SIGNUP_FEATURE_FLAG] === true
    );
  },
);
