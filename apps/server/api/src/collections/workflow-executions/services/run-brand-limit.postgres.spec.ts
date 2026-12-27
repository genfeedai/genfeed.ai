/**
 * Work started by, or saved by, an API key limited to one brand stays held to
 * that brand when it runs later, outside the key's request (#9130).
 */

import { randomUUID } from 'node:crypto';
import { runUnderStoredBrandLimit } from '@api/collections/workflow-executions/services/run-brand-limit.util';
import { WorkflowExecutionsService } from '@api/collections/workflow-executions/services/workflow-executions.service';
import {
  appendWorkflowVersion,
  buildWorkflowVersionDefinition,
  createVersionedWorkflow,
  hydrateWorkflowDefinition,
} from '@api/collections/workflows/workflow-version-definition';
import { PrismaClient } from '@genfeedai/prisma';
import { asConfigService } from '@libs/config/config.mock';
import { runWithBrandLimit } from '@libs/prisma/brand-limit.context';
import { PrismaService } from '@libs/prisma/prisma.service';
import { PrismaPg } from '@prisma/adapter-pg';

vi.unmock('@genfeedai/prisma');
vi.unmock('@prisma/adapter-pg');

// Explicit opt-in only: an isolated, fully migrated database, never
// DATABASE_URL. Every test uses fresh ids and rows are not cleaned up.
const connectionString = process.env.BRAND_DELETE_SAFETY_TEST_DATABASE_URL;

