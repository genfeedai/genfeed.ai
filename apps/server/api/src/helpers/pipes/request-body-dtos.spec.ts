import { CreateAgentMemoryDto } from '@api/collections/agent-memories/dto/create-agent-memory.dto';
import {
  BulkUpdateAgentThreadsDto,
  UpdateAgentThreadDto,
} from '@api/collections/agent-threads/dto/update-agent-thread.dto';
import { ValidateApiKeyDto } from '@api/collections/api-keys/dto/validate-api-key.dto';
import { ResizeImageBodyDto } from '@api/collections/images/dto/resize-image-body.dto';
import { ExportIngredientDto } from '@api/collections/ingredients/dto/export-ingredient.dto';
import { SaveByokProviderKeyDto } from '@api/collections/organizations/dto/byok-provider-key.dto';
import { GeneratePersonaContentPlanDto } from '@api/collections/personas/dto/persona-content-bodies.dto';
import { TrimVideoBodyDto } from '@api/collections/videos/dto/trim-video-body.dto';
import { ValidationPipe } from '@api/helpers/pipes/validation.pipe';
import {
  type ArgumentMetadata,
  BadRequestException,
  type Type,
} from '@nestjs/common';
import { describe, expect, it } from 'vitest';

/**
 * Runs bodies through the real global pipe, so a DTO that loses a decorator
 * (and would silently pass or strip a field) fails here.
 */
describe('request body DTOs through the global validation pipe', () => {
  const pipe = new ValidationPipe();
  const run = (metatype: Type<unknown>, value: unknown) =>
    pipe.transform(value, { metatype, type: 'body' } as ArgumentMetadata);

  it('accepts a valid memory and drops fields the DTO does not declare', async () => {
    const result = (await run(CreateAgentMemoryDto, {
      content: 'Use short hooks',
      organization: 'other-org',
      tags: ['hooks'],
      user: 'someone-else',
    })) as Record<string, unknown>;

    expect(result.content).toBe('Use short hooks');
    expect(result.tags).toEqual(['hooks']);
    expect(result).not.toHaveProperty('organization');
    expect(result).not.toHaveProperty('user');
  });

  it('rejects a memory with no content or the wrong types', async () => {
    await expect(run(CreateAgentMemoryDto, {})).rejects.toThrow(
      BadRequestException,
    );
    await expect(
      run(CreateAgentMemoryDto, { content: 'x', tags: 'not-an-array' }),
    ).rejects.toThrow(BadRequestException);
  });

  it('rejects an unknown thread status and a non-boolean pin', async () => {
    await expect(
      run(UpdateAgentThreadDto, { status: 'definitely-not-a-status' }),
    ).rejects.toThrow(BadRequestException);
    await expect(
      run(UpdateAgentThreadDto, { isPinned: 'yes' }),
    ).rejects.toThrow(BadRequestException);
    await expect(
      run(BulkUpdateAgentThreadsDto, { status: 42 }),
    ).rejects.toThrow(BadRequestException);
  });

  it('requires a string key to validate', async () => {
    await expect(run(ValidateApiKeyDto, {})).rejects.toThrow(
      BadRequestException,
    );
    await expect(run(ValidateApiKeyDto, { key: { $ne: '' } })).rejects.toThrow(
      BadRequestException,
    );
  });

  it('rejects non-numeric sizes and trim times', async () => {
    await expect(
      run(ResizeImageBodyDto, { width: '100; rm -rf' }),
    ).rejects.toThrow(BadRequestException);
    await expect(run(TrimVideoBodyDto, { startTime: 0 })).rejects.toThrow(
      BadRequestException,
    );
    await expect(
      run(TrimVideoBodyDto, { endTime: Number.NaN, startTime: 0 }),
    ).rejects.toThrow(BadRequestException);
  });

  it('accepts only known watermark variants when one is sent', async () => {
    await expect(run(ExportIngredientDto, {})).resolves.toBeDefined();
    await expect(run(ExportIngredientDto, { variant: 'blue' })).rejects.toThrow(
      BadRequestException,
    );
  });

  it('requires a provider key and a day count', async () => {
    await expect(run(SaveByokProviderKeyDto, {})).rejects.toThrow(
      BadRequestException,
    );
    await expect(
      run(GeneratePersonaContentPlanDto, { days: 'seven' }),
    ).rejects.toThrow(BadRequestException);
  });
});
