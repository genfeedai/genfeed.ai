import { randomBytes } from 'node:crypto';
import { hashToken, toBase64Url } from '@api/auth/shared/pkce.util';
import type {
  CreateContentPreviewInput,
  OpenContentPreview,
} from '@api/collections/content-previews/content-previews.types';
import { buildPublicPreviewBrand } from '@api/collections/content-previews/services/content-preview-brand.util';
import { NotFoundException } from '@api/exceptions/not-found.exception';
import { AuthorizedMediaUrlService } from '@api/services/media-urls/authorized-media-url.service';
import { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import { scopedWhere } from '@api/tenancy/scoped-where';
import { CONTENT_PREVIEW_TOKEN_PATTERN } from '@genfeedai/contracts/constants';
import type {
  IContentPreview,
  IContentPreviewDraft,
  IContentPreviewItemRef,
  IPublicContentPreview,
  IPublicContentPreviewItem,
  IPublicContentPreviewMedia,
  IPublicContentPreviewPost,
  IWarmupPreparation,
} from '@genfeedai/contracts/interfaces';
import {
  stripHtmlToPlainText,
  stripHtmlToSingleLine,
} from '@genfeedai/helpers/security/strip-html.helper';
import {
  AssetCategory,
  type ContentPreview,
  type Prisma,
  toPrismaJson,
  WarmupAccountStatus,
} from '@genfeedai/prisma';
import { Traced } from '@libs/tracing/traced';
import { Injectable } from '@nestjs/common';

const DAY_MS = 24 * 60 * 60 * 1000;
const DRAFT_PICKER_LIMIT = 50;
const DRAFT_EXCERPT_LENGTH = 140;
// The newest links one operator list reads, across its accounts.
const PREVIEW_LIST_LIMIT = 500;
// All the thread replies one link shows, across its pinned posts.
const PREVIEW_REPLY_LIMIT = 150;

/** Unpublished drafts: all a private link may ever show of a brand. */
export const PREVIEW_DRAFT_FILTER = {
  publishedAt: null,
  status: 'draft',
} satisfies Prisma.PostWhereInput;

const PREVIEW_POST_INCLUDE = {
  ingredientLinks: {
    orderBy: { position: 'asc' },
    select: {
      ingredient: {
        select: {
          category: true,
          metadata: { select: { height: true, width: true } },
        },
      },
      ingredientId: true,
    },
  },
} satisfies Prisma.PostInclude;

type PreviewPost = Prisma.PostGetPayload<{
  include: typeof PREVIEW_POST_INCLUDE;
}>;

/**
 * Persistence, token handling and the public projection of private links.
 * The raw token exists only in the mint result; every lookup goes through its
 * SHA-256 hash, and an unknown, expired, revoked, archived or claimed link all
 * resolve to the same 404 so a visitor cannot probe which tokens existed.
 */
@Traced()
@Injectable()
export class ContentPreviewsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly mediaUrls: AuthorizedMediaUrlService,
  ) {}

  async create(
    input: CreateContentPreviewInput,
  ): Promise<{ preview: ContentPreview; token: string }> {
    const token = toBase64Url(randomBytes(32));
    const preview = await this.prisma.contentPreview.create({
      data: {
        brandId: input.brandId,
        createdByUserId: input.createdByUserId,
        expiresAt: input.expiresAt,
        items: toPrismaJson(input.items),
        organizationId: input.organizationId,
        tokenHash: hashToken(token),
        warmupAccountId: input.warmupAccountId,
      },
    });
    return { preview, token };
  }

  async revoke(
    organizationId: string,
    warmupAccountId: string,
    previewId: string,
  ): Promise<ContentPreview> {
    const current = await this.getForWarmup(
      organizationId,
      warmupAccountId,
      previewId,
    );
    if (current.revokedAt) return current;
    return this.prisma.contentPreview.update({
      data: { revokedAt: new Date() },
      where: scopedWhere(organizationId, { id: current.id }),
    });
  }

  async extend(
    organizationId: string,
    warmupAccountId: string,
    previewId: string,
    extendByDays: number,
  ): Promise<ContentPreview> {
    const current = await this.getForWarmup(
      organizationId,
      warmupAccountId,
      previewId,
    );
    // A revoked link stays revoked; extending never un-revokes it.
    const base = Math.max(Date.now(), current.expiresAt.getTime());
    return this.prisma.contentPreview.update({
      data: { expiresAt: new Date(base + extendByDays * DAY_MS) },
      where: scopedWhere(organizationId, { id: current.id }),
    });
  }

  async getForWarmup(
    organizationId: string,
    warmupAccountId: string,
    previewId: string,
  ): Promise<ContentPreview> {
    const preview = await this.prisma.contentPreview.findFirst({
      where: scopedWhere(organizationId, { id: previewId, warmupAccountId }),
    });
    if (!preview) throw new NotFoundException('Preview', previewId);
    return preview;
  }

  /** Superadmin inventory; the warm-up admin controller runs it platform-wide. */
  async listForWarmups(
    warmupAccountIds: string[],
  ): Promise<Map<string, IContentPreview[]>> {
    const grouped = new Map<string, IContentPreview[]>();
    if (warmupAccountIds.length === 0) return grouped;
    // tenant-scope-ignore: superadmin inventory is platform-wide; callers are behind the warm-up admin controller's SuperAdminGuard.
    const previews = await this.prisma.contentPreview.findMany({
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: PREVIEW_LIST_LIMIT,
      where: { isDeleted: false, warmupAccountId: { in: warmupAccountIds } },
    });
    for (const preview of previews)
      grouped.set(preview.warmupAccountId, [
        ...(grouped.get(preview.warmupAccountId) ?? []),
        this.toView(preview),
      ]);
    return grouped;
  }

  /** The brand's drafts the operator can pin, newest first. */
  async listDrafts(
    organizationId: string,
    brandId: string,
  ): Promise<IContentPreviewDraft[]> {
    const posts = await this.prisma.post.findMany({
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      select: { description: true, id: true, platform: true },
      take: DRAFT_PICKER_LIMIT,
      where: scopedWhere(organizationId, {
        ...PREVIEW_DRAFT_FILTER,
        brandId,
        parentId: null,
      }),
    });
    return posts.map((post) => ({
      id: post.id,
      text: stripHtmlToSingleLine(post.description).slice(
        0,
        DRAFT_EXCERPT_LENGTH,
      ),
      ...(post.platform ? { platform: post.platform } : {}),
    }));
  }

  /**
   * Resolves a token to a link that is still open, or throws the shared 404.
   * Public requests carry no tenant context: the unguessable token hash is the
   * only credential, and every later read is scoped to the link's own
   * organization.
   */
  async resolveOpen(token: string): Promise<OpenContentPreview> {
    if (!CONTENT_PREVIEW_TOKEN_PATTERN.test(token)) throw this.unavailable();
    // tenant-scope-ignore: the unguessable token hash is the only credential a logged-out visitor holds.
    const preview = await this.prisma.contentPreview.findFirst({
      where: { isDeleted: false, tokenHash: hashToken(token) },
    });
    if (!preview || preview.revokedAt || preview.expiresAt <= new Date())
      throw this.unavailable();
    // A claimed workspace is the customer's own, so its drafts close with it.
    const account = await this.prisma.warmupAccount.findFirst({
      where: scopedWhere(preview.organizationId, {
        id: preview.warmupAccountId,
        status: {
          notIn: [WarmupAccountStatus.ARCHIVED, WarmupAccountStatus.CLAIMED],
        },
      }),
    });
    if (!account) throw this.unavailable();
    return { account, preview };
  }

  /** What a visitor reads. Media URLs are signed again on every call. */
  async project({
    account,
    preview,
  }: OpenContentPreview): Promise<Omit<IPublicContentPreview, 'isClaimable'>> {
    const { organizationId, brandId } = preview;
    const ids = this.readItems(preview).map((ref) => ref.id);
    const [brand, roots, replies] = await Promise.all([
      this.prisma.brand.findFirst({
        where: scopedWhere(organizationId, { id: brandId }),
      }),
      this.prisma.post.findMany({
        include: PREVIEW_POST_INCLUDE,
        where: scopedWhere(organizationId, {
          ...PREVIEW_DRAFT_FILTER,
          brandId,
          id: { in: ids },
        }),
      }),
      this.prisma.post.findMany({
        include: PREVIEW_POST_INCLUDE,
        orderBy: [{ order: 'asc' }, { createdAt: 'asc' }],
        take: PREVIEW_REPLY_LIMIT,
        where: scopedWhere(organizationId, {
          ...PREVIEW_DRAFT_FILTER,
          brandId,
          parentId: { in: ids },
        }),
      }),
    ]);
    if (!brand) throw this.unavailable();

    const scope = {
      brandId,
      organizationId,
      participantUserIds: [
        account.operatorUserId,
        account.customerUserId ?? '',
      ],
      userId: preview.createdByUserId,
    };
    const projections = await this.mediaUrls.projectIngredients(
      scope,
      [...roots, ...replies].flatMap((post) =>
        post.ingredientLinks.map((link) => link.ingredientId),
      ),
    );
    const grants = new Map(
      projections.map((projection) => [
        projection.ingredientId,
        projection.grant,
      ]),
    );
    const toPost = (post: PreviewPost): IPublicContentPreviewPost => ({
      media: post.ingredientLinks.flatMap(
        (link): IPublicContentPreviewMedia[] => {
          const grant = grants.get(link.ingredientId);
          const kind = this.mediaKind(link.ingredient.category);
          if (!grant?.url || grant.state !== 'READY' || !kind) return [];
          const { height, width } = link.ingredient.metadata ?? {};
          return [
            {
              kind,
              url: grant.url,
              ...(grant.expiresAt ? { expiresAt: grant.expiresAt } : {}),
              ...(height && width ? { height, width } : {}),
            },
          ];
        },
      ),
      text: stripHtmlToPlainText(post.description),
    });
    const rootById = new Map(roots.map((post) => [post.id, post]));
    // Pinned order wins; a deleted, scheduled or published post drops out.
    const items: IPublicContentPreviewItem[] = ids.flatMap((id, index) => {
      const post = rootById.get(id);
      if (!post) return [];
      return [
        {
          ...toPost(post),
          id: `item-${index + 1}`,
          platform: post.platform ?? 'generic',
          replies: replies.filter((reply) => reply.parentId === id).map(toPost),
        },
      ];
    });

    const [logoUrl, bannerUrl] = await Promise.all([
      this.readBrandAssetUrl(scope, AssetCategory.LOGO),
      this.readBrandAssetUrl(scope, AssetCategory.BANNER),
    ]);
    const diagnostics = account.diagnostics as {
      preparation?: IWarmupPreparation;
    };
    return {
      brand: buildPublicPreviewBrand(brand, diagnostics.preparation, {
        bannerUrl,
        logoUrl,
      }),
      expiresAt: preview.expiresAt.toISOString(),
      handle: brand.slug,
      id: 'preview',
      items,
    };
  }

  /** Counts one visit. Timestamps and counts only; nothing about the visitor. */
  async recordView({ preview }: OpenContentPreview): Promise<void> {
    const now = new Date();
    await this.prisma.contentPreview.updateMany({
      data: { firstViewedAt: now },
      where: scopedWhere(preview.organizationId, {
        firstViewedAt: null,
        id: preview.id,
      }),
    });
    await this.prisma.contentPreview.updateMany({
      data: { lastViewedAt: now, viewCount: { increment: 1 } },
      where: scopedWhere(preview.organizationId, { id: preview.id }),
    });
  }

  async recordClaimClick({ preview }: OpenContentPreview): Promise<void> {
    await this.prisma.contentPreview.updateMany({
      data: { ctaClickCount: { increment: 1 } },
      where: scopedWhere(preview.organizationId, { id: preview.id }),
    });
  }

  toView(preview: ContentPreview): IContentPreview {
    return {
      createdAt: preview.createdAt.toISOString(),
      ctaClickCount: preview.ctaClickCount,
      expiresAt: preview.expiresAt.toISOString(),
      id: preview.id,
      items: this.readItems(preview),
      updatedAt: preview.updatedAt.toISOString(),
      viewCount: preview.viewCount,
      warmupAccountId: preview.warmupAccountId,
      ...(preview.claimedAt
        ? { claimedAt: preview.claimedAt.toISOString() }
        : {}),
      ...(preview.firstViewedAt
        ? { firstViewedAt: preview.firstViewedAt.toISOString() }
        : {}),
      ...(preview.lastViewedAt
        ? { lastViewedAt: preview.lastViewedAt.toISOString() }
        : {}),
      ...(preview.revokedAt
        ? { revokedAt: preview.revokedAt.toISOString() }
        : {}),
    };
  }

  private async readBrandAssetUrl(
    scope: {
      brandId: string;
      organizationId: string;
      userId: string;
    },
    category: AssetCategory,
  ): Promise<string | undefined> {
    const asset = await this.prisma.asset.findFirst({
      orderBy: { createdAt: 'desc' },
      select: { id: true },
      where: {
        category,
        isDeleted: false,
        parentBrandId: scope.brandId,
        parentOrgId: scope.organizationId,
      },
    });
    if (!asset) return undefined;
    const [projection] = await this.mediaUrls.projectAssets(scope, [asset.id]);
    return projection?.url ?? undefined;
  }

  private mediaKind(
    category: string,
  ): IPublicContentPreviewMedia['kind'] | null {
    if (['GIF', 'IMAGE', 'IMAGE_EDIT'].includes(category)) return 'image';
    if (['VIDEO', 'VIDEO_EDIT'].includes(category)) return 'video';
    return null;
  }

  private readItems(preview: ContentPreview): IContentPreviewItemRef[] {
    return Array.isArray(preview.items)
      ? (preview.items as unknown as IContentPreviewItemRef[]).filter(
          (item) => item?.kind === 'POST' && typeof item.id === 'string',
        )
      : [];
  }

  private unavailable(): NotFoundException {
    return new NotFoundException({ message: 'Preview not found' });
  }
}
