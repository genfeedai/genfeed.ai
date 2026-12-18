import type { AuthenticatedUser as User } from '@api/auth/interfaces/authenticated-user.interface';
import {
  RedirectController,
  TrackedLinksController,
} from '@api/collections/tracked-links/controllers/tracked-links.controller';
import { CreateTrackedLinkDto } from '@api/collections/tracked-links/dto/create-tracked-link.dto';
import { TrackClickDto } from '@api/collections/tracked-links/dto/track-click.dto';
import { LinkCardService } from '@api/collections/tracked-links/services/link-card.service';
import { LinkResultsService } from '@api/collections/tracked-links/services/link-results.service';
import { TrackedLinksService } from '@api/collections/tracked-links/services/tracked-links.service';
import { RolesGuard } from '@api/helpers/guards/roles/roles.guard';
import { createRecordedResponse } from '@api/shared/testing/recorded-response.fixture';
import { testId } from '@helpers/testing/test-id.helper';
import { LoggerService } from '@libs/logger/logger.service';
import { Test, TestingModule } from '@nestjs/testing';
import type { Request } from 'express';

const organizationId = testId('org');
const userId = testId('user');
const linkId = testId('link');

// Mock serializers to avoid real serialization in unit tests
vi.mock('@genfeedai/serializers', async (importOriginal) => {
  const actual =
    await importOriginal<typeof import('@genfeedai/serializers')>();
  return {
    ...actual,
    TrackedLinkSerializer: {
      opts: {},
      serialize: vi.fn((data) => data),
    },
  };
});

// Mock response util to return data directly
vi.mock('@api/helpers/utils/response/response.util', () => ({
  serializeCollection: vi.fn((_req, _serializer, data) => data),
  serializeSingle: vi.fn((_req, _serializer, data) => data),
}));

