import { createHash } from 'node:crypto';

export function createMcpOriginProof(
  serviceApiKey: string | undefined,
): string | undefined {
  if (!serviceApiKey) {
    return undefined;
  }
  return createHash('sha256').update(serviceApiKey).digest('base64url');
}

/** Added only to a call the person confirmed in the conversation. */
export function createMcpConfirmationProof(
  serviceApiKey: string | undefined,
): string | undefined {
  if (!serviceApiKey) {
    return undefined;
  }
  return createHash('sha256')
    .update(`${serviceApiKey}:confirmed-in-conversation`)
    .digest('base64url');
}
