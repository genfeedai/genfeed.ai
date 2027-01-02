import { randomUUID } from 'node:crypto';
import {
  createVersionedWorkflow,
  hydrateWorkflowDefinition,
} from '@api/collections/workflows/workflow-version-definition';
import { runWithActionOrigin } from '@api/index';
import { repairWorkflowAudioSetting } from '@api/seeds/workflow-audio-setting-repair';
import { ActionOrigin } from '@genfeedai/contracts';
import { asConfigService } from '@libs/config/config.mock';
import { PrismaService } from '@libs/prisma/prisma.service';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

vi.unmock('@genfeedai/prisma');
vi.unmock('@prisma/adapter-pg');

// Explicit opt-in only: an isolated, fully migrated database, never
// DATABASE_URL. Every test uses fresh ids.
const connectionString = process.env.BRAND_DELETE_SAFETY_TEST_DATABASE_URL;

describe.skipIf(!connectionString)(
  'repair of the refused audio setting (PostgreSQL)',
  () => {
    const env: Record<string, string | undefined> = {
      DATABASE_URL: connectionString,
      GENFEED_CLOUD: '1',
    };
    // The guarded client production uses, so an unscoped query fails here too.
    const connected = connectionString
      ? new PrismaService(
          asConfigService({
            get: (key: string) => env[key],
            mediaUrlConfig: { cdnUrl: 'https://cdn.test' },
          }),
        )
      : null;
    const prisma = connected as PrismaService;
    const suffix = randomUUID().slice(0, 8);
    const organizationId = `org-${suffix}`;
    const userId = `user-${suffix}`;
    const brandId = `brand-${suffix}`;

    const save = (
      actionId: string,
      parameters: Record<string, unknown>,
      options: { brandLimit?: { brandIds: string[] } } = {},
    ) =>
      runWithActionOrigin({ origin: ActionOrigin.UI }, () =>
        prisma.$transaction((transaction) =>
          createVersionedWorkflow(
            transaction,
            { brandId, label: 'saved', organizationId, userId },
            {
              nodes: [
                {
                  data: { config: { actionId, parameters }, label: 'Step' },
                  id: 'step',
                  position: { x: 0, y: 0 },
                  type: 'genfeedAction',
                },
              ],
            },
            options,
          ),
        ),
      );
    const read = (id: string) =>
      prisma.workflow.findFirstOrThrow({
        include: {
          currentVersion: true,
          versions: { orderBy: { version: 'asc' } },
        },
        where: { id, isDeleted: false, organizationId },
      });
    const settingsOf = (workflow: Awaited<ReturnType<typeof read>>) =>
      hydrateWorkflowDefinition(workflow).nodes[0]?.data.config.parameters;

    beforeAll(async () => {
      await prisma.user.create({ data: { handle: userId, id: userId } });
      await prisma.organization.create({
        data: {
          id: organizationId,
          label: 'Audio repair',
          slug: organizationId,
          userId,
        },
      });
      await prisma.brand.create({
        data: {
          id: brandId,
          label: brandId,
          organizationId,
          slug: brandId,
          userId,
        },
      });
    });

    afterAll(() => connected?.$disconnect());

    it('saves a corrected version and leaves everything else alone', async () => {
      const broken = await save(
        'videoGen',
        { duration: 5, generateAudio: false },
        { brandLimit: { brandIds: [brandId] } },
      );
      const correct = await save('videoGen', { generate_audio: true });
      const other = await save('imageGen', { generateAudio: true });

      expect(
        await repairWorkflowAudioSetting(prisma, false),
      ).toBeGreaterThanOrEqual(1);
      expect((await read(broken.id)).versions).toHaveLength(1);

      await repairWorkflowAudioSetting(prisma, true);

      const repaired = await read(broken.id);
      expect(settingsOf(repaired)).toEqual({
        duration: 5,
        generate_audio: false,
      });
      expect(repaired.currentVersion).toMatchObject({
        createdOrigin: ActionOrigin.UI,
        graph: { brandLimit: [brandId] },
        version: 2,
      });
      expect(repaired.versions[0]?.graph).toEqual(broken.currentVersion.graph);
      for (const { currentVersionId, id } of [correct, other])
        expect((await read(id)).currentVersionId).toBe(currentVersionId);

      expect(await repairWorkflowAudioSetting(prisma, true)).toBe(0);
    });
  },
);
