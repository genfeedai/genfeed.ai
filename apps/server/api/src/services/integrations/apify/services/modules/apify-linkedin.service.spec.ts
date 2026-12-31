import { ResearchCollectionRunner } from '@api/services/research-access/research-collection-runner.service';
/**
 * @fileoverview Tests for ApifyLinkedInService
 */

import type { ApifyLinkedInPost } from '@api/services/integrations/apify/interfaces/apify.interfaces';
import {
  APIFY_ACTOR_IDS,
  ApifyBaseService,
} from '@api/services/integrations/apify/services/modules/apify-base.service';
import { ApifyLinkedInService } from '@api/services/integrations/apify/services/modules/apify-linkedin.service';
import { Test, TestingModule } from '@nestjs/testing';

describe('ApifyLinkedInService', () => {
  const researchRunner = { run: vi.fn() };
  let service: ApifyLinkedInService;
  let baseService: vi.Mocked<ApifyBaseService>;

  const mockRawPost: ApifyLinkedInPost = {
    content: 'Great news for our customers',
    engagement: { comments: 5, likes: 40, shares: 2 },
    id: '7541548233819357184',
    linkedinUrl: 'https://www.linkedin.com/posts/testprofile_activity-1',
    postedAt: { date: '2026-12-23T17:00:14.133Z' },
  };

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        { provide: ResearchCollectionRunner, useValue: researchRunner },
        ApifyLinkedInService,
        {
          provide: ApifyBaseService,
          useValue: {
            ACTORS: APIFY_ACTOR_IDS,
            getApiToken: vi.fn().mockReturnValue('test-token'),
            logFailure: vi.fn(),
            loggerService: {
              error: vi.fn(),
              log: vi.fn(),
              warn: vi.fn(),
            },
            runActor: vi.fn(),
          },
        },
      ],
    }).compile();

    service = module.get<ApifyLinkedInService>(ApifyLinkedInService);
    baseService = module.get(ApifyBaseService);
  });

  afterEach(() => {
    vi.clearAllMocks();
  });

  it('should be defined', () => {
    expect(service).toBeDefined();
  });

  describe('getLinkedInProfilePosts', () => {
    it('returns the posts of the profile and drops rows without an id', async () => {
      baseService.runActor.mockResolvedValue([
        mockRawPost,
        { error: 'no_items' },
      ]);

      const result = await service.getLinkedInProfilePosts(
        'https://www.linkedin.com/in/testprofile',
        { limit: 10 },
      );

      expect(result).toEqual([mockRawPost]);
      expect(baseService.runActor).toHaveBeenCalledWith(
        'harvestapi/linkedin-profile-posts',
        {
          includeReposts: false,
          maxPosts: 10,
          targetUrls: ['https://www.linkedin.com/in/testprofile'],
        },
      );
    });

    it('should throw when APIFY_API_TOKEN is not configured', async () => {
      baseService.getApiToken.mockReturnValue(null);

      await expect(
        service.getLinkedInProfilePosts(
          'https://www.linkedin.com/in/testprofile',
        ),
      ).rejects.toThrow('APIFY_API_TOKEN is not configured');
    });

    it('should rethrow when the actor run fails', async () => {
      baseService.runActor.mockRejectedValue(new Error('Actor failed'));

      await expect(
        service.getLinkedInProfilePosts(
          'https://www.linkedin.com/in/testprofile',
        ),
      ).rejects.toThrow('Actor failed');
    });
  });
  it('governs hosted timelines before legacy token admission with unchanged input', async () => {
    baseService.getApiToken.mockReturnValue(null);
    researchRunner.run.mockResolvedValue([]);
    await expect(
      service.getLinkedInProfilePosts(
        'https://linkedin.com/in/creator',
        { limit: 7 },
        { organizationId: 'org-1', origin: 'social-source' },
      ),
    ).resolves.toEqual([]);
    expect(researchRunner.run).toHaveBeenCalledWith(
      'org-1',
      'harvestapi/linkedin-profile-posts',
      {
        includeReposts: false,
        maxPosts: 7,
        targetUrls: ['https://linkedin.com/in/creator'],
      },
      { tokenMode: 'hosted-only', requestScope: 'social-source-hosted' },
    );
    expect(baseService.runActor).not.toHaveBeenCalled();
    expect(baseService.getApiToken).not.toHaveBeenCalled();
  });
});
