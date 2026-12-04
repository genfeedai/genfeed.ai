import {
  type BrandCopyCheck,
  checkBrandCopy,
} from '@api/services/brand-copy-check/brand-copy-check.util';
import { BrandPublishPolicyService } from '@api/services/brand-publish-policy/brand-publish-policy.service';
import { HarnessGenerationService } from '@api/services/harness/harness-generation.service';
import { Traced } from '@libs/tracing/traced';
import { Injectable } from '@nestjs/common';

export interface BrandCopyCheckRequest {
  apiKeyId?: string;
  brandId: string;
  contentType: 'article' | 'post';
  isApiKey?: boolean;
  organizationId: string;
  platform?: string;
  scopes?: string[];
  text: string;
  userId: string;
}

/** Which rule set and brand content a check ran against. Ids and versions only. */
interface BrandCopyCheckReceipt {
  appliedPacks: string[];
  brandOs: string;
  brandOsRevisionId?: string;
  harnessProfileId?: string;
  harnessProfileRevision?: number;
}

export interface BrandCopyCheckResult extends BrandCopyCheck {
  receipt: BrandCopyCheckReceipt;
}

/**
 * Checks copy that an agent wrote itself against the brand's rules, with no
 * model call and no credits. The brand's wording comes from the same brief the
 * writing rules and `generate_text` use, so a rule the brand changes there is
 * the rule checked here.
 */
@Traced()
@Injectable()
export class BrandCopyCheckService {
  constructor(
    private readonly harnessGenerationService: HarnessGenerationService,
    private readonly brandPublishPolicyService: BrandPublishPolicyService,
  ) {}

  async check(request: BrandCopyCheckRequest): Promise<BrandCopyCheckResult> {
    const brief = await this.harnessGenerationService.resolveBrief({
      apiKeyId: request.apiKeyId,
      brandId: request.brandId,
      contentType: request.contentType,
      isApiKey: request.isApiKey,
      organizationId: request.organizationId,
      platform: request.platform,
      scopes: request.scopes,
      userId: request.userId,
    });
    const check = checkBrandCopy({
      contentType: request.contentType,
      guardrails: brief?.guardrails ?? [],
      platform: request.platform,
      text: request.text,
    });
    const receipts = brief?.receipts;
    return {
      ...check,
      receipt: {
        appliedPacks: brief?.appliedPacks ?? [],
        brandOs: receipts?.brandOs ?? 'none',
        ...(receipts?.brandOs === 'approved'
          ? { brandOsRevisionId: receipts.brandOsRevisionId }
          : {}),
        ...(receipts?.harnessProfileId
          ? {
              harnessProfileId: receipts.harnessProfileId,
              harnessProfileRevision: receipts.harnessProfileRevision,
            }
          : {}),
      },
    };
  }

  /** Shows the broken rules on the draft's review item, or clears them once the copy passes. */
  recordOnPost(
    organizationId: string,
    postId: string,
    check: BrandCopyCheck,
  ): Promise<void> {
    return this.brandPublishPolicyService.recordViolations(
      organizationId,
      postId,
      check.violations.map(({ detail, rule }) => ({ detail, rule })),
    );
  }
}
