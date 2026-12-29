import { buildAgentTurnIdempotencyKey } from '@api/services/agent-orchestrator/agent-turn-acceptance.service';
import { BotChatThreadsService } from '@api/services/bot-gateway/chat/bot-chat-threads.service';
import { AgentThreadStatus } from '@genfeedai/contracts';
import { asConfigService } from '@libs/config/config.mock';
import { asPrismaService } from '@libs/prisma/prisma.mock';
import { describe, expect, it, vi } from 'vitest';

const owner = { organizationId: 'org-1', userId: 'user-1' };

function setup(appUrl: string | undefined = 'https://app.example/') {
  const agentThread = { findFirst: vi.fn() };
  const organization = { findFirst: vi.fn() };
  const workflowExecution = { findFirst: vi.fn() };
  const service = new BotChatThreadsService(
    asPrismaService({ agentThread, organization, workflowExecution }),
    asConfigService({ get: () => appUrl }),
  );
  return { agentThread, organization, service, workflowExecution };
}

describe('BotChatThreadsService', () => {
  it("reads only the person's own thread in their organization", async () => {
    const { agentThread, service } = setup();
    agentThread.findFirst.mockResolvedValue({
      contextVersion: 3,
      status: null,
    });

    expect(await service.find(owner, 'thread-1')).toEqual({
      contextVersion: 3,
    });
    expect(agentThread.findFirst.mock.calls[0]?.[0].where).toEqual({
      id: 'thread-1',
      isDeleted: false,
      organizationId: 'org-1',
      userId: 'user-1',
    });
  });

  it.each([null, { contextVersion: 3, status: AgentThreadStatus.ARCHIVED }])(
    'does not continue a thread that is gone or archived (%j)',
    async (thread) => {
      const { agentThread, service } = setup();
      agentThread.findFirst.mockResolvedValue(thread);

      expect(await service.find(owner, 'thread-1')).toBeNull();
    },
  );

  it('finds the turn a message already started', async () => {
    const { service, workflowExecution } = setup();
    workflowExecution.findFirst
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce({ threadId: null })
      .mockResolvedValueOnce({ threadId: 'thread-1' });

    expect(await service.findStartedTurn(owner, 'request-1')).toBeUndefined();
    expect(await service.findStartedTurn(owner, 'request-1')).toEqual({});
    expect(await service.findStartedTurn(owner, 'request-1')).toEqual({
      threadId: 'thread-1',
    });
    expect(workflowExecution.findFirst.mock.calls[0]?.[0].where).toEqual({
      idempotencyKey: buildAgentTurnIdempotencyKey(
        'org-1',
        'user-1',
        'request-1',
      ),
      isDeleted: false,
      organizationId: 'org-1',
    });
  });

  it('links to the same conversation in the web app', async () => {
    const { organization, service } = setup();
    organization.findFirst.mockResolvedValue({ slug: 'acme' });

    expect(await service.link('org-1', 'thread-1')).toEqual({
      label: 'Open in Genfeed',
      url: 'https://app.example/acme/~/agent/thread-1',
    });
  });

  it('sends no link without an app address or organization', async () => {
    const withoutAddress = setup('');
    withoutAddress.organization.findFirst.mockResolvedValue({ slug: 'acme' });
    const withoutOrganization = setup();
    withoutOrganization.organization.findFirst.mockResolvedValue(null);

    expect(
      await withoutAddress.service.link('org-1', 'thread-1'),
    ).toBeUndefined();
    expect(
      await withoutOrganization.service.link('org-1', 'thread-1'),
    ).toBeUndefined();
  });
});
