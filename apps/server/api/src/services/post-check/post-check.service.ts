import { createHash } from 'node:crypto';
import { orderedPostIngredientLinks } from '@api/collections/posts/services/post-ingredient-links.util';
import { ActivityRecorderService } from '@api/services/activity-recording/activity-recorder.service';
import { BrandPublishPolicyService } from '@api/services/brand-publish-policy/brand-publish-policy.service';
import { FilesClientService } from '@api/services/files-microservice/client/files-client.service';
import { buildGenerationJudgeVerdict } from '@api/services/generation-judge/generation-judge-verdict.util';
import {
  type FileLook,
  findEndFrameUrl,
  lookAtFile,
} from '@api/services/output-check/file-look.util';
import {
  atPosition,
  bannedWordsFinding,
  findChannelFaults,
  findFileFaults,
  postMediaKind,
} from '@api/services/post-check/post-check.util';
import { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import { htmlToText } from '@api/shared/utils/html-to-text/html-to-text.util';
import { readRecordOrEmpty } from '@api/shared/utils/object/read-record-or-empty.util';
import { scopedWhere } from '@api/tenancy/scoped-where';
import {
  ActivityEntityModel,
  ActivityKey,
  ActivitySource,
  IngredientCategory,
  TargetExecutionState,
} from '@genfeedai/contracts';
import type {
  GenerationHarnessReceipt,
  PostCheckFinding,
  PostCheckResult,
} from '@genfeedai/contracts/interfaces';
import { type Prisma, toPrismaJson } from '@genfeedai/prisma';
import { LoggerService } from '@libs/logger/logger.service';
import { readIngredientMediaUrl } from '@libs/media/media-url.util';
import { Traced } from '@libs/tracing/traced';
import { Injectable } from '@nestjs/common';

/** Posts that changed longer ago are left alone, so a release never opens a backlog. */
const CHECK_WINDOW_MS = 24 * 60 * 60 * 1000;
/** After this many failed tries the post is left alone until it changes. */
const MAX_ATTEMPTS = 3;

const POST_SELECT = {
  brandId: true,
  description: true,
  id: true,
  ingredientLinks: orderedPostIngredientLinks(),
  order: true,
  parentId: true,
  platform: true,
  qualityCheck: true,
  targetSettings: true,
  updatedAt: true,
  userId: true,
} satisfies Prisma.PostSelect;

type CheckedPost = Prisma.PostGetPayload<{ select: typeof POST_SELECT }>;
type PostMedia = CheckedPost['ingredientLinks'][number]['ingredient'];

/** One post on one channel, with the replies of its thread. */
interface PostWithReplies {
  post: CheckedPost;
  replies: CheckedPost[];
}

interface DuePost {
  groupId: string | null;
  id: string;
  organizationId: string;
}

function isResult(value: unknown): value is PostCheckResult {
  const { fingerprint, version } = readRecordOrEmpty(value);
  return version === 1 && typeof fingerprint === 'string';
}

function fingerprintOf({ post, replies }: PostWithReplies): string {
  const parts = [post, ...replies].map((row) => [
    row.description,
    row.ingredientLinks.map((link) => link.ingredientId),
  ]);
  const placement = readRecordOrEmpty(post.targetSettings).placement ?? null;
  return createHash('sha256')
    .update(JSON.stringify([post.platform, placement, parts]))
    .digest('hex')
    .slice(0, 32);
}

/**
 * Looks at a post once, before it goes out: does its media open, is it black,
 * frozen, silent or the wrong shape or length for its channel, and does its
 * text use words the brand does not allow. It runs on posts that are scheduled
 * or waiting for approval, and again only when their text or media changed.
 *
 * Everything here is free: ffmpeg on Genfeed's own servers and a literal text
 * match. No model, no transcription, no provider. The post is never changed,
 * held or delayed, and publishing does not wait for this. The owner hears of it
 * once per post, in the app.
 */
@Traced()
@Injectable()
export class PostCheckService {
  private readonly context = { service: PostCheckService.name };

  constructor(
    private readonly prisma: PrismaService,
    private readonly files: FilesClientService,
    private readonly policy: BrandPublishPolicyService,
    private readonly activityRecorder: ActivityRecorderService,
    private readonly logger: LoggerService,
  ) {}

  /** Checks up to `limit` posts that changed since their last check. */
  async checkDuePosts(limit: number, now = new Date()): Promise<number> {
    const due = await this.findDuePosts(limit, now);
    // The channels of one release are one post to its owner.
    const releases = new Map<string, DuePost[]>();
    for (const post of due) {
      const key = `${post.organizationId}/${post.groupId ?? post.id}`;
      releases.set(key, [...(releases.get(key) ?? []), post]);
    }
    for (const posts of releases.values()) {
      try {
        await this.checkRelease(posts, now);
      } catch (error: unknown) {
        this.logger.error('A post could not be checked', {
          ...this.context,
          error,
          postIds: posts.map((post) => post.id),
        });
      }
    }
    return due.length;
  }

  /**
   * A reply of a thread has its own `updatedAt`, so a changed reply makes its
   * thread due. The literals match the partial index posts_quality_check_due_idx.
   */
  private findDuePosts(limit: number, now: Date): Promise<DuePost[]> {
    const since = new Date(now.getTime() - CHECK_WINDOW_MS);
    // tenant-scope-ignore: cross-organization sweep; each post is then read and written with its own organizationId
    // sql-risk-audit: ignore raw-sql-review -- Compares two columns of the same row on the partial index posts_quality_check_due_idx, over one day and with a limit; returns ids only.
    return this.prisma.$queryRaw<DuePost[]>`
      SELECT root."id", root."organizationId", root."groupId"
      FROM "posts" changed
      JOIN "posts" root
        ON root."id" = COALESCE(changed."parentId", changed."id")
        AND root."organizationId" = changed."organizationId"
      WHERE changed."isDeleted" = false
        AND changed."targetExecutionState" IN ('draft', 'scheduled', 'paused')
        AND changed."updatedAt" >= ${since}
        AND (changed."qualityCheckedAt" IS NULL
          OR changed."updatedAt" > changed."qualityCheckedAt")
        AND root."isDeleted" = false
        AND root."parentId" IS NULL
        AND (root."targetExecutionState" IN ('scheduled', 'paused')
          OR (root."targetExecutionState" = 'draft'
            AND root."reviewDecision" IS NULL
            AND (root."reviewTurboRunId" IS NOT NULL
              OR root."reviewItemId" IS NOT NULL)))
      GROUP BY root."id"
      ORDER BY MIN(changed."updatedAt"), root."id"
      LIMIT ${limit}`;
  }

  private async checkRelease(due: DuePost[], now: Date): Promise<void> {
    const { groupId, organizationId } = due[0];
    const channels = await this.loadPosts(organizationId, due);
    const looks = new Map<string, Promise<FileLook>>();
    const found: Array<{ findings: PostCheckFinding[]; post: CheckedPost }> =
      [];
    const results: Array<{
      channel: PostWithReplies;
      result: PostCheckResult;
    }> = [];

    for (const channel of channels) {
      const fingerprint = fingerprintOf(channel);
      const stored = channel.post.qualityCheck;
      const last =
        isResult(stored) && stored.fingerprint === fingerprint ? stored : null;
      if (
        last &&
        (last.state !== 'unavailable' || last.attempts >= MAX_ATTEMPTS)
      ) {
        results.push({ channel, result: last });
        continue;
      }
      const base = {
        checkedAt: now.toISOString(),
        fingerprint,
        version: 1 as const,
      };
      try {
        const findings = await this.findProblems(
          organizationId,
          channel,
          looks,
        );
        if (findings.length > 0) found.push({ findings, post: channel.post });
        results.push({
          channel,
          result: {
            ...base,
            attempts: 0,
            findings,
            state: findings.length > 0 ? 'found' : 'clear',
          },
        });
      } catch (error: unknown) {
        this.logger.warn('A post check could not run', {
          ...this.context,
          error,
          organizationId,
          postId: channel.post.id,
        });
        results.push({
          channel,
          result: {
            ...base,
            attempts: (last?.attempts ?? 0) + 1,
            findings: [],
            state: 'unavailable',
          },
        });
      }
    }

    // The notification has a key of its own, so it comes first: if storing the
    // result fails, the next run repeats both and the owner is told once.
    if (found.length > 0) {
      try {
        await this.notify(organizationId, groupId, found, now);
      } catch (error: unknown) {
        // The post still shows what was found.
        this.logger.error('A post check could not notify the owner', {
          ...this.context,
          error,
          organizationId,
          postId: found[0].post.id,
        });
      }
    }
    for (const { channel, result } of results)
      await this.store(organizationId, channel, result);
  }

  private async loadPosts(
    organizationId: string,
    due: readonly DuePost[],
  ): Promise<PostWithReplies[]> {
    const ids = due.map((post) => post.id);
    // sql-risk-audit: ignore unbounded-read -- The due posts of one run, at most its limit, and the replies of their threads.
    const rows = await this.prisma.post.findMany({
      orderBy: [{ order: 'asc' }, { id: 'asc' }],
      select: POST_SELECT,
      where: scopedWhere(organizationId, {
        OR: [{ id: { in: ids } }, { parentId: { in: ids } }],
        targetExecutionState: {
          in: [
            TargetExecutionState.DRAFT,
            TargetExecutionState.PAUSED,
            TargetExecutionState.SCHEDULED,
          ],
        },
      }),
    });
    return ids.flatMap((id) => {
      const post = rows.find((row) => row.id === id);
      return post
        ? [{ post, replies: rows.filter((row) => row.parentId === id) }]
        : [];
    });
  }

  private async findProblems(
    organizationId: string,
    { post, replies }: PostWithReplies,
    looks: Map<string, Promise<FileLook>>,
  ): Promise<PostCheckFinding[]> {
    const platform = post.platform ?? '';
    const { placement } = readRecordOrEmpty(post.targetSettings);
    const media = [post, ...replies].flatMap((row) =>
      row.ingredientLinks.flatMap(({ ingredient }) => {
        const kind = postMediaKind(ingredient.category);
        const url = readIngredientMediaUrl(ingredient);
        return kind && url ? [{ ingredient, kind, url }] : [];
      }),
    );

    const findings: PostCheckFinding[] = [];
    for (const [index, { ingredient, kind, url }] of media.entries()) {
      let look = looks.get(ingredient.id);
      if (!look) {
        look =
          kind === 'image'
            ? lookAtFile(this.files, { isStill: true, videoUrl: url })
            : this.lookAtVideo(organizationId, ingredient, url);
        looks.set(ingredient.id, look);
      }
      const seen = await look;
      const faults = findFileFaults(kind, seen);
      findings.push(
        ...atPosition(
          faults.some(({ code }) => code === 'does_not_open')
            ? faults
            : [
                ...faults,
                ...findChannelFaults(kind, seen.report, {
                  placement,
                  platform,
                }),
              ],
          index + 1,
          media.length,
        ),
      );
    }

    const text = [post, ...replies]
      .map((row) => htmlToText(row.description))
      .join('\n');
    const phrases = await this.policy.findBannedPhrasesIn({
      brandId: post.brandId,
      organizationId,
      platform,
      text,
    });
    return [...findings, ...bannedWordsFinding(phrases)];
  }

  /**
   * A generated video keeps what was seen on its receipt, once. The operator
   * report on output quality counts those as checked.
   */
  private async lookAtVideo(
    organizationId: string,
    video: PostMedia,
    url: string,
  ): Promise<FileLook> {
    const harness = readRecordOrEmpty(
      video.generationHarness,
    ) as Partial<GenerationHarnessReceipt>;
    const isKept =
      video.category === IngredientCategory.VIDEO &&
      video.generationHarness !== null &&
      !harness.judge;
    const endFrameUrl = isKept
      ? await findEndFrameUrl(
          this.prisma,
          organizationId,
          harness.requestedEndFrameId,
        )
      : undefined;
    const look = await lookAtFile(this.files, {
      ...(endFrameUrl ? { endFrameUrl } : {}),
      isBorderCheckEnabled: isKept,
      videoUrl: url,
    });
    if (isKept) {
      const judge = buildGenerationJudgeVerdict(
        {
          ...look.inspection,
          isEndFrameRequired: Boolean(harness.requestedEndFrameId),
        },
        look.report,
        new Date().toISOString(),
      );
      await this.prisma.ingredient.updateMany({
        data: { generationHarness: toPrismaJson({ ...harness, judge }) },
        where: scopedWhere(organizationId, {
          generationHarness: { equals: toPrismaJson(harness) },
          id: video.id,
        }),
      });
    }
    return look;
  }

  /** One notification per post for its whole life, whatever its channels. */
  private async notify(
    organizationId: string,
    groupId: string | null,
    found: ReadonlyArray<{ findings: PostCheckFinding[]; post: CheckedPost }>,
    now: Date,
  ): Promise<void> {
    const [{ post }] = found;
    const messages = new Set(
      found.flatMap(({ findings }) => findings.map(({ message }) => message)),
    );
    await this.activityRecorder.record({
      alert: {
        deduplicationKey: `${ActivityKey.POST_CHECK_FOUND}/${organizationId}/${groupId ?? post.id}`,
        occurredAt: now,
        payload: {
          brandId: post.brandId,
          kind: 'post_check',
          postId: post.id,
          version: 1,
        },
        source: { id: post.id, type: 'post' },
      },
      brandId: post.brandId,
      entityId: post.id,
      entityModel: ActivityEntityModel.POST,
      key: ActivityKey.POST_CHECK_FOUND,
      organizationId,
      source: ActivitySource.POST,
      userId: post.userId,
      value: [...messages].join(' ').slice(0, 1000),
    });
  }

  /**
   * A raw write, so the post's `updatedAt`, which approvals bind to, does not
   * move. `qualityCheckedAt` takes the `updatedAt` that was read: an edit made
   * during the check makes the post due again. A failed try leaves it due.
   */
  private async store(
    organizationId: string,
    { post, replies }: PostWithReplies,
    result: PostCheckResult,
  ): Promise<void> {
    const json = JSON.stringify(result);
    const isRetried =
      result.state === 'unavailable' && result.attempts < MAX_ATTEMPTS;
    const checkedAt = isRetried ? null : post.updatedAt;
    // sql-risk-audit: ignore raw-sql-review -- Writes one post by primary key within its organization.
    await this.prisma
      .$executeRaw`UPDATE "posts" SET "qualityCheck" = ${json}::jsonb, "qualityCheckedAt" = ${checkedAt}::timestamp(3) WHERE "id" = ${post.id} AND "organizationId" = ${organizationId} AND "isDeleted" = false`;
    if (isRetried) return;
    // sql-risk-audit: ignore raw-sql-review -- Writes one reply by primary key within its organization.
    for (const reply of replies)
      await this.prisma
        .$executeRaw`UPDATE "posts" SET "qualityCheckedAt" = ${reply.updatedAt}::timestamp(3) WHERE "id" = ${reply.id} AND "organizationId" = ${organizationId} AND "isDeleted" = false`;
  }
}
