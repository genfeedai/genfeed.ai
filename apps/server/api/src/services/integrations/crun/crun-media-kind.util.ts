import { CRUN_MODEL_MANIFEST } from '@api/services/integrations/crun/contracts/crun-manifest';

/** Frozen routes remain available for reconciliation after operator disablement. */
export function getCrunMediaKind(endpoint: string): 'image' | 'video' | null {
  return (
    CRUN_MODEL_MANIFEST.find((entry) => entry.endpoint === endpoint)
      ?.mediaKind ?? null
  );
}
