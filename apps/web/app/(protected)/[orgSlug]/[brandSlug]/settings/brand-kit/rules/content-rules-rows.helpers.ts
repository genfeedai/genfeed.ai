import type {
  ICreateHarnessProfilePayload,
  IHarnessPlatformRule,
} from '@genfeedai/contracts/interfaces';
import type {
  ContentRulesDraft,
  HarnessRuleRow,
} from '@/features/settings/props/content-rules.props';

export function createRuleRow(
  text = '',
  platforms: readonly string[] = [],
): HarnessRuleRow {
  return { id: crypto.randomUUID(), platforms: [...platforms], text };
}

function toRows(
  everywhere: readonly string[] | undefined,
  limited: readonly IHarnessPlatformRule[] | undefined,
): HarnessRuleRow[] {
  return [
    ...(everywhere ?? []).map((text) => createRuleRow(text)),
    ...(limited ?? []).map((rule) => createRuleRow(rule.text, rule.platforms)),
  ];
}

export function toContentRulesDraft(
  payload: ICreateHarnessProfilePayload,
): ContentRulesDraft {
  const { platformRules } = payload;
  return {
    ...payload,
    ruleRows: {
      bannedPhrases: toRows(
        payload.voice?.bannedPhrases,
        platformRules?.bannedPhrases,
      ),
      guardrails: toRows(payload.guardrails, platformRules?.guardrails),
      lineRules: toRows(payload.structure?.lineRules, platformRules?.lineRules),
    },
  };
}

/** Splits the rows of one field; a rule that is also listed everywhere is kept there only. */
function fromRows(rows: readonly HarnessRuleRow[]): {
  everywhere: string[];
  limited: IHarnessPlatformRule[];
} {
  const filled = rows
    .map(({ platforms, text }) => ({ platforms, text: text.trim() }))
    .filter((row) => row.text.length > 0);
  const everywhere = filled
    .filter((row) => row.platforms.length === 0)
    .map((row) => row.text);
  const everywhereKeys = new Set(everywhere.map((text) => text.toLowerCase()));
  return {
    everywhere,
    limited: filled.filter(
      (row) =>
        row.platforms.length > 0 && !everywhereKeys.has(row.text.toLowerCase()),
    ),
  };
}

export function toHarnessProfilePayload({
  ruleRows,
  ...draft
}: ContentRulesDraft): ICreateHarnessProfilePayload {
  const bannedPhrases = fromRows(ruleRows.bannedPhrases);
  const guardrails = fromRows(ruleRows.guardrails);
  const lineRules = fromRows(ruleRows.lineRules);
  return {
    ...draft,
    guardrails: guardrails.everywhere,
    platformRules: {
      bannedPhrases: bannedPhrases.limited,
      guardrails: guardrails.limited,
      lineRules: lineRules.limited,
    },
    structure: { ...draft.structure, lineRules: lineRules.everywhere },
    voice: { ...draft.voice, bannedPhrases: bannedPhrases.everywhere },
  };
}
