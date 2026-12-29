import { describe, expect, it } from 'vitest';
import {
  REDACTED_CIRCULAR_VALUE,
  REDACTED_TRUNCATED_VALUE,
  REDACTED_VALUE,
  redactSensitiveString,
  redactSensitiveValue,
  redactTokenShapes,
} from './redact-sensitive-value.helper';

describe('redactSensitiveValue', () => {
  it('removes Desktop install keys and remote control credentials from log context', () => {
    expect(
      redactSensitiveValue({
        installKey: 'installation',
        credential: 'opaque',
        credentialHash: 'digest',
      }),
    ).toEqual({
      installKey: REDACTED_VALUE,
      credential: REDACTED_VALUE,
      credentialHash: REDACTED_VALUE,
    });
    expect(
      redactSensitiveString('credential=opaque installKey=installation'),
    ).not.toMatch(/opaque|installation/);
  });

  it('redacts sensitive keys and credentials embedded in strings', () => {
    expect(
      redactSensitiveValue({
        apiKey: 'sk-private',
        codeVerifier: 'oauth-verifier',
        nested: {
          authorization: 'Bearer sk-private',
          callback:
            'https://example.com/callback?access_token=secret-value&safe=1',
          oauthTokenSecret: 'oauth-secret',
          webhookSecretEncrypted: 'encrypted-webhook-secret',
        },
      }),
    ).toEqual({
      apiKey: REDACTED_VALUE,
      codeVerifier: REDACTED_VALUE,
      nested: {
        authorization: REDACTED_VALUE,
        callback: `https://example.com/callback?access_token=${REDACTED_VALUE}&safe=1`,
        oauthTokenSecret: REDACTED_VALUE,
        webhookSecretEncrypted: REDACTED_VALUE,
      },
    });
  });

  it('redacts OAuth state, authorization code and verifier keys', () => {
    expect(
      redactSensitiveValue({
        authorizationCode: 'code-abc',
        code_verifier: 'verifier-abc',
        oauthState: 'state-abc',
        platform: 'twitter',
      }),
    ).toEqual({
      authorizationCode: REDACTED_VALUE,
      code_verifier: REDACTED_VALUE,
      oauthState: REDACTED_VALUE,
      platform: 'twitter',
    });
  });

  it('redacts code and state in an OAuth callback payload', () => {
    expect(
      redactSensitiveValue({ code: 'code-abc', state: 'state-abc' }),
    ).toEqual({ code: REDACTED_VALUE, state: REDACTED_VALUE });
  });

  it('redacts the sign-in code TikTok Ads returns as auth_code', () => {
    expect(
      redactSensitiveString(
        'https://app.example.com/oauth/tiktok-ads?auth_code=code-abc&safe=1',
      ),
    ).toBe(
      `https://app.example.com/oauth/tiktok-ads?auth_code=${REDACTED_VALUE}&safe=1`,
    );
  });

  it('redacts code and state query parameters and keeps the rest of the URL', () => {
    expect(
      redactSensitiveString(
        'GET /v1/services/twitter/verify?code=code-abc&state=state-abc&safe=1#top',
      ),
    ).toBe(
      `GET /v1/services/twitter/verify?code=${REDACTED_VALUE}&state=${REDACTED_VALUE}&safe=1#top`,
    );
  });

  it('keeps error codes and execution states readable', () => {
    expect(redactSensitiveValue({ code: 'P2002', status: 500 })).toEqual({
      code: 'P2002',
      status: 500,
    });
    expect(
      redactSensitiveValue({ executionState: 'running', state: 'running' }),
    ).toEqual({ executionState: 'running', state: 'running' });
    expect(
      redactSensitiveString('GET /v1/items?error_code=E1&country=FR'),
    ).toBe('GET /v1/items?error_code=E1&country=FR');
  });

  it('redacts inline assignments and provider-shaped tokens', () => {
    const providerToken = ['sk', 'proj', '1234567890abcdef'].join('-');
    const githubToken = ['ghp', '1234567890abcdef'].join('_');

    expect(
      redactSensitiveValue(
        `Provider failed: api_key=${providerToken} and ${githubToken}`,
      ),
    ).toBe(`Provider failed: api_key=${REDACTED_VALUE} and ${REDACTED_VALUE}`);
  });

  it('redacts Discord webhook and Telegram bot tokens carried in the URL path', () => {
    expect(
      redactSensitiveString(
        'HTTP POST https://discord.com/api/webhooks/123456789/abc-DEF_ghi?wait=true → network error',
      ),
    ).toBe(
      `HTTP POST https://discord.com/api/webhooks/123456789/${REDACTED_VALUE}?wait=true → network error`,
    );
    expect(
      redactSensitiveString(
        'HTTP POST https://api.telegram.org/bot123456:AAH-xyz_123/sendMessage → 500',
      ),
    ).toBe(
      `HTTP POST https://api.telegram.org/bot${REDACTED_VALUE}/sendMessage → 500`,
    );
  });

  it.each([
    ['/v1/email-performance/click/', '?x=1'],
    ['/v1/email-media/', ''],
    ['/v1/public/events/films/', '/checkout'],
    ['/v1/public/events/orders/', '/images/image-1/regenerate'],
    ['/v1/public/events/checkout-sessions/', ''],
    ['/v1/public/newsletter/c/', ''],
    ['/v1/public/newsletter/confirm/', ''],
    ['/v1/public/newsletter/unsubscribe/', '#top'],
    ['/v1/public/previews/', ''],
    ['/v1/public/previews/', '/claim'],
    ['/v1/public/youtube-clipper/', '/preview'],
  ])('redacts the key of a %s request URL', (before, after) => {
    for (const origin of ['', 'https://api.test']) {
      expect(
        redactSensitiveString(`${origin}${before}ab.C-d_9%3D${after}`),
      ).toBe(`${origin}${before}${REDACTED_VALUE}${after}`);
    }
  });

  it.each([
    '/v1/public/events/films/preview',
    '/v1/public/events/orders/resend',
    '/v1/public/events/christmas/checkout',
    '/v1/public/newsletter/issues/issue-1',
    '/v1/users/me',
  ])('keeps %s, which carries no key', (path) => {
    expect(redactSensitiveString(path)).toBe(path);
  });

  it('preserves non-sensitive scalar values and array structure', () => {
    expect(
      redactSensitiveValue({ attempts: 2, models: ['gpt-5', 'claude'] }),
    ).toEqual({ attempts: 2, models: ['gpt-5', 'claude'] });
  });

  it.each(['', 'RSA ', 'EC '])(
    'redacts complete %sprivate key blocks',
    (keyType) => {
      const beginMarker = ['-----BEGIN ', keyType, 'PRIVATE KEY-----'].join('');
      const endMarker = ['-----END ', keyType, 'PRIVATE KEY-----'].join('');
      const value = [beginMarker, 'private-material', endMarker].join('\n');

      expect(redactSensitiveString(`before ${value} after`)).toBe(
        `before ${REDACTED_VALUE} after`,
      );
    },
  );

  it('preserves an incomplete private key marker like the previous matcher', () => {
    const value = ['-----BEGIN ', 'PRIVATE KEY-----\ntruncated'].join('');
    expect(redactSensitiveString(value)).toBe(value);
  });

  it('handles repeated unmatched begin markers without ambiguous matching', () => {
    const marker = ['-----BEGIN ', 'PRIVATE KEY-----'].join('');
    const value = marker.repeat(20_000);

    expect(redactSensitiveString(value)).toBe(value);
  });
  it('preserves a begin marker that is not a private key type', () => {
    const value = '-----BEGIN rsa PRIVATE KEY-----\nmaterial';
    expect(redactSensitiveString(value)).toBe(value);
  });

  it('preserves an unmatched begin marker until a valid end marker exists', () => {
    const beginMarker = ['-----BEGIN ', 'PRIVATE KEY-----'].join('');
    const value = `before ${beginMarker}\nmaterial`;
    expect(redactSensitiveString(value)).toBe(value);
  });

  it('ignores an end marker that is not a private key type', () => {
    const beginMarker = ['-----BEGIN ', 'PRIVATE KEY-----'].join('');
    const invalidEnd = ['-----END ', 'rsa PRIVATE KEY-----'].join('');
    const value = [beginMarker, 'material', invalidEnd].join('\n');
    expect(redactSensitiveString(value)).toBe(value);
  });

  describe('totality', () => {
    it('handles circular references and keeps secrets redacted', () => {
      const node: Record<string, unknown> = {
        password: 'hunter2',
        note: 'api_key=abc123456789',
      };
      node.self = node;
      node.list = [node];

      const result = redactSensitiveValue(node) as Record<string, unknown>;

      expect(result.password).toBe(REDACTED_VALUE);
      expect(result.note).toBe(`api_key=${REDACTED_VALUE}`);
      expect(result.self).toBe(REDACTED_CIRCULAR_VALUE);
      expect(result.list).toEqual([REDACTED_CIRCULAR_VALUE]);
      expect(JSON.stringify(result)).not.toContain('hunter2');
    });

    it('does not overflow the stack on a 10k-deep nested array', () => {
      let deep: unknown = 'Bearer sk-secretsecretsecret';
      for (let i = 0; i < 10_000; i += 1) {
        deep = [deep];
      }

      let result: unknown;
      expect(() => {
        result = redactSensitiveValue(deep);
      }).not.toThrow();
      expect(JSON.stringify(result)).toContain(REDACTED_TRUNCATED_VALUE);
      expect(JSON.stringify(result)).not.toContain('sk-secretsecret');
    });

    it('summarizes Axios-style errors without traversing sockets or requests', () => {
      const socket: Record<string, unknown> = { token: 'socket-token' };
      socket.parser = { socket };
      const request = { socket };
      const error = Object.assign(
        new Error('Request failed with token=abc12345'),
        {
          code: 'ERR_BAD_REQUEST',
          config: {
            headers: { Authorization: 'Bearer live-secret' },
            method: 'get',
            url: 'https://open.tiktokapis.com/v2/video/list/?access_token=leak',
          },
          isAxiosError: true,
          request,
          response: { data: { error: 'denied' }, request, status: 401 },
          status: 401,
        },
      );

      const result = redactSensitiveValue(error) as Record<string, unknown>;
      const serialized = JSON.stringify(result);

      expect(result.message).toBe(
        `Request failed with token=${REDACTED_VALUE}`,
      );
      expect(result.code).toBe('ERR_BAD_REQUEST');
      expect(result.status).toBe(401);
      expect(result.response).toEqual({
        data: { error: 'denied' },
        status: 401,
      });
      expect(result).not.toHaveProperty('request.socket');
      expect(serialized).not.toContain('live-secret');
      expect(serialized).not.toContain('socket-token');
      expect(serialized).not.toContain('access_token=leak');
    });

    it('summarizes buffers instead of expanding them', () => {
      expect(redactSensitiveValue({ body: Buffer.from('secret') })).toEqual({
        body: '[Binary 6 bytes]',
      });
    });
  });
});

