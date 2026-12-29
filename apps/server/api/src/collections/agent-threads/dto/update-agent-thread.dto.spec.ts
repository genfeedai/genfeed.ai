import { AgentThreadsController } from '@api/collections/agent-threads/controllers/agent-threads.controller';
import { BulkUpdateAgentThreadsDto } from '@api/collections/agent-threads/dto/bulk-update-agent-threads.dto';
import { CreateAgentThreadDto } from '@api/collections/agent-threads/dto/create-agent-thread.dto';
import { UpdateAgentThreadDto } from '@api/collections/agent-threads/dto/update-agent-thread.dto';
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

describe('agent thread update bodies', () => {
  it('binds each handler body to its DTO class', () => {
    const paramTypes = (method: string) =>
      Reflect.getMetadata(
        'design:paramtypes',
        AgentThreadsController.prototype,
        method,
      ) as unknown[];

    expect(paramTypes('bulkUpdateThreads')[0]).toBe(BulkUpdateAgentThreadsDto);
    expect(paramTypes('updateThread')[2]).toBe(UpdateAgentThreadDto);
  });

  it('accepts a metadata update and drops fields the API owns', async () => {
    const body = await run(UpdateAgentThreadDto, {
      isDeleted: true,
      isPinned: true,
      kind: 'master',
      memoryEntryIds: [ID],
      title: 'Launch plan',
    });

    expect(body).toMatchObject({ isPinned: true, memoryEntryIds: [ID] });
    expect(body).not.toHaveProperty('isDeleted');
    expect(body).not.toHaveProperty('kind');
  });

  it('creates a conversation with valid picks only', async () => {
    const modelChoices = { image: { choiceId: 'hd', modelKey: '' } };

    await expect(
      run(CreateAgentThreadDto, { modelChoices }),
    ).resolves.toMatchObject({ modelChoices });
    await expect(
      run(CreateAgentThreadDto, {
        modelChoices: { image: { choiceId: 'deep', modelKey: '' } },
      }),
    ).rejects.toThrow(BadRequestException);
  });

  it('accepts what a conversation makes each type with', async () => {
    const modelChoices = {
      conversation: { choiceId: 'deep', modelKey: '' },
      image: { choiceId: '', modelKey: 'openai/gpt-image-3' },
    };

    await expect(
      run(UpdateAgentThreadDto, { modelChoices }),
    ).resolves.toMatchObject({ modelChoices });
    await expect(
      run(UpdateAgentThreadDto, { modelChoices: {} }),
    ).resolves.toMatchObject({ modelChoices: {} });
  });

  it.each([
    ['a status that is not a thread status', { status: 'deleted' }],
    [
      'a choice its type does not offer',
      { modelChoices: { video: { choiceId: 'portrait', modelKey: '' } } },
    ],
    [
      'a choice together with an exact model',
      { modelChoices: { image: { choiceId: 'hd', modelKey: 'a/b' } } },
    ],
    [
      'a pick for an unknown type',
      { modelChoices: { music: { choiceId: 'hd', modelKey: '' } } },
    ],
    ['model choices that are not a map', { modelChoices: ['hd'] }],
    ['a pinned flag that is not a boolean', { isPinned: 'yes' }],
    ['a memory id that is not an entity id', { memoryEntryIds: ['x'] }],
    [
      'more than 100 pinned memories',
      { memoryEntryIds: Array.from({ length: 101 }, () => ID) },
    ],
    ['a title over 300 characters', { title: 'a'.repeat(301) }],
    ['a runtime key over 64 characters', { runtimeKey: 'a'.repeat(65) }],
  ])('refuses %s', async (_label, body) => {
    await expect(run(UpdateAgentThreadDto, body)).rejects.toBeInstanceOf(
      BadRequestException,
    );
  });

  it('accepts a bulk archive for one brand, or for none', async () => {
    await expect(
      run(BulkUpdateAgentThreadsDto, { brandId: ID, status: 'archived' }),
    ).resolves.toMatchObject({ brandId: ID });
    await expect(
      run(BulkUpdateAgentThreadsDto, { brandId: null, status: 'archived' }),
    ).resolves.toMatchObject({ status: 'archived' });
  });

  it.each([
    ['a status that is not a thread status', { status: 'deleted' }],
    ['a brand id that is not an entity id', { brandId: 'x' }],
  ])('refuses a bulk update with %s', async (_label, body) => {
    await expect(run(BulkUpdateAgentThreadsDto, body)).rejects.toBeInstanceOf(
      BadRequestException,
    );
  });
});
