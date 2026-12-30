import type { Row } from '@api/shared/testing/in-memory-tables';
import { CredentialPlatform } from '@genfeedai/contracts';
import {
  type TikTokAuthorizedSignalsSnapshot,
  tiktokAuthorizedSignalEvidenceKeys,
  tiktokAuthorizedSignalsSnapshotSchema,
} from '@genfeedai/contracts/api-types/contracts/tiktok-authorized-signals.contract';
import type { ModuleRef } from '@nestjs/core';

/** What a credential keeps after TikTok said which privacy levels it allows. */
export function tikTokWarmupSignals(
  credentialId: string,
  privacyLevelOptions: readonly string[],
  observedAt: Date = new Date(),
): { tiktokAuthorized: TikTokAuthorizedSignalsSnapshot } {
  const at = observedAt.toISOString();
  return {
    tiktokAuthorized: tiktokAuthorizedSignalsSnapshotSchema.parse({
      credentialId,
      evidence: tiktokAuthorizedSignalEvidenceKeys.map((key) => ({
        fieldAvailability: {},
        key,
        observedAt: at,
        provenance:
          key === 'genfeed-publish-activity'
            ? 'genfeed_observed'
            : 'platform_verified',
        scope: { granted: [], missing: [], required: [] },
        staleAt: null,
        status: 'available',
        ...(key === 'creator-capabilities-snapshot' && {
          value: { privacyLevelOptions: [...privacyLevelOptions] },
        }),
        ...(key === 'genfeed-publish-activity' && { value: { attempts: [] } }),
      })),
      grantedScopes: ['video.publish'],
      platform: CredentialPlatform.TIKTOK,
      refreshAttemptedAt: at,
      state: 'full',
    }),
  };
}

/**
 * TikTok as a booking sees it: asking about an account stores its answer on the
 * credential. An account given no levels is one TikTok could not be reached for.
 */
export function createFakeTikTok(tables: {
  table: (name: string) => readonly Row[];
}) {
  const levels = new Map<string, readonly string[]>();
  const asked: string[] = [];
  const signals = {
    refresh: async ({ credentialId }: { credentialId: string }) => {
      asked.push(credentialId);
      const allowed = levels.get(credentialId);
      if (!allowed) throw new Error('TikTok is unreachable');
      const credential = tables
        .table('credential')
        .find(({ id }) => id === credentialId);
      if (credential)
        credential.warmupSignals = tikTokWarmupSignals(credentialId, allowed);
    },
  };
  return {
    allow: (credentialId: string, ...options: string[]) => {
      levels.set(credentialId, options);
    },
    /** The accounts TikTok was asked about, in order. */
    asked,
    moduleRef: { get: () => signals } as unknown as ModuleRef,
  };
}
