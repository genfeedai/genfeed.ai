import { readAcceptedGenerationCredentialMode } from '@api/queues/accepted-generation-credential-mode';
import { asPrismaService } from '@libs/prisma/prisma.mock';
import { describe, expect, it } from 'vitest';

function read(provider: string, step: { isByok: boolean } | null) {
  return readAcceptedGenerationCredentialMode(
    asPrismaService({
      creditReservation: { findFirst: async () => null },
      ingredient: { findFirst: async () => ({ generationBilling: null }) },
      workflowNodeContinuation: { findFirst: async () => step },
    }),
    {
      externalId: 'job-1',
      ingredientId: 'output-1',
      organizationId: 'org-1',
      provider,
    },
  );
}

describe('credential of an accepted workflow video whose poll was lost', () => {
  it.each([true, false])(
    'reads the own-key flag of its step: %s',
    async (isByok) => {
      await expect(read('fal', { isByok })).resolves.toBe(isByok);
    },
  );

  it('leaves Replicate steps to the continuation sweep', async () => {
    await expect(read('replicate', { isByok: false })).resolves.toBeUndefined();
  });

  it('stays unknown when no step owns the video', async () => {
    await expect(read('fal', null)).resolves.toBeUndefined();
  });
});
