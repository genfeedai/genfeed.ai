import type { AgentToolResult } from '@genfeedai/contracts/interfaces';
import { describe, expect, it, vi } from 'vitest';
import { firstPaymentRefusal } from './mcp-first-payment-refusal.util';

const logger = { warn: vi.fn() };

const refused: AgentToolResult = {
  creditsUsed: 0,
  error: 'Insufficient credits: 12 required, 0 available',
  success: false,
};

function clientFor(account: AgentToolResult | Error) {
  return {
    executeAgentTool: vi.fn(async () => {
      if (account instanceof Error) throw account;
      return account;
    }),
  };
}

const neverPaid: AgentToolResult = {
  creditsUsed: 0,
  data: { profile: { needsFirstPayment: true, organizationSlug: 'acme' } },
  success: true,
};
const paid: AgentToolResult = {
  creditsUsed: 0,
  data: { profile: {} },
  success: true,
};

describe('firstPaymentRefusal', () => {
  it('gives an organization that never paid the first-payment link instead of a top-up', async () => {
    const result = await firstPaymentRefusal(
      refused,
      'generate_media',
      clientFor(neverPaid),
      logger,
    );
    expect(result?.isError).toBe(true);
    expect(result?.structuredContent).toMatchObject({
      code: 'insufficient_credits',
      nextStepUrl: expect.stringContaining(
        '/onboarding/plans?organization=acme',
      ),
    });
    expect(result?.content[0].text).toContain('first payment');
    expect(result?.content[0].text).toContain('Pay $5');
  });

  it('leaves the refusal alone for an organization that has paid', async () => {
    expect(
      await firstPaymentRefusal(
        refused,
        'generate_media',
        clientFor(paid),
        logger,
      ),
    ).toBeNull();
  });

  it('does not look the account up for a failure that is not about credits', async () => {
    const client = clientFor(neverPaid);
    expect(
      await firstPaymentRefusal(
        { creditsUsed: 0, error: 'Brand not found', success: false },
        'generate_media',
        client,
        logger,
      ),
    ).toBeNull();
    expect(client.executeAgentTool).not.toHaveBeenCalled();
  });

  it('does not look the account up for a call that worked or for get_account', async () => {
    const client = clientFor(neverPaid);
    expect(
      await firstPaymentRefusal(
        { creditsUsed: 0, data: {}, success: true },
        'generate_media',
        client,
        logger,
      ),
    ).toBeNull();
    expect(
      await firstPaymentRefusal(refused, 'get_account', client, logger),
    ).toBeNull();
    expect(client.executeAgentTool).not.toHaveBeenCalled();
  });

  it('keeps the refusal as it was when the account lookup fails', async () => {
    expect(
      await firstPaymentRefusal(
        refused,
        'generate_media',
        clientFor(new Error('down')),
        logger,
      ),
    ).toBeNull();
    expect(logger.warn).toHaveBeenCalled();
  });
});
