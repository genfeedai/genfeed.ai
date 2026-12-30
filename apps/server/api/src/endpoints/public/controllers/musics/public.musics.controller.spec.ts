import { Readable, type Writable } from 'node:stream';
import { finished } from 'node:stream/promises';
import { MusicsService } from '@api/collections/musics/services/musics.service';
import { PublicMusicsController } from '@api/endpoints/public/controllers/musics/public.musics.controller';
import { BaseQueryDto } from '@api/helpers/dto/base-query.dto';
import { RolesGuard } from '@api/helpers/guards/roles/roles.guard';
import { FilesClientService } from '@api/services/files-microservice/client/files-client.service';
import { AuthorizedMediaUrlService } from '@api/services/media-urls/authorized-media-url.service';
import { createRecordedResponse } from '@api/shared/testing/recorded-response.fixture';
import {
  createIngredientDocumentFixture,
  createPaginatedFixture,
} from '@api-test/fixtures/ingredient-document.fixture';
import { tenantReadQuery } from '@api-test/helpers/tenant-read.fixture';
import { delegateFindOneSelect } from '@api-test/mocks/service.mocks';
import { AssetScope, IngredientStatus } from '@genfeedai/contracts';
import { testId } from '@helpers/testing/test-id.helper';
import { ConfigService } from '@libs/config/config.service';
import { LoggerService } from '@libs/logger/logger.service';
import { Test, TestingModule } from '@nestjs/testing';
import type { Request as ExpressRequest } from 'express';

vi.mock('@api/helpers/utils/response/response.util', () => ({
  returnNotFound: vi.fn((type, id) => ({
    errors: [
      { detail: `${type} ${id} not found`, status: '404', title: 'Not Found' },
    ],
  })),
  serializeCollection: vi.fn((_req, _serializer, data) => ({
    data: data.docs || data,
  })),
  serializeSingle: vi.fn((_req, _serializer, data) => ({ data })),
  setTopLinks: vi.fn((_req, opts) => opts),
}));

