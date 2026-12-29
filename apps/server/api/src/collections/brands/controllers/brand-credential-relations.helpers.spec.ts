import { runWithActionOrigin } from '@api/action-origin/action-origin.context';
import {
  IN_APP_CALLERS,
  OUTSIDE_CALLERS,
} from '@api/action-origin/youtube-app-only.testing';
import { attachBrandCredentialRelations } from '@api/collections/brands/controllers/brand-credential-relations.helpers';
import type { BrandDocument } from '@api/collections/brands/schemas/brand.schema';
import type { CredentialsService } from '@api/collections/credentials/services/credentials.service';
import { describe, expect, it } from 'vitest';

const credentialsService = {
  find: async () => [
    { id: 'credential-yt', platform: 'YOUTUBE' },
    { id: 'credential-ig', platform: 'INSTAGRAM' },
  ],
} as unknown as Pick<CredentialsService, 'find'>;

async function platformsFor(
  caller: Parameters<typeof runWithActionOrigin>[0],
): Promise<unknown[]> {
  const brand = (await runWithActionOrigin(caller, () =>
    attachBrandCredentialRelations(
      credentialsService,
      { id: 'brand-1' } as unknown as BrandDocument,
      'org-1',
    ),
  )) as unknown as { credentials: Array<{ platform: unknown }> };
  return brand.credentials.map(({ platform }) => platform);
}

describe('attachBrandCredentialRelations', () => {
  it.each(OUTSIDE_CALLERS)(
    'leaves the YouTube channel out for %s',
    async (_name, caller) => {
      await expect(platformsFor(caller)).resolves.toEqual(['instagram']);
    },
  );

  it.each(IN_APP_CALLERS)(
    'keeps every connected account for %s',
    async (_name, caller) => {
      await expect(platformsFor(caller)).resolves.toEqual([
        'youtube',
        'instagram',
      ]);
    },
  );
});
