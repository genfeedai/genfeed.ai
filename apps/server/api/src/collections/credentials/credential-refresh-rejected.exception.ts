import { UnauthorizedException } from '@nestjs/common';

export class CredentialRefreshRejectedException extends UnauthorizedException {}

/**
 * The credential a refresh was queued for is gone: it was removed or
 * disconnected between the queue and the run. An expected race, so the
 * scheduled refresh skips it instead of reporting a worker error.
 */
export class CredentialRefreshTargetMissingException extends Error {
  override readonly name = 'CredentialRefreshTargetMissingException';
}
