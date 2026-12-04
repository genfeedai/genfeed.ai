import * as crypto from 'node:crypto';
import type { CreateApiKeyDto } from '@api/collections/api-keys/dto/create-api-key.dto';
import {
  type ActionOrigin,
  API_KEY_ACTION_ORIGIN_METADATA_KEY,
  API_KEY_ACTION_ORIGIN_PROOF_METADATA_KEY,
} from '@genfeedai/contracts';
import {
  API_KEY_ALLOWED_BRANDS_METADATA_KEY,
  CONNECT_GENFEED_VERIFICATION_METADATA_KEY,
  MCP_ACTIVE_ORGANIZATION_METADATA_KEY,
  MCP_CAN_SWITCH_ORGANIZATIONS_METADATA_KEY,
} from '@genfeedai/contracts/constants';
import { InternalServerErrorException } from '@nestjs/common';

export type TrustedApiKeyOrigin =
  | ActionOrigin.CLI
  | ActionOrigin.MCP
  | ActionOrigin.UI;

/**
 * Reads the secret that signs action-origin proofs, or undefined when unset.
 * It is a getter so configuration is consulted only when a proof is signed.
 */
export type ActionOriginSecret = () => string | undefined | null;

export function signActionOrigin(
  secret: ActionOriginSecret,
  origin: TrustedApiKeyOrigin,
  userId: string,
  organizationId: string,
  keyFingerprint: string | null,
): string | undefined {
  const key = secret();
  if (typeof key !== 'string' || key.length === 0) {
    return undefined;
  }

  return crypto
    .createHmac('sha256', key)
    .update(`${origin}:${userId}:${organizationId}:${keyFingerprint ?? ''}`)
    .digest('base64url');
}

function buildOriginMetadata(
  secret: ActionOriginSecret,
  dto: Pick<CreateApiKeyDto, 'metadata'> & {
    organizationId: string;
    userId: string;
  },
  keyFingerprint: string,
  trustedOrigin?: TrustedApiKeyOrigin,
): Record<string, unknown> | undefined {
  const {
    [API_KEY_ACTION_ORIGIN_METADATA_KEY]: _untrustedOrigin,
    [API_KEY_ACTION_ORIGIN_PROOF_METADATA_KEY]: _untrustedProof,
    [CONNECT_GENFEED_VERIFICATION_METADATA_KEY]:
      _untrustedConnectGenfeedVerification,
    ...untrustedMetadata
  } = dto.metadata ?? {};
  // Organization switching is granted only by the OAuth consent flow, which
  // issues its keys with a trusted origin; a caller-supplied value is dropped.
  const {
    [MCP_ACTIVE_ORGANIZATION_METADATA_KEY]: _untrustedActiveOrganization,
    [MCP_CAN_SWITCH_ORGANIZATIONS_METADATA_KEY]: _untrustedCanSwitch,
    ...unprivilegedMetadata
  } = untrustedMetadata;
  const safeMetadata = trustedOrigin ? untrustedMetadata : unprivilegedMetadata;
  if (!trustedOrigin) {
    return dto.metadata ? safeMetadata : undefined;
  }

  const proof = signActionOrigin(
    secret,
    trustedOrigin,
    dto.userId,
    dto.organizationId,
    keyFingerprint,
  );
  if (!proof) {
    throw new InternalServerErrorException(
      'Action-origin signing is unavailable for trusted API key issuance.',
    );
  }
  return {
    ...safeMetadata,
    [API_KEY_ACTION_ORIGIN_METADATA_KEY]: trustedOrigin,
    [API_KEY_ACTION_ORIGIN_PROOF_METADATA_KEY]: proof,
  };
}

export function buildApiKeyMetadata(
  secret: ActionOriginSecret,
  dto: Pick<CreateApiKeyDto, 'allowedBrandIds' | 'metadata'> & {
    organizationId: string;
    userId: string;
  },
  keyFingerprint: string,
  trustedOrigin?: TrustedApiKeyOrigin,
): Record<string, unknown> | undefined {
  // The brand allowlist comes only from the validated field, never from
  // caller metadata, so it always names live brands of this organization.
  const {
    [API_KEY_ALLOWED_BRANDS_METADATA_KEY]: _untrustedAllowedBrands,
    ...metadataWithoutBrands
  } = dto.metadata ?? {};
  const brandMetadata = dto.allowedBrandIds
    ? { [API_KEY_ALLOWED_BRANDS_METADATA_KEY]: [...dto.allowedBrandIds] }
    : {};
  const metadata = buildOriginMetadata(
    secret,
    { ...dto, metadata: dto.metadata ? metadataWithoutBrands : undefined },
    keyFingerprint,
    trustedOrigin,
  );
  return metadata || dto.allowedBrandIds
    ? { ...metadata, ...brandMetadata }
    : undefined;
}
