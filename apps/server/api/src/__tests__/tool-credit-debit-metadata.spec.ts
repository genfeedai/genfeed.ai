import { readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { getToolByName } from '@genfeedai/actions';
import { isSpendingCreditPricing } from '@genfeedai/mcp-kit';
import { describe, expect, it } from 'vitest';

/**
 * A handler file that calls the credit debit path must name catalog tools
 * whose metadata says they spend. Infrastructure that debits outside a tool
 * stays on the allowlist.
 */
const API_SRC = join(dirname(fileURLToPath(import.meta.url)), '..');
const DEBIT_CALL = /(?:deductCreditsFromOrganization|settleReservation)\(/;

const ALLOWED_FILES = new Set([
  // Internal workflow quality settlement; its adapter spec verifies billing attribution.
  'agent-cadence-execution.service.ts',
  'agent-llm-round-reservation.util.ts',
  // Settles the turn's existing model-round hold in the transaction that saves the final reply; not an agent tool, and the reservation real-database spec verifies the charge and its replay.
  'agent-persisted-response-metadata.util.ts',
  'agent-turn-round-runner.service.ts',
  // Holds, settles and releases the catalog price of an orchestrator-billed agent tool for the turn runner; the runner is the caller and its spec verifies that concurrent calls cannot spend past the balance.
  'agent-tool-credit-hold.util.ts',
  'turbo-project-credits.service.ts',
  // Holds, settles and releases the credits of one text call for the reply, first-system, brand profile, master prompt and calendar copy paths; not an agent tool, and its spec verifies that concurrent calls cannot spend past the balance.
  'text-credit-hold.util.ts',
  // Server-owned breakout response generation: native admission, not an agent tool; specs verify the hold and settlement.
  'breakout-output-quality.service.ts',
  'breakout-text-output-generation.service.ts',
  'breakout-visual-quality.service.ts',
  // Acceptance fixture standing in for the media endpoints, which settle their own holds.
  'breakout-acceptance.media.fixture.ts',
  'credits.utils.service.ts',
  'evaluation-credits.ts',
  'generation-quote-group.service.ts',
  'knowledge-transcript-ingest.service.ts',
  'live-session-credits.service.ts',
  // Charges a marketplace purchase in credits and returns them if the marketplace cannot record it; a quoted route, not an agent tool, and its real-database spec verifies the charge, the return and the idempotent retry.
  'marketplace-credit-purchase.service.ts',
  'onboarding-preview.service.ts',
  'oss-credits-utils.service.ts',
  // Account and thread generation runs: a quoted publishing route, not an agent tool; its spec verifies the single hold, per-dispatch settlement and release.
  'post-account-generation-billing.service.ts',
  // Reverses a granted affiliate reward after a refund or dispute; not an agent tool, and its spec verifies the idempotent reversal.
  'referral-reward-lifecycle.util.ts',
  // Settles a caller-owned hold at the measured clip length. The caller quoted the work; this file is not an agent tool.
  'reservation-duration-settlement.ts',
  // Storyboard sketch stills: a quoted Studio route, not an agent tool; its spec verifies settle-on-render and release-on-failure.
  'storyboard-stills.service.ts',
  // Storyboard shot draft and final renders (#9618), settled for the quoted Studio route that owns the journal; not an agent tool, and the storyboard-shot-renders spec verifies settle-on-render and release-on-failure.
  'held-video-render.service.ts',
  // Storyboard asset bible images (#9616): a quoted Studio route, not an agent tool; its spec verifies settle-on-render and release-on-failure.
  'storyboard-asset-bible.service.ts',
  'voice-credits.service.ts',
  'workflow-generation-billing.service.ts',
  'workflow-trend-publish-executor-registrar.service.ts',
]);

const TOOLS_BY_FILE: Record<string, readonly string[]> = {
  'agent-generation-settings-tool-handler.service.ts': ['enhance_prompt'],
  'agent-media-text-generation.service.ts': ['generate_content'],
  'agent-repurpose-tool-handler.service.ts': ['repurpose_post'],
  'agent-translate-post-tool-handler.service.ts': ['translate_post'],
  'agent-thread-tool-handler.service.ts': ['draft_thread'],
  'agent-x-actions-tool-handler.service.ts': [
    'fetch_x_posts',
    'fetch_x_account_activity',
  ],
  'turbo-run-credits.service.ts': ['generate_turbo_content'],
  'brand-from-url.service.ts': ['create_brand_from_url'],
  'brand-interview.service.ts': ['start_brand_interview'],
  'brand-remix-run-execution.service.ts': ['start_remix_generation'],
  'brand-remix-scene-billing.service.ts': ['start_remix_generation'],
  'video-generation-credits.service.ts': ['generate'],
  'visual-project-billing.service.ts': [
    'export_visual_code_project',
    'generate_visual_code',
    'retry_visual_code_project',
    'revise_visual_code_project',
  ],
};

function collectSources(dir: string, found: string[] = []): string[] {
  for (const entry of readdirSync(dir)) {
    if (entry === 'node_modules' || entry === 'dist') continue;
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) {
      collectSources(full, found);
      continue;
    }
    if (entry.endsWith('.ts') && !entry.endsWith('.spec.ts')) found.push(full);
  }
  return found;
}

describe('tool credit debit metadata', () => {
  it('requires spending metadata for every handler that can debit', () => {
    const unexpected: string[] = [];
    const underpriced: string[] = [];
    for (const file of collectSources(API_SRC)) {
      if (!DEBIT_CALL.test(readFileSync(file, 'utf8'))) continue;
      const base = file.split('/').pop() ?? file;
      if (ALLOWED_FILES.has(base)) continue;
      const tools = TOOLS_BY_FILE[base];
      if (!tools) {
        unexpected.push(relative(API_SRC, file));
        continue;
      }
      for (const name of tools) {
        const tool = getToolByName(name);
        if (
          !tool?.creditPricing ||
          !isSpendingCreditPricing(tool.creditPricing, tool.creditCost)
        ) {
          underpriced.push(name);
        }
      }
    }
    expect(unexpected).toEqual([]);
    expect(underpriced).toEqual([]);
  });
});
