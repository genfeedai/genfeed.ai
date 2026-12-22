import {
  TwitterPipelinePublishDto,
  TwitterPublishType,
} from '@api/services/twitter-pipeline/dto/twitter-pipeline.dto';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { describe, expect, it } from 'vitest';

async function textErrors(type: TwitterPublishType, length: number) {
  const dto = plainToInstance(TwitterPipelinePublishDto, {
    brandId: 'brand-1',
    text: 'x'.repeat(length),
    type,
  });
  const errors = await validate(dto);
  return errors.filter((error) => error.property === 'text');
}

describe('TwitterPipelinePublishDto text length', () => {
  it.each([TwitterPublishType.ORIGINAL, TwitterPublishType.QUOTE])(
    'accepts a long %s post',
    async (type) => {
      expect(await textErrors(type, 900)).toEqual([]);
    },
  );

  it('refuses a reply over 280', async () => {
    expect(await textErrors(TwitterPublishType.REPLY, 281)).toHaveLength(1);
  });

  it('refuses a post over the X ceiling', async () => {
    expect(await textErrors(TwitterPublishType.ORIGINAL, 25_001)).toHaveLength(
      1,
    );
  });
});
