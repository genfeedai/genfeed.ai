import {
  createInboxWorld,
  INBOX_NOW,
} from '@api/collections/social-inbox/services/ingestion/inbox-ingestion.world.testing';
import { HeldByOtherBrandError } from '@api/collections/social-inbox/services/social-inbox.types';
import { SocialInboxFacebookIngestionService } from '@api/collections/social-inbox/services/social-inbox-facebook-ingestion.service';
import { SocialInboxIngestionService } from '@api/collections/social-inbox/services/social-inbox-ingestion.service';
import { SocialInboxThreadsIngestionService } from '@api/collections/social-inbox/services/social-inbox-threads-ingestion.service';
import { uniqueViolation } from '@api/shared/testing/unique-violation.fixture';
import { createMockLogger } from '@libs/logger/logger.mock';
import { runWithBrandLimit } from '@libs/prisma/brand-limit.context';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.unmock('@genfeedai/prisma');

const RECEIVED_KEY = 'social_messages_inbound_external_key';
const THREAD_KEY = 'social_conversations_inbox_external_key';
const scope = { brandId: 'brand-1', organizationId: 'org-1', userId: 'user-1' };

beforeEach(() => {
  vi.useFakeTimers({ now: INBOX_NOW, toFake: ['Date'] });
});
afterEach(() => {
  vi.useRealTimers();
});

/** An inbox where the database refuses the next row of a table by that key. */
function refusing(table: string, key: string) {
  const world = createInboxWorld();
  const error = uniqueViolation(key);
  world.before.set(`${table}.create`, () => {
    throw error;
  });
  return { error, world };
}
const limited = <T>(work: () => T) => runWithBrandLimit(['brand-1'], work);

describe('a comment another brand holds', () => {
  it.each([
    ['comment', 'socialMessage', RECEIVED_KEY],
    ['thread', 'socialConversation', THREAD_KEY],
  ])(
    'leaves no thread, workflow or notice when its %s is out of reach',
    async (_case, table, key) => {
      const { world } = refusing(table, key);

      await expect(limited(() => world.receive())).rejects.toThrow(
        HeldByOtherBrandError,
      );

      expect(world.conversations).toEqual([]);
      expect(world.messages).toEqual([]);
      expect(world.jobs).toEqual([]);
      expect(world.notices).toEqual([]);
    },
  );

  it('reports the refusal of another key, and any without a brand limit', async () => {
    const other = refusing(
      'socialMessage',
      'social_messages_brand_external_key',
    );
    await expect(limited(() => other.world.receive())).rejects.toBe(
      other.error,
    );
    const open = refusing('socialMessage', RECEIVED_KEY);
    await expect(open.world.receive()).rejects.toBe(open.error);
  });

  const messages = ['held', 'free'].map((id, index) => ({
    createdAt: new Date(INBOX_NOW.getTime() - 60_000 + index),
    id,
  }));
  const threads = messages.map(({ createdAt, id }) => ({
    conversationId: `thread-${id}`,
    messages: [
      { createdAt, messageId: id, senderExternalId: 'person', text: id },
    ],
  }));

  it.each(['INSTAGRAM', 'TWITTER', 'FACEBOOK', 'THREADS'])(
    'goes on with the next one on %s and counts only that',
    async (platform) => {
      const { world } = refusing('socialMessage', RECEIVED_KEY);
      world.connect({
        brandId: 'brand-1',
        externalId: 'account-1',
        id: 'credential-1',
        platform,
      });
      const service = new SocialInboxIngestionService(
        world.prisma,
        {} as never,
        { listConversations: async () => threads } as never,
        { listDirectMessages: async () => ({ threads }) } as never,
        {} as never,
        { emit: vi.fn() } as never,
        { get: () => undefined } as never,
        {} as never,
        {} as never,
      );
      const syncs: Record<string, () => Promise<unknown>> = {
        FACEBOOK: () =>
          new SocialInboxFacebookIngestionService(
            service,
            { listMessengerThreads: async () => threads } as never,
            { get: () => undefined } as never,
            createMockLogger(),
          ).ingestFacebookMessages(scope),
        INSTAGRAM: () => service.ingestInstagramDms(scope),
        THREADS: () =>
          new SocialInboxThreadsIngestionService(service, {
            listReplies: async () =>
              messages.map(({ createdAt, id }) => ({
                authorHandle: 'person',
                createdAt,
                isOwn: false,
                replyId: id,
                text: id,
                threadId: `thread-${id}`,
              })),
          } as never).ingestThreadsReplies(scope),
        TWITTER: () => service.ingestXDms(scope),
      };

      expect(await limited(syncs[platform])).toEqual({
        conversationsCreated: 1,
        messagesCreated: 1,
      });

      expect(world.messages.map((row) => row.externalMessageId)).toEqual([
        'free',
      ]);
      expect(world.conversations).toHaveLength(1);
    },
  );
});