describe('redactTokenShapes', () => {
  const botToken = `${'123456789'}:${'AAH-xyz_123456789012345678901234'}`;
  const fineGrainedToken = ['github', 'pat', '11AAAAAAAAAAAAAAAAAAAA'].join(
    '_',
  );
  const awsKeyId = `${'AKIA'}${'ABCDEFGHIJKLMNOP'}`;

  it('finds a token by its shape wherever it sits in the text', () => {
    expect(
      redactTokenShapes(
        `bot ${botToken}, ${fineGrainedToken}, ${awsKeyId}, Bearer abc.def-123`,
      ),
    ).toBe(
      `bot ${REDACTED_VALUE}, ${REDACTED_VALUE}, ${REDACTED_VALUE}, Bearer ${REDACTED_VALUE}`,
    );
  });

  it('hides the address of a workflow webhook, in a URL or on its own', () => {
    const webhookId = `${'wh_'}${'Ab3-_xYz'.repeat(3).slice(0, 22)}`;

    expect(
      redactTokenShapes(`/v1/webhooks/${webhookId}?a=1 and ${webhookId}`),
    ).toBe(`/v1/webhooks/wh_${REDACTED_VALUE}?a=1 and wh_${REDACTED_VALUE}`);
    expect(redactTokenShapes('column wh_retry_count')).toBe(
      'column wh_retry_count',
    );
  });

  it('finds a provider key under both the hyphen and the underscore prefix', () => {
    const stripeKey = ['sk', 'live', '1234567890abcdef'].join('_');
    const openAiKey = ['sk', 'proj-1234567890abcdef'].join('-');
    expect(
      redactTokenShapes(`Stripe ${stripeKey} and OpenAI ${openAiKey}`),
    ).toBe(`Stripe ${REDACTED_VALUE} and OpenAI ${REDACTED_VALUE}`);
  });

  it('redacts Basic credentials under an authorization header, not the word Basic', () => {
    expect(
      redactTokenShapes('{"Authorization":"Basic dXNlcjpwYXNz"} Basic plan'),
    ).toBe(`{"Authorization":"Basic ${REDACTED_VALUE}"} Basic plan`);
    expect(redactTokenShapes('Authorization: Basic dXNlcjpwYXNz==')).toBe(
      `Authorization: Basic ${REDACTED_VALUE}`,
    );
  });

  it('leaves text without a secret shape, and keys that are not secrets, alone', () => {
    const text = 'Run 20260101:retry failed at step 3 (invalid token: expired)';
    expect(redactTokenShapes(text)).toBe(text);
  });

  it('is the same scan redactSensitiveString and redactSensitiveValue run', () => {
    expect(redactSensitiveString(`reply from ${botToken}`)).toBe(
      `reply from ${REDACTED_VALUE}`,
    );
    expect(redactSensitiveValue({ nested: { line: botToken } })).toEqual({
      nested: { line: REDACTED_VALUE },
    });
  });
});