describe('PublicMusicsController', () => {
  let controller: PublicMusicsController;
  let filesClientService: vi.Mocked<FilesClientService>;
  let musicsService: vi.Mocked<MusicsService>;

  const mockRequest = {
    originalUrl: '/api/public/musics',
    query: {},
  } as unknown as ExpressRequest;

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      controllers: [PublicMusicsController],
      providers: [
        {
          provide: AuthorizedMediaUrlService,
          useValue: { projectPublicIngredients: vi.fn().mockResolvedValue([]) },
        },
        {
          provide: ConfigService,
          useValue: { isAuthorizedMediaDeliveryEnabled: false },
        },
        {
          provide: FilesClientService,
          useValue: {
            getFileFromS3: vi.fn(),
          },
        },
        {
          provide: MusicsService,
          useValue: {
            findAll: vi.fn(),
            findOne: vi.fn(),
            findOneSelect: delegateFindOneSelect(),
          },
        },
        {
          provide: LoggerService,
          useValue: {
            error: vi.fn(),
            log: vi.fn(),
          },
        },
      ],
    })
      .overrideGuard(RolesGuard)
      .useValue({ canActivate: () => true })
      .compile();

    controller = module.get<PublicMusicsController>(PublicMusicsController);
    filesClientService = module.get(FilesClientService);
    musicsService = module.get(MusicsService);

    vi.clearAllMocks();
  });

  it('should be defined', () => {
    expect(controller).toBeDefined();
  });

  describe('findPublicMusics', () => {
    it('should return public musics list', async () => {
      const query = tenantReadQuery(BaseQueryDto, { limit: 10, page: 1 });
      const mockMusics = createPaginatedFixture([
        createIngredientDocumentFixture({ id: 'music1', title: 'Song 1' }),
        createIngredientDocumentFixture({ id: 'music2', title: 'Song 2' }),
      ]);

      musicsService.findAll.mockResolvedValue(mockMusics);

      const result = await controller.findPublicMusics(mockRequest, query);

      expect(musicsService.findAll).toHaveBeenCalled();
      expect(musicsService.findAll.mock.calls[0][0]).toMatchObject({
        where: {
          category: 'MUSIC',
          scope: AssetScope.PUBLIC,
          status: IngredientStatus.GENERATED,
        },
      });
      expect(result).toEqual({ data: mockMusics.docs });
    });

    it('should filter by brand when provided', async () => {
      const query = tenantReadQuery(BaseQueryDto, { limit: 10, page: 1 });
      const brandId = testId('brand');
      const mockMusics = createPaginatedFixture([
        createIngredientDocumentFixture({ brandId, id: 'music1' }),
      ]);

      musicsService.findAll.mockResolvedValue(mockMusics);

      const result = await controller.findPublicMusics(
        mockRequest,
        query,
        undefined,
        brandId,
      );

      expect(result).toEqual({ data: mockMusics.docs });

      const callArgs = musicsService.findAll.mock.calls[0][0] as {
        where: Record<string, unknown>;
      };
      expect(callArgs.where.brandId).toBe(brandId);
    });

    it('should filter by tag when provided', async () => {
      const query = tenantReadQuery(BaseQueryDto, { limit: 10, page: 1 });
      const tag = 'electronic';
      const mockMusics = createPaginatedFixture([
        createIngredientDocumentFixture({
          id: 'music1',
          metadata: { tags: ['electronic'] },
        }),
      ]);

      musicsService.findAll.mockResolvedValue(mockMusics);

      const result = await controller.findPublicMusics(mockRequest, query, tag);

      expect(result).toEqual({ data: mockMusics.docs });

      const callArgs = musicsService.findAll.mock.calls[0][0] as {
        where: Record<string, unknown>;
      };
      expect(callArgs.where.tags).toEqual({
        some: { label: { contains: tag, mode: 'insensitive' } },
      });
    });
  });

  describe('getMusicMetadata', () => {
    it('should return music metadata for valid id', async () => {
      const musicId = testId('music');
      const mockMusic = createIngredientDocumentFixture({
        id: musicId,
        status: IngredientStatus.GENERATED,
        title: 'Test Song',
      });

      musicsService.findOne.mockResolvedValue(mockMusic);

      // Controller signature: getMusicMetadata(@Req() request, @Param('musicId') musicId)
      const result = await controller.getMusicMetadata(mockRequest, musicId);

      expect(musicsService.findOne).toHaveBeenCalledWith(
        {
          id: musicId,
          category: 'MUSIC',
          scope: AssetScope.PUBLIC,
          status: IngredientStatus.GENERATED,
        },
        ['metadata', 'brand'],
      );
      expect(result).toEqual({ data: mockMusic });
    });

    it('should return not found for invalid object id', async () => {
      const invalidId = 'invalid-id';
      const responseUtil = await import(
        '@api/helpers/utils/response/response.util'
      );
      const returnNotFound = responseUtil.returnNotFound;

      const result = await controller.getMusicMetadata(mockRequest, invalidId);

      expect(musicsService.findOne).not.toHaveBeenCalled();
      expect(returnNotFound).toHaveBeenCalledWith(
        'PublicMusicsController',
        invalidId,
      );
      expect(result).toEqual({
        errors: [
          {
            detail: `PublicMusicsController ${invalidId} not found`,
            status: '404',
            title: 'Not Found',
          },
        ],
      });
    });

    it('should return not found when music does not exist', async () => {
      const musicId = testId('music');
      const responseUtil = await import(
        '@api/helpers/utils/response/response.util'
      );
      const returnNotFound = responseUtil.returnNotFound;

      musicsService.findOne.mockResolvedValue(null);

      await controller.getMusicMetadata(mockRequest, musicId);

      expect(returnNotFound).toHaveBeenCalledWith(
        'PublicMusicsController',
        musicId,
      );
    });
  });

  describe('getMusic', () => {
    it('should stream music file successfully', async () => {
      const musicId = testId('music');
      const mockMusic = createIngredientDocumentFixture({
        id: musicId,
        status: IngredientStatus.GENERATED,
      });

      musicsService.findOne.mockResolvedValue(mockMusic);
      filesClientService.getFileFromS3.mockResolvedValue(
        Readable.from(['mp3-bytes']),
      );
      const { recorded, res } = createRecordedResponse();

      // Controller signature: getMusic(@Param('musicId') musicId, @Res() res)
      await controller.getMusic(musicId, res);
      await finished(res as unknown as Writable);

      expect(musicsService.findOne).toHaveBeenCalledWith({
        id: musicId,
        category: 'MUSIC',
        scope: AssetScope.PUBLIC,
        status: IngredientStatus.GENERATED,
      });
      expect(filesClientService.getFileFromS3).toHaveBeenCalledWith(
        musicId,
        'musics',
      );
      expect(recorded.headers).toEqual({
        'Cache-Control': 'public, max-age=3600',
        'Content-Disposition': `inline; filename="${musicId}.mp3"`,
        'Content-Type': 'audio/mpeg',
      });
      expect(recorded.body).toBe('mp3-bytes');
    });

    it('streams the stored file when it is not named after the music', async () => {
      const musicId = testId('music');
      musicsService.findOne.mockResolvedValue(
        createIngredientDocumentFixture({
          id: musicId,
          s3Key: 'ingredients/musics/stored-name',
        }),
      );
      filesClientService.getFileFromS3.mockImplementation(async (key, type) =>
        Readable.from([`${type}/${key}`]),
      );
      const { recorded, res } = createRecordedResponse();

      await controller.getMusic(musicId, res);
      await finished(res as unknown as Writable);

      expect(recorded.body).toBe('musics/stored-name');
    });

    it('should return 404 when music not found', async () => {
      const musicId = testId('music');

      musicsService.findOne.mockResolvedValue(null);

      const { recorded, res } = createRecordedResponse();

      await controller.getMusic(musicId, res);

      expect(recorded.status).toBe(404);
      expect(recorded.json).toEqual({ error: 'Music not found' });
    });

    it('should handle S3 file retrieval error', async () => {
      const musicId = testId('music');
      const mockMusic = createIngredientDocumentFixture({
        id: musicId,
        status: IngredientStatus.GENERATED,
      });

      musicsService.findOne.mockResolvedValue(mockMusic);
      filesClientService.getFileFromS3.mockRejectedValue(new Error('S3 error'));

      const { recorded, res } = createRecordedResponse();

      await controller.getMusic(musicId, res);

      expect(recorded.status).toBe(404);
      expect(recorded.json).toEqual({ error: 'Music file not found' });
    });
  });
});
