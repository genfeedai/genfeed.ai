import {
  type StructuredPromptSource,
  structuredPromptFromSource,
} from '@api/services/prompt-builder/utils/structured-prompt.util';
import type {
  CanonicalStructuredPrompt,
  StructuredPromptSlotProvenance,
} from '@genfeedai/contracts/api-types/contracts/structured-asset-prompt.contract';
import {
  normalizeCanonicalStructuredPrompt,
  type PromptRenderTarget,
  toLegacyStructuredPromptSlots,
} from '@genfeedai/harness';
import { type Prisma, toPrismaJson } from '@genfeedai/prisma';

/** The slot columns of a prompt row, as saved from a generation request. */
export interface PromptSlotColumns {
  action?: string;
  assetType?: string;
  blacklists?: string[];
  camera?: string;
  cameraMovement?: string;
  intent?: string;
  lens?: string;
  lighting?: string;
  mood?: string;
  scene?: string;
  sounds?: string[];
  speech?: string;
  structuredSlots?: Prisma.InputJsonValue;
  style?: string;
  subject?: string;
}

function pickFilled(facts: Record<string, string | undefined>) {
  return Object.fromEntries(
    Object.entries(facts).filter(([, value]) => Boolean(value)),
  );
}

/** A prompt row's record of the text that was sent for its slots. */
export type PromptRenderRecord = {
  renderTarget: PromptRenderTarget;
  renderedPrompt: string;
};

/**
 * The request's structured slots as prompt columns. Empty slots are left out,
 * so a column only exists when the person (or the agent) filled the slot.
 */
export function promptSlotColumns(
  source: StructuredPromptSource,
): PromptSlotColumns {
  const { avoid, constraints, continuity, layout, scale, ...slots } =
    structuredPromptFromSource(source);
  // The scene facts have no column of their own: they are kept in
  // `structuredSlots`.
  const sceneFacts = { constraints, continuity, layout, scale };
  const hasSceneFacts = Object.values(sceneFacts).some(Boolean);
  return {
    ...slots,
    ...(avoid ? { blacklists: avoid } : {}),
    ...(hasSceneFacts
      ? {
          structuredSlots: toPrismaJson({ sceneFacts: pickFilled(sceneFacts) }),
        }
      : {}),
  };
}

/**
 * Project a canonical structured prompt + provenance onto both the 12 legacy
 * visual columns (keeping `#8168` learning comparisons populated in sync) and
 * the canonical `assetType` / `intent` / `structuredSlots` columns.
 */
export function canonicalPromptSlotColumns(
  canonical: CanonicalStructuredPrompt | undefined,
  provenance?: StructuredPromptSlotProvenance,
): PromptSlotColumns {
  if (!canonical) {
    return {};
  }
  const normalized = normalizeCanonicalStructuredPrompt(canonical);
  const { avoid, ...legacySlots } = toLegacyStructuredPromptSlots(normalized);
  const hasProvenance = Boolean(
    provenance && Object.keys(provenance).length > 0,
  );
  return {
    ...legacySlots,
    assetType: normalized.assetType,
    ...(avoid ? { blacklists: avoid } : {}),
    ...(normalized.intent ? { intent: normalized.intent } : {}),
    structuredSlots: toPrismaJson({
      prompt: normalized,
      ...(hasProvenance ? { provenance } : {}),
    }),
  };
}

/** Media models are sent prose; the sent text is stored next to the slots it came from. */
export function promptRenderRecord(sentPrompt: string): PromptRenderRecord {
  return { renderTarget: 'prose', renderedPrompt: sentPrompt };
}
