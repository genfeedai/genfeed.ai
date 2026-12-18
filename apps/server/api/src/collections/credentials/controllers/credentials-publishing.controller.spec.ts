import type { AuthenticatedUser as User } from '@api/auth/interfaces/authenticated-user.interface';
import { CredentialsPublishingController } from '@api/collections/credentials/controllers/credentials-publishing.controller';
import type { AccountHealthService } from '@api/collections/credentials/services/account-health.service';
import type { AccountPublishingContextService } from '@api/collections/credentials/services/account-publishing-context.service';
import type { CredentialPostingTimesService } from '@api/collections/credentials/services/credential-posting-times.service';
import type { CredentialPublishingOperationsService } from '@api/collections/credentials/services/credential-publishing-operations.service';
import type { CredentialPublishingReadinessService } from '@api/collections/credentials/services/credential-publishing-readiness.service';
import type { BrandRestrictedCaller } from '@api/helpers/utils/auth/api-key-brand-restriction.util';
import type { ChannelVideoService } from '@api/services/channel-video/channel-video.service';
import { testId } from '@helpers/testing/test-id.helper';

interface PostingTime {
  hour: number;
  minute: number;
}

describe('CredentialsPublishingController', () => {
  const organizationId = testId('org');
  const otherOrganizationId = testId('org', 2);
  const brandId = testId('brand');
  const credentialId = testId('credential');
  const userId = testId('user');
  const sessionUser = (organization: string) =>
    ({
      brandId,
      id: testId('session-user'),
      organizationId: organization,
      userId,
    }) as unknown as User;
  const user = sessionUser(organizationId);

  const listInstagramAudio = vi.fn();
  const mockRequest = {
    get: vi.fn().mockReturnValue('localhost'),
    headers: {},
    path: '/credentials',
    protocol: 'https',
  } as never;

  let postingTimes: Map<string, PostingTime[]>;
  let controller: CredentialsPublishingController;

  const sameTime = (a: PostingTime, b: PostingTime) =>
    a.hour === b.hour && a.minute === b.minute;

  beforeEach(() => {
    // Posting times live per organization and credential, so a read from
    // another organization sees an empty schedule.
    postingTimes = new Map();
    const timesFor = (organization: string, credential: string) =>
      postingTimes.get(`${organization}:${credential}`) ?? [];
    const store = (
      organization: string,
      credential: string,
      times: PostingTime[],
    ) => {
      postingTimes.set(`${organization}:${credential}`, times);
      return times;
    };

    const accountHealthService = {
      assessCredentialHealth: async (input: Record<string, unknown>) => ({
        assessed: input,
      }),
      listBrandHealth: async (organization: string, brand: string) => [
        { credentialId, scope: `${organization}/${brand}` },
      ],
    };
    const accountPublishingContextService = {
      resolve: async (input: Record<string, unknown>) => input,
    };
    // The stored setting, as the service keeps it per organization and account.
    const autoConvert = new Set<string>();
    const readSetting = (organization: string, credential: string) => ({
      isAutoConvertEnabled: autoConvert.has(`${organization}:${credential}`),
      isAvailable: true,
    });
    const requireBrand = (caller?: BrandRestrictedCaller) => {
      if (caller?.allowedBrandIds?.includes(brandId) === false) {
        throw new Error('Credential not found');
      }
    };
    const channelVideoService = {
      convert: async (input: BrandRestrictedCaller) => {
        requireBrand(input);
        return { converted: input };
      },
      getSetting: async (
        organization: string,
        credential: string,
        caller?: BrandRestrictedCaller,
      ) => {
        requireBrand(caller);
        return readSetting(organization, credential);
      },
      getStatus: async (
        input: BrandRestrictedCaller & {
          credentialId: string;
          organizationId: string;
        },
      ) => {
        requireBrand(input);
        return readSetting(input.organizationId, input.credentialId);
      },
      updateSetting: async (
        organization: string,
        credential: string,
        isEnabled: boolean,
        caller?: BrandRestrictedCaller,
      ) => {
        requireBrand(caller);
        const key = `${organization}:${credential}`;
        if (isEnabled) autoConvert.add(key);
        else autoConvert.delete(key);
        return readSetting(organization, credential);
      },
    };
    const credentialPostingTimesService = {
      add: async (
        organization: string,
        credential: string,
        time: PostingTime,
      ) =>
        store(organization, credential, [
          ...timesFor(organization, credential),
          time,
        ]),
      findNextSlot: async (
        organization: string,
        credential: string,
        after?: string,
      ) => ({
        after: after ?? null,
        found: timesFor(organization, credential).length > 0,
      }),
      list: async (organization: string, credential: string) =>
        timesFor(organization, credential),
      remove: async (
        organization: string,
        credential: string,
        time: PostingTime,
      ) =>
        store(
          organization,
          credential,
          timesFor(organization, credential).filter(
            (current) => !sameTime(current, time),
          ),
        ),
      replace: async (
        organization: string,
        credential: string,
        times: PostingTime[],
      ) => store(organization, credential, times),
    };
    const credentialPublishingOperationsService = {
      getMentions: async (organization: string) => ({
        mentions: [{ handle: '@genfeed', organizationId: organization }],
      }),
      getQuotaStatus: async (credential: string, organization: string) => ({
        data: {
          attributes: { organizationId: organization },
          id: credential,
          type: 'quota-status',
        },
      }),
      listInstagramAudio: listInstagramAudio,
    };
    const credentialPublishingReadinessService = {
      resolveForBrand: async (organization: string, brand: string) => [
        { credentialId, scope: `${organization}/${brand}` },
      ],
    };

    controller = new CredentialsPublishingController(
      accountHealthService as unknown as AccountHealthService,
      accountPublishingContextService as unknown as AccountPublishingContextService,
      channelVideoService as unknown as ChannelVideoService,
      credentialPostingTimesService as unknown as CredentialPostingTimesService,
      credentialPublishingOperationsService as unknown as CredentialPublishingOperationsService,
      credentialPublishingReadinessService as unknown as CredentialPublishingReadinessService,
    );
  });

  it('reads brand health and readiness inside the caller organization', async () => {
    await expect(
      controller.listBrandAccountHealth(brandId, user),
    ).resolves.toEqual([
      { credentialId, scope: `${organizationId}/${brandId}` },
    ]);
    await expect(
      controller.listBrandPublishingReadiness(brandId, user),
    ).resolves.toEqual([
      { credentialId, scope: `${organizationId}/${brandId}` },
    ]);
  });

  it('keeps the posting-time envelopes through a replace, add and remove', async () => {
    await expect(
      controller.listPostingTimes(credentialId, user),
    ).resolves.toEqual({ times: [] });
    await expect(
      controller.replacePostingTimes(
        credentialId,
        { times: [{ hour: 10, minute: 30 }] },
        user,
      ),
    ).resolves.toEqual({ times: [{ hour: 10, minute: 30 }] });
    await expect(
      controller.addPostingTime(credentialId, { hour: 18, minute: 0 }, user),
    ).resolves.toEqual({
      times: [
        { hour: 10, minute: 30 },
        { hour: 18, minute: 0 },
      ],
    });
    await expect(
      controller.removePostingTime(credentialId, { hour: 18, minute: 0 }, user),
    ).resolves.toEqual({ times: [{ hour: 10, minute: 30 }] });
    await expect(
      controller.listPostingTimes(credentialId, user),
    ).resolves.toEqual({ times: [{ hour: 10, minute: 30 }] });
  });

  it('does not show posting times to another organization', async () => {
    await controller.replacePostingTimes(
      credentialId,
      { times: [{ hour: 9, minute: 0 }] },
      user,
    );

    await expect(
      controller.listPostingTimes(
        credentialId,
        sessionUser(otherOrganizationId),
      ),
    ).resolves.toEqual({ times: [] });
    await expect(
      controller.findNextPostingSlot(
        credentialId,
        {},
        sessionUser(otherOrganizationId),
      ),
    ).resolves.toEqual({ after: null, found: false });
  });

  it('finds the next slot after the optional cursor', async () => {
    await controller.replacePostingTimes(
      credentialId,
      { times: [{ hour: 8, minute: 0 }] },
      user,
    );

    await expect(
      controller.findNextPostingSlot(
        credentialId,
        { after: '2026-08-26T08:00:00.000Z' },
        user,
      ),
    ).resolves.toEqual({ after: '2026-08-26T08:00:00.000Z', found: true });
  });

  it.each([
    ['article', 'article'],
    ['image', 'image'],
    ['newsletter', 'newsletter'],
    ['post', 'post'],
    ['thread', 'thread'],
    ['video', 'video'],
    ['x-article', 'x-article'],
    ['unsupported', 'post'],
    [undefined, 'post'],
  ] as const)('maps publishing surface %s to %s', async (surface, expected) => {
    await expect(
      controller.getPublishingContext(credentialId, surface, user),
    ).resolves.toEqual({
      brandId,
      credentialId,
      organizationId,
      surface: expected,
    });
  });

  it('assesses account health with brand context', async () => {
    const assessment = { thresholds: { minPublishedPosts: 1 } };

    await expect(
      controller.assessAccountHealth(credentialId, assessment, user),
    ).resolves.toEqual({
      assessed: {
        brandId,
        credentialId,
        organizationId,
        request: assessment,
      },
    });
  });

  it('reads mentions and quota inside the caller organization', async () => {
    await expect(controller.getMentions(user)).resolves.toEqual({
      mentions: [{ handle: '@genfeed', organizationId }],
    });
    await expect(
      controller.getQuotaStatus(credentialId, user),
    ).resolves.toEqual({
      data: {
        attributes: { organizationId },
        id: credentialId,
        type: 'quota-status',
      },
    });
  });

  it('shows the composer and the settings page one stored convert setting', async () => {
    await controller.updateVideoConversionSetting(
      credentialId,
      { isAutoConvertEnabled: true },
      user,
    );

    await expect(
      controller.getVideoConversionSetting(credentialId, user),
    ).resolves.toMatchObject({ isAutoConvertEnabled: true });
    await expect(
      controller.getVideoConversion(credentialId, 'video-1', user),
    ).resolves.toMatchObject({ isAutoConvertEnabled: true });
    await expect(
      controller.getVideoConversionSetting(
        credentialId,
        sessionUser(otherOrganizationId),
      ),
    ).resolves.toMatchObject({ isAutoConvertEnabled: false });
  });

  it('holds a key limited to other brands out of every conversion route', async () => {
    const restricted = {
      ...user,
      allowedBrandIds: [testId('other-brand')],
    } as unknown as User;

    await expect(
      controller.getVideoConversionSetting(credentialId, restricted),
    ).rejects.toThrow('not found');
    await expect(
      controller.updateVideoConversionSetting(
        credentialId,
        { isAutoConvertEnabled: true },
        restricted,
      ),
    ).rejects.toThrow('not found');
    await expect(
      controller.getVideoConversion(credentialId, 'video-1', restricted),
    ).rejects.toThrow('not found');
    await expect(
      controller.convertVideo(credentialId, 'video-1', restricted),
    ).rejects.toThrow('not found');
  });

  it('converts a video for the caller organization and user', async () => {
    await expect(
      controller.convertVideo(credentialId, 'video-1', user),
    ).resolves.toEqual({
      converted: {
        assetId: 'video-1',
        credentialId,
        organizationId,
        userId,
      },
    });
  });

  it('lists Instagram music for the caller organization and serializes the tracks', async () => {
    listInstagramAudio.mockResolvedValue([
      {
        artist: 'Artist',
        audioType: 'music',
        durationMs: 15000,
        id: '1234',
        title: 'Track',
      },
    ]);

    const response = await controller.findAllInstagramAudio(
      mockRequest,
      user,
      credentialId,
      { audioType: 'music', searchQuery: 'chill' },
    );

    expect(listInstagramAudio).toHaveBeenCalledWith(
      credentialId,
      organizationId,
      'music',
      'chill',
    );
    expect(response.data).toEqual([
      expect.objectContaining({
        attributes: expect.objectContaining({ title: 'Track' }),
        id: '1234',
        type: 'credential-instagram-audio',
      }),
    ]);
  });
});
