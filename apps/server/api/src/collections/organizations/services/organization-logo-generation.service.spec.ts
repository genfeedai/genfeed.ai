import type { AuthenticatedUser as User } from '@api/auth/interfaces/authenticated-user.interface';
import type { AssetsService } from '@api/collections/assets/services/assets.service';
import { OrganizationLogoGenerationService } from '@api/collections/organizations/services/organization-logo-generation.service';
import type { OrganizationsService } from '@api/collections/organizations/services/organizations.service';
import type { ReplicateService } from '@api/services/integrations/replicate/services/replicate.service';
import type { PromptBuilderService } from '@api/services/prompt-builder/prompt-builder.service';
import { generationKindsWithOff } from '@api/shared/services/generation-kind-access/generation-kind-access.testing';
import { createMockLogger } from '@libs/logger/logger.mock';
import { asPrismaService } from '@libs/prisma/prisma.mock';

/** Records which model each provider call names; nothing else is checked. */
function createService() {
  const calls = { built: [] as string[], started: [] as string[] };
  const assetsService = {
    create: async () => ({ id: 'asset-1' }),
    patch: async () => ({ id: 'asset-1' }),
    remove: async () => undefined,
  };
  const prisma = {
    asset: { findFirst: async () => null, updateMany: async () => undefined },
    brand: { findFirst: async () => ({ description: 'Coffee roaster' }) },
  };
  const organizationsService = {
    findOneSelect: async () => ({ label: 'Acme' }),
  };
  const promptBuilderService = {
    buildPrompt: async (model: string) => {
      calls.built.push(model);
      return { input: { prompt: 'logo' } };
    },
  };
  const replicateService = {
    generateTextToImage: async (model: string) => {
      calls.started.push(model);
      return 'prediction-1';
    },
  };
  const loggerService = createMockLogger();

  const service = new OrganizationLogoGenerationService(
    generationKindsWithOff(),
    assetsService as unknown as AssetsService,
    loggerService,
    organizationsService as unknown as OrganizationsService,
    asPrismaService(prisma),
    promptBuilderService as unknown as PromptBuilderService,
    replicateService as unknown as ReplicateService,
  );

  return { calls, service };
}

describe('OrganizationLogoGenerationService', () => {
  it('generates the logo on FLUX.2 klein, not the retired FLUX.1 Schnell', async () => {
    const { calls, service } = createService();

    const asset = await service.generate('org-1', {
      id: 'user-1',
    } as unknown as User);

    expect(asset).toEqual({ id: 'asset-1' });
    expect(calls.built).toEqual(['black-forest-labs/flux-2-klein-4b']);
    expect(calls.started).toEqual(['black-forest-labs/flux-2-klein-4b']);
  });
});
