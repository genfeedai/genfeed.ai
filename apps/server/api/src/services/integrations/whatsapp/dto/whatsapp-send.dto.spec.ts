import { ValidationPipe } from '@api/helpers/pipes/validation.pipe';
import { WhatsappController } from '@api/services/integrations/whatsapp/controllers/whatsapp.controller';
import {
  WhatsappSendMessageDto,
  WhatsappSendTemplateDto,
} from '@api/services/integrations/whatsapp/dto/whatsapp-send.dto';
import { type ArgumentMetadata, BadRequestException } from '@nestjs/common';
import { describe, expect, it } from 'vitest';

const ID = '0b1f1f77-bcf8-4cd7-9943-9011a2b3c4d5';
const SID = `HX${'a1'.repeat(16)}`;

const pipe = new ValidationPipe();
const run = (
  metatype: new () => object,
  value: unknown,
): Promise<Record<string, unknown>> =>
  pipe.transform(value, {
    metatype,
    type: 'body',
  } as ArgumentMetadata) as Promise<Record<string, unknown>>;

const message = { body: 'Hello', brandId: ID, to: '+19998887777' };
const template = { brandId: ID, templateSid: SID, to: '+19998887777' };

describe('whatsapp send bodies', () => {
  it('binds each handler body to its DTO class', () => {
    const paramTypes = (method: string) =>
      Reflect.getMetadata(
        'design:paramtypes',
        WhatsappController.prototype,
        method,
      ) as unknown[];

    expect(paramTypes('sendMessage')).toContain(WhatsappSendMessageDto);
    expect(paramTypes('sendTemplateMessage')).toContain(
      WhatsappSendTemplateDto,
    );
  });

  describe('message', () => {
    it('accepts a text message and one with https media', async () => {
      await expect(run(WhatsappSendMessageDto, message)).resolves.toMatchObject(
        message,
      );
      const withMedia = {
        ...message,
        mediaUrl: 'https://cdn.example.com/a.jpg',
      };
      await expect(
        run(WhatsappSendMessageDto, withMedia),
      ).resolves.toMatchObject(withMedia);
    });

    it('drops keys it does not own', async () => {
      const result = await run(WhatsappSendMessageDto, {
        ...message,
        organizationId: 'other',
      });
      expect(result).not.toHaveProperty('organizationId');
    });

    it.each([
      ['no brand', { ...message, brandId: undefined }],
      ['a brand that is not an entity id', { ...message, brandId: 'x' }],
      ['a brand that is an object', { ...message, brandId: { $ne: null } }],
      ['no recipient', { ...message, to: undefined }],
      ['a recipient without a plus sign', { ...message, to: '19998887777' }],
      [
        'a recipient with a channel prefix',
        { ...message, to: 'whatsapp:+1999' },
      ],
      ['a recipient that is a number', { ...message, to: 19998887777 }],
      ['a body that is not text', { ...message, body: { a: 1 } }],
      ['a body over 1600 characters', { ...message, body: 'x'.repeat(1601) }],
      [
        'media over http',
        { ...message, mediaUrl: 'http://cdn.example.com/a.jpg' },
      ],
      [
        'media that is not a URL',
        { ...message, mediaUrl: 'file:///etc/passwd' },
      ],
    ])('refuses %s', async (_label, body) => {
      await expect(run(WhatsappSendMessageDto, body)).rejects.toBeInstanceOf(
        BadRequestException,
      );
    });
  });

  describe('template', () => {
    it('accepts a template with and without variables', async () => {
      await expect(
        run(WhatsappSendTemplateDto, template),
      ).resolves.toMatchObject(template);
      const withVariables = {
        ...template,
        variables: { '1': 'Ada', '2': 'Tue' },
      };
      await expect(
        run(WhatsappSendTemplateDto, withVariables),
      ).resolves.toMatchObject(withVariables);
    });

    it.each([
      ['no template', { ...template, templateSid: undefined }],
      [
        'a template that is not a content sid',
        { ...template, templateSid: 'HX123' },
      ],
      [
        'a message sid as template',
        { ...template, templateSid: `SM${'a1'.repeat(16)}` },
      ],
      ['a brand that is not an entity id', { ...template, brandId: 'x' }],
      ['a recipient that is not E.164', { ...template, to: '+1' }],
      ['variables that are a list', { ...template, variables: ['a'] }],
      ['a variable that is not text', { ...template, variables: { '1': 5 } }],
      ['a nested variable', { ...template, variables: { '1': { a: 'b' } } }],
      [
        'a variable over 1024 characters',
        { ...template, variables: { '1': 'x'.repeat(1025) } },
      ],
      [
        'more than 50 variables',
        {
          ...template,
          variables: Object.fromEntries(
            Array.from({ length: 51 }, (_, i) => [String(i), 'v']),
          ),
        },
      ],
    ])('refuses %s', async (_label, body) => {
      await expect(run(WhatsappSendTemplateDto, body)).rejects.toBeInstanceOf(
        BadRequestException,
      );
    });
  });
});
