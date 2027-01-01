import type { FilesClientService } from '@api/services/files-microservice/client/files-client.service';
import { AuthorizedMediaUrlService } from '@api/services/media-urls/authorized-media-url.service';
import { MediaDerivativePreparationService } from '@api/services/media-urls/media-derivative-preparation.service';
import type { MediaUrlService } from '@api/services/media-urls/media-url.service';
import {
  createInMemoryPrisma,
  createInMemoryTables,
  type Row,
} from '@api/shared/testing/in-memory-tables';
import { PostVisibility } from '@genfeedai/contracts';
import type { MediaDeliveryJobData } from '@genfeedai/contracts/interfaces';
import { asConfigService } from '@libs/config/config.mock';
import { createMockLogger } from '@libs/logger/logger.mock';
import { asPrismaService } from '@libs/prisma/prisma.mock';
import type { Queue } from 'bullmq';

type PrepareJob = { data: MediaDeliveryJobData; id: string };

const TABLES = {
  defaults: {
    ingredient: {
      brandId: null,
      category: 'IMAGE',
      fileSize: 100,
      generationCompletedAt: null,
      isPublic: false,
      metadataId: null,
      mimeType: 'image/png',
      scope: 'USER',
      userId: 'creator',
      version: 1,
    },
    mediaDeliveryVariant: {
      attemptCount: 0,
      failureCode: null,
      state: 'PENDING',
      storageKey: null,
    },
  },
  relations: {
    ingredient: {
      postLinks: {
        from: 'id',
        isMany: true,
        table: 'postIngredient',
        to: 'ingredientId',
      },
    },
    post: {
      ingredientLinks: {
        from: 'id',
        isMany: true,
        table: 'postIngredient',
        to: 'postId',
      },
    },
    postIngredient: {
      ingredient: { from: 'ingredientId', table: 'ingredient', to: 'id' },
      post: { from: 'postId', table: 'post', to: 'id' },
    },
  },
  unique: {
    mediaDeliveryVariant: [
      'organizationId',
      'ingredientId',
      'sourceIdentity',
      'policyVersion',
      'purpose',
    ],
  },
} as const;

/**
 * The real preparation of public copies, with the real permission checks, on
 * fake tables. Only the queue and the storage are stand-ins.
 */
export function createVariantWorld() {
  const tables = createInMemoryTables(TABLES);
  const statements: string[] = [];
  const prisma = asPrismaService(
    createInMemoryPrisma(tables, {
      onQuery: (statement) => {
        statements.push(statement);
      },
    }) as object,
  );
  const flags = {
    isAuthorizedMediaDeliveryEnabled: true,
    isAuthorizedMediaPreparationEnabled: false,
    isCdnSigningEnabled: true,
    mediaUrlConfig: { cdnUrl: 'https://media.example' },
  };
  const queue = {
    jobs: [] as PrepareJob[],
    /** Runs on each job; throw to make the queue refuse it. */
    onAdd: (_job: PrepareJob): void => undefined,
  };
  const storage = {
    copies: [] as string[][],
    tiles: [] as string[][],
    /** Runs on each copy; throw to make the files service refuse it. */
    onCopy: (): void => undefined,
    /** Runs on each small copy; throw to make the encode fail. */
    onTile: (): void => undefined,
  };
  const issuer = new AuthorizedMediaUrlService(
    prisma,
    asConfigService(flags),
    {
      buildUrl: (key: string) => `https://media.example/${key}`,
    } as unknown as MediaUrlService,
    createMockLogger(),
  );
  const preparation = new MediaDerivativePreparationService(
    prisma,
    issuer,
    {
      copyInS3: async (from: string, to: string) => {
        storage.onCopy();
        storage.copies.push([from, to]);
      },
      renderVideoTile: async (from: string, to: string) => {
        storage.onTile();
        storage.tiles.push([from, to]);
      },
    } as unknown as FilesClientService,
    asConfigService(flags),
    {
      add: async (
        _name: string,
        data: MediaDeliveryJobData,
        { jobId }: { jobId: string },
      ) => {
        const job = { data, id: jobId };
        queue.onAdd(job);
        // BullMQ keeps one job per id.
        if (!queue.jobs.some(({ id }) => id === jobId)) queue.jobs.push(job);
      },
    } as unknown as Queue<MediaDeliveryJobData>,
  );

  return {
    addMedia: (id: string, values: Row = {}) =>
      tables.insert('ingredient', {
        id,
        isPublic: true,
        organizationId: 'org-1',
        s3Key: `ingredients/images/${id}.png`,
        ...values,
      }),
    /** Puts media in a post, which makes it public when the post is. */
    addPost: (ingredientId: string, values: Row = {}) => {
      const post = tables.insert('post', {
        organizationId: 'org-1',
        visibility: PostVisibility.PUBLIC,
        ...values,
      });
      tables.insert('postIngredient', { ingredientId, postId: post.id });
      return post;
    },
    addVariant: (id: string, values: Row = {}) =>
      tables.insert('mediaDeliveryVariant', {
        id,
        ingredientId: `media-of-${id}`,
        organizationId: 'org-1',
        policyVersion: 2,
        purpose: 'public-share',
        sourceIdentity: `source-of-${id}`,
        ...values,
      }),
    flags,
    issuer,
    preparation,
    prisma,
    queue,
    statements,
    storage,
    variants: () => tables.table('mediaDeliveryVariant'),
  };
}
