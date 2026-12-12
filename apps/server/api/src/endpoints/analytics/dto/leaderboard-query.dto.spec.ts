import {
  AnalyticsDateRangeDto,
  TopContentQueryDto,
} from '@api/endpoints/analytics/dto/leaderboard-query.dto';
import { BadRequestException, ValidationPipe } from '@nestjs/common';

const pipe = new ValidationPipe({ transform: true, whitelist: true });
const selection = {
  startDate: '2026-01-02',
  endDate: '2026-01-04',
  platform: 'twitter',
  credentialId: 'caccount000000000000000001',
  postId: 'cpost00000000000000000001',
};

describe.each([AnalyticsDateRangeDto, TopContentQueryDto])(
  'reporting query validation: %s',
  (metatype) => {
    it('retains the complete valid selection through the HTTP query pipe', async () => {
      await expect(
        pipe.transform(selection, { type: 'query', metatype }),
      ).resolves.toMatchObject(selection);
    });
    it.each(['credentialId', 'postId', 'platform'] as const)(
      'rejects an invalid %s instead of broadening the report',
      async (field) => {
        await expect(
          pipe.transform(
            { ...selection, [field]: 'invalid' },
            { type: 'query', metatype },
          ),
        ).rejects.toBeInstanceOf(BadRequestException);
      },
    );
  },
);
