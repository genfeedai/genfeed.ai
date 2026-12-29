import { downloadPublisherAttachment } from '@api/services/integrations/_shared/publisher-media-download.util';
import { safeFetch } from '@libs/security/destination-guard';

vi.mock('@libs/security/destination-guard', async (importOriginal) => {
  const actual =
    await importOriginal<typeof import('@libs/security/destination-guard')>();
  return { ...actual, safeFetch: vi.fn() };
});

const request = {
  configuredMediaUrl: 'http://files:3000',
  maxBytes: 2 * 1024 * 1024,
  providerName: 'Bluesky',
  timeoutMs: 30_000,
  url: 'https://media.example.com/image.png',
};

describe('downloadPublisherAttachment', () => {
  const fetchMock = vi.mocked(safeFetch);

  beforeEach(() => {
    fetchMock.mockReset();
  });

  it('returns the body and its content type', async () => {
    fetchMock.mockResolvedValue(
      new Response('media', { headers: { 'content-type': 'image/png' } }),
    );

    await expect(downloadPublisherAttachment(request)).resolves.toEqual({
      buffer: Buffer.from('media'),
      contentType: 'image/png',
    });
  });

  it('refuses a declared size over the limit', async () => {
    fetchMock.mockResolvedValue(
      new Response('x', {
        headers: { 'content-length': String(request.maxBytes + 1) },
      }),
    );

    await expect(downloadPublisherAttachment(request)).rejects.toThrow(
      'Bluesky media could not be downloaded within the 2 MB limit',
    );
  });

  it('stops a body that outgrows the limit while streaming', async () => {
    fetchMock.mockResolvedValue(
      new Response(new Uint8Array(request.maxBytes + 1)),
    );

    await expect(downloadPublisherAttachment(request)).rejects.toThrow(
      'Bluesky media exceeds the 2 MB limit',
    );
  });

  it('refuses a failed response', async () => {
    fetchMock.mockResolvedValue(new Response('gone', { status: 404 }));

    await expect(downloadPublisherAttachment(request)).rejects.toThrow(
      'Bluesky media could not be downloaded within the 2 MB limit',
    );
  });

  it('never follows a redirect and keeps private hosts to the media origin', async () => {
    fetchMock.mockImplementation(async () => new Response('media'));

    await downloadPublisherAttachment(request);
    await downloadPublisherAttachment({
      ...request,
      url: 'http://files:3000/image.png',
    });

    expect(fetchMock.mock.calls.map((call) => call[2])).toEqual([
      { allowedSchemes: ['http:', 'https:'], maxRedirects: 0 },
      {
        allowedOrigins: ['http://files:3000'],
        allowedSchemes: ['http:', 'https:'],
        allowPrivateNetwork: true,
        maxRedirects: 0,
      },
    ]);
  });
});
