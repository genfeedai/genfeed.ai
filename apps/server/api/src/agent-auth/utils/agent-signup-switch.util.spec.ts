import { isAgentSignupOpen } from '@api/agent-auth/utils/agent-signup-switch.util';
import type { PlatformSettingsService } from '@api/collections/platform-settings/services/platform-settings.service';
import { AGENT_SIGNUP_FEATURE_FLAG } from '@genfeedai/contracts/constants';

vi.mock('@api/collections/credits/services/never-paid-state.util', () => ({
  isPaidStartEnforced: () => true,
}));

const isOpen = (isEnabled: boolean, isSignupInviteOnly: boolean) =>
  isAgentSignupOpen({
    getFeatureSettingsState: async () => ({
      isResolved: true,
      settings: {
        flags: { [AGENT_SIGNUP_FEATURE_FLAG]: isEnabled },
        isSignupInviteOnly,
      },
    }),
  } as unknown as PlatformSettingsService);

describe('isAgentSignupOpen', () => {
  it('is open only while the flag is on and anyone may sign up', async () => {
    await expect(isOpen(true, false)).resolves.toBe(true);
    await expect(isOpen(false, false)).resolves.toBe(false);
    await expect(isOpen(true, true)).resolves.toBe(false);
  });
});