describe('TrackedLinksController', () => {
  let controller: TrackedLinksController;
  let service: TrackedLinksService;

  const mockUser: User = {
    organizationId,
    userId,
  } as unknown as User;

  const mockTrackedLink = {
    _id: linkId,
    clicks: 0,
    contentId: 'content123',
    createdAt: new Date(),
    organization: organizationId,
    originalUrl: 'https://example.com',
    shortCode: 'abc123',
  };

  const mockReq = { originalUrl: '/tracking/links' } as unknown as Request;

  const mockTrackedLinksService = {
    delete: vi.fn(),
    generateTrackingLink: vi.fn(),
    getById: vi.fn(),
    getByShortCode: vi.fn(),
    getContentCTAStats: vi.fn(),
    getContentLinks: vi.fn(),
    listContentLinks: vi.fn(),
    listOrganizationLinks: vi.fn(),
    getLinkPerformance: vi.fn(),
    trackClick: vi.fn(),
    update: vi.fn(),
  };

  const mockLinkResultsService = { getResults: vi.fn() };

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      controllers: [TrackedLinksController],
      providers: [
        {
          provide: TrackedLinksService,
          useValue: mockTrackedLinksService,
        },
        { provide: LinkCardService, useValue: { getCard: vi.fn() } },
        { provide: LinkResultsService, useValue: mockLinkResultsService },
      ],
    })
      .overrideGuard(RolesGuard)
      .useValue({ canActivate: () => true })
      .compile();

    controller = module.get<TrackedLinksController>(TrackedLinksController);
    service = module.get<TrackedLinksService>(TrackedLinksService);
  });

  afterEach(() => {
    vi.clearAllMocks();
  });

  it('should be defined', () => {
    expect(controller).toBeDefined();
  });

  describe('generateLink', () => {
    it('should generate a tracking link', async () => {
      const dto: CreateTrackedLinkDto = {
        contentId: 'content123',
        url: 'https://example.com',
      };

      mockTrackedLinksService.generateTrackingLink.mockResolvedValue(
        mockTrackedLink,
      );

      const result = await controller.generateLink(mockReq, dto, mockUser);

      expect(service.generateTrackingLink).toHaveBeenCalledWith(
        dto,
        mockUser.organizationId,
      );
      expect(result).toBeDefined();
    });
  });

  describe('getLink', () => {
    it('should return a tracked link by id', async () => {
      mockTrackedLinksService.getById.mockResolvedValue(mockTrackedLink);

      const result = await controller.getLink(mockReq, linkId, mockUser);

      expect(service.getById).toHaveBeenCalledWith(
        linkId,
        mockUser.organizationId,
      );
      expect(result).toBeDefined();
    });
  });

  describe('getLinks', () => {
    it('should page content links when contentId provided', async () => {
      const page = { docs: [mockTrackedLink], page: 1, totalDocs: 1 };
      mockTrackedLinksService.listContentLinks.mockResolvedValue(page);

      const result = await controller.getLinks(
        mockReq,
        { contentId: 'content123', limit: 20, page: 2 },
        mockUser,
      );

      expect(service.listContentLinks).toHaveBeenCalledWith(
        'content123',
        mockUser.organizationId,
        { limit: 20, page: 2 },
      );
      expect(result).toBeDefined();
    });

    it('should page organization links when no contentId', async () => {
      const page = { docs: [mockTrackedLink], page: 1, totalDocs: 1 };
      mockTrackedLinksService.listOrganizationLinks.mockResolvedValue(page);

      const result = await controller.getLinks(
        mockReq,
        {
          campaignName: 'summer-campaign',
          limit: 20,
          page: 1,
          platform: 'twitter',
        },
        mockUser,
      );

      expect(service.listOrganizationLinks).toHaveBeenCalledWith(
        mockUser.organizationId,
        {
          campaignName: 'summer-campaign',
          platform: 'twitter',
        },
        { limit: 20, page: 1 },
      );
      expect(result).toBeDefined();
    });
  });

  describe('getResults', () => {
    it("reports the clicks of the caller's organization", async () => {
      const results = { totals: { clicks: 4, uniqueClicks: 3 } };
      mockLinkResultsService.getResults.mockResolvedValue(results);

      await expect(
        controller.getResults({ postId: 'post-1' }, mockUser),
      ).resolves.toBe(results);
      expect(mockLinkResultsService.getResults).toHaveBeenCalledWith(
        organizationId,
        { postId: 'post-1' },
      );
    });
  });

  describe('getLinkPerformance', () => {
    it('should return link performance', async () => {
      const performance = {
        clicks: 150,
        conversionRate: 0.15,
        uniqueClicks: 120,
      };

      mockTrackedLinksService.getLinkPerformance.mockResolvedValue(performance);

      const result = await controller.getLinkPerformance(linkId, mockUser);

      expect(service.getLinkPerformance).toHaveBeenCalledWith(
        linkId,
        mockUser.organizationId,
      );
      expect(result).toEqual(performance);
    });
  });

  describe('getContentCTAStats', () => {
    it('should return CTA stats for content', async () => {
      const contentId = 'content123';
      const stats = {
        ctaPerformance: [
          { clicks: 300, cta: 'Learn More' },
          { clicks: 200, cta: 'Sign Up' },
        ],
        totalClicks: 500,
      };

      mockTrackedLinksService.getContentCTAStats.mockResolvedValue(stats);

      const result = await controller.getContentCTAStats(contentId, mockUser);

      expect(service.getContentCTAStats).toHaveBeenCalledWith(
        contentId,
        mockUser.organizationId,
      );
      expect(result).toEqual(stats);
    });
  });

  describe('updateLink', () => {
    it('should update a tracked link', async () => {
      const updates = { title: 'Updated Campaign' };

      const updated = { ...mockTrackedLink, ...updates };
      mockTrackedLinksService.update.mockResolvedValue(updated);

      const result = await controller.updateLink(
        mockReq,
        linkId,
        updates,
        mockUser,
      );

      expect(service.update).toHaveBeenCalledWith(
        linkId,
        mockUser.organizationId,
        updates,
      );
      expect(result).toBeDefined();
    });
  });

  describe('deleteLink', () => {
    it('should delete a tracked link', async () => {
      mockTrackedLinksService.delete.mockResolvedValue(undefined);

      const result = await controller.deleteLink(linkId, mockUser);

      expect(service.delete).toHaveBeenCalledWith(
        linkId,
        mockUser.organizationId,
      );
      expect(result).toEqual({ success: true });
    });
  });

  describe('trackClick', () => {
    it('should track a click', async () => {
      const dto: TrackClickDto = {
        linkId,
        sessionId: 'session123',
      };

      const req = { headers: {}, ip: '127.0.0.1' } as Request;
      mockTrackedLinksService.trackClick.mockResolvedValue(undefined);

      const result = await controller.trackClick(dto, req);

      expect(service.trackClick).toHaveBeenCalledWith(dto, {
        headers: req.headers,
        ip: req.ip,
      });
      expect(result).toEqual({ success: true });
    });
  });
});

