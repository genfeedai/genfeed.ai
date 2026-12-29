import { PublicYoutubeOutliersController } from '@api/endpoints/public/controllers/youtube-outliers/public-youtube-outliers.controller';
import { PublicYoutubeOutliersService } from '@api/endpoints/public/services/public-youtube-outliers.service';
import { YoutubePublicProvider } from '@api/services/source-collector/providers/youtube-public.provider';
import {
  IS_YOUTUBE_OUTLIERS_PAUSED,
  YOUTUBE_OUTLIERS_PAUSED_MESSAGE,
} from '@genfeedai/contracts';
import { createMockLogger } from '@libs/logger/logger.mock';
import { LoggerService } from '@libs/logger/logger.service';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

describe.runIf(IS_YOUTUBE_OUTLIERS_PAUSED)(
  'POST /public/youtube-outliers while the tool is paused',
  () => {
    let app: INestApplication;
    let youtubeCalls: string[];

    beforeEach(async () => {
      youtubeCalls = [];
      const module = await Test.createTestingModule({
        controllers: [PublicYoutubeOutliersController],
        providers: [
          PublicYoutubeOutliersService,
          { provide: LoggerService, useValue: createMockLogger() },
          {
            provide: YoutubePublicProvider,
            useValue: {
              canCollect: async () => {
                youtubeCalls.push('canCollect');
                return true;
              },
              collectTimeline: async () => {
                youtubeCalls.push('collectTimeline');
                return { posts: [] };
              },
            },
          },
        ],
      }).compile();
      app = module.createNestApplication();
      await app.init();
    });

    afterEach(async () => {
      await app.close();
    });

    it.each([
      { body: { channel: '@SomeChannel' }, name: 'a channel' },
      { body: {}, name: 'an empty body' },
    ])('refuses $name without calling YouTube', async ({ body }) => {
      const response = await request(app.getHttpServer())
        .post('/public/youtube-outliers')
        .send(body);

      expect(response.status).toBe(403);
      expect(response.body).toMatchObject({
        code: 'youtube_outliers_paused',
        message: YOUTUBE_OUTLIERS_PAUSED_MESSAGE,
      });
      expect(youtubeCalls).toEqual([]);
    });
  },
);
