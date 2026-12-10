import { ValidationPipe } from '@api/helpers/pipes/validation.pipe';
import { TelegramController } from '@api/services/integrations/telegram/controllers/telegram.controller';
import { TelegramGroupConnectController } from '@api/services/integrations/telegram/controllers/telegram-group-connect.controller';
import {
  TelegramGroupConnectDto,
  TelegramVerifyDto,
} from '@api/services/integrations/telegram/dto/telegram-connect.dto';
import { type ArgumentMetadata, BadRequestException } from '@nestjs/common';
import { describe, expect, it } from 'vitest';

const ID = '0b1f1f77-bcf8-4cd7-9943-9011a2b3c4d5';

const pipe = new ValidationPipe();
const run = (
  metatype: new () => object,
  value: unknown,
): Promise<Record<string, unknown>> =>
  pipe.transform(value, {
    metatype,
    type: 'body',
  } as ArgumentMetadata) as Promise<Record<string, unknown>>;

const authData = {
  auth_date: 1_765_000_000,
  first_name: 'John',
  hash: 'abcdef',
  id: 123,
  photo_url: 'https://t.me/photo.jpg',
  username: 'johndoe',
};

describe('telegram connect bodies', () => {
  it('binds each handler body to its DTO class', () => {
    const paramTypes = (target: object, method: string) =>
      Reflect.getMetadata('design:paramtypes', target, method) as unknown[];

    expect(paramTypes(TelegramController.prototype, 'verify')).toContain(
      TelegramVerifyDto,
    );
    expect(
      paramTypes(TelegramGroupConnectController.prototype, 'connect'),
    ).toContain(TelegramGroupConnectDto);
  });

  describe('group connect', () => {
    it('accepts a brand id', async () => {
      await expect(
        run(TelegramGroupConnectDto, { brandId: ID }),
      ).resolves.toMatchObject({ brandId: ID });
    });

    it.each([
      ['no brand', {}],
      ['an empty brand', { brandId: '' }],
      ['a brand that is not an entity id', { brandId: 'x' }],
      ['a brand that is an object', { brandId: { $ne: null } }],
    ])('refuses %s', async (_label, body) => {
      await expect(run(TelegramGroupConnectDto, body)).rejects.toBeInstanceOf(
        BadRequestException,
      );
    });
  });

  describe('verify', () => {
    it('keeps every field of the signed login payload', async () => {
      const result = await run(TelegramVerifyDto, { authData, brandId: ID });

      expect(result.authData).toEqual(authData);
    });

    it.each([
      ['no auth data', { brandId: ID }],
      ['auth data that is a string', { authData: 'x', brandId: ID }],
      ['no brand', { authData }],
      ['a brand that is not an entity id', { authData, brandId: 'x' }],
    ])('refuses %s', async (_label, body) => {
      await expect(run(TelegramVerifyDto, body)).rejects.toBeInstanceOf(
        BadRequestException,
      );
    });
  });
});
