import { BRAND_CONTEXT_CHARACTER_BUDGET } from '@api/services/agent-context-assembly/brand-context-budget.util';
import {
  formatHarnessBrief,
  formatHarnessBriefWithinBudget,
} from '@api/services/harness/harness-brief.util';
import type { HarnessGenerationService } from '@api/services/harness/harness-generation.service';
import type { ContentHarnessBrief } from '@genfeedai/harness';

export const BRAND_RULE = 'Never promise a delivery date.';
export const SAVED_NOTE = 'A saved research note.';

/**
 * A brand whose rules and saved notes together are over the limit of a brief,
 * formatted by the real formatters. With `hasTooManyRules` the rules alone are.
 */
export function crowdedBriefHarness({
  hasTooManyRules = false,
} = {}): HarnessGenerationService {
  const rulesLength = hasTooManyRules
    ? BRAND_CONTEXT_CHARACTER_BUDGET
    : BRAND_CONTEXT_CHARACTER_BUDGET - 200;
  const brief: ContentHarnessBrief = {
    appliedPacks: [],
    evaluationCriteria: [],
    guardrails: [BRAND_RULE, 'x'.repeat(rulesLength - BRAND_RULE.length)],
    metadata: { contentType: 'post', objective: 'engagement' },
    packs: [],
    providerHints: [],
    sources: Array.from({ length: 5 }, (_, index) => ({
      content: `${SAVED_NOTE} ${'y'.repeat(100)}`,
      id: `note-${index}`,
      kind: 'knowledge',
      metadata: { citation: { purpose: 'RESEARCH' } },
    })) as ContentHarnessBrief['sources'],
    styleDirectives: [],
    systemDirectives: [],
  };
  return {
    formatBrief: formatHarnessBrief,
    formatBriefWithinBudget: formatHarnessBriefWithinBudget,
    resolveTextBrief: async () => brief,
  } as unknown as HarnessGenerationService;
}
