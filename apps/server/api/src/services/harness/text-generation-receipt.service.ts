import { ContentHarnessService } from '@api/services/harness/harness.service';
import { HarnessGenerationService } from '@api/services/harness/harness-generation.service';
import type { ContentKind } from '@genfeedai/harness';
import { Traced } from '@libs/tracing/traced';
import { Injectable } from '@nestjs/common';

/**
 * What a text result says about how it was written. Ids and versions only,
 * never the text of a pack or of the brand's rules.
 */
export type TextGenerationReceipt =
  | {
      appliedPacks: Array<{ id: string; version: string | null }>;
      brandOs: 'approved' | 'none';
      brandOsRevisionId?: string;
      harnessProfileId?: string;
      harnessProfileRevision?: number;
      model: string | null;
      status: 'applied';
    }
  | {
      model: string | null;
      reasonCode: 'default_packs' | 'no_brand_rules' | 'rules_unavailable';
      status: 'none';
    };

export interface TextGenerationReceiptRequest {
  apiKeyId?: string;
  brandId: string;
  contentType: ContentKind;
  isApiKey?: boolean;
  /** The model key that wrote the text, or null when the writer does not report it. */
  model: string | null;
  organizationId: string;
  platform?: string;
  scopes?: string[];
  userId: string;
}

/**
 * The short receipt a connected agent, and the person behind it, reads to tell
 * a branded draft from a generic one: which packs contributed, which profile
 * and Brand OS revision, and which model wrote the text. It is rebuilt from the
 * same brief the writing rules come from; it never fails the generation. A
 * text written from the default packs says so (`default_packs`).
 */
@Traced()
@Injectable()
export class TextGenerationReceiptService {
  constructor(
    private readonly harnessGenerationService: HarnessGenerationService,
    private readonly contentHarnessService: ContentHarnessService,
  ) {}

  async build(
    request: TextGenerationReceiptRequest,
  ): Promise<TextGenerationReceipt> {
    const { model } = request;
    try {
      const brief = await this.harnessGenerationService.resolveTextBrief({
        apiKeyId: request.apiKeyId,
        brandId: request.brandId,
        contentType: request.contentType,
        isApiKey: request.isApiKey,
        organizationId: request.organizationId,
        platform: request.platform,
        scopes: request.scopes,
        userId: request.userId,
      });
      if (!brief)
        return { model, reasonCode: 'rules_unavailable', status: 'none' };

      const receipts = brief.receipts;
      // The brand's own rules could not be read, so the default packs wrote it.
      if (receipts?.fallback === 'default_packs')
        return { model, reasonCode: 'default_packs', status: 'none' };
      const hasApprovedBrandOs = receipts?.brandOs === 'approved';
      if (
        brief.appliedPacks.length === 0 &&
        !receipts?.harnessProfileId &&
        !hasApprovedBrandOs
      ) {
        return { model, reasonCode: 'no_brand_rules', status: 'none' };
      }

      const versions = new Map(
        (await this.contentHarnessService.listLoadedPackVersions()).map(
          ({ id, version }) => [id, version],
        ),
      );
      return {
        appliedPacks: brief.appliedPacks.map((id) => ({
          id,
          version: versions.get(id) ?? null,
        })),
        brandOs: hasApprovedBrandOs ? 'approved' : 'none',
        ...(receipts?.brandOs === 'approved'
          ? { brandOsRevisionId: receipts.brandOsRevisionId }
          : {}),
        ...(receipts?.harnessProfileId
          ? {
              harnessProfileId: receipts.harnessProfileId,
              harnessProfileRevision: receipts.harnessProfileRevision,
            }
          : {}),
        model,
        status: 'applied',
      };
    } catch {
      return { model, reasonCode: 'rules_unavailable', status: 'none' };
    }
  }
}
