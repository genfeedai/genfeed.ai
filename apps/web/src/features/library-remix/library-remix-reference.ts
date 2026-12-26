import {
  AGENT_ARTIFACT_SERIALIZER_BY_KIND,
  type AgentArtifactReference,
} from '@genfeedai/contracts/interfaces';

const SAFE_IDENTIFIER_PATTERN = /^[A-Za-z0-9_-]+$/;
const SAFE_REFERENCE_SEGMENT_PATTERN = /^[A-Za-z0-9._-]+$/;

export type LibraryArtifactReference = Extract<
  AgentArtifactReference,
  { kind: 'asset' | 'ingredient' }
>;

function isSafeOpaqueId(value: string): boolean {
  return (
    value.length > 0 &&
    value !== 'undefined' &&
    value !== 'null' &&
    SAFE_IDENTIFIER_PATTERN.test(value)
  );
}

export function buildLibraryArtifactReference(params: {
  readonly brandId: string;
  readonly kind: LibraryArtifactReference['kind'];
  readonly organizationId: string;
  readonly recordId: string;
  readonly recordVersion?: string;
}): LibraryArtifactReference | null {
  const { brandId, kind, organizationId, recordId, recordVersion } = params;
  if (!brandId.trim() || !organizationId.trim() || !isSafeOpaqueId(recordId)) {
    return null;
  }
  if (recordVersion && !SAFE_REFERENCE_SEGMENT_PATTERN.test(recordVersion)) {
    return null;
  }

  return {
    brandId,
    kind,
    organizationId,
    recordId,
    ...(recordVersion ? { recordVersion } : {}),
    serializer: AGENT_ARTIFACT_SERIALIZER_BY_KIND[kind],
  } as LibraryArtifactReference;
}

export function readRelationshipId(
  value: { readonly id?: string } | string | null | undefined,
): string | null {
  if (typeof value === 'string') {
    return value || null;
  }

  return value?.id || null;
}
