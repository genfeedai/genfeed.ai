import { DevController } from '@api/endpoints/dev/dev.controller';
import { DebugDiscordCardDto } from '@api/endpoints/dev/dto/debug-discord-card.dto';
import { ValidationPipe } from '@api/helpers/pipes/validation.pipe';
import { type ArgumentMetadata, BadRequestException } from '@nestjs/common';
import { describe, expect, it } from 'vitest';

const ID = '0b1f1f77-bcf8-4cd7-9943-9011a2b3c4d5';

const run = (value: unknown): Promise<Record<string, unknown>> =>
  new ValidationPipe().transform(value, {
    metatype: DebugDiscordCardDto,
    type: 'body',
  } as ArgumentMetadata) as Promise<Record<string, unknown>>;

describe('debug Discord card body', () => {
  it('binds the handler body to the DTO class', () => {
    const paramTypes = Reflect.getMetadata(
      'design:paramtypes',
      DevController.prototype,
      'debugDiscordCard',
    ) as unknown[];

    expect(paramTypes[0]).toBe(DebugDiscordCardDto);
  });

  it('accepts an ingredient id', async () => {
    await expect(run({ ingredientId: ID })).resolves.toEqual({
      ingredientId: ID,
    });
  });

  it.each([
    ['no ingredient id', {}],
    ['an ingredient id that is not an entity id', { ingredientId: 'x' }],
  ])('refuses %s', async (_label, body) => {
    await expect(run(body)).rejects.toBeInstanceOf(BadRequestException);
  });
});
