import { LinkedInAdsOAuthService } from '@api/services/integrations/linkedin-ads/services/linkedin-ads-oauth.service';
import { requireLinkedInAdsScopes } from '@api/services/integrations/linkedin-ads/services/linkedin-ads-scopes.util';
import { asConfigService } from '@libs/config/config.mock';
import { createMockLogger } from '@libs/logger/logger.mock';
import { HttpException, ServiceUnavailableException } from '@nestjs/common';

interface FakeAuthClientOptions {
  clientId: string;
  clientSecret: string;
  redirectUrl: string;
}

// Stands in for LinkedIn's SDK: it builds the real authorization URL shape and
// redeems one known code.
vi.mock('linkedin-api-client', () => ({
  AuthClient: class {
    constructor(private readonly options: FakeAuthClientOptions) {}

    generateMemberAuthorizationUrl(scopes: string[], state: string): string {
      const url = new URL('https://www.linkedin.com/oauth/v2/authorization');
      url.searchParams.set('client_id', this.options.clientId);
      url.searchParams.set('redirect_uri', this.options.redirectUrl);
      url.searchParams.set('scope', scopes.join(' '));
      url.searchParams.set('state', state);
      return url.toString();
    }

    async exchangeAuthCodeForAccessToken(code: string) {
      if (code !== 'good-code') {
        throw new Error('invalid_grant');
      }
      return {
        access_token: 'member-token',
        expires_in: 5184000,
        scope: 'r_ads,r_ads_reporting,rw_ads',
      };
    }
  },
}));

const CONFIG: Record<string, string> = {
  LINKEDIN_CLIENT_ID: 'app-id',
  LINKEDIN_CLIENT_SECRET: 'app-secret',
  LINKEDIN_REDIRECT_URI: 'https://app.example.com/oauth/linkedin',
};

function createService(config: Record<string, string> = CONFIG) {
  return new LinkedInAdsOAuthService(
    asConfigService({ get: (key: string) => config[key] }),
    createMockLogger(),
  );
}

describe('LinkedInAdsOAuthService', () => {
  it.each([
    'https://app.example.com/oauth/linkedin',
    'https://app.example.com/oauth/linkedin/',
  ])('sends the member to the ads callback next to %s', (organicRedirect) => {
    const url = new URL(
      createService({
        ...CONFIG,
        LINKEDIN_REDIRECT_URI: organicRedirect,
      }).generateAuthUrl('opaque-state'),
    );

    expect(url.searchParams.get('redirect_uri')).toBe(
      'https://app.example.com/oauth/linkedin-ads',
    );
    expect(url.searchParams.get('state')).toBe('opaque-state');
    expect(url.searchParams.get('scope')?.split(' ').sort()).toEqual([
      'r_ads',
      'r_ads_reporting',
      'rw_ads',
    ]);
  });

  it.each(Object.keys(CONFIG))('is unavailable without %s', (missing) => {
    const service = createService({ ...CONFIG, [missing]: '' });

    expect(() => service.requireConfigured()).toThrow(
      ServiceUnavailableException,
    );
  });

  it('returns the token with the grants LinkedIn named', async () => {
    await expect(
      createService().exchangeAuthCodeForAccessToken('good-code'),
    ).resolves.toEqual({
      accessToken: 'member-token',
      expiresIn: 5184000,
      scope: 'r_ads,r_ads_reporting,rw_ads',
    });
  });

  it('passes a refused code on to the caller', async () => {
    await expect(
      createService().exchangeAuthCodeForAccessToken('used-code'),
    ).rejects.toThrow('invalid_grant');
  });
});

describe('requireLinkedInAdsScopes', () => {
  it.each([
    undefined,
    'r_ads,r_ads_reporting,rw_ads',
    'rw_ads r_ads r_ads_reporting openid',
  ])('accepts %s', (scope) => {
    expect(() => requireLinkedInAdsScopes(scope)).not.toThrow();
  });

  it('names each missing permission and the product that grants it', () => {
    let caught: unknown;
    try {
      requireLinkedInAdsScopes('r_ads w_member_social');
    } catch (error: unknown) {
      caught = error;
    }

    expect(caught).toBeInstanceOf(HttpException);
    expect((caught as HttpException).getStatus()).toBe(400);
    expect((caught as HttpException).getResponse()).toEqual({
      detail: expect.stringMatching(
        /r_ads_reporting, rw_ads\. .*Advertising API/,
      ),
      title: 'Missing LinkedIn Ads permissions',
    });
  });
});
