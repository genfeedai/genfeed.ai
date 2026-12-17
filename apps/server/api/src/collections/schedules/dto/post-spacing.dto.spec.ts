import { testId } from '@helpers/testing/test-id.helper';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { PostSpacingDto } from './post-spacing.dto';
import { ReleaseSpacingQueryDto } from './release-spacing-query.dto';

describe('spacing requests', () => {
  it('distinguishes restoring defaults and disabling warnings from invalid gaps', async () => {
    for (const minimumGapMinutes of [null, 0, 1440]) {
      expect(
        await validate(plainToInstance(PostSpacingDto, { minimumGapMinutes })),
      ).toEqual([]);
    }
    for (const minimumGapMinutes of [undefined, -1, 0.5, 1441, '30']) {
      expect(
        await validate(plainToInstance(PostSpacingDto, { minimumGapMinutes })),
      ).not.toEqual([]);
    }
  });
  it('requires a bounded list of valid release IDs', async () => {
    const id = testId('release');
    expect(
      await validate(
        plainToInstance(ReleaseSpacingQueryDto, { releaseIds: [id] }),
      ),
    ).toEqual([]);
    for (const releaseIds of [
      [],
      [''],
      [3],
      [id, 'invalid'],
      Array.from({ length: 101 }, () => id),
    ]) {
      expect(
        await validate(plainToInstance(ReleaseSpacingQueryDto, { releaseIds })),
      ).not.toEqual([]);
    }
  });
});
