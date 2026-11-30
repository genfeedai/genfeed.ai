import { randomUUID } from 'node:crypto';
import type { PostEntity } from '@api/collections/posts/entities/post.entity';
import type { EmailMediaUrlService } from '@api/services/email-media/email-media-url.service';
import { PrismaClient } from '@genfeedai/prisma';
import type { LoggerService } from '@libs/logger/logger.service';
import type { PrismaService } from '@libs/prisma/prisma.service';
import { PrismaPg } from '@prisma/adapter-pg';
import { ScheduledPostWorkflowService } from '@workers/services/scheduled-post-workflow.service';
import { createFixtureTables } from '@workers/testing/schema-fixture-tables';
import { Pool } from 'pg';
import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from 'vitest';

vi.unmock('@genfeedai/prisma');
vi.unmock('@prisma/adapter-pg');

// Explicit opt-in only: a disposable loopback database, never production.
const connection = process.env.WORKFLOW_BILLING_TEST_DATABASE_URL;

/**
 * The picture on the operator's Post Published card, looked up against real
 * PostgreSQL rows. `PostIngredient` has no `isDeleted` column, so a mocked
 * client hid that the lookup threw and no card ever had an image (#11818).
 */
describe.skipIf(!connection)('Post Published card media (PostgreSQL)', () => {
  const schema = `card_media_${randomUUID().replaceAll('-', '')}`;
  let pool: Pool;
  let prisma: PrismaClient;
  let service: ScheduledPostWorkflowService;
  const warn = vi.fn();

  const post = (entityIngredientId?: string) =>
    ({ entityIngredientId, id: 'post-1' }) as unknown as PostEntity;

  async function ingredient(
    id: string,
    category: string,
    isDeleted = false,
    organizationId = 'org-1',
  ) {
    await pool.query(
      `INSERT INTO "${schema}"."ingredients" ("id","category","isDeleted","organizationId","userId","brandId","updatedAt") VALUES ($1,$2,$3,$4,'user-1','brand-1',now())`,
      [id, category, isDeleted, organizationId],
    );
  }
  async function link(ingredientId: string, position: number) {
    await pool.query(
      `INSERT INTO "${schema}"."post_ingredients" ("id","postId","ingredientId","organizationId","position") VALUES ($1,'post-1',$2,'org-1',$3)`,
      [`link-${ingredientId}`, ingredientId, position],
    );
  }
  const preview = () =>
    (
      service as unknown as {
        publishedMediaPreviewUrl(
          post: PostEntity,
          organizationId: string,
        ): Promise<string | undefined>;
      }
    ).publishedMediaPreviewUrl(post(), 'org-1');

  beforeAll(async () => {
    if (
      !connection ||
      !['localhost', '127.0.0.1', '[::1]'].includes(
        new URL(connection).hostname,
      )
    ) {
      throw new Error('Dedicated loopback PostgreSQL fixture is mandatory');
    }
    pool = new Pool({ connectionString: connection, max: 2 });
    const setup = await pool.connect();
    try {
      await setup.query(`CREATE SCHEMA "${schema}"`);
      await setup.query(`SET search_path TO "${schema}"`);
      await createFixtureTables(
        { query: setup.query.bind(setup) },
        new Set(['Ingredient', 'PostIngredient']),
      );
    } finally {
      setup.release();
    }
    const url = new URL(connection);
    url.searchParams.set('options', `-c search_path=${schema}`);
    prisma = new PrismaClient({
      adapter: new PrismaPg(
        { connectionString: url.toString(), max: 2 },
        { schema },
      ),
    });
    const emailMediaUrls = {
      // Only images and videos have a preview, as the real service decides.
      previewUrl: (asset: { category: string; id: string }) =>
        asset.category === 'IMAGE' || asset.category === 'VIDEO'
          ? `https://api.test/preview/${asset.id}`
          : null,
    } as unknown as EmailMediaUrlService;
    service = new ScheduledPostWorkflowService(
      {} as never,
      {} as never,
      {} as never,
      emailMediaUrls,
      {} as never,
      { warn } as unknown as LoggerService,
      {} as never,
      {} as never,
      prisma as unknown as PrismaService,
      {} as never,
      {} as never,
    );
  });

  beforeEach(async () => {
    warn.mockClear();
    await pool.query(
      `TRUNCATE "${schema}"."ingredients", "${schema}"."post_ingredients"`,
    );
  });

  afterAll(async () => {
    await pool?.query(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`);
    await prisma?.$disconnect();
    await pool?.end();
  });

  it('shows the first linked image', async () => {
    await ingredient('img-1', 'IMAGE');
    await ingredient('img-2', 'IMAGE');
    await link('img-2', 1);
    await link('img-1', 0);

    expect(await preview()).toBe('https://api.test/preview/img-1');
    expect(warn).not.toHaveBeenCalled();
  });

  it('skips a deleted first ingredient for the next one', async () => {
    await ingredient('gone', 'IMAGE', true);
    await ingredient('img-2', 'IMAGE');
    await link('gone', 0);
    await link('img-2', 1);

    expect(await preview()).toBe('https://api.test/preview/img-2');
  });

  it('skips audio linked ahead of the picture', async () => {
    await ingredient('song', 'MUSIC');
    await ingredient('vid-1', 'VIDEO');
    await link('song', 0);
    await link('vid-1', 1);

    expect(await preview()).toBe('https://api.test/preview/vid-1');
  });

  it('falls back to the post entity media when nothing usable is linked', async () => {
    await ingredient('gone', 'IMAGE', true);
    await ingredient('entity-1', 'IMAGE');
    await link('gone', 0);

    expect(
      await (
        service as unknown as {
          publishedMediaPreviewUrl(
            post: PostEntity,
            organizationId: string,
          ): Promise<string | undefined>;
        }
      ).publishedMediaPreviewUrl(post('entity-1'), 'org-1'),
    ).toBe('https://api.test/preview/entity-1');
  });

  it('has no picture when the post has no media', async () => {
    expect(await preview()).toBeUndefined();
    expect(warn).not.toHaveBeenCalled();
  });
});
