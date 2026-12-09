import { ReplyBotConfigsController } from '@api/collections/reply-bot-configs/controllers/reply-bot-configs.controller';
import { TriggerPollingDto } from '@api/collections/reply-bot-configs/dto/trigger-polling.dto';
import { ValidationPipe } from '@api/helpers/pipes/validation.pipe';
import { type ArgumentMetadata, BadRequestException } from '@nestjs/common';
import { describe, expect, it } from 'vitest';

const ID = '0b1f1f77-bcf8-4cd7-9943-9011a2b3c4d5';

const run = (value: unknown): Promise<Record<string, unknown>> =>
  new ValidationPipe().transform(value, {
    metatype: TriggerPollingDto,
    type: 'body',
  } as ArgumentMetadata) as Promise<Record<string, unknown>>;

describe('trigger polling body', () => {
  it('binds the handler body to the DTO class', () => {
    const paramTypes = Reflect.getMetadata(
      'design:paramtypes',
      ReplyBotConfigsController.prototype,
      'triggerPolling',
    ) as unknown[];

    expect(paramTypes[1]).toBe(TriggerPollingDto);
  });

  it('accepts a credential id and drops undeclared fields', async () => {
    const body = await run({ credentialId: ID, organizationId: 'other-org' });

    expect(body.credentialId).toBe(ID);
    expect(body).not.toHaveProperty('organizationId');
  });

  it.each([
    ['no credential id', {}],
    ['a credential id that is not an entity id', { credentialId: 'x' }],
  ])('refuses %s', async (_label, body) => {
    await expect(run(body)).rejects.toBeInstanceOf(BadRequestException);
  });
});