describe('RedirectController', () => {
  let controller: RedirectController;
  let service: TrackedLinksService;

  const mockTrackedLink = {
    id: linkId,
    expiresAt: null,
    originalUrl: 'https://example.com',
    shortCode: 'abc123',
    shortUrl: 'https://go.test/abc123',
    title: null as string | null,
  };

  const mockTrackedLinksService = {
    getByShortCode: vi.fn(),
    trackClick: vi.fn(),
  };
  const mockLinkCardService = { getCard: vi.fn() };

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      controllers: [RedirectController],
      providers: [
        {
          provide: TrackedLinksService,
          useValue: mockTrackedLinksService,
        },
        { provide: LinkCardService, useValue: mockLinkCardService },
        {
          provide: LoggerService,
          useValue: {
            debug: vi.fn(),
            error: vi.fn(),
            log: vi.fn(),
            warn: vi.fn(),
          },
        },
      ],
    })
      .overrideGuard(RolesGuard)
      .useValue({ canActivate: () => true })
      .compile();

    controller = module.get<RedirectController>(RedirectController);
    service = module.get<TrackedLinksService>(TrackedLinksService);
  });

  afterEach(() => {
    vi.clearAllMocks();
  });

  it('should be defined', () => {
    expect(controller).toBeDefined();
  });

  describe('redirect', () => {
    it('should redirect to original URL', async () => {
      const shortCode = 'abc123';
      const req: Partial<Request> = {
        get: vi.fn().mockReturnValue(undefined),
        headers: {},
        ip: '127.0.0.1',
      };
      const { recorded, res } = createRecordedResponse();

      mockTrackedLinksService.getByShortCode.mockResolvedValue(mockTrackedLink);
      mockTrackedLinksService.trackClick.mockResolvedValue(undefined);

      await controller.redirect(shortCode, req as Request, res);

      expect(service.getByShortCode).toHaveBeenCalledWith(shortCode);
      expect(recorded.status).toBe(302);
      expect(recorded.location).toBe(mockTrackedLink.originalUrl);
    });

    it('should return 404 when link not found', async () => {
      const shortCode = 'invalid';
      const req = {} as Request;
      const { recorded, res } = createRecordedResponse();

      mockTrackedLinksService.getByShortCode.mockResolvedValue(null);

      await controller.redirect(shortCode, req, res);

      expect(recorded.status).toBe(404);
      expect(recorded.body).toBe('Link not found');
    });

    it('should return 410 when link expired', async () => {
      const shortCode = 'expired';
      const req = {} as Request;
      const { recorded, res } = createRecordedResponse();

      const expiredLink = {
        ...mockTrackedLink,
        expiresAt: new Date(Date.now() - 86400000), // Yesterday
      };

      mockTrackedLinksService.getByShortCode.mockResolvedValue(expiredLink);

      await controller.redirect(shortCode, req, res);

      expect(recorded.status).toBe(410);
      expect(recorded.body).toBe('Link expired');
    });

    describe('by reader', () => {
      const browser =
        'Mozilla/5.0 (iPhone; CPU iPhone OS 20_0 like Mac OS X) AppleWebKit/605.1.15 Safari/604.1';

      const open = async (
        userAgent: string,
        { link = mockTrackedLink, method = 'GET' } = {},
      ) => {
        mockTrackedLinksService.getByShortCode.mockResolvedValue(link);
        mockTrackedLinksService.trackClick.mockResolvedValue(undefined);
        const { recorded, res } = createRecordedResponse();
        const headers: Record<string, string> = { 'user-agent': userAgent };
        await controller.redirect(
          'abc123',
          {
            get: (name: string) => headers[name],
            headers,
            ip: '203.0.113.7',
            method,
          } as unknown as Request,
          res,
        );
        return recorded;
      };

      beforeEach(() => {
        mockLinkCardService.getCard.mockResolvedValue({
          description: 'A <b>deep</b> dive',
          imageUrl: 'https://i.ytimg.com/vi/abc/maxresdefault.jpg',
          title: 'Episode "12"',
        });
      });

      it('counts and redirects a person', async () => {
        const recorded = await open(browser);

        expect(recorded.status).toBe(302);
        expect(recorded.location).toBe('https://example.com');
        expect(mockTrackedLinksService.trackClick).toHaveBeenCalledOnce();
      });

      it.each([
        'Twitterbot/1.0',
        'LinkedInBot/1.0 (compatible; Mozilla/5.0)',
        'facebookexternalhit/1.1',
        'Slackbot-LinkExpanding 1.0',
        'GenfeedBot/1.0 (link preview)',
      ])('gives %s the large image card, uncounted', async (userAgent) => {
        const recorded = await open(userAgent);

        expect(recorded.status).toBe(200);
        expect(recorded.location).toBeUndefined();
        expect(recorded.headers['Content-Type']).toBe(
          'text/html; charset=utf-8',
        );
        expect(recorded.body).toContain(
          '<meta name="twitter:card" content="summary_large_image">',
        );
        expect(recorded.body).toContain(
          '<meta property="og:image" content="https://i.ytimg.com/vi/abc/maxresdefault.jpg">',
        );
        expect(recorded.body).toContain(
          '<meta property="og:url" content="https://go.test/abc123">',
        );
        expect(recorded.body).not.toContain('<b>');
        expect(recorded.body).not.toContain('Episode "12"');
        expect(mockTrackedLinksService.trackClick).not.toHaveBeenCalled();
      });

      it("shows the link's own title on the card", async () => {
        const recorded = await open('Twitterbot/1.0', {
          link: { ...mockTrackedLink, title: 'Launch week' },
        });

        expect(recorded.body).toContain(
          '<meta property="og:title" content="Launch week">',
        );
      });

      it('redirects a card crawler when the destination has no card', async () => {
        mockLinkCardService.getCard.mockResolvedValue(null);

        const recorded = await open('Twitterbot/1.0');

        expect(recorded.status).toBe(302);
        expect(mockTrackedLinksService.trackClick).not.toHaveBeenCalled();
      });

      it.each([
        ['another bot', 'Googlebot/2.1', 'GET'],
        ['a HEAD probe', browser, 'HEAD'],
      ])('redirects %s without counting it', async (_name, agent, method) => {
        const recorded = await open(agent, { method });

        expect(recorded.status).toBe(302);
        expect(mockTrackedLinksService.trackClick).not.toHaveBeenCalled();
      });
    });
  });
});
