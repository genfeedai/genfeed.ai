import { ORGANIZATION_MODULE_KEY } from '@api/common/organization-modules/organization-module.decorator';
import { RolesGuard } from '@api/helpers/guards/roles/roles.guard';
import { TwitterPublishType } from '@api/services/twitter-pipeline/dto/twitter-pipeline.dto';
import { TwitterPipelineController } from '@api/services/twitter-pipeline/twitter-pipeline.controller';
import { TwitterPipelineService } from '@api/services/twitter-pipeline/twitter-pipeline.service';
import { GUARDS_METADATA } from '@nestjs/common/constants';
import { Test, TestingModule } from '@nestjs/testing';

describe('TwitterPipelineController', () => {
  let controller: TwitterPipelineController;
  let service: vi.Mocked<TwitterPipelineService>;

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      controllers: [TwitterPipelineController],
      providers: [
        {
          provide: TwitterPipelineService,
          useValue: {
            draft: vi.fn(),
            publish: vi.fn(),
            search: vi.fn(),
          },
        },
      ],
    })
      .overrideGuard(RolesGuard)
      .useValue({ canActivate: () => true })
      .compile();

    controller = module.get<TwitterPipelineController>(
      TwitterPipelineController,
    );
    service = module.get(TwitterPipelineService);
  });

  it('should be defined', () => {
    expect(controller).toBeDefined();
  });

  it('declares Discovery for search/drafts and Publishing for outbound posts', () => {
    expect(
      Reflect.getMetadata(ORGANIZATION_MODULE_KEY, controller.search),
    ).toEqual({ moduleId: 'discovery', operation: undefined });
    expect(
      Reflect.getMetadata(ORGANIZATION_MODULE_KEY, controller.draft),
    ).toEqual({ moduleId: 'discovery', operation: undefined });
    expect(
      Reflect.getMetadata(ORGANIZATION_MODULE_KEY, controller.publish),
    ).toEqual({ moduleId: 'publishing', operation: undefined });
  });

  it('requires RolesGuard so the :organizationId path must match the caller membership', () => {
    expect(
      Reflect.getMetadata(GUARDS_METADATA, TwitterPipelineController),
    ).toEqual([RolesGuard]);
  });

  describe('search', () => {
    it('should call service.search with params', async () => {
      service.search.mockResolvedValue([]);
      await controller.search('org-1', {
        brandId: 'brand-1',
        query: 'test',
      });
      expect(service.search).toHaveBeenCalledWith('org-1', 'brand-1', 'test', {
        maxResults: undefined,
      });
    });
  });

  describe('draft', () => {
    it('should call service.draft', async () => {
      service.draft.mockResolvedValue([]);
      const user = { organizationId: 'org-1', userId: 'user-1' } as never;
      await controller.draft(
        'org-1',
        {
          brandId: 'brand-1',
          searchResults: [],
          voiceConfig: {
            description: 'Test voice',
            handle: 'test',
            searchQuery: 'test',
          },
        },
        user,
      );
      expect(service.draft).toHaveBeenCalledWith(
        'org-1',
        [],
        expect.objectContaining({ handle: 'test' }),
        'brand-1',
        user,
      );
    });
  });

  describe('publish', () => {
    it('should call service.publish', async () => {
      service.publish.mockResolvedValue({ success: true });
      await controller.publish(
        'org-1',
        { brandId: 'b', text: 'hi', type: TwitterPublishType.REPLY },
        { userId: 'user-1' } as never,
      );
      expect(service.publish).toHaveBeenCalledWith(
        'org-1',
        'b',
        {
          targetTweetId: undefined,
          text: 'hi',
          type: TwitterPublishType.REPLY,
        },
        'user-1',
      );
    });
  });
});
