/**
 * Emitted after a connect/reconnect settles a credential's provider profile.
 * Payload: `CredentialProfileSyncedEvent`.
 */
export const CREDENTIAL_PROFILE_SYNCED_EVENT = 'credential.profile.synced';

/**
 * Emitted after a connect/reconnect settles a connected account on a brand,
 * whether or not the provider reported profile media.
 * Payload: `CredentialConnectedEvent`.
 */
export const CREDENTIAL_CONNECTED_EVENT = 'credential.connected';
