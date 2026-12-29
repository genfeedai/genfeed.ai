import { CreateDistributionDto } from '@api/collections/distributions/dto/create-distribution.dto';
import { ValidationPipe } from '@api/helpers/pipes/validation.pipe';
import {
  DistributionContentType,
  DistributionPlatform,
} from '@genfeedai/contracts';
import { describe, expect, it } from 'vitest';

describe('CreateDistributionDto', () => {
  const transform = (body: Record<string, unknown>) =>
    new ValidationPipe().transform(body, {
      metatype: CreateDistributionDto,
      type: 'body',
    });
  const message = {
    contentType: DistributionContentType.TEXT,
    platform: DistributionPlatform.TELEGRAM,
    text: 'Hello',
  };

  it('accepts a message that names no chat', async () => {
    await expect(transform(message)).resolves.toMatchObject(message);
  });

  it('drops a chat id sent by the caller', async () => {
    await expect(
      transform({ ...message, chatId: '-100999' }),
    ).resolves.not.toHaveProperty('chatId');
  });

  it.each(['brandId', 'credentialId'])(
    'rejects a %s that is not an entity id',
    async (field) => {
      await expect(
        transform({ ...message, [field]: 'not-an-id' }),
      ).rejects.toThrow();
    },
  );
});
