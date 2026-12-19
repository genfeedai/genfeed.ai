import { BotActivitiesQueryDto } from '@api/collections/bot-activities/dto/bot-activities-query.dto';
import {
  CreatorsQueryDto,
  PatternsQueryDto,
} from '@api/collections/content-intelligence/dto/patterns-query.dto';
import { GenerateTrendIdeasDto } from '@api/collections/trends/dto/trend-ideas.dto';
import { ValidationPipe } from '@api/helpers/pipes/validation.pipe';
import { ListPostsQueryDto } from '@api/services/ai-influencer/dto/generate-post.dto';
import { BadRequestException } from '@nestjs/common';

// Query string values always arrive as strings.
describe('numeric query parameters through the global pipe', () => {
  const pipe = new ValidationPipe();

  it.each([
    [BotActivitiesQueryDto, { limit: '20', page: '2' }, { limit: 20, page: 2 }],
    [
      PatternsQueryDto,
      {
        limit: '20',
        minEngagementRate: '1.5',
        minRelevanceWeight: '0.4',
        page: '2',
      },
      { limit: 20, minEngagementRate: 1.5, minRelevanceWeight: 0.4, page: 2 },
    ],
    [CreatorsQueryDto, { limit: '20', page: '2' }, { limit: 20, page: 2 }],
    [GenerateTrendIdeasDto, { limit: '5' }, { limit: 5 }],
    [ListPostsQueryDto, { limit: '20', page: '2' }, { limit: 20, page: 2 }],
  ])('accepts numbers for %o', async (metatype, query, expected) => {
    await expect(
      pipe.transform(query, { metatype, type: 'query' }),
    ).resolves.toMatchObject(expected);
  });

  it.each([
    BotActivitiesQueryDto,
    PatternsQueryDto,
    CreatorsQueryDto,
    GenerateTrendIdeasDto,
    ListPostsQueryDto,
  ])('still rejects an invalid limit for %o', async (metatype) => {
    for (const limit of ['0', '101', 'many']) {
      await expect(
        pipe.transform({ limit }, { metatype, type: 'query' }),
      ).rejects.toBeInstanceOf(BadRequestException);
    }
  });
});
