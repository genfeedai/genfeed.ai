import type { EventEmitter2 } from '@nestjs/event-emitter';

/** Emitted before a disconnect clears an account's tokens; a listener may refuse it. */
export const CREDENTIAL_DISCONNECTING_EVENT = 'credential.disconnecting';

export type CredentialDisconnectingEvent = { credentialId: string };

export function announceCredentialDisconnect(
  events: EventEmitter2,
  credentialId: string,
): Promise<unknown> {
  return events.emitAsync(CREDENTIAL_DISCONNECTING_EVENT, { credentialId });
}
