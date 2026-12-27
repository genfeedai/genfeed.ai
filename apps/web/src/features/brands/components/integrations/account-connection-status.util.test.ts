import { CredentialPlatform } from '@genfeedai/contracts';
import type { BrandDetailSocialConnection } from '@genfeedai/props/pages/brand-detail.props';
import { describe, expect, it } from 'vitest';
import {
  getAccountConnectionStatus,
  getConnectionLabel,
  getReconnectReason,
  isAccessTokenExpired,
  needsDirectMessageReconnect,
} from './account-connection-status.util';

function buildConnection(
  overrides: Partial<BrandDetailSocialConnection> = {},
): BrandDetailSocialConnection {
  return {
    credentialId: 'cred-1',
    externalId: 'ext-1',
    isConnected: true,
    platform: CredentialPlatform.TWITTER,
    ...overrides,
  };
}

describe('getAccountConnectionStatus', () => {
  it('shows missing publishing permissions even while linked', () => {
    const connection = {
      ...buildConnection(),
      accountHealth: {
        reconnect: { reason: 'partial_scopes', isAvailable: true },
      },
    } as BrandDetailSocialConnection;
    expect(getAccountConnectionStatus(connection)).toBe('needsReconnect');
    expect(getReconnectReason(connection)).toBe('partialScopes');
  });
  it('returns connected for a live account with an identity and no expiry', () => {
    expect(getAccountConnectionStatus(buildConnection())).toBe('connected');
  });

  it('returns needsReconnect when the credential is disconnected but not deleted', () => {
    expect(
      getAccountConnectionStatus(buildConnection({ isConnected: false })),
    ).toBe('needsReconnect');
  });

  it('returns needsReconnect when the access token has expired', () => {
    expect(
      getAccountConnectionStatus(
        buildConnection({ accessTokenExpiry: '2020-01-01T00:00:00.000Z' }),
      ),
    ).toBe('needsReconnect');
  });

  it('returns needsReconnect when there is no externalId identity', () => {
    expect(
      getAccountConnectionStatus(buildConnection({ externalId: undefined })),
    ).toBe('needsReconnect');
  });

  it('reads a Facebook login without a Page as ads only until it lapses', () => {
    const adsOnly = buildConnection({
      externalId: null,
      name: 'Person',
      platform: CredentialPlatform.FACEBOOK,
    });
    const lapsed = { ...adsOnly, isConnected: false };
    const withoutPublishingScopes = {
      ...adsOnly,
      accountHealth: {
        reconnect: { reason: 'partial_scopes', isAvailable: true },
      },
    } as BrandDetailSocialConnection;

    expect(getAccountConnectionStatus(adsOnly)).toBe('adsOnly');
    expect(getReconnectReason(adsOnly)).toBeUndefined();
    expect(getAccountConnectionStatus(withoutPublishingScopes)).toBe('adsOnly');
    expect(getReconnectReason(withoutPublishingScopes)).toBeUndefined();
    expect(getAccountConnectionStatus(lapsed)).toBe('needsReconnect');
    expect(getReconnectReason(lapsed)).toBe('disconnected');
  });

  it('treats a missing accessTokenExpiry as not expired', () => {
    expect(
      isAccessTokenExpired(
        buildConnection({ accessTokenExpiry: undefined }).accessTokenExpiry,
      ),
    ).toBe(false);
  });

  it('treats a malformed accessTokenExpiry as expired, not valid', () => {
    // `new Date('not-a-real-date').getTime()` is NaN — that must read as
    // needing reconnect, not as a token with no known expiry.
    expect(isAccessTokenExpired('not-a-real-date')).toBe(true);
    expect(
      getAccountConnectionStatus(
        buildConnection({ accessTokenExpiry: 'not-a-real-date' }),
      ),
    ).toBe('needsReconnect');
  });

  it('defaults isConnected to true for legacy callers that never set it', () => {
    expect(
      getAccountConnectionStatus(buildConnection({ isConnected: undefined })),
    ).toBe('connected');
  });
});

describe('getConnectionLabel', () => {
  it('prefers name, then label, then handle, then platform', () => {
    expect(getConnectionLabel(buildConnection({ name: 'Acme' }))).toBe('Acme');
    expect(
      getConnectionLabel(
        buildConnection({ label: 'Acme Label', name: undefined }),
      ),
    ).toBe('Acme Label');
    expect(
      getConnectionLabel(
        buildConnection({ handle: 'acme', label: undefined, name: undefined }),
      ),
    ).toBe('acme');
    expect(
      getConnectionLabel(
        buildConnection({
          handle: undefined,
          label: undefined,
          name: undefined,
        }),
      ),
    ).toBe('X');
  });
});

describe('needsDirectMessageReconnect', () => {
  it.each([
    [CredentialPlatform.TWITTER, 'reconnect', true],
    [CredentialPlatform.TWITTER, 'ok', false],
    [CredentialPlatform.TWITTER, 'unknown', false],
    [CredentialPlatform.TWITTER, undefined, false],
    [CredentialPlatform.LINKEDIN, 'reconnect', false],
  ] as const)(
    '%s with %s → %s',
    (platform, directMessageCapability, expected) => {
      expect(
        needsDirectMessageReconnect(
          buildConnection({ directMessageCapability, platform }),
        ),
      ).toBe(expected);
    },
  );
});

describe('getReconnectReason', () => {
  it.each([
    ['no platform identity', { externalId: undefined }, 'noIdentity'],
    ['a lapsed connection', { isConnected: false }, 'disconnected'],
    [
      'an expired token',
      { accessTokenExpiry: '2020-01-01T00:00:00.000Z' },
      'expired',
    ],
    ['a healthy connection', {}, undefined],
  ] as const)('names %s', (_label, overrides, expected) => {
    expect(getReconnectReason(buildConnection({ ...overrides }))).toBe(
      expected,
    );
  });

  it('agrees with getAccountConnectionStatus on which accounts need a reason', () => {
    const connections = [
      buildConnection({ externalId: undefined }),
      buildConnection({ isConnected: false }),
      buildConnection({ accessTokenExpiry: '2020-01-01T00:00:00.000Z' }),
      buildConnection(),
    ];

    for (const connection of connections) {
      expect(getReconnectReason(connection) !== undefined).toBe(
        getAccountConnectionStatus(connection) === 'needsReconnect',
      );
    }
  });
});
