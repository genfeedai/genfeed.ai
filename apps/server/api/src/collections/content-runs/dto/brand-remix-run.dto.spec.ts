import 'reflect-metadata';

import { PreparePausedMetaCampaignDraftDto } from '@api/collections/content-runs/dto/brand-remix-run.dto';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { describe, expect, it } from 'vitest';

async function invalidFields(specialAdCategories?: unknown) {
  const errors = await validate(
    plainToInstance(PreparePausedMetaCampaignDraftDto, {
      destination: { adAccountId: 'act_1', credentialId: 'credential-1' },
      ...(specialAdCategories === undefined ? {} : { specialAdCategories }),
    }),
    { forbidNonWhitelisted: true, whitelist: true },
  );
  return errors.map((error) => error.property);
}

describe('PreparePausedMetaCampaignDraftDto', () => {
  it.each([[['NONE']], [['HOUSING', 'EMPLOYMENT']], [undefined]])(
    'accepts the stated categories %j',
    async (categories) => {
      await expect(invalidFields(categories)).resolves.toEqual([]);
    },
  );

  it.each([[[]], [['HOUSING', 'HOUSING']], [['PETS']], ['HOUSING']])(
    'refuses %j',
    async (categories) => {
      await expect(invalidFields(categories)).resolves.toEqual([
        'specialAdCategories',
      ]);
    },
  );
});
