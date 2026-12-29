import { runWithActionOrigin } from '@api/action-origin/action-origin.context';
import { YoutubeAppOnlyException } from '@api/action-origin/youtube-app-only.policy';
import {
  IN_APP_CALLERS,
  OUTSIDE_CALLERS,
} from '@api/action-origin/youtube-app-only.testing';
import { rowsMatchingPlatformWhere } from '@api/action-origin/youtube-rows.testing';
import { TrackedLinksService } from '@api/collections/tracked-links/services/tracked-links.service';
import { NotFoundException } from '@api/exceptions/not-found.exception';
import { asPrismaService } from '@libs/prisma/prisma.mock';
import {
  isCrossOrgUnsafe,
  runWithTenantContext,
} from '@libs/prisma/tenant-context';
import { BadRequestException } from '@nestjs/common';

describe('TrackedLinksService', () => {
  const makeService = () => {
    const transaction = {
      $queryRaw: vi.fn(),
      linkClick: {
        create: vi.fn(),
        findFirst: vi.fn(),
      },
      post: {
        findFirst: vi.fn(),
      },
      trackedLink: {
        findFirst: vi.fn(),
        update: vi.fn(),
        updateMany: vi.fn(),
      },
    };
    const prisma = {
      $queryRaw: vi.fn(),
      brand: {
        findFirst: vi.fn(),
      },
      ingredient: {
        findFirst: vi.fn(),
      },
      post: {
        findFirst: vi.fn(),
      },
      trackedLink: {
        count: vi.fn(),
        create: vi.fn(),
        findFirst: vi.fn(),
        findMany: vi.fn(),
        update: vi.fn(),
        updateMany: vi.fn(),
      },
      $transaction: vi
        .fn()
        .mockImplementation((fn: (tx: unknown) => unknown) => fn(transaction)),
    };

    return {
      prisma,
      service: new TrackedLinksService(asPrismaService(prisma)),
      transaction,
    };
  };

  it('aggregates click stats in the database without loading click rows', async () => {
    const { prisma, service, transaction } = makeService();
    prisma.trackedLink.findFirst.mockResolvedValue({
      id: 'link-1',
      organizationId: 'org-1',
    });
    transaction.linkClick.findFirst.mockResolvedValue(null);
    transaction.linkClick.create.mockResolvedValue({ id: 'click-1' });
    transaction.$queryRaw.mockResolvedValue([
      { totalClicks: 12n, uniqueClicks: 7n },
    ]);

    await service.trackClick({ linkId: 'link-1', sessionId: 'session-1' });

    expect(transaction.$queryRaw).toHaveBeenCalledOnce();
    expect(transaction.trackedLink.update).toHaveBeenCalledWith({
      data: {
        stats: expect.objectContaining({
          totalClicks: 12,
          uniqueClicks: 7,
        }),
      },
      where: expect.objectContaining({ id: 'link-1' }),
    });
  });

  it('still records a click whose transaction lost a write conflict', async () => {
    const { prisma, service, transaction } = makeService();
    prisma.trackedLink.findFirst.mockResolvedValue({
      id: 'link-1',
      organizationId: 'org-1',
    });
    prisma.$transaction.mockRejectedValueOnce(
      Object.assign(new Error('write conflict'), { code: 'P2034' }),
    );
    const savedClicks: string[] = [];
    transaction.linkClick.findFirst.mockResolvedValue(null);
    transaction.linkClick.create.mockImplementation(({ data }) => {
      savedClicks.push(data.sessionId);
      return Promise.resolve(data);
    });
    transaction.$queryRaw.mockResolvedValue([
      { totalClicks: 2n, uniqueClicks: 2n },
    ]);

    await service.trackClick({ linkId: 'link-1', sessionId: 'session-1' });

    expect(savedClicks).toEqual(['session-1']);
    expect(transaction.trackedLink.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: { stats: expect.objectContaining({ totalClicks: 2 }) },
      }),
    );
  });

  it('recognizes a returning visitor without a session id, per browser', async () => {
    const { prisma, service, transaction } = makeService();
    prisma.trackedLink.findFirst.mockResolvedValue({ organizationId: 'org-1' });
    const seen = new Set<string>();
    transaction.linkClick.findFirst.mockImplementation(({ where }) =>
      Promise.resolve(seen.has(where.sessionId) ? { id: 'click' } : null),
    );
    const isUnique: boolean[] = [];
    transaction.linkClick.create.mockImplementation(({ data }) => {
      seen.add(data.sessionId);
      isUnique.push(data.isUnique);
      expect(data.sessionId).not.toContain('10.0.0.7');
      return Promise.resolve(data);
    });
    transaction.$queryRaw.mockResolvedValue([]);

    for (const userAgent of ['Safari', 'Safari', 'Firefox']) {
      await service.trackClick(
        { linkId: 'link-1' },
        { headers: { 'user-agent': userAgent }, ip: '10.0.0.7' },
      );
    }

    expect(isUnique).toEqual([true, false, true]);
  });

  it('returns database-aggregated performance breakdowns', async () => {
    const { prisma, service } = makeService();
    prisma.trackedLink.findFirst.mockResolvedValue({
      createdAt: new Date('2026-08-01T00:00:00.000Z'),
      id: 'link-1',
      organizationId: 'org-1',
      originalUrl: 'https://example.com',
      shortUrl: 'https://gf.test/abc123',
      stats: { totalClicks: 12, uniqueClicks: 7 },
    });
    prisma.$queryRaw.mockResolvedValue([
      { bucket: '2026-08-28', count: 12n, dimension: 'date' },
      { bucket: 'US', count: 8n, dimension: 'country' },
      { bucket: 'mobile', count: 9n, dimension: 'device' },
      { bucket: 'example.com', count: 5n, dimension: 'referrer' },
    ]);

    const result = await service.getLinkPerformance('link-1', 'org-1');

    expect(prisma.$queryRaw).toHaveBeenCalledOnce();
    expect(result).toEqual(
      expect.objectContaining({
        clicksByCountry: { US: 8 },
        clicksByDate: { '2026-08-28': 12 },
        clicksByDevice: { mobile: 9 },
        clicksByReferrer: { 'example.com': 5 },
      }),
    );
  });

  it('aggregates content click trends without loading click rows', async () => {
    const { prisma, service } = makeService();
    prisma.trackedLink.findMany.mockResolvedValue([
      {
        contentType: 'video',
        id: 'link-1',
        shortUrl: 'https://gf.test/one',
        stats: { totalClicks: 8, uniqueClicks: 6 },
      },
      {
        contentType: 'video',
        id: 'link-2',
        shortUrl: 'https://gf.test/two',
        stats: { totalClicks: 4, uniqueClicks: 3 },
      },
    ]);
    prisma.$queryRaw.mockResolvedValue([
      { bucket: '2026-08-21', count: 4n, dimension: 'date' },
      { bucket: '2026-08-28', count: 8n, dimension: 'date' },
    ]);

    const result = await service.getContentCTAStats('content-1', 'org-1');

    expect(prisma.$queryRaw).toHaveBeenCalledOnce();
    expect(result.clicksByDate).toEqual({
      '2026-08-21': 4,
      '2026-08-28': 8,
    });
    expect(result.totalClicks).toBe(12);
  });

  it('rejects unsafe redirect URL schemes when creating tracked links', async () => {
    const { prisma, service } = makeService();
    prisma.trackedLink.findFirst.mockResolvedValue(null);

    await expect(
      service.generateTrackingLink(
        {
          platform: 'twitter',
          url: 'javascript:alert(document.cookie)',
        },
        'org-1',
      ),
    ).rejects.toBeInstanceOf(BadRequestException);

    expect(prisma.trackedLink.create).not.toHaveBeenCalled();
  });

  it('rejects bracketed IPv6 loopback redirect URLs', async () => {
    const { prisma, service } = makeService();
    prisma.trackedLink.findFirst.mockResolvedValue(null);

    await expect(
      service.generateTrackingLink(
        {
          platform: 'twitter',
          url: 'https://[::1]/callback',
        },
        'org-1',
      ),
    ).rejects.toBeInstanceOf(BadRequestException);

    expect(prisma.trackedLink.create).not.toHaveBeenCalled();
  });

  it('normalizes and stores only HTTP(S) redirect URLs', async () => {
    const { prisma, service } = makeService();
    prisma.trackedLink.findFirst.mockResolvedValue(null);
    prisma.trackedLink.create.mockImplementation(({ data }) =>
      Promise.resolve({ id: 'link-1', ...data }),
    );

    const link = await service.generateTrackingLink(
      {
        campaignName: 'Launch',
        platform: 'twitter',
        url: 'https://example.com/page',
      },
      'org-1',
    );

    expect(link.originalUrl).toContain('https://example.com/page');
    expect(link.originalUrl).toContain('utm_source=twitter');
  });

  it.each([
    'https://youtu.be/dQw4w9WgXcQ?si=abc&utm_source=x',
    'https://www.youtube.com/watch?v=dQw4w9WgXcQ&utm_campaign=launch',
    'https://m.youtube.com/shorts/dQw4w9WgXcQ',
  ])('stores %s as a clean YouTube link without UTMs', async (url) => {
    const { prisma, service } = makeService();
    prisma.trackedLink.findFirst.mockResolvedValue(null);
    prisma.trackedLink.create.mockImplementation(({ data }) =>
      Promise.resolve({ id: 'link-1', ...data }),
    );

    const link = await service.generateTrackingLink(
      { campaignName: 'launch', platform: 'twitter', url },
      'org-1',
    );

    expect(link.originalUrl).toBe(
      'https://www.youtube.com/watch?v=dQw4w9WgXcQ',
    );
    expect(link.campaignName).toBe('launch');
    expect(
      prisma.trackedLink.create.mock.calls[0]?.[0].data,
    ).not.toHaveProperty('utm');
  });

  it('adds the missing UTMs to any other destination', async () => {
    const { prisma, service } = makeService();
    prisma.trackedLink.findFirst.mockResolvedValue(null);
    prisma.trackedLink.create.mockImplementation(({ data }) =>
      Promise.resolve({ id: 'link-1', ...data }),
    );

    const link = await service.generateTrackingLink(
      {
        campaignName: 'launch',
        platform: 'twitter',
        url: 'https://example.com/?utm_medium=email',
      },
      'org-1',
    );

    expect(link.originalUrl).toBe(
      'https://example.com/?utm_medium=email&utm_campaign=launch&utm_source=twitter',
    );
  });

  it('checks short-code uniqueness globally, outside the request tenant (CLOUD guard)', async () => {
    const { prisma, service } = makeService();
    const crossOrgFlags: boolean[] = [];
    prisma.trackedLink.findFirst.mockImplementation(async () => {
      crossOrgFlags.push(isCrossOrgUnsafe());
      return null;
    });
    prisma.trackedLink.create.mockImplementation(({ data }) =>
      Promise.resolve({ id: 'link-1', ...data }),
    );

    await runWithTenantContext({ organizationId: 'org-1' }, () =>
      service.generateTrackingLink(
        { platform: 'twitter', url: 'https://example.com/page' },
        'org-1',
      ),
    );

    expect(crossOrgFlags).toEqual([true]);
  });

  it('still rejects a custom slug another organization already holds', async () => {
    const { prisma, service } = makeService();
    prisma.trackedLink.findFirst.mockResolvedValue({
      id: 'foreign-link',
      organizationId: 'org-2',
    });

    await expect(
      runWithTenantContext({ organizationId: 'org-1' }, () =>
        service.generateTrackingLink(
          {
            customSlug: 'taken',
            platform: 'twitter',
            url: 'https://example.com/page',
          },
          'org-1',
        ),
      ),
    ).rejects.toThrow('already in use');
    expect(prisma.trackedLink.create).not.toHaveBeenCalled();
  });

  it('rejects unsafe redirect URL updates', async () => {
    const { prisma, service } = makeService();
    prisma.trackedLink.findFirst.mockResolvedValue({
      id: 'link-1',
      organizationId: 'org-1',
    });

    await expect(
      service.update('link-1', 'org-1', {
        originalUrl: 'data:text/html,<script>alert(1)</script>',
      }),
    ).rejects.toBeInstanceOf(BadRequestException);

    expect(prisma.trackedLink.update).not.toHaveBeenCalled();
  });

  it('rejects brand IDs outside the authenticated organization', async () => {
    const { prisma, service } = makeService();
    prisma.brand.findFirst.mockResolvedValue(null);

    await expect(
      service.generateTrackingLink(
        {
          brandId: 'foreign-brand',
          platform: 'twitter',
          url: 'https://example.com/page',
        },
        'org-1',
      ),
    ).rejects.toThrow(NotFoundException);

    expect(prisma.trackedLink.create).not.toHaveBeenCalled();
  });

  it('rejects content IDs outside the authenticated organization and brand', async () => {
    const { prisma, service } = makeService();
    prisma.brand.findFirst.mockResolvedValue({
      id: 'brand-1',
      organizationId: 'org-1',
    });
    prisma.ingredient.findFirst.mockResolvedValue(null);

    await expect(
      service.generateTrackingLink(
        {
          brandId: 'brand-1',
          contentId: 'foreign-content',
          platform: 'twitter',
          url: 'https://example.com/page',
        },
        'org-1',
      ),
    ).rejects.toThrow(NotFoundException);

    expect(prisma.trackedLink.create).not.toHaveBeenCalled();
  });

  // SSRF / open-redirect: the host check must catch IPv6 forms that map
  // to or expand into loopback / link-local / unique-local ranges.
  it.each([
    'https://[::ffff:127.0.0.1]/callback', // IPv4-mapped IPv6 loopback (dotted)
    'https://[::ffff:7f00:1]/callback', // IPv4-mapped IPv6 loopback (hex)
    'https://[0:0:0:0:0:0:0:1]/callback', // fully expanded loopback
    'https://[fe80::1]/callback', // link-local
    'https://[fc00::1]/callback', // unique-local
    'https://[ff02::1]/callback', // multicast
    'https://224.0.0.1/callback', // multicast
    'https://service.internal/callback',
  ])('rejects internal-network redirect target %s', async (url) => {
    const { prisma, service } = makeService();
    prisma.trackedLink.findFirst.mockResolvedValue(null);

    await expect(
      service.generateTrackingLink({ platform: 'twitter', url }, 'org-1'),
    ).rejects.toBeInstanceOf(BadRequestException);

    expect(prisma.trackedLink.create).not.toHaveBeenCalled();
  });

  it('allows public IPv6 redirect targets', async () => {
    const { prisma, service } = makeService();
    prisma.trackedLink.findFirst.mockResolvedValue(null);
    prisma.trackedLink.create.mockImplementation(({ data }) =>
      Promise.resolve({ id: 'link-1', ...data }),
    );

    const link = await service.generateTrackingLink(
      { platform: 'twitter', url: 'https://[2606:4700:4700::1111]/page' },
      'org-1',
    );

    expect(link.originalUrl).toContain('https://[2606:4700:4700::1111]/page');
    expect(prisma.trackedLink.create).toHaveBeenCalled();
  });

  // Cross-tenant write hardening: update()/delete() must scope the mutation by
  // organizationId, not just a preceding read.
  it('scopes update writes to the authenticated organization inside a transaction', async () => {
    const { prisma, service } = makeService();
    const txTrackedLink = {
      findFirst: vi.fn().mockResolvedValue({
        id: 'link-1',
        isActive: false,
        organizationId: 'org-1',
      }),
      updateMany: vi.fn().mockResolvedValue({ count: 1 }),
    };
    (prisma.$transaction as ReturnType<typeof vi.fn>).mockImplementation(
      (fn: (tx: unknown) => unknown) => fn({ trackedLink: txTrackedLink }),
    );

    await service.update('link-1', 'org-1', { isActive: false });

    expect(txTrackedLink.updateMany).toHaveBeenCalledWith({
      data: { isActive: false },
      where: { id: 'link-1', isDeleted: false, organizationId: 'org-1' },
    });
    // findFirst must be called inside the same tx, not on the outer prisma stub.
    expect(txTrackedLink.findFirst).toHaveBeenCalledWith({
      where: { id: 'link-1', isDeleted: false, organizationId: 'org-1' },
    });
    expect(prisma.trackedLink.update).not.toHaveBeenCalled();
  });

  it('throws when an update matches no link in the organization', async () => {
    const { prisma, service } = makeService();
    const txTrackedLink = {
      findFirst: vi.fn(),
      updateMany: vi.fn().mockResolvedValue({ count: 0 }),
    };
    (prisma.$transaction as ReturnType<typeof vi.fn>).mockImplementation(
      (fn: (tx: unknown) => unknown) => fn({ trackedLink: txTrackedLink }),
    );

    await expect(
      service.update('link-1', 'org-1', { isActive: false }),
    ).rejects.toThrow(NotFoundException);
  });

  it('scopes delete writes to the authenticated organization', async () => {
    const { prisma, service } = makeService();
    prisma.trackedLink.updateMany.mockResolvedValue({ count: 1 });

    await service.delete('link-1', 'org-1');

    expect(prisma.trackedLink.updateMany).toHaveBeenCalledWith({
      data: { isDeleted: true },
      where: { id: 'link-1', isDeleted: false, organizationId: 'org-1' },
    });
    expect(prisma.trackedLink.update).not.toHaveBeenCalled();
  });

  it('throws when a delete matches no link in the organization', async () => {
    const { prisma, service } = makeService();
    prisma.trackedLink.updateMany.mockResolvedValue({ count: 0 });

    await expect(service.delete('link-1', 'org-1')).rejects.toThrow(
      NotFoundException,
    );
  });

  // SSRF: getCountryFromIP must only interpolate validated, globally-routable IP
  // literals into the outbound ipapi.co URL. All private / reserved ranges must
  // be rejected before any outbound fetch is made.
  it('does not call the geolocation API for non-IP X-Forwarded-For values', async () => {
    const { service } = makeService();
    const fetchSpy = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValue(new Response('US'));
    const probe = service as unknown as {
      getCountryFromIP(ip?: string): Promise<string | undefined>;
    };

    await expect(
      probe.getCountryFromIP('1.1.1.1/../v1/admin?x='),
    ).resolves.toBeUndefined();
    expect(fetchSpy).not.toHaveBeenCalled();

    fetchSpy.mockRestore();
  });

  it.each([
    '172.16.0.1',
    '172.31.255.254',
    '169.254.0.1',
    '::ffff:172.16.0.1',
    'fc00::1',
    'fe80::1',
  ])(
    'does not call the geolocation API for private/reserved IP %s',
    async (ip) => {
      const { service } = makeService();
      const fetchSpy = vi
        .spyOn(globalThis, 'fetch')
        .mockResolvedValue(new Response('US'));
      const probe = service as unknown as {
        getCountryFromIP(ip?: string): Promise<string | undefined>;
      };

      await expect(probe.getCountryFromIP(ip)).resolves.toBeUndefined();
      expect(fetchSpy).not.toHaveBeenCalled();

      fetchSpy.mockRestore();
    },
  );

  it('queries the geolocation API for valid public IPs only', async () => {
    const { service } = makeService();
    const fetchSpy = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValue(new Response('US'));
    const probe = service as unknown as {
      getCountryFromIP(ip?: string): Promise<string | undefined>;
    };

    await expect(probe.getCountryFromIP('8.8.8.8')).resolves.toBe('US');
    expect(fetchSpy).toHaveBeenCalledWith(
      'https://ipapi.co/8.8.8.8/country/',
      expect.anything(),
    );

    fetchSpy.mockRestore();
  });

  describe('link listings', () => {
    it('pages the organization links in SQL with filters, a stable order and a count', async () => {
      const { prisma, service } = makeService();
      prisma.trackedLink.findMany.mockResolvedValue([{ id: 'link-3' }]);
      prisma.trackedLink.count.mockResolvedValue(41);
      const where = {
        campaignName: 'summer',
        isDeleted: false,
        organizationId: 'org-1',
        platform: 'twitter',
      };

      const result = await service.listOrganizationLinks(
        'org-1',
        { campaignName: 'summer', platform: 'twitter' },
        { limit: 20, page: 3 },
      );

      expect(prisma.trackedLink.findMany).toHaveBeenCalledWith({
        orderBy: [{ createdAt: 'desc' }, { id: 'asc' }],
        skip: 40,
        take: 20,
        where,
      });
      expect(prisma.trackedLink.count).toHaveBeenCalledWith({ where });
      expect(result).toMatchObject({
        hasNextPage: false,
        hasPrevPage: true,
        limit: 20,
        page: 3,
        totalDocs: 41,
        totalPages: 3,
      });
    });

    it('pages the links of one content item under the organization', async () => {
      const { prisma, service } = makeService();
      prisma.trackedLink.findMany.mockResolvedValue([]);
      prisma.trackedLink.count.mockResolvedValue(0);

      await service.listContentLinks('content-1', 'org-1', {
        limit: 10,
        page: 2,
      });

      expect(prisma.trackedLink.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          skip: 10,
          take: 10,
          where: {
            contentId: 'content-1',
            isDeleted: false,
            organizationId: 'org-1',
          },
        }),
      );
    });

    it('caps the links the CTA stats rollup reads', async () => {
      const { prisma, service } = makeService();
      prisma.trackedLink.findMany.mockResolvedValue([]);

      await service.getContentLinks('content-1', 'org-1');

      expect(prisma.trackedLink.findMany).toHaveBeenCalledWith(
        expect.objectContaining({ take: 500 }),
      );
    });
  });

  const youtubeChannelPost = {
    credential: { platform: 'YOUTUBE' },
    credentialId: 'cred-yt',
    platform: null,
  };
  const links = [
    { id: 'yt', platform: 'youtube' },
    { id: 'x', platform: 'twitter' },
    { id: 'bio', platform: null },
    {
      id: 'yt-post',
      platform: null,
      post: { credentialId: null, platform: 'youtube' },
      postId: 'post-1',
    },
    {
      id: 'yt-channel',
      platform: null,
      post: youtubeChannelPost,
      postId: 'post-2',
    },
    {
      id: 'x-post',
      platform: null,
      post: {
        credential: { platform: 'TWITTER' },
        credentialId: 'cred-x',
        platform: 'twitter',
      },
      postId: 'post-3',
    },
  ];

  it.each(IN_APP_CALLERS)(
    'keeps YouTube links for %s',
    async (_name, caller) => {
      const { prisma, service } = makeService();
      prisma.trackedLink.findMany.mockImplementation(async ({ where }) =>
        rowsMatchingPlatformWhere(links, where),
      );
      prisma.trackedLink.findFirst.mockResolvedValue(links[4]);
      prisma.post.findFirst.mockResolvedValue(youtubeChannelPost);

      await runWithActionOrigin(caller, async () => {
        expect(await service.getContentLinks('content-1', 'org-1')).toEqual(
          links,
        );
        expect(await service.getById('yt-channel', 'org-1')).toEqual(links[4]);
      });
    },
  );

  describe.each(OUTSIDE_CALLERS)('for %s', (_name, caller) => {
    it('lists every link but the YouTube ones', async () => {
      const { prisma, service } = makeService();
      prisma.trackedLink.findMany.mockImplementation(async ({ where }) =>
        rowsMatchingPlatformWhere(links, where),
      );
      prisma.trackedLink.count.mockImplementation(
        async ({ where }) => rowsMatchingPlatformWhere(links, where).length,
      );

      await runWithActionOrigin(caller, async () => {
        const page = await service.listOrganizationLinks(
          'org-1',
          {},
          { limit: 10, page: 1 },
        );
        expect(page.docs.map(({ id }) => id)).toEqual(['x', 'bio', 'x-post']);
        expect(page.totalDocs).toBe(3);
        const content = await service.getContentLinks('content-1', 'org-1');
        expect(content.map(({ id }) => id)).toEqual(['x', 'bio', 'x-post']);
      });
    });

    it('refuses a YouTube filter and a YouTube link by id', async () => {
      const { prisma, service } = makeService();
      prisma.trackedLink.findFirst.mockResolvedValue(links[0]);

      await expect(
        runWithActionOrigin(caller, async () =>
          service.listOrganizationLinks(
            'org-1',
            { platform: 'youtube' },
            { limit: 10, page: 1 },
          ),
        ),
      ).rejects.toBeInstanceOf(YoutubeAppOnlyException);
      await expect(
        runWithActionOrigin(caller, () => service.getById('yt', 'org-1')),
      ).rejects.toBeInstanceOf(YoutubeAppOnlyException);
      await expect(
        runWithActionOrigin(caller, () => service.delete('yt', 'org-1')),
      ).rejects.toBeInstanceOf(YoutubeAppOnlyException);
      expect(prisma.trackedLink.updateMany).not.toHaveBeenCalled();
    });

    it('refuses a link whose post is on a YouTube channel', async () => {
      const { prisma, service, transaction } = makeService();
      prisma.trackedLink.findFirst.mockResolvedValue(links[4]);
      prisma.post.findFirst.mockResolvedValue(youtubeChannelPost);
      transaction.trackedLink.updateMany.mockResolvedValue({ count: 1 });
      transaction.trackedLink.findFirst.mockResolvedValue(links[4]);
      transaction.post.findFirst.mockResolvedValue(youtubeChannelPost);

      const attempts: Array<() => Promise<unknown>> = [
        () => service.getById('yt-channel', 'org-1'),
        () => service.update('yt-channel', 'org-1', { title: 'New' }),
        () => service.delete('yt-channel', 'org-1'),
      ];
      for (const attempt of attempts) {
        await expect(
          runWithActionOrigin(caller, attempt),
        ).rejects.toBeInstanceOf(YoutubeAppOnlyException);
      }
      expect(prisma.trackedLink.updateMany).not.toHaveBeenCalled();
      expect(prisma.post.findFirst.mock.calls[0]?.[0]?.where).toEqual({
        id: 'post-2',
        organizationId: 'org-1',
      });
    });

    it('creates no link for YouTube', async () => {
      const { prisma, service } = makeService();
      prisma.brand.findFirst.mockResolvedValue({ id: 'brand-1' });
      prisma.post.findFirst.mockResolvedValue({
        ...youtubeChannelPost,
        id: 'post-2',
      });
      const create = (target: { platform?: string; postId?: string }) =>
        runWithActionOrigin(caller, () =>
          service.generateTrackingLink(
            {
              brandId: 'brand-1',
              url: 'https://example.com',
              ...target,
            } as Parameters<typeof service.generateTrackingLink>[0],
            'org-1',
          ),
        );

      await expect(create({ platform: 'youtube' })).rejects.toBeInstanceOf(
        YoutubeAppOnlyException,
      );
      await expect(create({ postId: 'post-2' })).rejects.toBeInstanceOf(
        YoutubeAppOnlyException,
      );
      expect(prisma.trackedLink.create).not.toHaveBeenCalled();
    });

    it('still deletes a link for another network', async () => {
      const { prisma, service } = makeService();
      prisma.trackedLink.findFirst.mockResolvedValue(links[1]);
      prisma.trackedLink.updateMany.mockResolvedValue({ count: 1 });

      await runWithActionOrigin(caller, () => service.delete('x', 'org-1'));
      expect(prisma.trackedLink.updateMany).toHaveBeenCalledOnce();
    });
  });
});
