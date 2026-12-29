import {
  assertPlatformAvailable,
  hiddenYoutubeWhere,
  isYoutubeHiddenFrom,
} from '@api/action-origin/youtube-app-only.policy';
import type { AuthenticatedUser } from '@api/auth/interfaces/authenticated-user.interface';
import { NotFoundException } from '@api/exceptions/not-found.exception';
import { scopedWhere } from '@api/index';
import { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import { TargetExecutionState } from '@genfeedai/contracts';
import type { PostSpacingWarning } from '@genfeedai/contracts/interfaces';
import { Traced } from '@libs/tracing/traced';
import { Injectable } from '@nestjs/common';

type Scope = Pick<AuthenticatedUser, 'organizationId' | 'allowedBrandIds'>;
type Target = {
  credentialId: string;
  at: Date;
  id?: string;
  releaseId?: string;
};
const MINUTE = 60_000;
const PAGE_SIZE = 500;

async function readPostPages<T extends { id: string }>(
  read: (after?: string) => Promise<T[]>,
): Promise<T[]> {
  const posts: T[] = [];
  let page: T[];
  do {
    page = await read(posts.at(-1)?.id);
    posts.push(...page);
  } while (page.length === PAGE_SIZE);
  return posts;
}

// Advisory product defaults, in minutes. A connected account may opt out with zero.
const DEFAULT_GAPS: Record<string, number> = {
  twitter: 60,
  threads: 60,
  bluesky: 60,
  instagram: 180,
  linkedin: 180,
  facebook: 120,
  youtube: 240,
  tiktok: 120,
};

function brandFilter(user: Scope) {
  return user.allowedBrandIds ? { brandId: { in: user.allowedBrandIds } } : {};
}

function minimumGap(account: {
  platform: string;
  minimumPostGapMinutes: number | null;
}) {
  return (
    account.minimumPostGapMinutes ??
    DEFAULT_GAPS[account.platform.toLowerCase()] ??
    0
  );
}

@Traced()
@Injectable()
export class PostSpacingService {
  constructor(private readonly prisma: PrismaService) {}

  async setting(user: Scope, credentialId: string, minutes?: number | null) {
    const filter = {
      ...brandFilter(user),
      id: credentialId,
      isConnected: true,
    };
    if (isYoutubeHiddenFrom()) {
      const target = await this.prisma.credential.findFirst({
        where: scopedWhere(user.organizationId, filter),
        select: { platform: true },
      });
      assertPlatformAvailable(target?.platform);
    }
    if (minutes !== undefined) {
      const updated = await this.prisma.credential.updateMany({
        where: scopedWhere(user.organizationId, filter),
        data: { minimumPostGapMinutes: minutes },
      });
      if (!updated.count)
        throw new NotFoundException('Credential', credentialId);
    }
    const account = await this.prisma.credential.findFirst({
      where: scopedWhere(user.organizationId, filter),
      select: { platform: true, minimumPostGapMinutes: true },
    });
    if (!account) throw new NotFoundException('Credential', credentialId);
    return {
      minimumGapMinutes: minimumGap(account),
      usesDefault: account.minimumPostGapMinutes === null,
    };
  }

  /** Read the committed targets, including per-channel time overrides and partial batches. */
  async forReleases(user: Scope, releaseIds: string[]) {
    const posts = await readPostPages((after) =>
      this.prisma.post.findMany({
        take: PAGE_SIZE,
        where: scopedWhere(user.organizationId, {
          ...brandFilter(user),
          ...(after ? { id: { gt: after } } : {}),
          groupId: { in: releaseIds },
          parentId: null,
          targetExecutionState: TargetExecutionState.SCHEDULED,
        }),
        select: {
          id: true,
          groupId: true,
          credentialId: true,
          scheduledDate: true,
        },
        orderBy: { id: 'asc' },
      }),
    );
    return this.warnings(
      user,
      posts.flatMap((post) =>
        post.credentialId && post.scheduledDate && post.groupId
          ? [
              {
                credentialId: post.credentialId,
                at: post.scheduledDate,
                id: post.id,
                releaseId: post.groupId,
              },
            ]
          : [],
      ),
    );
  }

  async warnings(
    user: Scope,
    targets: Target[],
  ): Promise<PostSpacingWarning[]> {
    if (!targets.length) return [];
    const accounts = await this.prisma.credential.findMany({
      where: scopedWhere(user.organizationId, {
        ...brandFilter(user),
        ...hiddenYoutubeWhere('YOUTUBE'),
        id: { in: [...new Set(targets.map((t) => t.credentialId))] },
        isConnected: true,
      }),
      select: { id: true, platform: true, minimumPostGapMinutes: true },
    });
    const byId = new Map(accounts.map((account) => [account.id, account]));
    const windows = targets.flatMap((target) => {
      const account = byId.get(target.credentialId);
      if (!account) return [];
      const minutes = minimumGap(account);
      if (!minutes) return [];
      const at = target.at.getTime();
      const range = {
        gt: new Date(at - minutes * MINUTE),
        lt: new Date(at + minutes * MINUTE),
      };
      return [
        {
          credentialId: target.credentialId,
          OR: [
            {
              targetExecutionState: TargetExecutionState.SCHEDULED,
              scheduledDate: range,
            },
            {
              targetExecutionState: TargetExecutionState.PUBLISHED,
              publishedAt: range,
            },
          ],
        },
      ];
    });
    if (!windows.length) return [];
    const neighbors = await readPostPages((after) =>
      this.prisma.post.findMany({
        take: PAGE_SIZE,
        where: scopedWhere(user.organizationId, {
          ...brandFilter(user),
          ...(after ? { id: { gt: after } } : {}),
          parentId: null,
          OR: windows,
        }),
        select: {
          id: true,
          credentialId: true,
          label: true,
          scheduledDate: true,
          publishedAt: true,
          targetExecutionState: true,
        },
        orderBy: { id: 'asc' },
      }),
    );
    const warnings: PostSpacingWarning[] = [];
    for (const target of targets) {
      const account = byId.get(target.credentialId);
      if (!account) continue;
      const minimumGapMinutes = minimumGap(account);
      let closest = minimumGapMinutes * MINUTE;
      let other: (typeof neighbors)[number] | undefined;
      for (const post of neighbors) {
        if (post.credentialId !== target.credentialId || post.id === target.id)
          continue;
        const time =
          post.targetExecutionState === TargetExecutionState.PUBLISHED
            ? post.publishedAt
            : post.scheduledDate;
        if (!time) continue;
        const gap = Math.abs(time.getTime() - target.at.getTime());
        if (gap < closest) {
          closest = gap;
          other = post;
        }
      }
      if (!other) continue;
      const gapMinutes = Math.floor(closest / MINUTE);
      const label = other.label?.trim().slice(0, 100) || other.id;
      warnings.push({
        code: 'channel_target.post_spacing',
        severity: 'warning',
        credentialId: target.credentialId,
        releaseId: target.releaseId,
        targetId: target.id,
        otherPostId: other.id,
        gapMinutes,
        minimumGapMinutes,
        message: `${account.platform.toLowerCase()} post at ${target.at.toISOString()} is ${gapMinutes} min from “${label}” on this account. The recommended gap is ${minimumGapMinutes} min.`,
      });
    }
    return warnings;
  }
}
