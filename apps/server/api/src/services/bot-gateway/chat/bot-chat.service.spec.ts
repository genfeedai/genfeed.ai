import type { AgentOrchestratorService } from '@api/services/agent-orchestrator/agent-orchestrator.service';
import type { AgentTurnAcceptanceService } from '@api/services/agent-orchestrator/agent-turn-acceptance.service';
import type { BotAccountLinksService } from '@api/services/bot-account-links/bot-account-links.service';
import type { ResolvedBotAccountLink } from '@api/services/bot-account-links/interfaces/bot-account-link.interface';
import { BotChatService } from '@api/services/bot-gateway/chat/bot-chat.service';
import type {
  BotChatMessage,
  BotChatNotice,
  BotChatPendingCard,
  BotChatPress,
} from '@api/services/bot-gateway/chat/bot-chat.types';
import type { BotChatAnswersService } from '@api/services/bot-gateway/chat/bot-chat-answers.service';
import type { BotChatButtonsService } from '@api/services/bot-gateway/chat/bot-chat-buttons.service';
import type { BotChatThreadsService } from '@api/services/bot-gateway/chat/bot-chat-threads.service';
import type { BotChatTransportsService } from '@api/services/bot-gateway/chat/bot-chat-transports.service';
import type { CacheService } from '@api/services/cache/cache.service';
import { CredentialPlatform } from '@genfeedai/contracts';
import { createMockLogger } from '@libs/logger/logger.mock';
import { ConflictException, HttpException } from '@nestjs/common';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const platform = CredentialPlatform.TELEGRAM;
const message: BotChatMessage = {
  messageId: '7',
  platform,
  remoteUserId: '42',
  text: 'Make a post about bikes',
};
const press: BotChatPress = {
  data: 'abcdefghijkl:0',
  messageId: '8',
  platform,
  pressId: 'press-1',
  remoteUserId: '42',
};
const link: ResolvedBotAccountLink = {
  brandId: 'brand-1',
  linkId: 'link-1',
  organizationId: 'org-1',
  userId: 'user-1',
};
const card: BotChatPendingCard = {
  actions: [
    {
      action: 'confirm_mutation',
      kind: 'ui_action',
      label: 'Approve',
      payload: { approvalId: 'approval-1' },
    },
  ],
  contextVersion: 3,
  linkId: 'link-1',
  organizationId: 'org-1',
  threadId: 'thread-1',
  userId: 'user-1',
};

