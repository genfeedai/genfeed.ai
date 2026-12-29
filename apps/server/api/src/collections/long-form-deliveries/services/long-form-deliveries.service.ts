import type { BrandAccessActor } from '@api/authorization/brand-access/brand-access.service';
import { BrandAccessService } from '@api/authorization/brand-access/brand-access.service';
import { ArticlesService } from '@api/collections/articles/services/articles.service';
import { resolveArticleBrandContext } from '@api/collections/articles/utils/article-brand-context.util';
import {
  buildContentPreview,
  isGatedContent,
} from '@api/collections/articles/utils/article-preview.util';
import { assertArticleIsReaderCopy } from '@api/collections/articles/utils/article-reader-copy.util';
import type { CreateArticleDeliveryDto } from '@api/collections/long-form-deliveries/dto/create-article-delivery.dto';
import type { CreateNewsletterDeliveryDto } from '@api/collections/long-form-deliveries/dto/create-newsletter-delivery.dto';
import { NewslettersService } from '@api/collections/newsletters/services/newsletters.service';
import { renderNewsletterHtml } from '@api/collections/newsletters/utils/newsletter-html.util';
import type { LongFormDeliverySource } from '@api/collections/post-groups/services/post-group.types';
import { PostGroupPersistenceService } from '@api/collections/post-groups/services/post-group-persistence.service';
import { PostGroupsService } from '@api/collections/post-groups/services/post-groups.service';
import { NotFoundException } from '@api/exceptions/not-found.exception';
import { ArticleFilterUtil } from '@api/helpers/utils/article-filter/article-filter.util';
import { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import { scopedWhere } from '@api/tenancy/scoped-where';
import {
  ArticleStatus,
  CredentialPlatform,
  fromPrismaCredentialPlatform,
  ReleaseStatus,
} from '@genfeedai/contracts';
import {
  X_ARTICLE_COVER_IMAGE_URL_SETTING_KEY,
  X_ARTICLE_SAVE_AS_DRAFT_SETTING_KEY,
  X_POST_FORMAT_ARTICLE,
  X_POST_FORMAT_SETTING_KEY,
} from '@genfeedai/contracts/api-types/contracts';
import { DEVTO_SAVE_AS_DRAFT_SETTING_KEY } from '@genfeedai/contracts/api-types/contracts/devto-publishing.contract';
import {
  articleHandle,
  creatorArticlePath,
  isArticleDeliveryPlatform,
  isNewsletterDeliveryPlatform,
} from '@genfeedai/contracts/constants';
import type {
  IChannelTarget,
  IReleaseGroup,
  PostGroupCreateProvenance,
} from '@genfeedai/contracts/interfaces';
import { ConfigService } from '@libs/config/config.service';
import { Traced } from '@libs/tracing/traced';
import { BadRequestException, Injectable } from '@nestjs/common';

export type LongFormDeliveryContext = {
  /** Brands a limited API key may use; unset means no key limit. */
  allowedBrandIds?: string[];
  apiKeyId?: string;
  brandId: string;
  isApiKey?: boolean;
  organizationId: string;
  scopes?: string[];
  userId: string;
};

/** Unset `ownerUserId` reads every article of the organization (superadmin override). */
export type ArticleDeliveryReadScope = {
  brandId?: string;
  organizationId: string;
  ownerUserId?: string;
};

type DeliveryRelease = {
  baseContent: string;
  brandId: string;
  credentialId: string;
  idempotencyKey: string;
  platform: string;
  provenance: PostGroupCreateProvenance;
  scheduledDate?: Date;
  settings?: Record<string, unknown>;
  title: string;
};

const NEWSLETTER_PUBLISHED_STATUS = 'published';
const TRAILING_SLASH_PATTERN = /\/+$/;

/**
 * Delivers composer Articles and Newsletters to the brand's connected
 * long-form accounts (#6753). A delivery is an ordinary scheduler release with
 * one target, so validation, readiness, approval, retries, provider
 * verification and URL capture are the scheduler's own. The release target
 * links back to its source through `entityArticleId` / `entityNewsletterId`.
 */
@Traced()
@Injectable()
export class LongFormDeliveriesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly postGroupsService: PostGroupsService,
    private readonly postGroupPersistenceService: PostGroupPersistenceService,
    private readonly articlesService: ArticlesService,
    private readonly newslettersService: NewslettersService,
    private readonly brandAccess: BrandAccessService,
    private readonly configService: ConfigService,
  ) {}

  /**
   * Deliver an article to a connected Ghost, WordPress, Medium, Dev.to or X
   * account: publish immediately (and mark it published in the workspace),
   * create a provider draft (X, Dev.to), or schedule for a future timestamp.
   * Access matches the article editor's publish path: the brand the request
   * names or else the caller's active brand, their own or an
   * organization-scoped article, and the assigned-only brand rule.
   */
  async deliverArticle(
    ctx: LongFormDeliveryContext,
    articleId: string,
    dto: CreateArticleDeliveryDto,
  ): Promise<IReleaseGroup> {
    const brandId = await resolveArticleBrandContext(
      this.prisma,
      ctx.organizationId,
      ctx.brandId,
      dto.brandId,
      ctx.allowedBrandIds,
    );
    const article = await this.prisma.article.findFirst({
      select: {
        accessLevel: true,
        brand: { select: { slug: true } },
        brandId: true,
        content: true,
        coverImageUrl: true,
        id: true,
        label: true,
        slug: true,
        status: true,
        updatedAt: true,
      },
      where: scopedWhere(ctx.organizationId, {
        brandId,
        id: articleId,
        OR: [{ userId: ctx.userId }, { scope: 'ORGANIZATION' }],
      }),
    });
    if (!article?.brandId) {
      throw new NotFoundException('Article', articleId);
    }

    await this.brandAccess.assert(this.brandActor(ctx), article.brandId);

    const html = article.content?.trim();
    if (!html) {
      throw new BadRequestException(
        'Article must have content before it can be delivered',
      );
    }

    const mode = dto.mode ?? 'publish';
    if (mode !== 'draft') assertArticleIsReaderCopy(html);
    const scheduledDate =
      mode === 'schedule'
        ? this.parseFutureDate(
            dto.scheduledDate,
            'Choose a future publish time to schedule the article.',
          )
        : undefined;

    const platform = await this.resolveDeliveryPlatform(
      ctx.organizationId,
      article.brandId,
      dto.credentialId,
      isArticleDeliveryPlatform,
      'a connected Ghost, WordPress, Medium, Dev.to or X account',
    );

    const targetSettings = this.buildArticleDeliverySettings(
      platform,
      mode,
      article.coverImageUrl,
    );

    const idempotencyKey =
      mode === 'publish'
        ? `article-delivery:${article.id}:${dto.credentialId}:${article.updatedAt.getTime()}`
        : [
            'article-delivery',
            article.id,
            dto.credentialId,
            mode,
            article.updatedAt.getTime(),
            scheduledDate?.getTime(),
          ]
            .filter((part) => part !== undefined)
            .join(':');

    const release = await this.queueRelease(ctx, {
      baseContent: isGatedContent(article)
        ? this.gatedArticleBody(html, article.brand?.slug, article.slug)
        : html,
      brandId: article.brandId,
      credentialId: dto.credentialId,
      // One delivery per account, mode and article revision: a retried click
      // returns the release already queued instead of publishing twice.
      idempotencyKey,
      platform,
      provenance: { source: 'article', sourceArticleId: article.id },
      scheduledDate,
      ...(targetSettings ? { settings: targetSettings } : {}),
      title: article.label.trim() || 'Untitled',
    });

    if (
      mode === 'publish' &&
      !ArticleFilterUtil.isPublicArticleStatus(article.status)
    ) {
      await this.articlesService.update(
        article.id,
        { status: ArticleStatus.PUBLISHED },
        ctx.userId,
        ctx.organizationId,
        brandId,
      );
    }

    return release;
  }

  /**
   * Deliver a newsletter issue to a connected Beehiiv publication: send now
   * (and publish it in the workspace, which adds it to the public archive),
   * create a Beehiiv draft, or schedule the send.
   */
  async deliverNewsletter(
    ctx: LongFormDeliveryContext,
    newsletterId: string,
    dto: CreateNewsletterDeliveryDto,
  ): Promise<IReleaseGroup> {
    const newsletter = await this.newslettersService.findOneScoped(
      newsletterId,
      ctx,
    );
    if (!newsletter.brandId) {
      throw new BadRequestException(
        'Newsletter must belong to a brand before it can be delivered',
      );
    }

    const markdown = newsletter.content?.trim();
    if (!markdown) {
      throw new BadRequestException(
        'Newsletter must have content before it can be delivered',
      );
    }

    const scheduledDate =
      dto.mode === 'schedule'
        ? this.parseFutureDate(dto.scheduledDate)
        : undefined;

    const platform = await this.resolveDeliveryPlatform(
      ctx.organizationId,
      newsletter.brandId,
      dto.credentialId,
      isNewsletterDeliveryPlatform,
      'a connected Beehiiv publication',
    );

    const release = await this.queueRelease(ctx, {
      baseContent: renderNewsletterHtml(markdown),
      brandId: newsletter.brandId,
      credentialId: dto.credentialId,
      idempotencyKey: [
        'newsletter-delivery',
        newsletter.id,
        dto.credentialId,
        dto.mode,
        newsletter.updatedAt.getTime(),
        scheduledDate?.getTime(),
      ]
        .filter((part) => part !== undefined)
        .join(':'),
      platform,
      provenance: { source: 'newsletter', sourceNewsletterId: newsletter.id },
      scheduledDate,
      settings: {
        providerStatus: dto.mode === 'draft' ? 'draft' : 'confirmed',
      },
      title: newsletter.label.trim() || 'Untitled',
    });

    if (
      dto.mode === 'send' &&
      newsletter.status !== NEWSLETTER_PUBLISHED_STATUS
    ) {
      await this.newslettersService.publishScoped(newsletter.id, ctx);
    }

    if (scheduledDate) {
      await this.prisma.newsletter.updateMany({
        data: { scheduledFor: scheduledDate },
        where: scopedWhere(ctx.organizationId, { id: newsletter.id }),
      });
    }

    return release;
  }

  /**
   * Delivery targets of an article, newest first. Readable exactly when the
   * article is (`GET /articles/:id`): the selected organization and brand, and
   * the caller's own or an organization-scoped article. A superadmin
   * organization override reads without the ownership filter, as it does there.
   */
  async listArticleDeliveries(
    scope: ArticleDeliveryReadScope,
    articleId: string,
  ): Promise<IChannelTarget[]> {
    const article = await this.prisma.article.findFirst({
      select: { id: true },
      where: scopedWhere(scope.organizationId, {
        ...(scope.brandId ? { brandId: scope.brandId } : {}),
        id: articleId,
        ...(scope.ownerUserId
          ? { OR: [{ userId: scope.ownerUserId }, { scope: 'ORGANIZATION' }] }
          : {}),
      }),
    });
    if (!article) {
      throw new NotFoundException('Article', articleId);
    }
    return this.listDeliveries(scope.organizationId, {
      articleId: article.id,
    });
  }

  /** Delivery targets of a newsletter the caller's organization owns, newest first. */
  async listNewsletterDeliveries(
    organizationId: string,
    newsletterId: string,
  ): Promise<IChannelTarget[]> {
    const newsletter = await this.prisma.newsletter.findFirst({
      select: { id: true },
      where: scopedWhere(organizationId, { id: newsletterId }),
    });
    if (!newsletter) {
      throw new NotFoundException('Newsletter', newsletterId);
    }
    return this.listDeliveries(organizationId, {
      newsletterId: newsletter.id,
    });
  }

  private async listDeliveries(
    organizationId: string,
    source: LongFormDeliverySource,
  ): Promise<IChannelTarget[]> {
    const releases = await this.postGroupPersistenceService.listSourceReleases(
      this.prisma,
      organizationId,
      source,
    );
    return releases.flatMap((release) => release.targets ?? []);
  }

  /**
   * The credential must be one of the source brand's accounts on a delivery
   * platform. Connection state and readiness are enforced by the scheduler
   * when the release is created and queued.
   */
  private async resolveDeliveryPlatform(
    organizationId: string,
    brandId: string,
    credentialId: string,
    isAllowedPlatform: (platform: string | undefined) => boolean,
    expectedAccount: string,
  ): Promise<string> {
    const credential = await this.prisma.credential.findFirst({
      select: { id: true, platform: true },
      where: scopedWhere(organizationId, { brandId, id: credentialId }),
    });
    if (!credential) {
      throw new NotFoundException('Credential', credentialId);
    }

    const platform = fromPrismaCredentialPlatform(credential.platform);
    if (!platform || !isAllowedPlatform(platform)) {
      throw new BadRequestException(`Choose ${expectedAccount} of this brand.`);
    }
    return platform;
  }

  /**
   * Create the one-target release and queue it: immediately through
   * publish-now, or at `scheduledDate` through the scheduled path. An
   * idempotent replay of a release that already left draft is returned as is.
   */
  private async queueRelease(
    ctx: LongFormDeliveryContext,
    delivery: DeliveryRelease,
  ): Promise<IReleaseGroup> {
    const release = await this.postGroupsService.create(
      ctx.organizationId,
      ctx.userId,
      {
        baseContent: delivery.baseContent,
        brandId: delivery.brandId,
        idempotencyKey: delivery.idempotencyKey,
        ...(delivery.scheduledDate
          ? {
              scheduledDate: delivery.scheduledDate.toISOString(),
              status: ReleaseStatus.SCHEDULED,
            }
          : { status: ReleaseStatus.DRAFT }),
        targets: [
          {
            credentialId: delivery.credentialId,
            platform: delivery.platform,
            ...(delivery.settings ? { settings: delivery.settings } : {}),
          },
        ],
        timezone: 'UTC',
        title: delivery.title,
      },
      undefined,
      delivery.provenance,
    );

    if (release.status !== ReleaseStatus.DRAFT) {
      return release;
    }

    return this.postGroupsService.publishNow(
      ctx.organizationId,
      ctx.userId,
      release.id,
    );
  }

  /**
   * A paid or subscriber-only article (#9718) goes out as its free preview
   * plus a link to the full piece on genfeed.ai, where access is checked.
   * Publishing the whole body elsewhere would give it away.
   */
  private gatedArticleBody(
    html: string,
    brandSlug: string | null | undefined,
    slug: string | null,
  ): string {
    const preview = buildContentPreview(html);
    const siteUrl = (
      (this.configService.get('GENFEEDAI_PUBLIC_URL') as string | undefined) ??
      ''
    ).replace(TRAILING_SLASH_PATTERN, '');
    if (!siteUrl || !slug) {
      return preview;
    }
    const url = `${siteUrl}${creatorArticlePath(articleHandle(brandSlug), slug)}`;
    return `${preview}<p><a href="${encodeURI(url)}">Read the full article on Genfeed</a></p>`;
  }

  private brandActor(ctx: LongFormDeliveryContext): BrandAccessActor {
    return {
      apiKeyId: ctx.apiKeyId,
      isApiKey: ctx.isApiKey,
      organizationId: ctx.organizationId,
      scopes: ctx.scopes,
      userId: ctx.userId,
    };
  }

  private buildArticleDeliverySettings(
    platform: string,
    mode: 'publish' | 'draft' | 'schedule',
    coverImageUrl?: string | null,
  ): Record<string, unknown> | undefined {
    if (platform === CredentialPlatform.TWITTER) {
      const normalizedCover = coverImageUrl?.trim();
      return {
        [X_POST_FORMAT_SETTING_KEY]: X_POST_FORMAT_ARTICLE,
        ...(normalizedCover
          ? { [X_ARTICLE_COVER_IMAGE_URL_SETTING_KEY]: normalizedCover }
          : {}),
        ...(mode === 'draft'
          ? { [X_ARTICLE_SAVE_AS_DRAFT_SETTING_KEY]: true }
          : {}),
      };
    }

    if (platform === CredentialPlatform.DEV_TO && mode === 'draft') {
      return {
        [DEVTO_SAVE_AS_DRAFT_SETTING_KEY]: true,
      };
    }

    return undefined;
  }

  private parseFutureDate(
    value: string | undefined,
    errorMessage = 'Choose a future send time to schedule the newsletter.',
  ): Date {
    const date = value ? new Date(value) : undefined;
    if (!date || Number.isNaN(date.getTime()) || date <= new Date()) {
      throw new BadRequestException(errorMessage);
    }
    return date;
  }
}
