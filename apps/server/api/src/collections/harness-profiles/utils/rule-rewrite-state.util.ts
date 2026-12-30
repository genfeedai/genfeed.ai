import { readRecordOrEmpty as readRecord } from '@api/shared/utils/object/read-record-or-empty.util';
import { ReviewRejectionReason } from '@genfeedai/contracts';
import type { IHarnessRuleRewrite } from '@genfeedai/contracts/interfaces';
import { readString } from '@genfeedai/utils/data/extract.util';

/** Key of the profile's `content` that only the server writes. */
export const RULE_REWRITE_CONTENT_KEY = 'ruleRewrite';

export interface HarnessRuleRewriteProposal extends IHarnessRuleRewrite {
  /** The refusals this suggestion answers. */
  sources: string[];
}

export interface HarnessRuleRewriteState {
  /** The one suggestion waiting for a person. */
  proposal: HarnessRuleRewriteProposal | null;
  /** Refusals a person has already decided a suggestion for. */
  handledSources: string[];
}

/** A person's answer to one suggestion. */
export interface RuleRewriteDecision {
  brandId: string;
  organizationId: string;
  proposalId: string;
  userId?: string;
}

function readStrings(value: unknown): string[] {
  return Array.isArray(value)
    ? value.filter((item): item is string => typeof item === 'string')
    : [];
}

function readProposal(value: unknown): HarnessRuleRewriteProposal | null {
  const record = readRecord(value);
  const id = readString(record.id);
  const rule = readString(record.rule);
  const rejectionReason = Object.values(ReviewRejectionReason).find(
    (reason) => reason === record.rejectionReason,
  );
  if (!id || !rule || !rejectionReason) {
    return null;
  }
  const sources = readStrings(record.sources);
  return {
    id,
    refusalCount: sources.length,
    rejectionReason,
    replacesRule: readString(record.replacesRule) ?? null,
    rule,
    sources,
  };
}

export function readRuleRewriteState(value: unknown): HarnessRuleRewriteState {
  const record = readRecord(value);
  return {
    handledSources: readStrings(record.handledSources),
    proposal: readProposal(record.proposal),
  };
}
