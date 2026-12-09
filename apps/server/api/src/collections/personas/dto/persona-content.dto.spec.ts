import { PersonasContentController } from '@api/collections/personas/controllers/personas-content.controller';
import { GeneratePersonaContentPlanDto } from '@api/collections/personas/dto/generate-persona-content-plan.dto';
import { PublishPersonaContentDto } from '@api/collections/personas/dto/publish-persona-content.dto';
import { ValidationPipe } from '@api/helpers/pipes/validation.pipe';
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

describe('persona content bodies', () => {
  it('binds each handler body to its DTO class', () => {
    const paramTypes = (method: string) =>
      Reflect.getMetadata(
        'design:paramtypes',
        PersonasContentController.prototype,
        method,
      ) as unknown[];

    expect(paramTypes('generateContentPlan')[1]).toBe(
      GeneratePersonaContentPlanDto,
    );
    expect(paramTypes('publish')[1]).toBe(PublishPersonaContentDto);
  });

  it('accepts a content plan and drops undeclared fields', async () => {
    const body = await run(GeneratePersonaContentPlanDto, {
      credentialId: ID,
      days: 7,
      organizationId: 'someone-elses-org',
    });

    expect(body).toMatchObject({ credentialId: ID, days: 7 });
    expect(body).not.toHaveProperty('organizationId');
  });

  it.each([
    ['zero days', { days: 0 }],
    ['more than 90 days', { days: 91 }],
    ['a fractional number of days', { days: 1.5 }],
    ['days that are not a number', { days: 'seven' }],
    ['a credential id that is not an entity id', { credentialId: 'x' }],
  ])('refuses a content plan with %s', async (_label, body) => {
    await expect(
      run(GeneratePersonaContentPlanDto, body),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('accepts a publication', async () => {
    const body = await run(PublishPersonaContentDto, {
      category: 'POST',
      description: 'New drop',
      ingredientIds: [ID],
      scheduledDate: '2026-12-31T10:00:00.000Z',
    });

    expect(body).toMatchObject({
      description: 'New drop',
      ingredientIds: [ID],
    });
  });

  it.each([
    ['no description', {}],
    ['an empty description', { description: '' }],
    [
      'a category that is not a post category',
      { category: 'x', description: 'a' },
    ],
    [
      'an ingredient id that is not an entity id',
      { description: 'a', ingredientIds: ['x'] },
    ],
    [
      'more than 50 ingredients',
      { description: 'a', ingredientIds: Array.from({ length: 51 }, () => ID) },
    ],
    [
      'a date that is not ISO 8601',
      { description: 'a', scheduledDate: 'tomorrow' },
    ],
  ])('refuses a publication with %s', async (_label, body) => {
    await expect(run(PublishPersonaContentDto, body)).rejects.toBeInstanceOf(
      BadRequestException,
    );
  });
});
