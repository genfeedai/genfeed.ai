import type { CredentialsService } from '@api/collections/credentials/services/credentials.service';
import type { BotChatService } from '@api/services/bot-gateway/chat/bot-chat.service';
import type {
  BotChatMessage,
  BotChatPress,
} from '@api/services/bot-gateway/chat/bot-chat.types';
import type { SlackChatTransport } from '@api/services/bot-gateway/chat/slack-chat.transport';
import { SlackChatEventsService } from '@api/services/bot-gateway/services/slack-chat-events.service';
import { CredentialPlatform } from '@genfeedai/contracts';
import { createMockLogger } from '@libs/logger/logger.mock';
import { asPrismaService } from '@libs/prisma/prisma.mock';
import { describe, expect, it } from 'vitest';

const MESSAGE: BotChatMessage = {
  messageId: 'Ev1',
  platform: CredentialPlatform.SLACK,
  remoteUserId: 'T1:U555',
  text: 'Write a post',
};
const PRESS: BotChatPress = {
  data: 'post-abcdefg:1',
  platform: CredentialPlatform.SLACK,
  pressId: 'trigger-1',
  remoteUserId: 'T1:U555',
};

/** Brands' connections, by id: two installed the app in workspace T1. */
const CONNECTIONS = [
  { externalId: 'T1', id: 'brand-a-slack', isDeleted: false },
  { externalId: 'T1', id: 'brand-b-slack', isDeleted: false },
  { externalId: 'T1', id: 'brand-c-old-slack', isDeleted: true },
  { externalId: 'T2', id: 'other-workspace', isDeleted: false },
];

/** What happened, in order, across Slack and the agent. */
function setup(read: {
  message?: BotChatMessage;
  press?: BotChatPress;
  uninstalled?: string;
}) {
  const steps: string[] = [];
  const removed: string[] = [];
  let isAgentDown = false;
  let isSlackDown = false;
  const chat = {
    pointToDirectMessages: async () => {
      steps.push('point');
    },
    readMention: () => null,
    readMessage: () => read.message ?? null,
    readPress: () => read.press ?? null,
    readUninstall: () => read.uninstalled ?? null,
    rememberPress: async () => {
      steps.push('remember');
    },
    sendText: async (to: string, text: string) => {
      if (isSlackDown) throw new Error('Slack is down');
      steps.push(`send ${to}: ${text}`);
    },
  };
  const botChat = {
    handleMessage: async () => {
      if (isAgentDown) throw new Error('agent down');
      steps.push('agent message');
    },
    handlePress: async () => {
      steps.push('agent press');
    },
  };
  const credentials = {
    remove: async (id: string) => {
      removed.push(id);
      return null;
    },
  };
  const prisma = asPrismaService({
    credential: {
      findMany: async ({
        where,
      }: {
        where: { externalId: string; isDeleted: boolean; platform: string };
      }) =>
        where.platform === 'SLACK'
          ? CONNECTIONS.filter(
              (row) =>
                row.externalId === where.externalId &&
                row.isDeleted === where.isDeleted,
            ).map(({ id }) => ({ id }))
          : [],
    },
  });
  const service = new SlackChatEventsService(
    botChat as unknown as BotChatService,
    chat as unknown as SlackChatTransport,
    credentials as unknown as CredentialsService,
    createMockLogger(),
    prisma,
  );
  return {
    agentGoesDown: () => {
      isAgentDown = true;
    },
    removed,
    service,
    slackGoesDown: () => {
      isSlackDown = true;
    },
    steps,
  };
}

describe('SlackChatEventsService', () => {
  it('keeps the pressed message before answering, and acts on it only after', async () => {
    const { service, steps } = setup({ press: PRESS });

    const answer = await service.answer({});

    expect(steps).toEqual(['remember']);
    await answer?.afterReply();
    expect(steps).toEqual(['remember', 'agent press']);
  });

  it('starts no work on a message until Slack has its answer', async () => {
    const { service, steps } = setup({ message: MESSAGE });

    const answer = await service.answer({});

    expect(steps).toEqual([]);
    await answer?.afterReply();
    expect(steps).toEqual(['agent message']);
  });

  it('settles quietly when even the failure notice cannot be sent', async () => {
    const { agentGoesDown, service, slackGoesDown, steps } = setup({
      message: MESSAGE,
    });
    agentGoesDown();
    slackGoesDown();

    const answer = await service.answer({});

    await expect(answer?.afterReply()).resolves.toBeUndefined();
    expect(steps).toEqual([]);
  });

  it('leaves alone what is neither a message nor a press', async () => {
    const { service } = setup({});

    expect(await service.answer({ type: 'event_callback' })).toBeNull();
  });

  it('disconnects every brand that installed the app in a workspace that removed it', async () => {
    const { removed, service, steps } = setup({ uninstalled: 'T1' });

    expect(await service.removeInstallation({})).toBe(true);

    expect(removed).toEqual(['brand-a-slack', 'brand-b-slack']);
    expect(steps).toEqual([]);
  });

  it('disconnects nothing for any other event', async () => {
    const { removed, service } = setup({ message: MESSAGE });

    expect(await service.removeInstallation({})).toBe(false);

    expect(removed).toEqual([]);
  });
});