describe('BotChatService', () => {
  const accountLinks = {
    resolve: vi.fn(),
    setConversation: vi.fn(),
    startFromChat: vi.fn(),
  };
  const agentTurns = { accept: vi.fn() };
  const agent = { handleThreadUiAction: vi.fn() };
  const answers = { answer: vi.fn(), findOpenQuestion: vi.fn() };
  const buttons = {
    peek: vi.fn(),
    read: vi.fn(),
    restore: vi.fn(),
    take: vi.fn(),
  };
  const threads = { find: vi.fn(), findStartedTurn: vi.fn() };
  const transport = {
    acknowledgePress: vi.fn(),
    platform,
    removeButtons: vi.fn(),
    sendMedia: vi.fn(),
    sendText: vi.fn(),
    showTyping: vi.fn(),
  };
  const cache = { withLock: vi.fn() };
  /** What the person reads in the chat, in order. */
  let received: unknown[][];
  /** The short notices shown on a pressed button. */
  let notices: string[];
  /** Presses whose buttons are gone from the chat. */
  let closed: BotChatPress[];
  let turns: { principal: unknown; request: unknown }[];
  let approvals: { principal: unknown; request: unknown }[];
  let recordedAnswers: { principal: unknown; answer: unknown }[];
  /** The thread each link was moved to. */
  let conversations: { linkId: string; threadId?: string | null }[];
  /** Cards that can be pressed again. */
  let restored: Map<string, BotChatPendingCard>;
  let service: BotChatService;

  beforeEach(() => {
    vi.resetAllMocks();
    received = [];
    notices = [];
    closed = [];
    turns = [];
    approvals = [];
    recordedAnswers = [];
    conversations = [];
    restored = new Map();
    accountLinks.resolve.mockResolvedValue(link);
    accountLinks.setConversation.mockImplementation(
      async (
        { linkId }: ResolvedBotAccountLink,
        conversation: { threadId?: string | null },
      ) => {
        conversations.push({ linkId, ...conversation });
      },
    );
    agentTurns.accept.mockImplementation(
      async (request: unknown, principal: unknown) => {
        turns.push({ principal, request });
        return { threadId: 'thread-new' };
      },
    );
    agent.handleThreadUiAction.mockImplementation(
      async (request: unknown, principal: unknown) => {
        approvals.push({ principal, request });
      },
    );
    answers.answer.mockImplementation(
      async (principal: unknown, answer: { answer: string }) => {
        recordedAnswers.push({ answer, principal });
        return `Selected answer: ${answer.answer}`;
      },
    );
    buttons.restore.mockImplementation(
      async (token: string, pending: BotChatPendingCard) => {
        restored.set(token, pending);
      },
    );
    transport.acknowledgePress.mockImplementation(
      async (_press: BotChatPress, notice: BotChatNotice) => {
        notices.push(notice.text);
      },
    );
    transport.removeButtons.mockImplementation(async (done: BotChatPress) => {
      closed.push(done);
    });
    transport.sendText.mockImplementation(async (...sent: unknown[]) => {
      received.push(sent);
    });
    buttons.read.mockReturnValue({ index: 0, token: 'abcdefghijkl' });
    buttons.peek.mockResolvedValue(card);
    buttons.take.mockResolvedValue(card);
    cache.withLock.mockImplementation(
      (_key: string, run: () => Promise<unknown>) => run(),
    );
    service = new BotChatService(
      accountLinks as unknown as BotAccountLinksService,
      agentTurns as unknown as AgentTurnAcceptanceService,
      agent as unknown as AgentOrchestratorService,
      answers as unknown as BotChatAnswersService,
      buttons as unknown as BotChatButtonsService,
      threads as unknown as BotChatThreadsService,
      { get: () => transport } as unknown as BotChatTransportsService,
      cache as unknown as CacheService,
      createMockLogger(),
    );
  });

  describe('a message', () => {
    it('offers to connect an account that is not linked, and runs nothing', async () => {
      accountLinks.resolve.mockResolvedValue(null);
      accountLinks.startFromChat.mockResolvedValue({
        url: 'https://app.example/connect/1',
      });

      await service.handleMessage(message);

      expect(received).toEqual([
        [
          '42',
          expect.stringContaining('Connect your Telegram account'),
          {
            link: {
              label: 'Connect to Genfeed',
              url: 'https://app.example/connect/1',
            },
          },
        ],
      ]);
      expect(turns).toEqual([]);
    });

    it('opens a thread for the linked person and keeps it', async () => {
      await service.handleMessage(message);

      expect(turns).toEqual([
        {
          principal: expect.objectContaining({
            organizationId: 'org-1',
            userId: 'user-1',
          }),
          request: {
            brandId: 'brand-1',
            clientRequestId: 'bot-chat:telegram:42:7',
            content: 'Make a post about bikes',
            hostSupportsApproval: true,
          },
        },
      ]);
      expect(conversations).toEqual([
        { linkId: 'link-1', threadId: 'thread-new' },
      ]);
    });

    it('marks the turn and its card presses as started in a chat app, outside the Genfeed app', async () => {
      await service.handleMessage(message);
      await service.handlePress(press);

      const chatApp = {
        generationEntry: {
          attribution: 'server_verified',
          channel: 'chat_app',
        },
      };
      expect(turns[0]?.principal).toMatchObject(chatApp);
      expect(approvals[0]?.principal).toMatchObject(chatApp);
    });

    it('continues the thread the chat is in', async () => {
      accountLinks.resolve.mockResolvedValue({ ...link, threadId: 'thread-1' });
      threads.find.mockResolvedValue({ contextVersion: 3 });

      await service.handleMessage(message);

      expect(turns.map(({ request }) => request)).toEqual([
        {
          clientRequestId: 'bot-chat:telegram:42:7',
          content: 'Make a post about bikes',
          expectedContextVersion: 3,
          hostSupportsApproval: true,
          threadId: 'thread-1',
        },
      ]);
      expect(conversations).toEqual([]);
    });

    it('answers the question the thread waits on', async () => {
      accountLinks.resolve.mockResolvedValue({ ...link, threadId: 'thread-1' });
      threads.find.mockResolvedValue({ contextVersion: 3 });
      answers.findOpenQuestion.mockResolvedValue('request-1');

      await service.handleMessage(message);

      expect(recordedAnswers).toEqual([
        {
          principal: expect.objectContaining({ userId: 'user-1' }),
          answer: {
            answer: 'Make a post about bikes',
            contextVersion: 3,
            requestId: 'request-1',
            threadId: 'thread-1',
          },
        },
      ]);
      expect(turns[0]?.request).toMatchObject({
        content: 'Selected answer: Make a post about bikes',
        threadId: 'thread-1',
      });
    });

    it('opens a new thread when the old one can take no message', async () => {
      accountLinks.resolve.mockResolvedValue({ ...link, threadId: 'thread-1' });
      threads.find.mockResolvedValue(null);

      await service.handleMessage(message);

      expect(conversations).toEqual([
        { linkId: 'link-1', threadId: 'thread-new' },
      ]);
    });

    it('starts one turn when the chat app delivers it twice', async () => {
      threads.findStartedTurn.mockResolvedValue({ threadId: 'thread-1' });

      await service.handleMessage(message);

      expect(turns).toEqual([]);
      // The first delivery stopped before it kept its thread.
      expect(conversations).toEqual([
        { linkId: 'link-1', threadId: 'thread-1' },
      ]);
    });

    it('asks for a new delivery while another message opens the thread', async () => {
      cache.withLock.mockResolvedValue(null);

      await expect(service.handleMessage(message)).rejects.toMatchObject({
        status: 503,
      });
      expect(received).toEqual([]);
    });

    it('does not open a second thread after waiting for the first', async () => {
      accountLinks.resolve
        .mockResolvedValueOnce(link)
        .mockResolvedValueOnce({ ...link, threadId: 'thread-1' });

      await expect(service.handleMessage(message)).rejects.toMatchObject({
        status: 503,
      });
      expect(turns).toEqual([]);
    });

    it('tells the person why Genfeed refused', async () => {
      agentTurns.accept.mockRejectedValue(
        new HttpException({ detail: 'You have no credits left.' }, 402),
      );

      await service.handleMessage(message);

      expect(received).toEqual([['42', 'You have no credits left.']]);
      expect(conversations).toEqual([]);
    });

    it('lets the chat app deliver it again after a failure', async () => {
      agentTurns.accept.mockRejectedValue(new Error('database is away'));

      await expect(service.handleMessage(message)).rejects.toThrow(
        'database is away',
      );
      expect(received).toEqual([]);
    });

    it.each([
      ['linked', true],
      ['not linked', false],
    ])(
      'tells a person who asks for help how to reach a person (%s)',
      async (_, isLinked) => {
        if (!isLinked) accountLinks.resolve.mockResolvedValue(null);

        for (const text of ['help', '/help', 'Support?', ' HUMAN ']) {
          await service.handleMessage({ ...message, text });
        }

        expect(received).toHaveLength(4);
        for (const [to, text] of received) {
          expect(to).toBe('42');
          expect(text).toContain('support@genfeed.ai');
        }
        expect(turns).toEqual([]);
        expect(accountLinks.startFromChat).not.toHaveBeenCalled();
      },
    );

    it('lets the agent answer a message that only mentions help', async () => {
      await service.handleMessage({ ...message, text: 'help me write a post' });

      expect(turns).toHaveLength(1);
    });

    it('says it reads text only', async () => {
      await service.handleMessage({ ...message, text: '' });

      expect(received).toEqual([
        ['42', 'I can only read text messages here for now.'],
      ]);
      expect(turns).toEqual([]);
    });

    it('does not fail an accepted turn over the typing notice', async () => {
      transport.showTyping.mockRejectedValue(new Error('429'));

      await expect(service.handleMessage(message)).resolves.toBeUndefined();
    });
  });

  describe('a button press', () => {
    it('runs the approval as the linked person and closes the card', async () => {
      await service.handlePress(press);

      expect(approvals).toEqual([
        {
          principal: expect.objectContaining({
            organizationId: 'org-1',
            userId: 'user-1',
          }),
          request: {
            action: 'confirm_mutation',
            clientRequestId: 'bot-chat:telegram:42:abcdefghijkl',
            expectedContextVersion: 3,
            payload: { approvalId: 'approval-1' },
            threadId: 'thread-1',
          },
        },
      ]);
      expect(notices).toEqual(['Approve']);
      expect(closed).toEqual([press]);
    });

    it('records the picked option and lets the agent go on', async () => {
      buttons.take.mockResolvedValue({
        ...card,
        actions: [
          {
            kind: 'answer',
            label: 'Reel',
            optionId: 'option-1',
            requestId: 'request-1',
            text: 'Reel',
          },
        ],
      });

      await service.handlePress(press);

      expect(recordedAnswers[0]?.answer).toEqual({
        answer: 'Reel',
        contextVersion: 3,
        optionId: 'option-1',
        requestId: 'request-1',
        threadId: 'thread-1',
      });
      expect(turns[0]?.request).toMatchObject({
        content: 'Selected answer: Reel',
        threadId: 'thread-1',
      });
    });

    it.each([
      ['an unlinked account', null],
      ['an account linked anew', { ...link, linkId: 'link-2' }],
      ['another person', { ...link, userId: 'user-2' }],
      ['another organization', { ...link, organizationId: 'org-2' }],
    ])(
      'does nothing for %s, and keeps the card for its owner',
      async (_, current) => {
        let kept: BotChatPendingCard | null = card;
        buttons.peek.mockImplementation(async () => kept);
        buttons.take.mockImplementation(async () => {
          const taken = kept;
          kept = null;
          return taken;
        });
        accountLinks.resolve.mockResolvedValue(current);

        await service.handlePress(press);

        expect(approvals).toEqual([]);
        expect(notices).toEqual([
          'This button no longer works. Write to me to go on.',
        ]);
        expect(closed).toEqual([]);

        accountLinks.resolve.mockResolvedValue(link);
        await service.handlePress(press);

        expect(approvals).toHaveLength(1);
      },
    );

    it.each([
      ['a made-up token', () => buttons.read.mockReturnValue(null)],
      ['a used card', () => buttons.peek.mockResolvedValue(null)],
      ['a card used meanwhile', () => buttons.take.mockResolvedValue(null)],
      [
        'an unknown button',
        () => buttons.read.mockReturnValue({ index: 9, token: 'abcdefghijkl' }),
      ],
    ])('does nothing for %s', async (_, arrange) => {
      arrange();

      await service.handlePress(press);

      expect(approvals).toEqual([]);
    });

    it('does not act on an expired card', async () => {
      buttons.take.mockResolvedValue({
        ...card,
        validUntil: '2020-01-01T00:00:00.000Z',
      });

      await service.handlePress(press);

      expect(approvals).toEqual([]);
      expect(received).toEqual([
        ['42', 'This has expired. Ask me again and I will prepare a new one.'],
      ]);
    });

    it('tells the person why Genfeed refused and does not offer it again', async () => {
      agent.handleThreadUiAction.mockRejectedValue(
        new ConflictException('The brand of this thread changed.'),
      );

      await service.handlePress(press);

      expect(received).toEqual([['42', 'The brand of this thread changed.']]);
      expect(restored.size).toBe(0);
    });

    it('keeps the button working after a failure', async () => {
      agent.handleThreadUiAction.mockRejectedValue(new Error('queue is away'));

      await expect(service.handlePress(press)).resolves.toBeUndefined();

      expect(restored).toEqual(new Map([['abcdefghijkl', card]]));
      expect(notices).toEqual([
        'Something went wrong. Please press the button again.',
      ]);
      expect(closed).toEqual([]);
    });
  });
});
