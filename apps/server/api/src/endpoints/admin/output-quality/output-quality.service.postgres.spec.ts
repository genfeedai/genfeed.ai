import { randomUUID } from 'node:crypto';
import { OutputQualityService } from '@api/endpoints/admin/output-quality/output-quality.service';
import { hashBrandedGenerationTextV1 } from '@api/services/branded-generation-receipts/branded-generation-hash.util';
import { IngredientCategory, IngredientStatus } from '@genfeedai/contracts';
import type { IOutputQualityReport } from '@genfeedai/contracts/interfaces';
import { type Prisma, PrismaClient } from '@genfeedai/prisma';
import { asPrismaService } from '@libs/prisma/prisma.mock';
import { PrismaPg } from '@prisma/adapter-pg';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

vi.unmock('@genfeedai/prisma');
vi.unmock('@prisma/adapter-pg');

// Explicit opt-in only: an isolated migrated database, never DATABASE_URL.
const connectionString = process.env.BILLING_ACCOUNT_SCOPE_TEST_DATABASE_URL;

/** A Monday long before any other suite's rows in the shared test database. */
const WEEK = '2001-01-01';
const at = (hour: number) => new Date(Date.UTC(2001, 0, 2, hour));

describe.skipIf(!connectionString)('OutputQualityService PostgreSQL', () => {
  const prisma = connectionString
    ? new PrismaClient({ adapter: new PrismaPg({ connectionString }) })
    : null;
  let report: IOutputQualityReport;
  let empty: IOutputQualityReport;
  const suffix = randomUUID().slice(0, 8);
  const id = (name: string) => `quality-${name}-${suffix}`;
  const userId = id('user');
  const organizationId = id('org');
  const brandId = id('brand');

  const file = (
    name: string,
    createdHour: number,
    brief: string,
    extra: Record<string, unknown> = {},
  ) => ({
    brandId,
    category: IngredientCategory.IMAGE,
    createdAt: at(createdHour),
    generationCompletedAt: new Date(at(createdHour).getTime() + 60_000),
    generationPrompt: brief,
    id: id(name),
    organizationId,
    origin: 'GENERATED' as const,
    status: IngredientStatus.GENERATED,
    userId,
    ...extra,
  });
  const verdict = (state: string, code?: string) => ({
    judge: {
      checkedAt: at(1).toISOString(),
      checks: code ? [{ code, message: code, passed: false }] : [],
      state,
      version: 1,
    },
  });
  const reviewedPost = (
    name: string,
    description: string,
    generated: string | null,
    decision: 'APPROVED' | 'REJECTED' = 'APPROVED',
  ) => ({
    generated,
    post: {
      brandId,
      brandedReceiptId: generated === null ? null : id(`receipt-${name}`),
      description,
      id: id(name),
      organizationId,
      reviewDecision: decision,
      reviewedAt: at(12),
      userId,
    },
  });

  const seed = async (db: Prisma.TransactionClient) => {
    await db.user.create({ data: { handle: userId, id: userId } });
    await db.organization.create({
      data: {
        id: organizationId,
        label: organizationId,
        slug: organizationId,
        userId,
      },
    });
    await db.brand.create({
      data: {
        id: brandId,
        label: brandId,
        organizationId,
        slug: brandId,
        userId,
      },
    });

    await db.ingredient.createMany({
      data: [
        // Two variations of one request, then a second try with other spacing.
        file('variation-a', 1, 'A red bike'),
        file('variation-b', 1, 'A red bike'),
        file('second-try', 3, 'a  RED bike '),
        // A different brief, and the same one again two days later.
        file('other', 4, 'A blue car'),
        file('later', 4 + 48, 'A blue car'),
        // A failed attempt was never seen, so it is neither made nor remade.
        file('never-seen', 5, 'A green boat', {
          generationCompletedAt: null,
          status: IngredientStatus.FAILED,
        }),
        file('after-failure', 6, 'A green boat'),
        // Uploads are not output.
        file('upload', 7, 'A red bike', { origin: 'UPLOADED' }),
        file('good-clip', 8, 'Clip one', {
          category: IngredientCategory.VIDEO,
          generationHarness: verdict('passed'),
        }),
        file('black-clip', 8, 'Clip two', {
          category: IngredientCategory.VIDEO,
          generationHarness: verdict('failed', 'black_frames'),
        }),
        file('false-alarm', 8, 'Clip three', {
          category: IngredientCategory.VIDEO,
          generationHarness: verdict('failed', 'freeze'),
        }),
        file('unchecked', 8, 'Clip four', {
          category: IngredientCategory.VIDEO,
          generationHarness: verdict('unavailable'),
        }),
      ],
    });

    const posts = [
      reviewedPost('as-made', 'Hello — world', 'Hello — world'),
      reviewedPost('edited', 'Hello there', 'Hello world'),
      reviewedPost('no-receipt', 'By hand', null),
      reviewedPost('rejected', 'Nope', 'Nope', 'REJECTED'),
    ];
    for (const { generated, post } of posts) {
      if (generated !== null) {
        const receipt = {
          actorId: userId,
          brandId,
          candidateIndex: 0,
          id: post.brandedReceiptId ?? '',
          isDeleted: false,
          mode: 'provisional_brand',
          organizationId,
          requestHash: `sha256:${'0'.repeat(64)}`,
          requestKey: post.id,
          revision: 0,
          state: 'ready',
          surface: 'agent',
        };
        await db.brandedGenerationReceipt.create({
          data: {
            ...receipt,
            createdAt: at(11),
            projection: {
              ...receipt,
              artifact: {
                id: post.id,
                kind: 'post',
                version: hashBrandedGenerationTextV1(generated),
              },
              createdAt: at(11).toISOString(),
              updatedAt: at(11).toISOString(),
            },
            updatedAt: at(11),
          },
        });
      }
      await db.post.create({ data: post });
    }
    await db.postIngredient.create({
      data: {
        ingredientId: id('false-alarm'),
        organizationId,
        position: 0,
        postId: id('as-made'),
      },
    });
    await db.creditTransaction.createMany({
      data: [
        { amount: -70, category: 'deduct' },
        { amount: 10, category: 'refund' },
        { amount: 500, category: 'add' },
      ].map((row) => ({ ...row, createdAt: at(9), organizationId })),
    });
  };

  // Receipts can never be deleted, so everything runs in one transaction that
  // is rolled back: the shared database keeps nothing of this suite.
  beforeAll(async () => {
    if (!prisma) return;
    const rollback = new Error('rollback');
    await prisma
      .$transaction(
        async (tx) => {
          await seed(tx);
          const service = new OutputQualityService(asPrismaService(tx));
          report = await service.getReport(6, new Date(Date.UTC(2001, 0, 7)));
          empty = await service.getReport(1, new Date(Date.UTC(1999, 0, 1)));
          throw rollback;
        },
        { timeout: 60_000 },
      )
      .catch((error: unknown) => {
        if (error !== rollback) throw error;
      });
  });

  afterAll(async () => {
    await prisma?.$disconnect();
  });

  it('counts approved text as unedited only when it still matches what was generated', () => {
    expect(report.text).toEqual([
      {
        approved: 3,
        approvedComparable: 2,
        approvedUnedited: 1,
        approvedUneditedShare: 0.5,
        reviewed: 4,
        weekStart: WEEK,
      },
    ]);
  });

  it('counts a file as made again only after the person saw it, within a day', () => {
    const images = report.media.find((row) => row.category === 'image');
    // variation-a and variation-b were both followed by second-try. The two
    // variations did not replace each other, and the two-day-old one is new work.
    expect(images).toMatchObject({
      generated: 6,
      remade: 2,
      remadeShare: 0.333,
      weekStart: WEEK,
    });
  });

  it('reports failed checks, their reasons and the ones a person approved anyway', () => {
    const { failureReasons, media } = report;
    expect(media.find((row) => row.category === 'video')).toMatchObject({
      approved: 1,
      checked: 3,
      failed: 2,
      failedShare: 0.667,
      failedThenApproved: 1,
      failedThenApprovedShare: 0.5,
      generated: 4,
      remade: 0,
    });
    expect(failureReasons).toEqual([
      { category: 'video', check: 'black_frames', files: 1 },
      { category: 'video', check: 'freeze', files: 1 },
    ]);
  });

  it('divides net credits by approved posts', () => {
    expect(report.credits).toEqual([
      {
        approvedPosts: 3,
        creditsPerApprovedPost: 20,
        creditsUsed: 60,
        weekStart: WEEK,
      },
    ]);
  });

  it('returns no share instead of 0% for a window with nothing in it', () => {
    expect(empty).toMatchObject({
      credits: [],
      failureReasons: [],
      media: [],
      text: [],
    });
  });
});
