import type { ResolvedHeyGenConnection } from '@api/services/integrations/heygen/heygen-identity.types';
import type { HeyGenCatalogVoice } from '@genfeedai/contracts/interfaces';

interface HeyGenVoiceListingWarning {
  error: string;
}

export interface HeyGenVoiceListing {
  constructorName: string;
  lookupPersonalConnection: (
    organizationId: string,
  ) => Promise<ResolvedHeyGenConnection | undefined>;
  lookupPublicConnection: (
    organizationId: string,
  ) => Promise<ResolvedHeyGenConnection | undefined>;
  readVoiceCatalog: (
    connection: ResolvedHeyGenConnection,
    ownership?: 'public' | 'private',
  ) => Promise<HeyGenCatalogVoice[]>;
  warn: (message: string, context: HeyGenVoiceListingWarning) => void;
}

/** Stock voices, read live (the fallback for an empty voice table). */
export async function listPublicHeyGenVoices(
  listing: HeyGenVoiceListing,
  organizationId: string,
): Promise<HeyGenCatalogVoice[]> {
  const connection = await listing.lookupPublicConnection(organizationId);
  // No connection means no stock voices, not a failure.
  if (!connection) return [];
  return listing.readVoiceCatalog(connection, 'public');
}

/** The workspace's own HeyGen voices; empty without an entitled BYOK key. */
export async function listPersonalHeyGenVoices(
  listing: HeyGenVoiceListing,
  organizationId: string,
): Promise<HeyGenCatalogVoice[]> {
  // Lookup failure is not absence: let a storage error surface.
  const connection = await listing.lookupPersonalConnection(organizationId);
  if (!connection) return [];
  // Stock voices stay usable when the workspace's own listing fails.
  try {
    return await listing.readVoiceCatalog(connection, 'private');
  } catch (error: unknown) {
    listing.warn(`${listing.constructorName} personal voices unavailable`, {
      error: error instanceof Error ? error.message : 'unknown',
    });
    return [];
  }
}
