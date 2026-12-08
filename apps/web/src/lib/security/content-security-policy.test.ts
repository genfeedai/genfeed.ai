import { describe, expect, it } from 'vitest';
import { buildSecurityHeaders } from './content-security-policy';

function buildContentSecurityPolicy(
  options: {
    connectOrigins?: readonly (string | undefined)[];
    mediaOrigins?: readonly (string | undefined)[];
  } = {},
): string {
  const policy = buildSecurityHeaders({ ...options, isProduction: true }).find(
    (header) => header.key === 'Content-Security-Policy',
  );
  return policy?.value ?? '';
}

function directive(policy: string, name: string): string[] {
  const entry = policy
    .split('; ')
    .find((candidate) => candidate.startsWith(`${name} `));
  return entry ? entry.slice(name.length + 1).split(' ') : [];
}

describe('buildContentSecurityPolicy', () => {
  it('forbids plugins and restricts base, form and framing to the app', () => {
    const policy = buildContentSecurityPolicy();

    expect(directive(policy, 'object-src')).toEqual(["'none'"]);
    expect(directive(policy, 'base-uri')).toEqual(["'self'"]);
    expect(directive(policy, 'form-action')).toEqual(["'self'"]);
    expect(directive(policy, 'frame-ancestors')).toEqual(["'self'"]);
  });

  it('allows a configured API origin over http and websocket', () => {
    const policy = buildContentSecurityPolicy({
      connectOrigins: ['https://api.selfhost.test/v1', undefined, 'not a url'],
    });

    expect(directive(policy, 'connect-src')).toEqual(
      expect.arrayContaining([
        'https://api.selfhost.test',
        'wss://api.selfhost.test',
      ]),
    );
  });

  it('lets the sign-up captcha load its script and render its frame', () => {
    const policy = buildContentSecurityPolicy();

    expect(directive(policy, 'script-src')).toContain(
      'https://challenges.cloudflare.com',
    );
    expect(directive(policy, 'frame-src')).toContain(
      'https://challenges.cloudflare.com',
    );
  });

  it('keeps the video embeds beside the captcha frame', () => {
    expect(directive(buildContentSecurityPolicy(), 'frame-src')).toEqual(
      expect.arrayContaining([
        'https://www.youtube.com',
        'https://www.tiktok.com',
        'https://www.instagram.com',
      ]),
    );
  });

  it('allows the runtime font file fetch seen in production reports', () => {
    expect(directive(buildContentSecurityPolicy(), 'connect-src')).toContain(
      'https://fonts.gstatic.com',
    );
  });

  it('lets Google Tag Manager load and its Ads tags report', () => {
    const policy = buildContentSecurityPolicy();

    expect(directive(policy, 'script-src')).toContain(
      'https://www.googletagmanager.com',
    );
    expect(directive(policy, 'connect-src')).toEqual(
      expect.arrayContaining([
        'https://www.googletagmanager.com',
        'https://*.google-analytics.com',
        'https://googleads.g.doubleclick.net',
        'https://ad.doubleclick.net',
        'https://pagead2.googlesyndication.com',
      ]),
    );
    expect(directive(policy, 'frame-src')).toContain(
      'https://www.googletagmanager.com',
    );
  });

  it('lets a self-hosted install load media from its own files host', () => {
    const policy = buildContentSecurityPolicy({
      mediaOrigins: ['http://localhost:3012/local', undefined, 'not a url'],
    });

    expect(directive(policy, 'img-src')).toContain('http://localhost:3012');
    expect(directive(policy, 'media-src')).toContain('http://localhost:3012');
    expect(directive(buildContentSecurityPolicy(), 'img-src')).not.toContain(
      'http://localhost:3012',
    );
  });

  it('reports violations to the same-origin report route', () => {
    expect(directive(buildContentSecurityPolicy(), 'report-uri')).toEqual([
      '/api/csp-report',
    ]);
  });
});

describe('buildSecurityHeaders', () => {
  it('enforces the policy in production', () => {
    const headers = buildSecurityHeaders({ isProduction: true });

    expect(headers.map((header) => header.key)).toEqual([
      'X-Content-Type-Options',
      'Referrer-Policy',
      'Permissions-Policy',
      'Content-Security-Policy',
    ]);
  });

  it('no longer ships a report-only policy', () => {
    const headers = buildSecurityHeaders({ isProduction: true });

    expect(headers.map((header) => header.key)).not.toContain(
      'Content-Security-Policy-Report-Only',
    );
  });

  it('leaves the policy out of development builds', () => {
    const headers = buildSecurityHeaders({ isProduction: false });

    expect(headers.map((header) => header.key)).toEqual([
      'X-Content-Type-Options',
      'Referrer-Policy',
      'Permissions-Policy',
    ]);
  });

  it('keeps camera and microphone available for recording', () => {
    const permissions = buildSecurityHeaders({ isProduction: false }).find(
      (header) => header.key === 'Permissions-Policy',
    );

    expect(permissions?.value).toContain('microphone=(self)');
    expect(permissions?.value).toContain('camera=(self)');
  });
});
