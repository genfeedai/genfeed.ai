import type { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import { VOYAGER_CATALOG, type VoyagerCatalogModel } from '@genfeedai/pricing';
import { traced } from '@libs/tracing/traced';

const VOYAGER_MODEL_KEY_PREFIX = 'voyager/';

const VIDEO_OPERATIONS = ['text-to-video', 'image-to-video'] as const;

/** The catalog models the video adapter can run: those that take a prompt or a first frame. */
export function voyagerVideoModels(): VoyagerCatalogModel[] {
  return VOYAGER_CATALOG.models.filter(
    (model) =>
      model.type === 'video' &&
      model.operations.some((operation) =>
        (VIDEO_OPERATIONS as readonly string[]).includes(operation),
      ),
  );
}

/**
 * One platform row per Voyager video model. The rows are not public, so no
 * organization sees them by default: an organization gets them when it saves
 * its own Voyager key (see VoyagerOrgModelsService). They are explicitly free
 * on the platform, because every run is billed to the organization's own
 * account. A zero cost alone is an unresolved price: the quote refuses it and
 * the model list hides the row.
 */
export const seedVoyagerModels = traced(
  'seedVoyagerModels',
  async (prisma: PrismaService): Promise<number> => {
    let written = 0;
    for (const model of voyagerVideoModels()) {
      const key = `${VOYAGER_MODEL_KEY_PREFIX}${model.id}`;
      // tenant-scope-ignore: `key` is globally unique; the presence check must also see soft-deleted rows or the create below would violate it.
      const existing = await prisma.model.findUnique({
        select: { isFree: true },
        where: { key },
      });
      if (existing) {
        if (existing.isFree) continue;
        // tenant-scope-ignore: `key` is globally unique and names a platform Voyager row.
        await prisma.model.update({ data: { isFree: true }, where: { key } });
        written++;
        continue;
      }
      await prisma.model.create({
        data: {
          capabilities: VIDEO_OPERATIONS.filter((operation) =>
            model.operations.includes(operation),
          ),
          category: 'video',
          cost: 0,
          endpoint: model.id,
          isActive: true,
          isFree: true,
          isPublic: false,
          key,
          label: `${model.name} · Voyager`,
          provider: 'voyager',
        },
      });
      written++;
    }
    return written;
  },
);
