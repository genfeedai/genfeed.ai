import { runWithActionOrigin } from '@api/action-origin/action-origin.context';
import {
  IN_APP_CALLERS,
  OUTSIDE_CALLERS,
} from '@api/action-origin/youtube-app-only.testing';
import { describe, expect, it } from 'vitest';

import {
  BOOTSTRAP_CREDENTIAL_VISIBLE,
  isBootstrapCredentialWrite,
  mapBootstrapCredentials,
} from './brand-bootstrap-credentials.util';

describe('isBootstrapCredentialWrite', () => {
  it.each([
    [{ isConnected: false }],
    [{ isDeleted: true }],
    [{ externalHandle: 'acme', externalId: 'provider-1' }],
    [{ accessToken: 'token', accessTokenExpiry: new Date() }],
    [{ label: 'Main account' }],
    // A reconnect that grants dm.read changes the embedded DM verdict.
    [{ grantedScopes: ['dm.read'], grantedScopesCapturedAt: new Date() }],
  ])('flags a write to an embedded column: %o', (update) => {
    expect(isBootstrapCredentialWrite(update)).toBe(true);
  });

  it.each([
    [{ oauthState: 'state-1' }],
    [{ accessToken: 'token', refreshToken: 'refresh' }],
    [{ warmupSignals: { profileSignals: 2 } }],
    [{}],
  ])('ignores a write the bootstrap does not embed: %o', (update) => {
    expect(isBootstrapCredentialWrite(update)).toBe(false);
  });

  it('ignores non-object input', () => {
    expect(isBootstrapCredentialWrite(null)).toBe(false);
    expect(isBootstrapCredentialWrite(undefined)).toBe(false);
  });
});

describe('mapBootstrapCredentials', () => {
  const CONNECTED = [
    { id: 'credential-yt', platform: 'YOUTUBE' },
    { id: 'credential-ig', platform: 'INSTAGRAM' },
  ];
  const idsFor = (caller: Parameters<typeof runWithActionOrigin>[0]) =>
    runWithActionOrigin(caller, () =>
      mapBootstrapCredentials(CONNECTED).map(({ id }) => id),
    );

  it.each(OUTSIDE_CALLERS)(
    'leaves YouTube channels out for %s',
    (_, caller) => {
      expect(idsFor(caller)).toEqual(['credential-ig']);
    },
  );

  it.each(IN_APP_CALLERS)('keeps every channel for %s', (_, caller) => {
    expect(idsFor(caller)).toEqual(['credential-yt', 'credential-ig']);
  });

  it('embeds the X DM verdict instead of the raw scope list', () => {
    const [credential] = mapBootstrapCredentials([
      {
        grantedScopes: ['tweet.read', 'tweet.write', 'users.read'],
        grantedScopesCapturedAt: new Date('2026-10-20T00:00:00.000Z'),
        id: 'credential-x',
        platform: 'TWITTER',
      },
    ]);

    expect(credential).toEqual({
      directMessageCapability: 'reconnect',
      id: 'credential-x',
      platform: 'twitter',
    });
  });

  it('embeds the Facebook ads verdict instead of the raw scope list', () => {
    const [credential] = mapBootstrapCredentials([
      {
        grantedScopes: ['pages_show_list'],
        grantedScopesCapturedAt: new Date('2026-12-01T00:00:00.000Z'),
        id: 'credential-facebook',
        platform: 'FACEBOOK',
      },
    ]);

    expect(credential).toEqual({
      adsCapability: 'reconnect',
      adsEditCapability: 'reconnect',
      id: 'credential-facebook',
      platform: 'facebook',
    });
  });

  it('leaves the DM verdict unset for platforms without DM scopes', () => {
    const [credential] = mapBootstrapCredentials([
      {
        grantedScopes: ['w_member_social'],
        grantedScopesCapturedAt: new Date('2026-10-20T00:00:00.000Z'),
        id: 'credential-linkedin',
        platform: 'LINKEDIN',
      },
    ]);

    expect(credential).not.toHaveProperty('grantedScopes');
    expect(credential?.directMessageCapability).toBeUndefined();
  });
});

describe('BOOTSTRAP_CREDENTIAL_VISIBLE', () => {
  it('embeds credentials that are connected, identified or a lapsed ads-only login, never bare pending OAuth starts', () => {
    expect(BOOTSTRAP_CREDENTIAL_VISIBLE).toEqual([
      { isConnected: true },
      { externalId: { not: null } },
      { externalName: { not: null }, platform: 'FACEBOOK' },
    ]);
  });
});
