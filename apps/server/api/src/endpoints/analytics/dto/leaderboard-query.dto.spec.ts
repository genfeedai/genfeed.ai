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

it('retains the page and literal search while rejecting invalid offsets', async () => {
  const options = { type: 'query' as const, metatype: TopContentQueryDto };
  await expect(
    pipe.transform({ page: '5', search: 'launch_100%' }, options),
  ).resolves.toMatchObject({ page: 5, search: 'launch_100%' });
  await expect(pipe.transform({ page: '1.5' }, options)).rejects.toBeInstanceOf(
    BadRequestException,
  );
});
