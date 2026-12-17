import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { PostSpacingDto, ReleaseSpacingDto } from './post-spacing.dto';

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
  it('rejects empty or oversized release lookups and non-string ids', async () => {
    for (const releaseIds of [
      [],
      [''],
      [3],
      Array.from({ length: 101 }, () => 'id'),
    ]) {
      expect(
        await validate(plainToInstance(ReleaseSpacingDto, { releaseIds })),
      ).not.toEqual([]);
    }
  });
});