describe.skipIf(!connectionString)(
  'brand limits on later runs on PostgreSQL',
  () => {
    const env: Record<string, string | undefined> = {
      DATABASE_URL: connectionString,
      GENFEED_CLOUD: '1',
    };
    const prisma = connectionString
      ? new PrismaService(
          asConfigService({
            get: (key: string) => env[key],
            mediaUrlConfig: { cdnUrl: 'https://cdn.test' },
          }),
        )
      : null;
    const bare = connectionString
      ? new PrismaClient({ adapter: new PrismaPg({ connectionString }) })
      : null;
    const db = () => prisma as PrismaService;
    const logger = {
      debug: vi.fn(),
      error: vi.fn(),
      log: vi.fn(),
      warn: vi.fn(),
    };
    const service = new WorkflowExecutionsService(
      prisma as never,
      logger as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
    );

    const suffix = randomUUID().slice(0, 8);
    const id = (label: string) => `${label}-${suffix}`;
    const organizationId = id('org');
    const userId = id('user');
    const brandA = id('brand-a');
    const brandB = id('brand-b');
    const keyId = id('key');
    const actor = {
      apiKeyId: keyId,
      isApiKey: true,
      organizationId,
      scopes: [],
      userId,
    };

    const saveWorkflow = (
      brandIds?: string[],
      brandId: string | null = brandA,
    ) =>
      (bare as PrismaClient).$transaction((transaction) =>
        createVersionedWorkflow(
          transaction,
          { brandId, label: 'saved', organizationId, userId },
          { nodes: [] },
          brandIds ? { brandLimit: { brandIds } } : {},
        ),
      );

    const startRun = async (
      workflow: { id: string; currentVersionId: string },
      run: Record<string, unknown> = {},
    ) =>
      await service.createExecution(userId, organizationId, {
        ...run,
        workflowId: workflow.id,
        workflowVersionId: workflow.currentVersionId,
      } as never);

    /** The brands the graph of this execution can read. */
    const brandsSeenBy = (executionId: string) =>
      runUnderStoredBrandLimit(
        service,
        { executionId, organizationId },
        async () => {
          const rows = await db().brand.findMany({
            orderBy: { id: 'asc' },
            select: { id: true },
            where: { isDeleted: false, organizationId },
          });
          return rows.map((row) => row.id);
        },
      );

    beforeAll(async () => {
      const raw = bare as PrismaClient;
      await raw.user.create({ data: { handle: userId, id: userId } });
      await raw.organization.create({
        data: {
          id: organizationId,
          label: 'Brand limit runs',
          slug: organizationId,
          userId,
        },
      });
      for (const brandId of [brandA, brandB]) {
        await raw.brand.create({
          data: {
            id: brandId,
            label: brandId,
            organizationId,
            slug: brandId,
            userId,
          },
        });
      }
      await raw.apiKey.create({
        data: {
          id: keyId,
          key: id('hash'),
          label: 'limited',
          metadata: { allowedBrandIds: [brandA] },
          organizationId,
          userId,
        },
      });
    });

    afterAll(async () => {
      await prisma?.$disconnect();
      await bare?.$disconnect();
    });

    it('holds a run a limited request started once the request is over', async () => {
      const workflow = await saveWorkflow();

      const execution = await runWithBrandLimit([brandA], () =>
        startRun(workflow),
      );

      await expect(brandsSeenBy(execution.id)).resolves.toEqual([brandA]);
    });

    it('leaves a run of anyone else unlimited, whatever its input claims', async () => {
      const workflow = await saveWorkflow();

      const execution = await startRun(workflow, {
        metadata: { brandLimit: [brandB] },
      });

      expect(execution.metadata).not.toHaveProperty('brandLimit');
      await expect(brandsSeenBy(execution.id)).resolves.toEqual([
        brandA,
        brandB,
      ]);
    });

    it('holds the triggered runs of a version a limited key saved', async () => {
      const workflow = await saveWorkflow([brandA]);

      const triggered = await startRun(workflow, { trigger: 'api' });
      const manual = await startRun(workflow, { trigger: 'manual' });
      const byKey = await runWithBrandLimit([brandA], () =>
        startRun(workflow, { trigger: 'manual' }),
      );

      await expect(brandsSeenBy(triggered.id)).resolves.toEqual([brandA]);
      await expect(brandsSeenBy(manual.id)).resolves.toEqual([brandA, brandB]);
      await expect(brandsSeenBy(byKey.id)).resolves.toEqual([brandA]);
    });

    it('releases the workflow when someone else saves a new version', async () => {
      const saved = await saveWorkflow([brandA]);
      const existing = hydrateWorkflowDefinition(saved);

      const edited = await (bare as PrismaClient).$transaction((transaction) =>
        appendWorkflowVersion(
          transaction,
          existing,
          buildWorkflowVersionDefinition({ nodes: [] }),
          {},
        ),
      );
      const execution = await startRun(edited);

      await expect(brandsSeenBy(execution.id)).resolves.toEqual([
        brandA,
        brandB,
      ]);
    });

    it('refuses a workflow without a brand from a limited key', async () => {
      await expect(saveWorkflow([brandA], null)).rejects.toThrow(
        "Choose one of this API key's brands",
      );
    });

    it('holds a scheduled run to the key bound to the schedule', async () => {
      const workflow = await saveWorkflow();
      await (bare as PrismaClient).workflow.update({
        data: { scheduleInitiatingActor: actor },
        where: { id: workflow.id },
      });

      const scheduled = await startRun(workflow, { trigger: 'scheduled' });
      const manual = await startRun(workflow, { trigger: 'manual' });

      await expect(brandsSeenBy(scheduled.id)).resolves.toEqual([brandA]);
      await expect(brandsSeenBy(manual.id)).resolves.toEqual([brandA, brandB]);
    });

    it('holds an autonomous run to the key bound to the strategy', async () => {
      const workflow = await saveWorkflow();
      const strategy = await (bare as PrismaClient).agentStrategy.create({
        data: {
          organizationId,
          scheduleInitiatingActor: actor,
          userId,
        },
      });

      const execution = await startRun(workflow, {
        metadata: { strategyId: strategy.id },
      });

      await expect(brandsSeenBy(execution.id)).resolves.toEqual([brandA]);
    });

    it('holds a queued turn to the key of the person it acts for', async () => {
      const workflow = await saveWorkflow();

      const execution = await startRun(workflow, {
        inputValues: { request: { initiatingPrincipal: actor } },
      });

      await expect(brandsSeenBy(execution.id)).resolves.toEqual([brandA]);
    });

    it('holds a run to what every limit on it allows', async () => {
      const workflow = await saveWorkflow([brandA, brandB]);

      const execution = await runWithBrandLimit([brandA], () =>
        startRun(workflow),
      );

      await expect(brandsSeenBy(execution.id)).resolves.toEqual([brandA]);
    });
  },
);
