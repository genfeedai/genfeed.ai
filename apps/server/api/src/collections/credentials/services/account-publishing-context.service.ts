import { assertPlatformAvailable } from '@api/action-origin/youtube-app-only.policy';
import type { CredentialDocument } from '@api/collections/credentials/schemas/credential.schema';
import { AccountHealthService } from '@api/collections/credentials/services/account-health.service';
import { CredentialPublishingReadinessService } from '@api/collections/credentials/services/credential-publishing-readiness.service';
import { CredentialsService } from '@api/collections/credentials/services/credentials.service';
import {
  POST_STATUS_SELECT,
  projectPostState,
} from '@api/collections/posts/services/post-document-projection.util';
import { NotFoundException } from '@api/exceptions/not-found.exception';
import { scopedWhere } from '@api/index';
import { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import {
  CredentialPlatform,
  fromPrismaCredentialPlatform,
} from '@genfeedai/contracts';
import {
  getCaptionCeiling,
  X_CAPTION_LIMITS,
} from '@genfeedai/contracts/api-types/contracts/channel-caption.contract';
import { resolveXLongPostSupport } from '@genfeedai/contracts/api-types/contracts/twitter-authorized-signals.contract';
import { isNewsletterDeliveryPlatform } from '@genfeedai/contracts/constants';
import type {
  AccountPublishingConstraints,
  AccountPublishingContext,
  AccountPublishingRecentPost,
  AccountPublishingSourceLineage,
  ContentSurface,
  Publishability,
} from '@genfeedai/contracts/interfaces';
import {
  readRecordOrUndefined,
  readString,
} from '@genfeedai/utils/data/extract.util';
import { LoggerService } from '@libs/logger/logger.service';
import { Traced } from '@libs/tracing/traced';
import { BadRequestException, Injectable } from '@nestjs/common';

const LEADING_AT_SIGN_PATTERN = /^@/;

export interface ResolveAccountPublishingContextParams {
  brandId: string;
  credentialId: string;
  organizationId: string;
  sourceLineage?: AccountPublishingSourceLineage;
  surface: ContentSurface;
}

const DEFAULT_CHARACTER_LIMIT = 5000;
const PLATFORM_CHARACTER_LIMITS: Partial<Record<CredentialPlatform, number>> = {
  [CredentialPlatform.INSTAGRAM]: 2200,
  [CredentialPlatform.LINKEDIN]: 3000,
  [CredentialPlatform.MASTODON]: 500,
  [CredentialPlatform.THREADS]: 500,
  [CredentialPlatform.TIKTOK]: 2200,
  [CredentialPlatform.YOUTUBE]: 5000,
};

function normalizeCredentialPlatform(value: unknown): CredentialPlatform {
  const platform = fromPrismaCredentialPlatform(
    typeof value === 'string' ? value : String(value ?? ''),
  );
  if (!platform) {
    throw new BadRequestException(
      `Unknown credential platform: ${String(value ?? 'missing')}`,
    );
  }
  return platform;
}

@Traced()
@Injectable()
export class AccountPublishingContextService {
  constructor(
    private readonly accountHealthService: AccountHealthService,
    private readonly credentialPublishingReadinessService: CredentialPublishingReadinessService,
    private readonly credentialsService: CredentialsService,
    private readonly prisma: PrismaService,
    private readonly logger: LoggerService,
  ) {}

  async resolveDraft(params: {
    brandId: string;
    organizationId: string;
    platform: CredentialPlatform;
    surface?: 'post' | 'thread';
  }): Promise<Pick<AccountPublishingContext, 'brand' | 'constraints'>> {
    const brand = await this.prisma.brand.findFirst({
      where: {
        id: params.brandId,
        organizationId: params.organizationId,
        isDeleted: false,
      },
      select: { id: true, label: true, description: true, text: true },
    });
    if (!brand) {
      throw new NotFoundException({
        message: 'The selected brand does not exist',
      });
    }
    return {
      brand: {
        id: brand.id,
        label: readString(brand.label),
        description: readString(brand.description),
        voice: readString(brand.text),
      },
      constraints: this.getConstraints(
        params.platform,
        params.surface ?? 'post',
      ),
    };
  }

  async resolve(
    params: ResolveAccountPublishingContextParams,
  ): Promise<AccountPublishingContext> {
    const credential = await this.credentialsService.findOne({
      id: params.credentialId,
      brandId: params.brandId,
      isConnected: true,
      organizationId: params.organizationId,
    });

    if (!credential) {
      throw new NotFoundException({
        message: 'The specified account does not exist or is not connected',
      });
    }

    assertPlatformAvailable(credential.platform);
    const platform = normalizeCredentialPlatform(credential.platform);
    const [brand, recentPosts] = await Promise.all([
      this.prisma.brand.findFirst({
        select: {
          agentConfig: true,
          description: true,
          id: true,
          label: true,
          slug: true,
          text: true,
        },
        where: scopedWhere(params.organizationId, { id: params.brandId }),
      }),
      this.prisma.post.findMany({
        orderBy: { createdAt: 'desc' },
        select: {
          createdAt: true,
          description: true,
          id: true,
          label: true,
          platform: true,
          ...POST_STATUS_SELECT,
        },
        take: 5,
        where: scopedWhere(params.organizationId, {
          brandId: params.brandId,
          credentialId: params.credentialId,
        }),
      }),
    ]);

    const context: AccountPublishingContext = {
      account: {
        handle: this.getCredentialHandle(credential),
        id: String(credential.id),
        label: this.getCredentialLabel(credential, platform),
        platform,
      },
      accountHealth: await this.accountHealthService.assessCredentialHealth({
        brandId: params.brandId,
        credentialId: params.credentialId,
        organizationId: params.organizationId,
      }),
      brand: {
        agentConfig: readRecordOrUndefined(brand?.agentConfig),
        description: readString(brand?.description),
        id: String(brand?.id ?? params.brandId),
        label: readString(brand?.label),
        slug: readString(brand?.slug),
        voice: readString(brand?.text),
      },
      constraints: this.getConstraints(
        platform,
        params.surface,
        platform === CredentialPlatform.TWITTER
          ? resolveXLongPostSupport(credential.warmupSignals)
          : undefined,
      ),
      promptHints: [],
      publishability: this.getPublishability(platform, params.surface),
      readiness: await this.credentialPublishingReadinessService.resolve({
        credential,
        organizationId: params.organizationId,
        platform,
      }),
      recentPosts: recentPosts.map(
        (post): AccountPublishingRecentPost => ({
          createdAt: post.createdAt?.toISOString(),
          description: post.description ?? '',
          id: post.id,
          label: post.label ?? undefined,
          platform: normalizeCredentialPlatform(post.platform),
          status: projectPostState(post).status,
        }),
      ),
      sourceLineage: params.sourceLineage,
      surface: params.surface,
    };

    context.promptHints = this.buildPromptHints(context);

    this.logger.debug('Resolved account publishing context', {
      credentialId: params.credentialId,
      platform,
      surface: params.surface,
    });

    return context;
  }

  private getCredentialHandle(
    credential: CredentialDocument,
  ): string | undefined {
    return readString(credential.externalHandle);
  }

  private getCredentialLabel(
    credential: CredentialDocument,
    platform: CredentialPlatform,
  ): string {
    const explicitLabel =
      readString(credential.label) ?? readString(credential.externalName);
    const handle = this.getCredentialHandle(credential);

    if (explicitLabel) {
      return explicitLabel;
    }

    return handle
      ? `${platform} @${handle.replace(LEADING_AT_SIGN_PATTERN, '')}`
      : platform;
  }

  private getConstraints(
    platform: CredentialPlatform,
    surface: ContentSurface,
    hasLongPosts?: boolean,
  ): AccountPublishingConstraints {
    if (platform === CredentialPlatform.TWITTER) {
      if (surface === 'x-article') {
        return {
          maxCharacters: 100_000,
          notes: [
            'X Articles publish and schedule directly to X via X API v2 (requires X Premium on the connected account).',
            'Rich article copy/export remains available as a fallback.',
          ],
          supportsDirectPublishing: true,
          supportsRichArticleCopy: true,
          supportsThreads: true,
          usesWeightedCharacters: false,
        };
      }

      return {
        ...this.getXLengthConstraints(surface, hasLongPosts),
        supportsDirectPublishing: true,
        supportsRichArticleCopy: false,
        supportsThreads: true,
        usesWeightedCharacters: true,
      };
    }

    return {
      maxCharacters:
        PLATFORM_CHARACTER_LIMITS[platform] ?? DEFAULT_CHARACTER_LIMIT,
      notes: ['Use the selected account and brand voice for platform fit.'],
      supportsDirectPublishing: true,
      supportsRichArticleCopy: false,
      supportsThreads: platform === CredentialPlatform.THREADS,
      usesWeightedCharacters: false,
    };
  }

  /**
   * A stand-alone X post has no length target. A thread post keeps the standard
   * length, as does every post of an account X says has no long posts.
   */
  private getXLengthConstraints(
    surface: ContentSurface,
    hasLongPosts: boolean | undefined,
  ): Pick<
    AccountPublishingConstraints,
    'isLengthOpen' | 'maxWeightedCharacters' | 'notes'
  > {
    if (surface !== 'thread' && hasLongPosts !== false) {
      return {
        isLengthOpen: true,
        maxWeightedCharacters: getCaptionCeiling(X_CAPTION_LIMITS),
        notes: [
          'No length target: the idea, the brief and the brand voice decide, and a long post is fine.',
        ],
      };
    }
    return {
      maxWeightedCharacters: X_CAPTION_LIMITS.maxLength,
      notes: [
        surface === 'thread'
          ? `Each post of an X thread uses the ${X_CAPTION_LIMITS.maxLength} weighted-character limit.`
          : `This X account has no long posts: the limit is ${X_CAPTION_LIMITS.maxLength} weighted characters.`,
      ],
    };
  }

  private getPublishability(
    platform: CredentialPlatform,
    surface: ContentSurface,
  ): Publishability {
    // A newsletter issue delivers to a connected Beehiiv publication (#6753);
    // on every other account it stays copy-out.
    if (surface === 'newsletter') {
      return isNewsletterDeliveryPlatform(platform)
        ? 'publishable'
        : 'copy_only';
    }

    if (surface === 'image' || surface === 'video') {
      return 'copy_only';
    }

    return 'publishable';
  }

  private buildPromptHints(context: AccountPublishingContext): string[] {
    const hints = [
      `Account: ${context.account.label}`,
      `Platform: ${context.account.platform}`,
      `Surface: ${context.surface}`,
      `Publishability: ${context.publishability}`,
    ];

    if (context.account.handle) {
      hints.push(
        `Handle: @${context.account.handle.replace(LEADING_AT_SIGN_PATTERN, '')}`,
      );
    }

    if (context.brand.label) {
      hints.push(`Brand: ${context.brand.label}`);
    }

    if (context.brand.description) {
      hints.push(`Brand description: ${context.brand.description}`);
    }

    if (context.brand.voice) {
      hints.push(`Brand voice: ${context.brand.voice}`);
    }

    if (context.accountHealth) {
      hints.push(
        `Account warmup: ${context.accountHealth.state} (${context.accountHealth.riskLevel} risk, score ${context.accountHealth.score})`,
      );
    }

    hints.push(`Provider readiness: ${context.readiness.state}`);

    if (context.readiness.requiredAction) {
      hints.push(`Provider action: ${context.readiness.requiredAction}`);
    }

    // An open length names no number, so the ceiling never reads as a target.
    if (
      context.constraints.maxWeightedCharacters &&
      !context.constraints.isLengthOpen
    ) {
      hints.push(
        `Limit: ${context.constraints.maxWeightedCharacters} weighted characters`,
      );
    } else if (context.constraints.maxCharacters) {
      hints.push(`Limit: ${context.constraints.maxCharacters} characters`);
    }

    for (const recentPost of context.recentPosts.slice(0, 3)) {
      hints.push(`Recent account post: ${recentPost.description}`);
    }

    return hints;
  }
}
