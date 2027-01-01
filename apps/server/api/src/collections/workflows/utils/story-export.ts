import { randomUUID } from 'node:crypto';
import { filmRender, type RenderStory } from '@api/events/event-film-render';
import type { FileQueueService } from '@api/services/files-microservice/queue/file-queue.service';
import { parseEditorRenderOutputMetadata } from '@genfeedai/contracts/interfaces';
import type { EventFilmItem } from '@genfeedai/prisma';
import { traced } from '@libs/tracing/traced';

/** Renders a story film and stores it under `ingredientId`. */
export const renderStory = traced(
  'renderStory',
  async (
    queue: FileQueueService,
    base: string,
    owner: { organizationId: string; userId: string },
    film: RenderStory,
    item: Pick<EventFilmItem, 'predictionId' | 'attempts' | 'id' | 'kind'>,
    onSubmitted: (id: string) => Promise<void>,
    title: string,
    ingredientId: string = randomUUID(),
  ) => {
    const id = item.predictionId ?? `event-film-${item.id}-${item.attempts}`;
    if (!item.predictionId || !(await queue.findJobStatus(id))) {
      const { sourceStorageKeys, ...params } = filmRender(
        film,
        title,
        base,
        item.kind === 'tv',
      );
      const job = await queue.processVideo({
        id,
        type: 'render-editor-composition',
        ingredientId,
        organizationId: owner.organizationId,
        userId: owner.userId,
        params: {
          ...params,
          editorSourceStorageKeys: sourceStorageKeys,
          // The narrator and the score arrive at whatever level they were recorded.
          isLoudnormEnabled: true,
          isMixPreserved: true,
          isPersistedOutputOnly: true,
          editorRender: {
            jobId: id,
            projectId: film.orderId,
            ingredientId,
            room: '',
            userId: owner.userId,
            metadataId: item.id,
          },
        },
      });
      if (job.jobId !== id) throw new Error('Unexpected film job');
      await onSubmitted(id);
    }
    return parseEditorRenderOutputMetadata(
      await queue.waitForJob(id, 40 * 60_000),
    );
  },
);

/** The film of an order, which keeps only where its file is stored. */
export const exportStory = traced(
  'exportStory',
  async (...film: Parameters<typeof renderStory>) => ({
    storageKey: (await renderStory(...film)).s3Key,
    costCents: 0,
  }),
);
