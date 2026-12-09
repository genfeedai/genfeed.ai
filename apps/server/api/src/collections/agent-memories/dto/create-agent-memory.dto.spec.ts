import { AgentMemoriesController } from '@api/collections/agent-memories/controllers/agent-memories.controller';
import { CreateAgentMemoryDto } from '@api/collections/agent-memories/dto/create-agent-memory.dto';
import { ValidationPipe } from '@api/helpers/pipes/validation.pipe';
import { type ArgumentMetadata, BadRequestException } from '@nestjs/common';
import { describe, expect, it } from 'vitest';

const BRAND_ID = '0b1f1f77-bcf8-4cd7-9943-9011a2b3c4d5';

describe('create agent memory body', () => {
  const pipe = new ValidationPipe();
  const run = (value: unknown): Promise<Record<string, unknown>> =>
    pipe.transform(value, {
      metatype: CreateAgentMemoryDto,
      type: 'body',
    } as ArgumentMetadata) as Promise<Record<string, unknown>>;

  it('binds the create handler body to the DTO class', () => {
    const paramTypes = Reflect.getMetadata(
      'design:paramtypes',
      AgentMemoriesController.prototype,
      'create',
    ) as unknown[];

    expect(paramTypes[1]).toBe(CreateAgentMemoryDto);
  });

  it('accepts a brand memory and drops undeclared fields', async () => {
    const body = await run({
      brandId: BRAND_ID,
      confidence: 0.8,
      content: 'Keep hooks short',
      kind: 'preference',
      organizationId: 'someone-elses-org',
      scope: 'brand',
      tags: ['hooks'],
    });

    expect(body.brandId).toBe(BRAND_ID);
    expect(body.tags).toEqual(['hooks']);
    expect(body).not.toHaveProperty('organizationId');
  });

  it.each([
    ['no content', {}],
    ['empty content', { content: '' }],
    ['a kind that is not a memory kind', { content: 'a', kind: 'secret' }],
    ['a scope that is not a memory scope', { content: 'a', scope: 'team' }],
    ['a brand id that is not an entity id', { brandId: 'x', content: 'a' }],
    [
      'a campaign id that is not an entity id',
      { campaignId: 'x', content: 'a' },
    ],
    [
      'a source message that is not an entity id',
      { content: 'a', sourceMessageId: 'x' },
    ],
    [
      'a source content that is not an entity id',
      { content: 'a', sourceContentId: 'x' },
    ],
    ['an importance above 1', { content: 'a', importance: 2 }],
    ['a confidence below 0', { confidence: -1, content: 'a' }],
    ['tags that are not strings', { content: 'a', tags: [1] }],
    [
      'a snapshot that is not an object',
      { content: 'a', performanceSnapshot: 'x' },
    ],
  ])('refuses %s', async (_label, body) => {
    await expect(run(body)).rejects.toBeInstanceOf(BadRequestException);
  });
});
