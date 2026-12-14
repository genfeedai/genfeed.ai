import type { LoggerService } from '@libs/logger/logger.service';
import type { ConfigService } from '@mcp/config/config.service';
import { createCardApprovalProofs } from '@mcp/services/mcp-card-approval-proof.util';
import { createCardDirectAnswers } from '@mcp/services/mcp-card-direct-answer.util';
import type { PostHogAnalyticsService } from '@mcp/services/posthog-analytics.service';
import { StreamableHttpService } from '@mcp/services/streamable-http.service';
import type { HttpService } from '@nestjs/axios';
import { of, throwError } from 'rxjs';

const { registries, toolCall } = vi.hoisted(() => ({
  registries: [] as Array<{
    args: unknown[];
    handleToolCall: ReturnType<typeof vi.fn>;
  }>,
  toolCall: { error: undefined as Error | undefined },
}));

vi.mock('@mcp/services/client.service', () => ({
  ClientService: class MockClientService {
    setBearerToken = vi.fn();
  },
}));

vi.mock('@mcp/services/tool-registry.service', () => ({
  ToolRegistryService: class MockToolRegistryService {
    handleToolCall = vi.fn(async () => {
      if (toolCall.error) throw toolCall.error;
      return { content: [{ text: 'Approved.', type: 'text' }] };
    });
    constructor(...args: unknown[]) {
      registries.push({ args, handleToolCall: this.handleToolCall });
    }
  },
}));

const SERVICE_KEY = 'service-key';
const session = {
  accessMode: 'claude' as const,
  apiKeyId: 'parent-key',
  organizationId: 'org-1',
  role: 'user' as const,
  routeAccessMode: 'claude' as const,
  userId: 'user-1',
};

function makeService(isEnabled = true) {
  const httpService = {
    delete: vi.fn().mockReturnValue(of({ status: 204 })),
    post: vi
      .fn()
      .mockReturnValue(
        of({ data: { expiresAt: 'later', key: 'gf_child', keyId: 'child-1' } }),
      ),
  };
  const config: Record<string, string> = {
    GENFEEDAI_API_KEY: SERVICE_KEY,
    GENFEEDAI_API_URL: 'http://api.test',
    MCP_CARD_DIRECT_ANSWER: String(isEnabled),
  };
  const configService = {
    get: (name: string) => config[name],
  };
  const logger = { error: vi.fn(), log: vi.fn(), warn: vi.fn() };
  const service = new StreamableHttpService(
    logger as unknown as LoggerService,
    httpService as unknown as HttpService,
    configService as unknown as ConfigService,
    {} as PostHogAnalyticsService,
  );
  return { httpService, logger, service };
}

function capability(reviewDigest?: string) {
  return createCardDirectAnswers(
    SERVICE_KEY,
    'https://mcp.test/card/approval',
    session,
  )?.mint('apr-1', reviewDigest).capability;
}

describe('StreamableHttpService.handleCardAnswer', () => {
  beforeEach(() => {
    registries.length = 0;
    toolCall.error = undefined;
  });

  it('answers the approval with a key scoped to it, then revokes the key', async () => {
    const { httpService, service } = makeService();

    const reply = await service.handleCardAnswer(
      JSON.stringify({
        capability: capability('digest'),
        decision: 'approve',
        excludedIndexes: [1],
        organization: 'acme',
      }),
    );

    expect(reply.status).toBe(200);
    expect(httpService.post).toHaveBeenCalledWith(
      'http://api.test/v1/internal/mcp-approvals/apr-1/card-sessions',
      { apiKeyId: 'parent-key', userId: 'user-1' },
      expect.objectContaining({
        headers: { Authorization: `Bearer ${SERVICE_KEY}` },
      }),
    );
    const registry = registries.at(-1);
    // The registry runs as the member, on the scoped key, with the grant's role.
    expect(registry?.args[2]).toBe('user');
    expect(registry?.args[4]).toBe('claude');
    const call = registry?.handleToolCall.mock.calls[0]?.[0];
    expect(call).toMatchObject({
      arguments: {
        approvalId: 'apr-1',
        decision: 'approve',
        excludedIndexes: [1],
        organization: 'acme',
      },
      name: 'answer_approval',
    });
    expect(
      createCardApprovalProofs(SERVICE_KEY, { userId: 'user-1' })?.verify(
        'apr-1',
        call.arguments.cardProof,
      ),
    ).toEqual({ reviewDigest: 'digest' });
    expect(httpService.delete).toHaveBeenCalledWith(
      'http://api.test/v1/internal/mcp-approvals/card-sessions/child-1',
      expect.anything(),
    );
  });

  it('refuses a forged capability without asking the API', async () => {
    const { httpService, service } = makeService();

    const reply = await service.handleCardAnswer(
      JSON.stringify({ capability: 'forged.sig', decision: 'approve' }),
    );

    expect(reply.status).toBe(401);
    expect(httpService.post).not.toHaveBeenCalled();
  });

  it('refuses when the API will not scope a key to the approval', async () => {
    const { httpService, service } = makeService();
    httpService.post.mockReturnValue(throwError(() => new Error('403')));

    const reply = await service.handleCardAnswer(
      JSON.stringify({ capability: capability(), decision: 'approve' }),
    );

    expect(reply.status).toBe(401);
    expect(registries).toHaveLength(0);
  });

  it('is not served while the flag is off', async () => {
    const { httpService, service } = makeService(false);

    const reply = await service.handleCardAnswer(
      JSON.stringify({ capability: capability(), decision: 'approve' }),
    );

    expect(reply.status).toBe(404);
    expect(httpService.post).not.toHaveBeenCalled();
  });

  it('revokes the key even when the answer fails', async () => {
    const { httpService, service } = makeService();
    toolCall.error = new Error('boom');

    await expect(
      service.handleCardAnswer(
        JSON.stringify({ capability: capability(), decision: 'approve' }),
      ),
    ).rejects.toThrow('boom');
    expect(httpService.delete).toHaveBeenCalled();
  });
});
