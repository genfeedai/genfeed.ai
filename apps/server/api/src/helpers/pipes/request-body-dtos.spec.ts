import { ValidateApiKeyDto } from '@api/collections/api-keys/dto/validate-api-key.dto';
import { ResizeImageBodyDto } from '@api/collections/images/dto/resize-image-body.dto';
import { ExportIngredientDto } from '@api/collections/ingredients/dto/export-ingredient.dto';
import { ByokProviderKeyDto } from '@api/collections/organizations/dto/byok-provider-key.dto';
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

  it('drops fields the DTO does not declare', async () => {
    const result = (await run(TrimVideoBodyDto, {
      endTime: 5,
      organization: 'other-org',
      startTime: 0,
      user: 'someone-else',
    })) as Record<string, unknown>;

    expect(result.endTime).toBe(5);
    expect(result).not.toHaveProperty('organization');
    expect(result).not.toHaveProperty('user');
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

  it('rejects a provider key that is not a string', async () => {
    await expect(
      run(ByokProviderKeyDto, { apiKey: { $ne: '' } }),
    ).rejects.toThrow(BadRequestException);
    await expect(run(ByokProviderKeyDto, {})).resolves.toBeDefined();
  });
});
