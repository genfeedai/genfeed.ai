import { ValidationPipe } from '@api/helpers/pipes/validation.pipe';
import { AgentThreadRuntimeController } from '@api/services/agent-threading/controllers/agent-thread-runtime.controller';
import {
  AgentInputRequestResponseDto,
  AgentThreadUiActionDto,
  AgentWorkObjectActionDto,
} from '@api/services/agent-threading/dto/agent-thread-runtime.dto';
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

describe('agent thread runtime bodies', () => {
  it('binds each handler body to its DTO class', () => {
    const paramTypes = (method: string) =>
      Reflect.getMetadata(
        'design:paramtypes',
        AgentThreadRuntimeController.prototype,
        method,
      ) as unknown[];

    expect(paramTypes('actOnWorkObject')[2]).toBe(AgentWorkObjectActionDto);
    expect(paramTypes('respondToInputRequest')[2]).toBe(
      AgentInputRequestResponseDto,
    );
    expect(paramTypes('respondToUiAction')[1]).toBe(AgentThreadUiActionDto);
  });

  describe('work object action', () => {
    it('accepts an edit and drops undeclared fields', async () => {
      const body = await run(AgentWorkObjectActionDto, {
        action: 'edit',
        body: 'New copy',
        brandId: ID,
        organizationId: 'someone-elses-org',
        revision: 2,
        rows: [{ a: 'b' }],
        sessionId: 'session-A',
      });

      expect(body).toMatchObject({ action: 'edit', brandId: ID, revision: 2 });
      expect(body).not.toHaveProperty('organizationId');
    });

    it.each([
      ['an action that is not one of the five', { action: 'delete' }],
      ['a negative revision', { revision: -1 }],
      ['an empty session key', { sessionId: '' }],
      ['a brand id that is not an entity id', { brandId: 'x' }],
      ['a body over 100,000 characters', { body: 'a'.repeat(100_001) }],
      ['more than 500 rows', { rows: Array.from({ length: 501 }, () => ({})) }],
      ['rows that are not objects', { rows: ['a'] }],
      [
        'a context version that is not an integer',
        { expectedContextVersion: 1.5 },
      ],
    ])('refuses %s', async (_label, patch) => {
      await expect(
        run(AgentWorkObjectActionDto, {
          action: 'view',
          revision: 1,
          sessionId: 's',
          ...patch,
        }),
      ).rejects.toBeInstanceOf(BadRequestException);
    });
  });

  describe('input request response', () => {
    it('accepts an answer with option keys', async () => {
      await expect(
        run(AgentInputRequestResponseDto, {
          answer: 'Yes',
          brandId: null,
          expectedContextVersion: 3,
          optionIds: ['opt-1'],
        }),
      ).resolves.toMatchObject({ answer: 'Yes', optionIds: ['opt-1'] });
    });

    it('accepts a long option key the producer allowed, such as a URL', async () => {
      const optionId = `https://example.com/${'a'.repeat(400)}`;

      await expect(
        run(AgentInputRequestResponseDto, {
          answer: 'Pick',
          optionIds: [optionId],
        }),
      ).resolves.toMatchObject({ optionIds: [optionId] });
    });

    it.each([
      ['no answer', {}],
      ['an answer over 20,000 characters', { answer: 'a'.repeat(20_001) }],
      ['option keys that are not strings', { answer: 'a', optionIds: [1] }],
      [
        'more than 50 option keys',
        { answer: 'a', optionIds: Array.from({ length: 51 }, () => 'o') },
      ],
      ['a brand id that is not an entity id', { answer: 'a', brandId: 'x' }],
    ])('refuses %s', async (_label, body) => {
      await expect(
        run(AgentInputRequestResponseDto, body),
      ).rejects.toBeInstanceOf(BadRequestException);
    });
  });

  describe('ui action', () => {
    it('accepts an action with its payload', async () => {
      await expect(
        run(AgentThreadUiActionDto, {
          action: 'review_work_object',
          payload: { objectId: ID },
        }),
      ).resolves.toMatchObject({ payload: { objectId: ID } });
    });

    it.each([
      ['no action', {}],
      ['an empty action', { action: '' }],
      ['an action over 120 characters', { action: 'a'.repeat(121) }],
      ['a payload that is not an object', { action: 'a', payload: 'x' }],
      ['a brand id that is not an entity id', { action: 'a', brandId: 'x' }],
    ])('refuses %s', async (_label, body) => {
      await expect(run(AgentThreadUiActionDto, body)).rejects.toBeInstanceOf(
        BadRequestException,
      );
    });
  });
});
