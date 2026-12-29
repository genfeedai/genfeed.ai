import { ValidationPipe } from '@api/helpers/pipes/validation.pipe';
import { InstagramController } from '@api/services/integrations/instagram/controllers/instagram.controller';
import { SelectInstagramAccountsDto } from '@api/services/integrations/instagram/dto/select-instagram-accounts.dto';
import { OpusProController } from '@api/services/integrations/opuspro/controllers/opuspro.controller';
import { OpusProGenerateVideoDto } from '@api/services/integrations/opuspro/dto/opuspro-generate-video.dto';
import { type ArgumentMetadata, BadRequestException } from '@nestjs/common';
import { describe, expect, it } from 'vitest';

const pipe = new ValidationPipe();
const run = (
  metatype: new () => object,
  value: unknown,
): Promise<Record<string, unknown>> =>
  pipe.transform(value, {
    metatype,
    type: 'body',
  } as ArgumentMetadata) as Promise<Record<string, unknown>>;

const refuses = (metatype: new () => object, body: unknown) =>
  expect(run(metatype, body)).rejects.toBeInstanceOf(BadRequestException);

describe('instagram and opus pro bodies', () => {
  it('binds each handler body to its DTO class', () => {
    const wired: Array<[object, string, unknown]> = [
      [
        InstagramController.prototype,
        'selectAccount',
        SelectInstagramAccountsDto,
      ],
      [OpusProController.prototype, 'generateVideo', OpusProGenerateVideoDto],
    ];

    for (const [target, method, dto] of wired) {
      expect(
        Reflect.getMetadata('design:paramtypes', target, method) as unknown[],
      ).toContain(dto);
    }
  });

  describe('instagram account selection', () => {
    it('accepts the ticked accounts', async () => {
      await expect(
        run(SelectInstagramAccountsDto, { externalIds: ['178', '179'] }),
      ).resolves.toMatchObject({ externalIds: ['178', '179'] });
    });

    it.each([
      ['no ids', {}],
      ['an empty list', { externalIds: [] }],
      ['ids that are numbers', { externalIds: [178] }],
      ['an empty id', { externalIds: [''] }],
      [
        'more than 50 ids',
        { externalIds: Array.from({ length: 51 }, () => 'a') },
      ],
      ['ids that are a string', { externalIds: '178' }],
    ])('refuses %s', async (_label, body) => {
      await refuses(SelectInstagramAccountsDto, body);
    });
  });

  describe('opus pro generation', () => {
    it('keeps the template parameters whole', async () => {
      const params = { captions: true, nested: { a: [1, 2] } };

      const result = await run(OpusProGenerateVideoDto, {
        params,
        templateId: 't1',
      });

      expect(result.params).toEqual(params);
    });

    it.each([
      ['no template', {}],
      ['parameters that are a string', { params: 'x', templateId: 't' }],
      ['a template over 200 characters', { templateId: 'a'.repeat(201) }],
    ])('refuses %s', async (_label, body) => {
      await refuses(OpusProGenerateVideoDto, body);
    });
  });
});
