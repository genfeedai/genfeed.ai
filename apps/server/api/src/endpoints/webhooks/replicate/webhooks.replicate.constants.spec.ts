import {
  describeRejectedReplicateOutputHost,
  isAllowedReplicateOutputUrl,
} from '@api/endpoints/webhooks/replicate/webhooks.replicate.constants';

describe('isAllowedReplicateOutputUrl', () => {
  it.each([
    'https://replicate.delivery/pbxt/abc/out-0.png',
    'https://pbxt.replicate.delivery/abc/out-0.png',
    'https://tjzk.replicate.delivery/models/x.mp4',
    'https://replicate.com/api/models/x',
    'https://api.replicate.com/v1/files/x',
    'https://ai-gateway-outputs.0d37909e38d3e99c29fa2cd343ac421a.r2.cloudflarestorage.com/out-0.webp?X-Amz-Signature=abc',
  ])('accepts the Replicate-owned host %s', (url) => {
    expect(isAllowedReplicateOutputUrl(url)).toBe(true);
  });

  it.each([
    ['a foreign host', 'https://evil.example.com/payload.png'],
    ['the EC2 metadata endpoint', 'https://169.254.169.254/latest/meta-data/'],
    ['an internal service', 'https://api.genfeed.internal/v1/admin'],
    ['loopback', 'https://127.0.0.1:3010/v1/users'],
  ])('rejects %s', (_label, url) => {
    expect(isAllowedReplicateOutputUrl(url)).toBe(false);
  });

  it('rejects plain http even on an allowed host', () => {
    expect(
      isAllowedReplicateOutputUrl('http://replicate.delivery/pbxt/out.png'),
    ).toBe(false);
  });

  it('rejects a suffix-shaped lookalike domain', () => {
    // `endsWith('replicate.delivery')` alone would accept this.
    expect(
      isAllowedReplicateOutputUrl('https://notreplicate.delivery/out.png'),
    ).toBe(false);
    expect(
      isAllowedReplicateOutputUrl(
        'https://replicate.delivery.evil.com/out.png',
      ),
    ).toBe(false);
  });

  it.each([
    'https://other-bucket.0d37909e38d3e99c29fa2cd343ac421a.r2.cloudflarestorage.com/out.png',
    'https://ai-gateway-outputs.ffffffffffffffffffffffffffffffff.r2.cloudflarestorage.com/out.png',
    'https://evil.r2.cloudflarestorage.com/out.png',
    'https://x.ai-gateway-outputs.0d37909e38d3e99c29fa2cd343ac421a.r2.cloudflarestorage.com/out.png',
    'http://ai-gateway-outputs.0d37909e38d3e99c29fa2cd343ac421a.r2.cloudflarestorage.com/out.png',
  ])('rejects any other Cloudflare R2 host %s', (url) => {
    expect(isAllowedReplicateOutputUrl(url)).toBe(false);
  });

  it('rejects non-http schemes', () => {
    expect(isAllowedReplicateOutputUrl('file:///etc/passwd')).toBe(false);
    expect(isAllowedReplicateOutputUrl('data:text/plain;base64,aGVsbG8=')).toBe(
      false,
    );
  });

  it.each([undefined, null, '', 42, {}, ['https://replicate.delivery/x']])(
    'rejects the non-URL value %s',
    (value) => {
      expect(isAllowedReplicateOutputUrl(value)).toBe(false);
    },
  );

  it('ignores host casing', () => {
    expect(
      isAllowedReplicateOutputUrl('https://PBXT.Replicate.Delivery/out.png'),
    ).toBe(true);
  });
});

describe('describeRejectedReplicateOutputHost', () => {
  it.each([
    [
      'https://cdn.example.test/signed/out.png?token=secret',
      'https://cdn.example.test',
    ],
    ['http://169.254.169.254/latest/meta-data', 'http://169.254.169.254'],
    ['not a url', 'unparseable'],
  ])('names only the scheme and host of %s', (url, expected) => {
    expect(describeRejectedReplicateOutputHost(url)).toBe(expected);
  });
});
