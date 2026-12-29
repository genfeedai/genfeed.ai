import { XPostingBillingGate } from '@api/common/subscriptions/x-posting-billing-gate.service';
import { CredentialPlatform } from '@genfeedai/contracts';
import { describe, expect, it } from 'vitest';

const { INSTAGRAM, TWITTER } = CredentialPlatform;

function check(
  balance: number,
  posts: Array<{ platform: CredentialPlatform; text: string }>,
) {
  const gate = new XPostingBillingGate({
    getOrganizationCreditsBalance: async () => balance,
  } as never);
  return gate.check({
    appUrl: 'https://app.genfeed.ai',
    organizationId: 'org-1',
    posts,
  });
}

describe('XPostingBillingGate', () => {
  it('lets every other platform through with an empty wallet', async () => {
    await expect(
      check(0, [{ platform: INSTAGRAM, text: 'Launch note' }]),
    ).resolves.toBeNull();
  });

  it('lets posts through when the wallet covers exactly all of them', async () => {
    await expect(
      check(6, [
        { platform: TWITTER, text: 'Launch note' },
        { platform: TWITTER, text: 'A reply' },
        { platform: INSTAGRAM, text: 'Not billed' },
      ]),
    ).resolves.toBeNull();
  });

  it('names the credits all posts need and the wallet holds', async () => {
    await expect(
      check(32, [
        { platform: TWITTER, text: 'Launch note' },
        { platform: TWITTER, text: 'New drop https://genfeed.ai/drop' },
      ]),
    ).resolves.toEqual({
      available: 32,
      code: 'x_posting_insufficient_credits',
      cost: 33,
      message:
        'Not enough credits to post to X. This needs 33 credits and you have 32. Posts with a link cost more than posts without one. Buy credits to publish: https://app.genfeed.ai/agent?settings=organization%2Fcredits',
      upgradeUrl:
        'https://app.genfeed.ai/agent?settings=organization%2Fcredits',
    });
  });
});
