import { UpdateBrandSettingsDto } from '@api/collections/brands/dto/update-brand-settings.dto';
import { ValidationPipe } from '@api/helpers/pipes/validation.pipe';
import { describe, expect, it } from 'vitest';

const pipe = new ValidationPipe();
const transform = (value: unknown) =>
  pipe.transform(value, {
    metatype: UpdateBrandSettingsDto,
    type: 'body',
  });

describe('UpdateBrandSettingsDto', () => {
  it('accepts the Brand Settings fields', async () => {
    await expect(
      transform({ description: 'New', isActive: true, slug: 'acme-co' }),
    ).resolves.toMatchObject({ slug: 'acme-co' });
  });

  it.each([
    'organizationId',
    'label',
    'agentConfig',
    'isFleetEnabled',
    'isDeleted',
  ])('refuses %s: it has its own route or none', async (field) => {
    await expect(transform({ [field]: 'x' })).rejects.toThrow();
  });
});
