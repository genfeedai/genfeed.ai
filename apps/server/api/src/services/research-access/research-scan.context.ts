import { AsyncLocalStorage } from 'node:async_hooks';
import type { ResearchScanLibrary } from '@genfeedai/contracts/interfaces';

/**
 * The scan an in-flight collection belongs to. A scan is reserved before any
 * run starts; while it runs, `ResearchAccessService.decide` lets that
 * organization's collection through even without a plan, because the scan
 * limit, not the plan, is what admits it.
 */
export interface ResearchScanGrant {
  /** True once a request reached the scraper. Only then does the scan count. */
  hasStartedRun: boolean;
  library: ResearchScanLibrary;
  organizationId: string;
  /** The reserved row, or null for a scan nothing counts (an unlimited tier). */
  scanId: string | null;
}

export type ResearchRunToken = symbol;

type GrantRunState = {
  permanent: boolean;
  tokens: Set<ResearchRunToken>;
};

const grants = new AsyncLocalStorage<ResearchScanGrant>();
const grantRunStates = new WeakMap<ResearchScanGrant, GrantRunState>();

export function runWithResearchScanGrant<T>(
  grant: ResearchScanGrant,
  run: () => Promise<T>,
): Promise<T> {
  return grants.run(grant, run);
}

export function getResearchScanGrant(
  organizationId: string,
): ResearchScanGrant | undefined {
  const grant = grants.getStore();
  return grant?.organizationId === organizationId ? grant : undefined;
}

/**
 * A run reached the scraper under this organization's scan: keep the scan
 * counted until the returned token is explicitly released for a confirmed
 * zero-cost failure before any data was read.
 */
export function noteResearchRunStarted(
  organizationId: string,
): ResearchRunToken | undefined {
  const grant = getResearchScanGrant(organizationId);
  if (!grant) return undefined;
  let state = grantRunStates.get(grant);
  if (!state) {
    state = { permanent: grant.hasStartedRun, tokens: new Set() };
    grantRunStates.set(grant, state);
  }
  const token: ResearchRunToken = Symbol('research-run');
  state.tokens.add(token);
  grant.hasStartedRun = true;
  return token;
}

/**
 * Give back a single run's claim on the scan when the provider confirmed the
 * run terminated without succeeding, without reading data, and at zero cost.
 * Never clears an earlier permanent start or another run still held under the
 * same scan.
 */
export function releaseZeroCostFailedResearchRun(
  organizationId: string,
  token: ResearchRunToken | undefined,
): void {
  if (!token) return;
  const grant = getResearchScanGrant(organizationId);
  if (!grant) return;
  const state = grantRunStates.get(grant);
  if (!state?.tokens.delete(token)) return;
  grant.hasStartedRun = state.permanent || state.tokens.size > 0;
}
