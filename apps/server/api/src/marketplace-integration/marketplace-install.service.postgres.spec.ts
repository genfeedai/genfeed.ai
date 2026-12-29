import { randomUUID } from 'node:crypto';
import { BrandAccessService } from '@api/authorization/brand-access/brand-access.service';
import type { PromptsService } from '@api/collections/prompts/services/prompts.service';
import type { SkillsService } from '@api/collections/skills/services/skills.service';
import { WorkflowsService } from '@api/collections/workflows/services/workflows.service';
import { WORKFLOW_TEMPLATES } from '@api/collections/workflows/templates/workflow-templates';
import type {
  MarketplaceApiClient,
  MarketplaceInstallPayloadResult,
} from '@api/marketplace-integration/marketplace-api-client';
import { MarketplaceInstallService } from '@api/marketplace-integration/marketplace-install.service';
import { ListingType } from '@genfeedai/contracts';
import { PrismaClient } from '@genfeedai/prisma';
import { createMockLogger } from '@libs/logger/logger.mock';
import { asPrismaService } from '@libs/prisma/prisma.mock';
import { PrismaPg } from '@prisma/adapter-pg';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

vi.unmock('@genfeedai/prisma');
vi.unmock('@prisma/adapter-pg');

// Explicit opt-in only: CI provisions this fully migrated, disposable database for the
// *.postgres.spec.ts suites. Never DATABASE_URL, never a shared server.
const connectionString = process.env.BILLING_ACCOUNT_SCOPE_TEST_DATABASE_URL;
if (connectionString) {
  const url = new URL(connectionString);
  if (
    !['localhost', '127.0.0.1', '[::1]'].includes(url.hostname) ||
    !/test/i.test(url.pathname)
  ) {
    throw new Error('Install proof needs a disposable local database');
  }
}

describe.skipIf(!connectionString)(
  'Installing a workflow listing against a fully migrated PostgreSQL',
  () => {
    const suffix = randomUUID();
    const userId = `install-user-${suffix}`;
    const orgId = `install-org-${suffix}`;
    const brandId = `install-brand-${suffix}`;
    const buyerToken = 'buyer-token';
    const prisma = new PrismaClient({
      adapter: new PrismaPg({ connectionString: connectionString ?? '' }),
    });
    const logger = createMockLogger();
    const workflows = new WorkflowsService(asPrismaService(prisma), logger, {
      get: () => undefined,
    } as never);
    const listings = new Map<
      string,
      { downloadData: Record<string, unknown>; title: string }
    >();
    const installer = new MarketplaceInstallService(
      logger,
      {
        getInstallPayload: async (
          listingId: string,
        ): Promise<MarketplaceInstallPayloadResult> => {
          const listing = listings.get(listingId);
          return listing
            ? {
                payload: {
                  ...listing,
                  listingId,
                  purchaseId: 'purchase-1',
                  type: ListingType.WORKFLOW,
                },
                status: 'ok',
              }
            : { status: 'not-found' };
        },
      } as unknown as MarketplaceApiClient,
      workflows,
      {} as PromptsService,
      {} as SkillsService,
      new BrandAccessService(asPrismaService(prisma)),
    );

    // A registered action node, taken from a catalog workflow: the version writer refuses unknown ones.
    const [sellerNode] = WORKFLOW_TEMPLATES['image-to-video']?.nodes ?? [];

    /** The input variables the installed workflow declares, read from the database. */
    async function declaredInputs(workflowId: string) {
      const row = await prisma.workflow.findFirstOrThrow({
        include: { currentVersion: true },
        where: { id: workflowId },
      });
      return {
        brandId: row.brandId,
        description: row.description,
        inputs: row.currentVersion?.inputSchema,
        metadata: row.metadata,
      };
    }

    beforeAll(async () => {
      await prisma.$executeRaw`
        INSERT INTO users (id, handle, "updatedAt") VALUES (${userId}, ${userId}, now())`;
      await prisma.$executeRaw`
        INSERT INTO organizations (id, "userId", label, slug, "updatedAt")
        VALUES (${orgId}, ${userId}, 'Install fixture', ${orgId}, now())`;
      await prisma.$executeRaw`
        INSERT INTO brands (id, "userId", "organizationId", slug, label, "updatedAt")
        VALUES (${brandId}, ${userId}, ${orgId}, ${brandId}, 'Install brand', now())`;
    });

    afterAll(async () => {
      await prisma.$disconnect();
    });

    it('reads back the input variables, description, icon and category of a seller listing', async () => {
      const inputVariables = [
        {
          key: 'startImage',
          label: 'Start image',
          required: true,
          type: 'image',
        },
        {
          defaultValue: 'slow push in',
          key: 'motionPrompt',
          label: 'Motion',
          required: false,
          type: 'text',
        },
      ];
      listings.set('seller-listing', {
        downloadData: {
          category: 'video',
          description: 'Animate a still',
          edges: [],
          icon: 'film',
          inputVariables,
          name: 'Still to video',
          nodes: [sellerNode],
        },
        title: 'Still to video',
      });

      const installed = await installer.installToWorkspace(
        'seller-listing',
        { organizationId: orgId, userId },
        buyerToken,
        brandId,
      );
      const stored = await declaredInputs(installed.resourceId);

      expect(stored.brandId).toBe(brandId);
      expect(stored.inputs).toEqual(inputVariables);
      expect(stored.description).toBe('Animate a still');
      expect(stored.metadata).toMatchObject({
        category: 'video',
        createdFrom: 'marketplace',
        icon: 'film',
      });
    });

    it('installs the pinned catalog definition, so image-to-video declares its inputs', async () => {
      listings.set('catalog-listing', {
        // A stale or empty copy in the listing must not shadow the pinned workflow.
        downloadData: { key: 'image-to-video', nodes: [] },
        title: 'Image to video',
      });

      const installed = await installer.installToWorkspace(
        'catalog-listing',
        { organizationId: orgId, userId },
        buyerToken,
        brandId,
      );
      const stored = await declaredInputs(installed.resourceId);
      const keys = Array.isArray(stored.inputs)
        ? stored.inputs.map((input) =>
            typeof input === 'object' && input !== null && 'key' in input
              ? input.key
              : undefined,
          )
        : [];

      expect(keys).toEqual(
        expect.arrayContaining(['startImage', 'endImage', 'motionPrompt']),
      );
    });
  },
);
