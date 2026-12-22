import { runWithActionOrigin } from '@api/action-origin/action-origin.context';
import {
  IN_APP_CALLERS,
  OUTSIDE_CALLERS,
} from '@api/action-origin/youtube-app-only.testing';
import { SocialInboxSuggestedReplyService } from '@api/collections/social-inbox/services/social-inbox-suggested-reply.service';
import type { ReplyGenerationService } from '@api/services/reply-bot/reply-generation.service';
import { CONVERSATION_MESSAGE_MAX_CHARS } from '@api/services/reply-bot/reply-generation.service';
import { SocialConversationType } from '@genfeedai/contracts';
import { asPrismaService } from '@libs/prisma/prisma.mock';
import { describe, expect, it, vi } from 'vitest';

function setup(platform = 'instagram', conversationType = 'dm') {
  const prisma = {
    socialConversation: {
      findFirst: vi.fn().mockResolvedValue({
        id: 'conversation-1',
        brandId: 'brand-1',
        platform,
        conversationType,
      }),
    },
    socialMessage: {
      findMany: vi
        .fn()
        .mockResolvedValue([
          { direction: 'inbound', body: 'Can you help?', senderName: 'Taylor' },
        ]),
    },
  };
  const generation = {
    generateReply: vi.fn().mockResolvedValue({ text: 'Of course' }),
  };
  return {
    prisma,
    generation,
    service: new SocialInboxSuggestedReplyService(
      asPrismaService(prisma),
      generation as unknown as ReplyGenerationService,
    ),
  };
}

describe('Social inbox suggested reply', () => {
  it.each([
    'instagram',
    'linkedin',
    'twitter',
    'youtube',
    'tiktok',
    'facebook',
    'reddit',
    'unipile',
  ])(
    'supports %s with the conversation brand, not the current UI brand',
    async (platform) => {
      const { service, generation, prisma } = setup(platform);
      await expect(
        service.suggestReply(
          {
            organizationId: 'org-1',
            brandId: 'different-brand',
            userId: 'user-1',
          },
          'conversation-1',
        ),
      ).resolves.toEqual({ id: 'conversation-1', draft: 'Of course' });
      expect(generation.generateReply).toHaveBeenCalledWith(
        expect.objectContaining({
          platform,
          brandId: 'brand-1',
          organizationId: 'org-1',
          userId: 'user-1',
          conversationType: SocialConversationType.DM,
        }),
      );
      expect(prisma.socialMessage.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({
            organizationId: 'org-1',
            brandId: 'brand-1',
            isDeleted: false,
            conversationId: 'conversation-1',
          }),
        }),
      );
    },
  );
  it('bounds each body before merging the latest 20 messages in chronological order', async () => {
    const { service, generation, prisma } = setup();
    prisma.socialMessage.findMany.mockResolvedValue(
      Array.from({ length: 20 }, (_, index) => ({
        direction: 'inbound',
        senderName: 'Taylor',
        body:
          `message-${index}:` +
          'x'.repeat(CONVERSATION_MESSAGE_MAX_CHARS) +
          'OMITTED',
      })),
    );
    await service.suggestReply(
      { organizationId: 'org-1', userId: 'user-1' },
      'conversation-1',
    );
    expect(prisma.socialMessage.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        take: 20,
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      }),
    );
    const options = generation.generateReply.mock.calls[0][0];
    expect(options.tweetContent).toHaveLength(CONVERSATION_MESSAGE_MAX_CHARS);
    expect(options.context).not.toContain('OMITTED');
    const lines: string[] = options.context.split('\n');
    expect(lines).toHaveLength(20);
    expect(lines[0]).toContain('message-19:');
    expect(lines[19]).toContain('message-0:');
    expect(
      lines.every(
        (line) =>
          line.length === 'inbound: '.length + CONVERSATION_MESSAGE_MAX_CHARS,
      ),
    ).toBe(true);
  });

  it('passes the default-style notice through with the draft', async () => {
    const { service, generation } = setup();
    generation.generateReply.mockResolvedValue({
      notice: "Written with Genfeed's default style.",
      text: 'Of course',
    });

    await expect(
      service.suggestReply(
        { organizationId: 'org-1', userId: 'user-1' },
        'conversation-1',
      ),
    ).resolves.toEqual({
      draft: 'Of course',
      id: 'conversation-1',
      notice: "Written with Genfeed's default style.",
    });
  });

  it('distinguishes a public reply from a DM', async () => {
    const { service, generation } = setup('youtube', 'comment');
    await service.suggestReply(
      { organizationId: 'org-1', userId: 'user-1' },
      'conversation-1',
    );
    expect(generation.generateReply).toHaveBeenCalledWith(
      expect.objectContaining({
        conversationType: SocialConversationType.COMMENT,
      }),
    );
  });
  it('rejects another tenant before loading messages or invoking generation', async () => {
    const { service, prisma, generation } = setup();
    prisma.socialConversation.findFirst.mockResolvedValue(null);
    await expect(
      service.suggestReply(
        { organizationId: 'other-org', userId: 'user-1' },
        'conversation-1',
      ),
    ).rejects.toThrow();
    expect(prisma.socialConversation.findFirst).toHaveBeenCalledWith({
      where: {
        id: 'conversation-1',
        organizationId: 'other-org',
        isDeleted: false,
      },
      select: {
        brandId: true,
        conversationType: true,
        participantHandle: true,
        participantName: true,
        platform: true,
        sourceContentTitle: true,
      },
    });
    expect(prisma.socialMessage.findMany).not.toHaveBeenCalled();
    expect(generation.generateReply).not.toHaveBeenCalled();
  });
  it('does not generate without inbound context', async () => {
    const { service, prisma, generation } = setup();
    prisma.socialMessage.findMany.mockResolvedValue([]);
    await expect(
      service.suggestReply(
        { organizationId: 'org-1', userId: 'user-1' },
        'conversation-1',
      ),
    ).rejects.toThrow();
    expect(generation.generateReply).not.toHaveBeenCalled();
  });

  it.each(OUTSIDE_CALLERS)(
    'drafts no reply to a YouTube comment for %s',
    async (_name, caller) => {
      const { generation, service } = setup('youtube');
      await expect(
        runWithActionOrigin(caller, () =>
          service.suggestReply(
            { organizationId: 'org-1', userId: 'user-1' },
            'conversation-1',
          ),
        ),
      ).rejects.toMatchObject({ response: { code: 'youtube_app_only' } });
      expect(generation.generateReply).not.toHaveBeenCalled();
    },
  );

  it.each(IN_APP_CALLERS)(
    'drafts a reply to a YouTube comment for %s',
    async (_name, caller) => {
      const { service } = setup('youtube');
      await expect(
        runWithActionOrigin(caller, () =>
          service.suggestReply(
            { organizationId: 'org-1', userId: 'user-1' },
            'conversation-1',
          ),
        ),
      ).resolves.toMatchObject({ id: 'conversation-1' });
    },
  );
});
