import type { CredentialsService } from '@api/collections/credentials/services/credentials.service';
import {
  type OAuthCallbackCaller,
  oauthCallerScope,
} from '@api/collections/credentials/utils/oauth-verify-claim.util';
import { CredentialPlatform } from '@genfeedai/contracts';
import {
  EXTERNAL_CONNECTION_DENIED_STATE,
  EXTERNAL_CONNECTION_FAILED_STATE,
  oauthCallbackErrorState,
} from '@genfeedai/helpers/integrations/external-connection-request.helper';
import { HttpException, HttpStatus } from '@nestjs/common';

type OAuthCallbackErrorDto = {
  error?: string;
  state?: string;
};

/**
 * Loggable summary of an OAuth callback. The `state` ties a pending connection
 * to a user and the `code` is a single-use credential, so logs get presence
 * flags, never the values.
 */
export function oauthLogFlags(dto: { code?: string; state?: string }): {
  hasCode: boolean;
  hasState: boolean;
} {
  return { hasCode: Boolean(dto.code), hasState: Boolean(dto.state) };
}

type OAuthCallbackCredentialStore = Pick<
  CredentialsService,
  'findPendingOAuthCredential' | 'patchAll'
>;

/**
 * Persist a provider OAuth error onto the pending credential so CLI/MCP
 * status polling sees `denied` or `failed` instead of waiting until TTL
 * expiry. No-ops when the callback did not include an error code.
 */
export async function throwIfOAuthCallbackError(
  credentialsService: OAuthCallbackCredentialStore,
  dto: OAuthCallbackErrorDto,
  platform: CredentialPlatform,
  caller: OAuthCallbackCaller,
): Promise<void> {
  const error =
    typeof dto.error === 'string' && dto.error.trim().length > 0
      ? dto.error.trim()
      : undefined;
  if (!error) {
    return;
  }

  const state =
    typeof dto.state === 'string' && dto.state.trim().length > 0
      ? dto.state.trim()
      : undefined;
  if (!state) {
    throw new HttpException(
      {
        detail: 'Missing OAuth state for the provider callback error',
        title: 'Invalid payload',
      },
      HttpStatus.BAD_REQUEST,
    );
  }

  const outcome = oauthCallbackErrorState(error);
  const credential = await credentialsService.findPendingOAuthCredential(
    state,
    platform,
    oauthCallerScope(caller),
  );

  if (!credential || credential.isConnected) {
    throw new HttpException(
      {
        detail:
          outcome === 'denied'
            ? 'Authorization was denied. Connect again to retry.'
            : 'Authorization failed. Connect again to retry.',
        title:
          outcome === 'denied'
            ? 'Authorization denied'
            : 'Authorization failed',
      },
      HttpStatus.BAD_REQUEST,
    );
  }

  // Conditional on the row still being pending: a request that connected this
  // credential in the meantime must not be marked denied or failed.
  await credentialsService.patchAll(
    { id: credential.id, isConnected: false },
    {
      oauthState:
        outcome === 'denied'
          ? EXTERNAL_CONNECTION_DENIED_STATE
          : EXTERNAL_CONNECTION_FAILED_STATE,
    },
  );

  throw new HttpException(
    {
      detail:
        outcome === 'denied'
          ? 'Authorization was denied. Connect again to retry.'
          : 'Authorization failed. Connect again to retry.',
      title:
        outcome === 'denied' ? 'Authorization denied' : 'Authorization failed',
    },
    HttpStatus.BAD_REQUEST,
  );
}
