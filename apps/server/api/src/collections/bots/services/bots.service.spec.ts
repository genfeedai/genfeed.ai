vi.mock('@genfeedai/prisma', async () => {
  const { canonicalPrismaMock } = await import(
    '@api/shared/testing/prisma-mock'
  );
  return canonicalPrismaMock();
});

import { runWithActionOrigin } from '@api/action-origin/action-origin.context';
import { YoutubeAppOnlyException } from '@api/action-origin/youtube-app-only.policy';
import {
  IN_APP_CALLERS,
  OUTSIDE_CALLERS,
} from '@api/action-origin/youtube-app-only.testing';
import { BotsService } from '@api/collections/bots/services/bots.service';
import { expectCloudGuardPasses } from '@api/shared/testing/cloud-guard-assertions';
import { createMockLogger } from '@libs/logger/logger.mock';
import { asPrismaService } from '@libs/prisma/prisma.mock';
import { runWithTenantContext } from '@libs/prisma/tenant-context';
import { BadRequestException } from '@nestjs/common';

describe('BotsService', () => {
  const create = vi.fn();
  const findFirst = vi.fn();
  const update = vi.fn();
  let service: BotsService;

  beforeEach(() => {
    vi.clearAllMocks();

    service = new BotsService(
      asPrismaService({ bot: { create, findFirst, update } }),
      createMockLogger(),
    );
  });

  it('writes scalar ownership and packs config-backed fields', async () => {
    create.mockImplementation(
      async ({ data }: { data: Record<string, unknown> }) => ({
        id: 'bot-1',
        ...data,
      }),
    );

    await service.create({
      brandId: 'brand-1',
      category: 'livestream' as never,
      description: 'Answers livestream questions',
      label: 'Live assistant',
      livestreamSettings: { transcriptEnabled: true },
      organizationId: 'organization-1',
      platforms: ['youtube' as never],
      userId: 'user-1',
    });

    expect(create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        brandId: 'brand-1',
        category: 'livestream',
        config: {
          description: 'Answers livestream questions',
          livestreamSettings: { transcriptEnabled: true },
        },
        label: 'Live assistant',
        organizationId: 'organization-1',
        platforms: ['youtube'],
        userId: 'user-1',
      }),
    });
    const data = create.mock.calls[0]?.[0]?.data as Record<string, unknown>;
    expect(data).not.toHaveProperty('brand');
    expect(data).not.toHaveProperty('organization');
    expect(data).not.toHaveProperty('user');
    expect(data).not.toHaveProperty('livestreamSettings');
  });

  it('rejects writes without canonical required ownership', () => {
    expect(() =>
      service.create({
        category: 'livestream' as never,
        label: 'Live assistant',
        platforms: ['youtube' as never],
      }),
    ).toThrow(BadRequestException);

    expect(create).not.toHaveBeenCalled();
  });

  it('merges config-backed patch fields without dropping stored config', async () => {
    findFirst.mockResolvedValue({
      config: {
        description: 'Old description',
        publishingSettings: { timezone: 'UTC' },
      },
      id: 'bot-1',
      organizationId: 'organization-1',
      userId: 'user-1',
    });
    update.mockImplementation(
      async ({ data }: { data: Record<string, unknown> }) => ({
        id: 'bot-1',
        organizationId: 'organization-1',
        userId: 'user-1',
        ...data,
      }),
    );

    await service.patch('bot-1', {
      description: 'New description',
      label: 'Renamed assistant',
    });

    expect(update).toHaveBeenCalledWith({
      data: {
        config: {
          description: 'New description',
          publishingSettings: { timezone: 'UTC' },
        },
        label: 'Renamed assistant',
      },
      where: { id: 'bot-1' },
    });
  });
  it('resolves the patch pre-read under the request tenant in CLOUD mode', async () => {
    findFirst.mockResolvedValue({
      config: {},
      id: 'bot-1',
      organizationId: 'organization-1',
    });
    update.mockResolvedValue({ id: 'bot-1', organizationId: 'organization-1' });

    await runWithTenantContext({ organizationId: 'organization-1' }, () =>
      service.patch('bot-1', { description: 'New description' }),
    );

    expect(findFirst).toHaveBeenCalledWith({
      where: {
        id: 'bot-1',
        isDeleted: false,
        organizationId: 'organization-1',
      },
      select: { brandId: true, config: true, organizationId: true },
    });
    expectCloudGuardPasses('Bot', 'findFirst', findFirst);
  });
  describe('the accounts a bot acts through', () => {
    const accounts = [
      { brandId: 'brand-1', id: 'account-of-brand' },
      { brandId: 'brand-2', id: 'account-of-another-brand' },
      { brandId: 'brand-1', id: 'removed-account', isDeleted: true },
    ].map((account) => ({
      isDeleted: false,
      ...account,
      organizationId: 'organization-1',
    }));
    const findMany = vi.fn(
      async ({
        where,
      }: {
        where: {
          brandId?: string;
          id: { in: string[] };
          isDeleted: boolean;
          organizationId: string;
        };
      }) =>
        accounts.filter(
          (account) =>
            where.id.in.includes(account.id) &&
            account.isDeleted === where.isDeleted &&
            account.organizationId === where.organizationId &&
            (where.brandId === undefined || account.brandId === where.brandId),
        ),
    );
    const target = (credentialId: string) =>
      ({ credentialId, label: 'Main', platform: 'twitch' }) as never;
    const createWith = async (
      fields: Partial<Parameters<BotsService['create']>[0]>,
    ) =>
      service.create({
        brandId: 'brand-1',
        category: 'livestream' as never,
        label: 'Live assistant',
        organizationId: 'organization-1',
        platforms: ['twitch' as never],
        userId: 'user-1',
        ...fields,
      });

    beforeEach(() => {
      service = new BotsService(
        asPrismaService({
          bot: { create, findFirst, update },
          credential: { findMany },
        }),
        createMockLogger(),
      );
      create.mockImplementation(
        async ({ data }: { data: Record<string, unknown> }) => ({
          id: 'bot-new',
          ...data,
        }),
      );
      findFirst.mockResolvedValue({
        brandId: 'brand-1',
        config: {},
        id: 'bot-1',
        organizationId: 'organization-1',
        platforms: ['twitch'],
      });
      update.mockImplementation(
        async ({ data }: { data: Record<string, unknown> }) => ({
          id: 'bot-1',
          organizationId: 'organization-1',
          ...data,
        }),
      );
    });

    it('accepts accounts of its brand on create', async () => {
      await expect(
        createWith({
          livestreamSettings: { restreamCredentialId: 'account-of-brand' },
          targets: [target('account-of-brand')],
        }),
      ).resolves.toMatchObject({ id: 'bot-new' });
    });

    it.each([
      ['a target', { targets: [target('account-of-another-brand')] }],
      [
        'the Restream account',
        {
          livestreamSettings: {
            restreamCredentialId: 'account-of-another-brand',
          },
        },
      ],
    ])('requires %s of its brand on create', async (_name, fields) => {
      await expect(createWith(fields)).rejects.toBeInstanceOf(
        BadRequestException,
      );
      expect(create.mock.calls).toHaveLength(0);
    });

    it.each([
      ['a target', { targets: [target('account-of-another-brand')] }],
      [
        'the Restream account',
        {
          livestreamSettings: {
            restreamCredentialId: 'account-of-another-brand',
          },
        },
      ],
    ])('requires %s of its brand on update', async (_name, fields) => {
      await expect(service.patch('bot-1', fields)).rejects.toBeInstanceOf(
        BadRequestException,
      );
      expect(update.mock.calls).toHaveLength(0);
    });

    it('requires an account that has not been removed', async () => {
      await expect(
        service.patch('bot-1', { targets: [target('removed-account')] }),
      ).rejects.toBeInstanceOf(BadRequestException);
      expect(update.mock.calls).toHaveLength(0);
    });

    it('accepts a target of its brand on update', async () => {
      await service.patch('bot-1', { targets: [target('account-of-brand')] });

      expect(update.mock.calls).toHaveLength(1);
    });
  });

  describe('YouTube stays inside the Genfeed app', () => {
    const youtubeBot = {
      config: {},
      id: 'bot-yt',
      organizationId: 'organization-1',
      platforms: ['youtube'],
      userId: 'user-1',
    };
    const targetOnlyYoutubeBot = {
      ...youtubeBot,
      id: 'bot-yt-target',
      platforms: [],
      targets: [{ platform: 'YouTube', targetId: 'channel-1' }],
    };
    const twitterBot = {
      ...youtubeBot,
      id: 'bot-x',
      platforms: ['twitter'],
    };
    const createInput = (platforms: string[]) =>
      ({
        brandId: 'brand-1',
        category: 'livestream' as never,
        label: 'Assistant',
        organizationId: 'organization-1',
        platforms: platforms as never,
        userId: 'user-1',
      }) as Parameters<BotsService['create']>[0];

    describe.each(OUTSIDE_CALLERS)('for %s', (_name, context) => {
      it('refuses a YouTube bot named by id', async () => {
        findFirst.mockResolvedValue(youtubeBot);

        await expect(
          runWithActionOrigin(context, () => service.findOne({ id: 'bot-yt' })),
        ).rejects.toBeInstanceOf(YoutubeAppOnlyException);
      });

      it('refuses a bot whose only YouTube link is a target', async () => {
        findFirst.mockResolvedValue(targetOnlyYoutubeBot);

        await expect(
          runWithActionOrigin(context, () =>
            service.findOne({ id: 'bot-yt-target' }),
          ),
        ).rejects.toBeInstanceOf(YoutubeAppOnlyException);
      });

      it('still returns a bot on another platform', async () => {
        findFirst.mockResolvedValue(twitterBot);

        const bot = await runWithActionOrigin(context, () =>
          service.findOne({ id: 'bot-x' }),
        );

        expect(bot?.id).toBe('bot-x');
      });

      it('refuses to create a YouTube bot', () => {
        expect(() =>
          runWithActionOrigin(context, () =>
            service.create(createInput(['youtube'])),
          ),
        ).toThrow(YoutubeAppOnlyException);
        expect(create).not.toHaveBeenCalled();
      });

      it('refuses to update a stored YouTube bot', async () => {
        findFirst.mockResolvedValue(youtubeBot);

        await expect(
          runWithActionOrigin(context, () =>
            service.patch('bot-yt', { label: 'Renamed' }),
          ),
        ).rejects.toBeInstanceOf(YoutubeAppOnlyException);
        expect(update).not.toHaveBeenCalled();
      });

      it('refuses to move a bot onto YouTube', async () => {
        await expect(
          runWithActionOrigin(context, () =>
            service.patch('bot-x', { platforms: ['youtube' as never] }),
          ),
        ).rejects.toBeInstanceOf(YoutubeAppOnlyException);
        expect(update).not.toHaveBeenCalled();
      });

      it('still updates a bot on another platform', async () => {
        findFirst.mockResolvedValue(twitterBot);
        update.mockResolvedValue(twitterBot);

        await runWithActionOrigin(context, () =>
          service.patch('bot-x', { label: 'Renamed' }),
        );

        expect(update).toHaveBeenCalled();
      });
    });

    describe.each(IN_APP_CALLERS)('for %s', (_name, context) => {
      it('still returns a YouTube bot', async () => {
        findFirst.mockResolvedValue(youtubeBot);

        const bot = await runWithActionOrigin(context, () =>
          service.findOne({ id: 'bot-yt' }),
        );

        expect(bot?.id).toBe('bot-yt');
      });

      it('still creates a YouTube bot', async () => {
        create.mockImplementation(
          async ({ data }: { data: Record<string, unknown> }) => ({
            id: 'bot-new',
            ...data,
          }),
        );

        await runWithActionOrigin(context, () =>
          service.create(createInput(['youtube'])),
        );

        expect(create).toHaveBeenCalled();
      });

      it('still updates a YouTube bot', async () => {
        findFirst.mockResolvedValue(youtubeBot);
        update.mockResolvedValue(youtubeBot);

        await runWithActionOrigin(context, () =>
          service.patch('bot-yt', { label: 'Renamed' }),
        );

        expect(update).toHaveBeenCalled();
      });
    });
  });
});
