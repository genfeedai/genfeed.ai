import { ContentGeneratorService } from '@api/collections/content-intelligence/services/content-generator.service';
import { CredentialsService } from '@api/collections/credentials/services/credentials.service';
import { filterSourcePostVariations } from '@api/collections/posts/services/source-post-variation-output.util';
import {
  ContentIntelligencePlatform,
  type Platform,
  parsePlatform,
} from '@genfeedai/contracts';
import { LoggerService } from '@libs/logger/logger.service';
import { Traced } from '@libs/tracing/traced';
import {
  BadGatewayException,
  BadRequestException,
  Injectable,
} from '@nestjs/common';

/** One post to create: which account publishes it, carrying which body. */
export interface PostAccountTarget {
  caption: string;
  credentialId: string;
  /** Set when the caption was written from the default packs, not the brand's rules. */
  notice?: string;
  platform: Platform;
}

export interface ResolvePostAccountTargetsInput {
  brandId: string;
  caption: string;
  organizationId: string;
  platforms: readonly string[];
}

/**
 * Platforms the content engine can write distinct variations for. Domain
 * platform ids and `ContentIntelligencePlatform` values share a spelling, so
 * the map is keyed by the domain id directly.
 */
const VARIATION_CAPABLE_PLATFORMS = new Map<
  string,
  ContentIntelligencePlatform
>(
  Object.values(ContentIntelligencePlatform).map((platform) => [
    String(platform),
    platform,
  ]),
);

/**
 * Expands an automated publish request across every connected account a brand
 * holds on each requested platform.
 *
 * A brand may hold several accounts on one platform, so "publish to TikTok" is
 * a fan-out, not a lookup. Sibling accounts posting an identical body are
 * suppressed as duplicates by the platforms themselves, so a fan-out wider than
 * one account per platform asks the content engine for distinct variations and
 * hands each account its own.
 */
@Traced()
@Injectable()
export class PostAccountFanoutService {
  constructor(
    private readonly credentialsService: CredentialsService,
    private readonly contentGeneratorService: ContentGeneratorService,
    private readonly loggerService: LoggerService,
  ) {}

  async resolveTargets(
    input: ResolvePostAccountTargetsInput,
  ): Promise<PostAccountTarget[]> {
    const targets: PostAccountTarget[] = [];

    const platforms = [
      ...new Set(
        input.platforms
          .map(parsePlatform)
          .filter((platform): platform is Platform => Boolean(platform)),
      ),
    ];

    for (const platform of platforms) {
      const accounts = await this.credentialsService.findConnectedAccounts(
        input.organizationId,
        input.brandId,
        platform,
      );

      if (accounts.length === 0) {
        continue;
      }

      const { captions, notice } = await this.resolveCaptions(
        input,
        platform,
        accounts.length,
        platforms.length > 1,
      );

      accounts.forEach((account, index) => {
        targets.push({
          caption: captions[index],
          ...(notice ? { notice } : {}),
          credentialId: account.id.toString(),
          platform,
        });
      });
    }

    return targets;
  }

  /**
   * The brand's default account on one platform (the oldest connected one),
   * for content that is not fanned out, such as a thread: its replies belong
   * to one account, and a variation of the root alone would break the chain.
   */
  async resolveDefaultTarget(
    input: Omit<ResolvePostAccountTargetsInput, 'platforms'> & {
      platform: string;
    },
  ): Promise<PostAccountTarget | null> {
    const platform = parsePlatform(input.platform);
    if (!platform) return null;
    const [account] = await this.credentialsService.findConnectedAccounts(
      input.organizationId,
      input.brandId,
      platform,
    );
    return account
      ? {
          caption: input.caption,
          credentialId: account.id.toString(),
          platform,
        }
      : null;
  }

  private async resolveCaptions(
    input: ResolvePostAccountTargetsInput,
    platform: Platform,
    accountCount: number,
    adaptPlatform: boolean,
  ): Promise<{ captions: string[]; notice?: string }> {
    const generatorPlatform = VARIATION_CAPABLE_PLATFORMS.get(platform);
    // The content engine cannot adapt a text for every platform. One account on
    // such a platform takes the source, so it does not stop the others.
    const needsAdaptation = adaptPlatform && Boolean(generatorPlatform);
    const original = filterSourcePostVariations([input.caption], '', platform)
      .accepted[0];
    if (!needsAdaptation && !original) {
      throw new BadRequestException(
        `Source caption is empty or exceeds the ${platform} platform limit.`,
      );
    }
    const captions = !needsAdaptation && original ? [original] : [];
    if (captions.length === accountCount) return { captions };

    if (!generatorPlatform) {
      throw new BadRequestException(
        `Distinct account variations are unavailable for ${platform}.`,
      );
    }

    let notice: string | undefined;
    try {
      while (captions.length < accountCount) {
        const needed = Math.min(accountCount - captions.length, 10);
        const generated = await this.contentGeneratorService.generateContent(
          input.organizationId,
          {
            additionalContext: [
              `Adapt the source for ${platform}. Each account needs a distinct hook, phrasing, and structure.`,
              'Preserve supported facts and the intended message. Do not invent claims or copy the source verbatim.',
              ...captions.map(
                (caption) => `Already assigned; do not repeat: ${caption}`,
              ),
            ],
            brandId: input.brandId,
            platform: generatorPlatform,
            topic: input.caption,
            variationsCount: needed,
          },
        );
        notice ??= generated.find((item) => item.notice)?.notice;
        const existingVariations = captions.filter(
          (caption) => caption !== original,
        );
        const filtered = filterSourcePostVariations(
          [...existingVariations, ...generated.map((item) => item.content)],
          input.caption,
          platform,
        );
        const fresh = filtered.accepted.slice(
          existingVariations.length,
          existingVariations.length + needed,
        );
        if (fresh.length !== needed) {
          throw new BadGatewayException(
            `The content engine returned insufficient distinct, platform-valid variations for ${platform}. No account targets were queued.`,
          );
        }
        captions.push(...fresh);
      }
      return { captions, ...(notice ? { notice } : {}) };
    } catch (error: unknown) {
      this.loggerService.error(
        `${PostAccountFanoutService.name} variation generation failed`,
        error,
      );
      throw error;
    }
  }
}
