import type {
  AgentRunAnsweredEvent,
  AgentRunAskedEvent,
  AgentRunFailedEvent,
} from '@api/services/agent-orchestrator/constants/agent-run-reply-event.constant';
import type { BotAccountLinksService } from '@api/services/bot-account-links/bot-account-links.service';
import type { BotChatPendingCard } from '@api/services/bot-gateway/chat/bot-chat.types';
import type { BotChatButtonsService } from '@api/services/bot-gateway/chat/bot-chat-buttons.service';
import { BotChatDeliveryService } from '@api/services/bot-gateway/chat/bot-chat-delivery.service';
import type { BotChatThreadsService } from '@api/services/bot-gateway/chat/bot-chat-threads.service';
import type { BotChatTransportsService } from '@api/services/bot-gateway/chat/bot-chat-transports.service';
import type { CacheService } from '@api/services/cache/cache.service';
import type { AuthorizedMediaUrlService } from '@api/services/media-urls/authorized-media-url.service';
import {
  CredentialPlatform,
  IngredientCategory,
  IngredientStatus,
} from '@genfeedai/contracts';
import { createMockLogger } from '@libs/logger/logger.mock';
import { asPrismaService } from '@libs/prisma/prisma.mock';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const run = {
  organizationId: 'org-1',
  runId: 'run-1',
  threadId: 'thread-1',
  userId: 'user-1',
};
const answered: AgentRunAnsweredEvent = {
  ...run,
  content: 'Here is **your** post.',
  kind: 'answered',
  uiActions: [],
};
const asked: AgentRunAskedEvent = {
  ...run,
  kind: 'asked',
  options: [{ id: 'option-1', label: 'Reel' }],
  prompt: 'Which format?',
  requestId: 'request-1',
  title: 'Format',
};
const failed: AgentRunFailedEvent = {
  ...run,
  error: 'The model is busy.',
  kind: 'failed',
};
const webLink = { label: 'Open in Genfeed', url: 'https://app.example/t' };
const link = {
  brandId: 'brand-1',
  linkId: 'link-1',
  organizationId: 'org-1',
  userId: 'user-1',
};
const finished = {
  ingredientId: 'ingredient-1',
  organizationId: 'org-1',
  outcome: 'settled' as const,
};

