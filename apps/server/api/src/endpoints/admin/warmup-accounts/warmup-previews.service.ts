import {
  ContentPreviewsService,
  PREVIEW_DRAFT_FILTER,
} from '@api/collections/content-previews/services/content-previews.service';
import {
  ExtendContentPreviewDto,
  MintContentPreviewDto,
} from '@api/endpoints/admin/warmup-accounts/dto/content-preview.dto';
import { buildPreviewInviteUrl } from '@api/endpoints/admin/warmup-accounts/warmup-preview-url.util';
import {
  assertWarmupMutable,
  lockWarmup,
  warmupDiagnostics,
  warmupScope,
} from '@api/endpoints/admin/warmup-accounts/warmup-workspace';
import { NotFoundException } from '@api/exceptions/not-found.exception';
import { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import { scopedWhere } from '@api/tenancy/scoped-where';
import { DEFAULT_CONTENT_PREVIEW_DAYS } from '@genfeedai/contracts/constants';
import type {
  IContentPreview,
  IWarmupAccount,
} from '@genfeedai/contracts/interfaces';
import type { WarmupAccount } from '@genfeedai/prisma';
import { toPrismaJson } from '@genfeedai/prisma';
import { ConfigService } from '@libs/config/config.service';
import { Traced } from '@libs/tracing/traced';
import { BadRequestException, Injectable } from '@nestjs/common';

const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * Operator actions on a workspace's private links. The class-level
 * SuperAdminGuard on WarmupAccountsController authorizes the caller; every link
 * is tied to the warm-up workspace's own organization.
 */
@Traced()
@Injectable()
export class WarmupPreviewsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly previews: ContentPreviewsService,
    private readonly config: ConfigService,
  ) {}

  /** The account with its links and their counts. */
  async withPreviews(account: IWarmupAccount): Promise<IWarmupAccount> {
    const [linked] = await this.listWithPreviews([account]);
    const { brandId, organizationId } = account;
    return {
      ...linked,
      draftPosts:
        organizationId && brandId
          ? await this.previews.listDrafts(organizationId, brandId)
          : [],
    };
  }

  async listWithPreviews(
    accounts: IWarmupAccount[],
  ): Promise<IWarmupAccount[]> {
    const previews = await this.previews.listForWarmups(
      accounts.map((account) => account.id),
    );
    return accounts.map((account) => ({
      ...account,
      previews: previews.get(account.id) ?? [],
    }));
  }

  async mint(
    id: string,
    actorUserId: string,
    dto: MintContentPreviewDto,
  ): Promise<IContentPreview> {
    const account = await this.getAccount(id);
    assertWarmupMutable(account);
    const { organizationId, brandId } = warmupScope(account);
    if (!warmupDiagnostics(account).preparation?.contextReviewedAt)
      throw new BadRequestException(
        'Review the brand context before sharing a private link',
      );
    const postIds = dto.postIds;
    // Only unpublished drafts of the prepared brand can be shown; a thread
    // is pinned by its first post.
    const posts = await this.prisma.post.findMany({
      select: { id: true },
      where: scopedWhere(organizationId, {
        ...PREVIEW_DRAFT_FILTER,
        brandId,
        id: { in: postIds },
        parentId: null,
      }),
    });
    if (posts.length !== postIds.length)
      throw new BadRequestException(
        'Every pinned post must be an unpublished draft of the prepared brand',
      );
    // The link carries the brand's handle, so a deleted brand gets no link.
    const brand = await this.prisma.brand.findFirst({
      select: { slug: true },
      where: scopedWhere(organizationId, { id: brandId }),
    });
    if (!brand) throw new NotFoundException('Brand', brandId);
    const { preview, token } = await this.previews.create({
      brandId,
      createdByUserId: actorUserId,
      expiresAt: new Date(
        Date.now() +
          (dto.expiresInDays ?? DEFAULT_CONTENT_PREVIEW_DAYS) * DAY_MS,
      ),
      items: postIds.map((postId) => ({ id: postId, kind: 'POST' })),
      organizationId,
      warmupAccountId: account.id,
    });
    await this.audit(
      account,
      actorUserId,
      `Minted private link ${preview.id}.`,
    );
    return {
      ...this.previews.toView(preview),
      token,
      url: buildPreviewInviteUrl(
        this.config.get('GENFEEDAI_PUBLIC_URL'),
        brand.slug,
        token,
      ),
    };
  }

  async revoke(
    id: string,
    previewId: string,
    actorUserId: string,
  ): Promise<IContentPreview> {
    const account = await this.getAccount(id);
    const { organizationId } = warmupScope(account);
    const preview = await this.previews.revoke(organizationId, id, previewId);
    await this.audit(
      account,
      actorUserId,
      `Revoked private link ${preview.id}.`,
    );
    return this.previews.toView(preview);
  }

  async extend(
    id: string,
    previewId: string,
    actorUserId: string,
    dto: ExtendContentPreviewDto,
  ): Promise<IContentPreview> {
    const account = await this.getAccount(id);
    assertWarmupMutable(account);
    const { organizationId } = warmupScope(account);
    const preview = await this.previews.extend(
      organizationId,
      id,
      previewId,
      dto.extendByDays,
    );
    await this.audit(
      account,
      actorUserId,
      `Extended private link ${preview.id} by ${dto.extendByDays} days.`,
    );
    return this.previews.toView(preview);
  }

  private async getAccount(id: string): Promise<WarmupAccount> {
    // tenant-scope-ignore: Platform-wide lookup is gated by WarmupAccountsController SuperAdminGuard; the account supplies the target organization.
    const account = await this.prisma.warmupAccount.findFirst({
      where: { id, isDeleted: false },
    });
    if (!account) throw new NotFoundException('Warm-up account', id);
    return account;
  }

  private async audit(
    account: WarmupAccount,
    actorUserId: string,
    message: string,
  ): Promise<void> {
    const { organizationId } = warmupScope(account);
    await this.prisma.$transaction(async (tx) => {
      await lockWarmup(tx, account.id);
      const current = await tx.warmupAccount.findFirstOrThrow({
        where: scopedWhere(organizationId, { id: account.id }),
        select: { auditEvents: true },
      });
      await tx.warmupAccount.update({
        data: {
          auditEvents: toPrismaJson([
            ...(Array.isArray(current.auditEvents) ? current.auditEvents : []),
            { actorUserId, message, timestamp: new Date().toISOString() },
          ]),
        },
        where: scopedWhere(organizationId, { id: account.id }),
      });
    });
  }
}
