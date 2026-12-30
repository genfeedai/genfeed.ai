import { randomUUID } from 'node:crypto';
import { assertOrganizationBrand } from '@api/authorization/brand-access/assert-organization-brand.util';
import { BrandsService } from '@api/collections/brands/services/brands.service';
import {
  readBrandWritingRules,
  replaceBrandWritingRule,
} from '@api/collections/brands/utils/replace-brand-writing-rule.util';
import type { HarnessProfileDocument } from '@api/collections/harness-profiles/schemas/harness-profile.schema';
import { HarnessProfilesService } from '@api/collections/harness-profiles/services/harness-profiles.service';
import { selectNewBrandRules } from '@api/collections/harness-profiles/utils/brand-rule-proposals.util';
import {
  profileRuleLines,
  replaceProfileRuleLine,
  savedGuardrails,
} from '@api/collections/harness-profiles/utils/harness-profile-readers.util';
import { findRefusalPattern } from '@api/collections/harness-profiles/utils/refusal-patterns.util';
import {
  buildRuleRewriteMessages,
  RULE_REWRITE_MAX_TOKENS,
  RULE_REWRITE_SCHEMA_NAME,
  ruleRewriteSchema,
} from '@api/collections/harness-profiles/utils/rule-rewrite-prompt.util';
import type {
  HarnessRuleRewriteProposal,
  HarnessRuleRewriteState,
  RuleRewriteDecision,
} from '@api/collections/harness-profiles/utils/rule-rewrite-state.util';
import { NotFoundException } from '@api/exceptions/not-found.exception';
import { resolveOptionalProvider } from '@api/helpers/utils/module-ref/resolve-optional-provider.util';
import { LlmDispatcherService } from '@api/services/integrations/llm/llm-dispatcher.service';
import { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import { scopedWhere } from '@api/tenancy/scoped-where';
import { LLM_DEFAULTS } from '@genfeedai/contracts/constants';
import type { IHarnessRuleRewrite } from '@genfeedai/contracts/interfaces';
import { HarnessProfileRevisionSource } from '@genfeedai/prisma';
import { LoggerService } from '@libs/logger/logger.service';
import { Traced } from '@libs/tracing/traced';
import { getErrorMessage } from '@libs/utils/error/get-error-message.util';
import { ConflictException, Injectable } from '@nestjs/common';
import { ModuleRef } from '@nestjs/core';

const WHITESPACE_RUNS_PATTERN = /\s+/gu;
const CHANGED_RULE_MESSAGE =
  'The rule changed since this suggestion was made, so nothing was replaced.';

/**
 * Suggests one better brand rule after several drafts were refused for the
 * same reason, and applies it only when a person accepts it.
 */
@Traced()
@Injectable()
export class HarnessRuleRewriteService {
  private readonly constructorName = String(this.constructor.name);
  /** Brands with a model call under way; a batch of refusals asks once. */
  private readonly drafting = new Set<string>();

  constructor(
    private readonly prisma: PrismaService,
    private readonly harnessProfiles: HarnessProfilesService,
    private readonly llm: LlmDispatcherService,
    private readonly moduleRef: ModuleRef,
    private readonly logger: LoggerService,
  ) {}

  /** The suggestion waiting for a person, or null. */
  async findOpen(
    organizationId: string,
    brandId: string,
  ): Promise<IHarnessRuleRewrite | null> {
    await assertOrganizationBrand(this.prisma, organizationId, brandId);
    const profile = await this.harnessProfiles.getActiveForBrand(
      organizationId,
      brandId,
    );
    const proposal = profile?.ruleRewrite?.proposal;
    if (!profile || !proposal) {
      return null;
    }
    const writingRules = await this.readWritingRules(organizationId, brandId);
    if (isStale(proposal, profile, writingRules)) {
      return null;
    }
    const { sources: _sources, ...suggestion } = proposal;
    return suggestion;
  }

  /**
   * Writes a suggestion when the brand's refusals form a pattern. Never
   * throws: a failure leaves the refusals unhandled, so the next one retries.
   * `persist` runs the write in the caller's per-brand write queue.
   */
  async proposeForBrand(params: {
    brandId: string;
    organizationId: string;
    persist: (write: () => Promise<void>) => Promise<void>;
  }): Promise<void> {
    const { brandId, organizationId } = params;
    const key = `${organizationId}:${brandId}`;
    if (this.drafting.has(key)) {
      return;
    }
    this.drafting.add(key);
    try {
      await this.draft(params);
    } catch (error: unknown) {
      this.logger.warn(
        `${this.constructorName} brand rule suggestion failed: ${getErrorMessage(error)}`,
        { brandId, organizationId },
      );
    } finally {
      this.drafting.delete(key);
    }
  }

  /** Saves the suggested rule where the old one lives, or as a content rule. */
  async accept(decision: RuleRewriteDecision): Promise<{ rule: string }> {
    const { brandId, organizationId } = decision;
    const { profile, proposal } = await this.requireProposal(decision);
    const { replacesRule, rule } = proposal;
    const change = {
      actorUserId: decision.userId,
      source: HarnessProfileRevisionSource.RULE_PROPOSAL,
    };

    let replacedInVoice = false;
    if (
      replacesRule !== null &&
      !profileReplaceableRules(profile).includes(replacesRule)
    ) {
      const outcome = await replaceBrandWritingRule(this.prisma, {
        brandId,
        from: replacesRule,
        organizationId,
        to: rule,
      });
      if (outcome === 'busy') {
        throw new ConflictException(
          'The brand is being edited. Please try again.',
        );
      }
      replacedInVoice = outcome === 'replaced';
    }

    let isRuleGone = false;
    await this.harnessProfiles.writeRuleRewrite({
      change,
      organizationId,
      profileId: profile.id,
      write: ({ guardrails, rules, state }) => {
        assertSameProposal(state, proposal.id);
        if (replacedInVoice) {
          return { state: decided(state, profile) };
        }
        if (replacesRule === null) {
          const { added } = selectNewBrandRules(
            [
              ...savedGuardrails({ ...profile, guardrails }),
              ...profileRuleLines(rules),
            ],
            [rule],
          );
          return {
            guardrails: [...guardrails, ...added],
            state: decided(state, profile),
          };
        }
        if (
          [...guardrails, ...profileRuleLines(rules)].includes(replacesRule)
        ) {
          return {
            guardrails: guardrails.map((saved) =>
              saved === replacesRule ? rule : saved,
            ),
            rules: replaceProfileRuleLine(rules, replacesRule, rule),
            state: decided(state, profile),
          };
        }
        isRuleGone = true;
        return { state: { ...state, proposal: null } };
      },
    });
    if (isRuleGone) {
      throw new ConflictException(CHANGED_RULE_MESSAGE);
    }

    await this.invalidateBrandCaches(brandId, organizationId);
    this.logger.log(`${this.constructorName} brand rule suggestion accepted`, {
      brandId,
      organizationId,
      profileId: profile.id,
    });
    return { rule };
  }

  /** Keeps the old rule; these refusals are not asked about again. */
  async dismiss(decision: RuleRewriteDecision): Promise<void> {
    const { profile, proposal } = await this.requireProposal(decision);
    await this.harnessProfiles.writeRuleRewrite({
      change: {
        actorUserId: decision.userId,
        source: HarnessProfileRevisionSource.RULE_PROPOSAL,
      },
      organizationId: decision.organizationId,
      profileId: profile.id,
      write: ({ state }) => {
        assertSameProposal(state, proposal.id);
        return { state: decided(state, profile) };
      },
    });
  }

  private async draft(params: {
    brandId: string;
    organizationId: string;
    persist: (write: () => Promise<void>) => Promise<void>;
  }): Promise<void> {
    const { brandId, organizationId } = params;
    const profile = await this.harnessProfiles.getActiveForBrand(
      organizationId,
      brandId,
    );
    if (!profile) {
      return;
    }
    const writingRules = await this.readWritingRules(organizationId, brandId);
    const open = profile.ruleRewrite?.proposal;
    if (open && !isStale(open, profile, writingRules)) {
      return;
    }
    const pattern = findRefusalPattern(
      profile.avoidFeedback,
      profile.ruleRewrite?.handledSources ?? [],
    );
    if (!pattern) {
      return;
    }

    const currentRules = [
      ...savedGuardrails(profile),
      ...profileRuleLines(profile.rules),
      ...writingRules,
    ];
    const replaceableRules = [
      ...profileReplaceableRules(profile),
      ...writingRules,
    ];
    const answer = await this.llm.completeStructured(
      {
        max_tokens: RULE_REWRITE_MAX_TOKENS,
        messages: buildRuleRewriteMessages(pattern, {
          currentRules,
          replaceableRules,
        }),
        model: LLM_DEFAULTS.background,
        schema: ruleRewriteSchema,
        schemaName: RULE_REWRITE_SCHEMA_NAME,
        temperature: 0,
      },
      organizationId,
      { brandId },
    );

    const rule = answer.rule.replace(WHITESPACE_RUNS_PATTERN, ' ').trim();
    const { replacesRule } = answer;
    if (
      (replacesRule !== null && !replaceableRules.includes(replacesRule)) ||
      selectNewBrandRules(currentRules, [rule]).added.length === 0
    ) {
      throw new Error('the model answer names no listed rule or repeats one');
    }

    const sources = pattern.entries.map((entry) => entry.source);
    const proposal: HarnessRuleRewriteProposal = {
      id: randomUUID(),
      refusalCount: sources.length,
      rejectionReason: pattern.rejectionReason,
      replacesRule,
      rule,
      sources,
    };
    await params.persist(() =>
      this.harnessProfiles.writeRuleRewrite({
        change: {
          actorLabel: 'review-feedback',
          source: HarnessProfileRevisionSource.REVIEW_FEEDBACK,
        },
        organizationId,
        profileId: profile.id,
        write: ({ state }) =>
          // Someone else may have opened or decided one while the model wrote.
          (state.proposal && state.proposal.id !== open?.id) ||
          sources.some((source) => state.handledSources.includes(source))
            ? null
            : { state: { ...state, proposal } },
      }),
    );
  }

  private async requireProposal(decision: RuleRewriteDecision): Promise<{
    profile: HarnessProfileDocument;
    proposal: HarnessRuleRewriteProposal;
  }> {
    const { brandId, organizationId, proposalId } = decision;
    await assertOrganizationBrand(this.prisma, organizationId, brandId);
    const profile = await this.harnessProfiles.getActiveForBrand(
      organizationId,
      brandId,
    );
    const proposal = profile?.ruleRewrite?.proposal;
    if (!profile || !proposal || proposal.id !== proposalId) {
      throw new NotFoundException('Brand rule suggestion', proposalId);
    }
    return { profile, proposal };
  }

  private async readWritingRules(
    organizationId: string,
    brandId: string,
  ): Promise<string[]> {
    const brand = await this.prisma.brand.findFirst({
      select: { agentConfig: true },
      where: scopedWhere(organizationId, { id: brandId }),
    });
    return readBrandWritingRules(brand?.agentConfig);
  }

  private async invalidateBrandCaches(
    brandId: string,
    organizationId: string,
  ): Promise<void> {
    await resolveOptionalProvider(
      this.moduleRef,
      BrandsService,
    )?.invalidateBrandContextCaches(brandId, organizationId);
  }
}

/** The profile's own rules a suggestion may replace. */
function profileReplaceableRules(profile: HarnessProfileDocument): string[] {
  return [...profile.guardrails, ...profileRuleLines(profile.rules)];
}

/** The rule a suggestion would replace is gone, so it cannot be decided. */
function isStale(
  proposal: HarnessRuleRewriteProposal,
  profile: HarnessProfileDocument,
  writingRules: readonly string[],
): boolean {
  return (
    proposal.replacesRule !== null &&
    !profileReplaceableRules(profile).includes(proposal.replacesRule) &&
    !writingRules.includes(proposal.replacesRule)
  );
}

function assertSameProposal(
  state: HarnessRuleRewriteState,
  proposalId: string,
): void {
  if (state.proposal?.id !== proposalId) {
    throw new ConflictException('This suggestion was already decided.');
  }
}

/** Closes the open suggestion and remembers the refusals it answered. */
function decided(
  state: HarnessRuleRewriteState,
  profile: HarnessProfileDocument,
): HarnessRuleRewriteState {
  // Refusals that left the capped trail can never count again.
  const recorded = new Set(
    (profile.avoidFeedback ?? []).map((entry) => entry.source),
  );
  return {
    handledSources: [
      ...new Set([...state.handledSources, ...(state.proposal?.sources ?? [])]),
    ].filter((source) => recorded.has(source)),
    proposal: null,
  };
}