describe('BotChatDeliveryService', () => {
  const prisma = {
    ingredient: { findFirst: vi.fn() },
    workflowExecution: { findFirst: vi.fn() },
  };
  const accountLinks = { resolve: vi.fn() };
  const buttons = { save: vi.fn() };
  const threads = { find: vi.fn(), link: vi.fn() };
  const mediaUrls = { issueServerPublish: vi.fn() };
  const transport = { sendMedia: vi.fn(), sendText: vi.fn() };
  const ingredient = {
    category: IngredientCategory.IMAGE,
    id: 'ingredient-1',
    status: IngredientStatus.GENERATED,
    workflowExecutionId: 'run-1',
  };
  /** Everything the person sees in the chat, in order. */
  let received: unknown[][];
  let service: BotChatDeliveryService;

  beforeEach(() => {
    vi.resetAllMocks();
    received = [];
    const receive = async (...sent: unknown[]) => {
      received.push(sent);
    };
    transport.sendMedia.mockImplementation(receive);
    transport.sendText.mockImplementation(receive);
    const claimed = new Set<string>();
    prisma.workflowExecution.findFirst.mockResolvedValue({
      result: { metadata: { clientRequestId: 'bot-chat:telegram:42:7' } },
      threadId: 'thread-1',
      userId: 'user-1',
    });
    prisma.ingredient.findFirst.mockResolvedValue(ingredient);
    accountLinks.resolve.mockResolvedValue(link);
    threads.find.mockResolvedValue({ contextVersion: 3 });
    threads.link.mockResolvedValue(webLink);
    buttons.save.mockImplementation(async (card: BotChatPendingCard) =>
      card.actions.map(({ label }, index) => ({
        data: `token:${index}`,
        label,
      })),
    );
    mediaUrls.issueServerPublish.mockImplementation(
      async (organizationId: string, ids: string[]) =>
        new Map(
          ids.map((id) => [id, `https://cdn.example/${organizationId}/${id}`]),
        ),
    );
    service = new BotChatDeliveryService(
      asPrismaService(prisma),
      accountLinks as unknown as BotAccountLinksService,
      buttons as unknown as BotChatButtonsService,
      threads as unknown as BotChatThreadsService,
      {
        get: (platform: CredentialPlatform) =>
          platform === CredentialPlatform.TELEGRAM ? transport : undefined,
      } as unknown as BotChatTransportsService,
      mediaUrls as unknown as AuthorizedMediaUrlService,
      {
        claimOnce: async (key: string) => {
          if (claimed.has(key)) return 'duplicate';
          claimed.add(key);
          return 'claimed';
        },
      } as unknown as CacheService,
      createMockLogger(),
    );
  });

  describe('a reply', () => {
    it('brings the answer back to the chat as plain text', async () => {
      await service.handleRunReply(answered);

      expect(received).toEqual([['42', 'Here is your post.']]);
    });

    it('sends an approval with buttons bound to the link and thread', async () => {
      const expiresAt = new Date(Date.now() + 60_000).toISOString();

      await service.handleRunReply({
        ...answered,
        uiActions: [
          {
            data: {
              approvalId: 'approval-1',
              brandId: 'brand-1',
              expiresAt,
              items: [],
              sourceActionId: 'source-1',
              status: 'pending',
              summary: 'Create one post.',
            },
            id: 'action-1',
            title: 'Approve the post',
            type: 'mutation_approval_card',
          },
        ],
      });

      expect(buttons.save.mock.calls[0]?.[0]).toMatchObject({
        contextVersion: 3,
        linkId: 'link-1',
        organizationId: 'org-1',
        threadId: 'thread-1',
        userId: 'user-1',
        validUntil: expiresAt,
      });
      expect(received).toEqual([
        ['42', 'Here is your post.'],
        [
          '42',
          'Approve the post\n\nCreate one post.',
          {
            buttons: [
              { data: 'token:0', label: 'Approve' },
              { data: 'token:1', label: 'Decline' },
            ],
            link: webLink,
          },
        ],
      ]);
    });

    it('asks a question once, though the run also ends with it', async () => {
      await service.handleRunReply(asked);
      await service.handleRunReply({ ...answered, content: 'Which format?' });

      expect(received).toEqual([
        [
          '42',
          'Format\n\nWhich format?',
          { buttons: [{ data: 'token:0', label: 'Reel' }], link: webLink },
        ],
      ]);
    });

    it('says that a run failed', async () => {
      await service.handleRunReply(failed);

      expect(received).toEqual([
        [
          '42',
          'I could not finish this. The model is busy.',
          { link: webLink },
        ],
      ]);
    });

    it.each([
      ['a disconnected account', null],
      ['an account linked to someone else', { ...link, userId: 'user-2' }],
      ['another organization', { ...link, organizationId: 'org-2' }],
    ])('sends nothing to %s', async (_, current) => {
      accountLinks.resolve.mockResolvedValue(current);

      await service.handleRunReply(answered);

      expect(received).toEqual([]);
    });

    it.each([
      ['a web run', null],
      [
        'a chat app without a transport',
        { result: { metadata: { clientRequestId: 'bot-chat:twitter:42:7' } } },
      ],
      ['an unreadable id', { result: { metadata: { clientRequestId: 'x' } } }],
    ])('leaves %s alone', async (_, execution) => {
      prisma.workflowExecution.findFirst.mockResolvedValue(
        execution && { ...execution, threadId: null, userId: 'user-1' },
      );

      await service.handleRunReply(answered);

      expect(received).toEqual([]);
    });

    it('does not break the run when the chat app refuses', async () => {
      transport.sendText.mockRejectedValue(new Error('403 blocked'));

      await expect(service.handleRunReply(answered)).resolves.toBeUndefined();
    });
  });

  describe('finished media', () => {
    it('sends the file once', async () => {
      await service.handleOutputTerminal(finished);
      await service.handleOutputTerminal(finished);

      expect(received).toEqual([
        [
          '42',
          { kind: 'photo', url: 'https://cdn.example/org-1/ingredient-1' },
        ],
      ]);
    });

    it('says it is ready when the chat app does not take the file', async () => {
      prisma.ingredient.findFirst.mockResolvedValue({
        ...ingredient,
        category: IngredientCategory.VIDEO,
      });
      transport.sendMedia.mockRejectedValue(new Error('file is too big'));

      await service.handleOutputTerminal(finished);

      expect(received).toEqual([
        ['42', 'Your video is ready in Genfeed.', { link: webLink }],
      ]);
    });

    it('says that it failed', async () => {
      prisma.ingredient.findFirst.mockResolvedValue({
        ...ingredient,
        status: IngredientStatus.FAILED,
      });

      await service.handleOutputTerminal({ ...finished, outcome: 'released' });

      expect(received).toEqual([
        ['42', 'I could not finish this image.', { link: webLink }],
      ]);
    });

    it('says nothing about an expired hold or media of no run', async () => {
      await service.handleOutputTerminal({ ...finished, outcome: 'expired' });
      prisma.ingredient.findFirst.mockResolvedValue({
        ...ingredient,
        workflowExecutionId: null,
      });
      await service.handleOutputTerminal(finished);

      expect(received).toEqual([]);
    });
  });
});
