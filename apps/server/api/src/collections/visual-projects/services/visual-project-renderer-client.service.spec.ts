import { createHash } from 'node:crypto';
import { VisualProjectRendererClientService } from '@api/collections/visual-projects/services/visual-project-renderer-client.service';
import { VISUAL_CODE_RENDERER_VERSION } from '@genfeedai/contracts/constants';
import { afterEach, describe, expect, it, vi } from 'vitest';

type RendererConfigurationValue = string | boolean | number | undefined;
interface RendererConfigurationFixture {
  VISUAL_CODE_RENDERER_ENABLED: RendererConfigurationValue;
  VISUAL_CODE_RENDERER_URL: RendererConfigurationValue;
  VISUAL_CODE_RENDERER_TOKEN: RendererConfigurationValue;
  VISUAL_CODE_RENDER_CREDITS_PER_SECOND: RendererConfigurationValue;
}
interface InvalidRendererConfigurationCase {
  key: 'VISUAL_CODE_RENDERER_URL' | 'VISUAL_CODE_RENDERER_TOKEN';
  value: RendererConfigurationValue;
}

function fixture(overrides: Partial<RendererConfigurationFixture> = {}) {
  const values: RendererConfigurationFixture = {
    VISUAL_CODE_RENDERER_ENABLED: 'true',
    VISUAL_CODE_RENDERER_URL: 'https://renderer.example.test',
    VISUAL_CODE_RENDERER_TOKEN: 'fixture-token',
    VISUAL_CODE_RENDER_CREDITS_PER_SECOND: '0.01',
    ...overrides,
  };
  const service = new VisualProjectRendererClientService({
    get: (key: keyof RendererConfigurationFixture) => values[key],
  } as never);
  const fetchMock = vi.fn<typeof fetch>().mockResolvedValue(
    new Response(
      JSON.stringify({
        isReady: true,
        rendererVersion: VISUAL_CODE_RENDERER_VERSION,
      }),
      { headers: { 'content-type': 'application/json' } },
    ),
  );
  vi.stubGlobal('fetch', fetchMock);
  return { service, fetchMock };
}

const invalidConfigurationKeys: InvalidRendererConfigurationCase['key'][] = [
  'VISUAL_CODE_RENDERER_URL',
  'VISUAL_CODE_RENDERER_TOKEN',
];
const invalidConfigurations: InvalidRendererConfigurationCase[] =
  invalidConfigurationKeys.flatMap((key) =>
    [undefined, '', true, 1].map((value) => ({ key, value })),
  );

afterEach(() => vi.unstubAllGlobals());

describe('visual-renderer-config-strings', () => {
  it.each(invalidConfigurations)(
    'rejects $key=$value before network access',
    async ({ key, value }) => {
      const { service, fetchMock } = fixture({ [key]: value });
      expect(() => service.configuration()).toThrow(
        'visual_code_renderer_unavailable',
      );
      expect(await service.availability()).toEqual({
        isAvailable: false,
        unavailableReason: 'visual_code_renderer_unavailable',
        creditsPerSecond: null,
      });
      expect(fetchMock).not.toHaveBeenCalled();
    },
  );

  it.each([undefined, 'false', false])(
    'stays unavailable with enabled=%s even with valid endpoint credentials',
    async (enabled) => {
      const { service, fetchMock } = fixture({
        VISUAL_CODE_RENDERER_ENABLED: enabled,
      });
      expect(await service.availability()).toEqual({
        isAvailable: false,
        unavailableReason: 'visual_code_renderer_unavailable',
        creditsPerSecond: null,
      });
      expect(fetchMock).not.toHaveBeenCalled();
    },
  );

  it.each([
    'https://renderer.example.test',
    'http://localhost:4321',
    'http://127.0.0.1:4321',
    'http://[::1]:4321',
  ])(
    'accepts the configured origin %s without following redirects',
    async (endpoint) => {
      const { service, fetchMock } = fixture({
        VISUAL_CODE_RENDERER_URL: endpoint,
      });
      expect(service.configuration()).toEqual({
        endpoint,
        token: 'fixture-token',
        rate: 0.01,
      });
      expect(await service.availability()).toEqual({
        isAvailable: true,
        unavailableReason: null,
        creditsPerSecond: 0.01,
      });
      expect(fetchMock).toHaveBeenCalledOnce();
      expect(fetchMock).toHaveBeenCalledWith(
        `${endpoint}/health`,
        expect.objectContaining({
          method: 'GET',
          redirect: 'error',
          headers: {
            authorization: 'Bearer fixture-token',
            'content-type': 'application/json',
          },
          signal: expect.any(AbortSignal),
        }),
      );
    },
  );

  const credentialEndpoint = new URL('https://renderer.example.test');
  credentialEndpoint.username = 'fixture-user';
  credentialEndpoint.password = 'fixture-password';

  it.each([
    credentialEndpoint.href,
    'https://renderer.example.test/path',
    'https://renderer.example.test?query=1',
    'https://renderer.example.test#fragment',
    'http://renderer.example.test',
  ])(
    'rejects a non-origin or unsafe URL %s before fetching',
    async (endpoint) => {
      const { service, fetchMock } = fixture({
        VISUAL_CODE_RENDERER_URL: endpoint,
      });
      expect(() => service.configuration()).toThrow(
        'visual_code_renderer_configuration_invalid',
      );
      expect((await service.availability()).isAvailable).toBe(false);
      expect(fetchMock).not.toHaveBeenCalled();
    },
  );

  it.each(['-1', 'NaN', 'Infinity'])(
    'preserves fail-closed finite nonnegative rate validation for %s',
    async (rate) => {
      const { service, fetchMock } = fixture({
        VISUAL_CODE_RENDER_CREDITS_PER_SECOND: rate,
      });
      expect(() => service.configuration()).toThrow(
        'visual_code_renderer_unavailable',
      );
      expect((await service.availability()).isAvailable).toBe(false);
      expect(fetchMock).not.toHaveBeenCalled();
    },
  );
});

describe('renderer result shape', () => {
  const still = (frame: number) => ({
    format: 'png',
    width: 640,
    height: 360,
    frame,
    bytes: 'cG5n',
  });
  const result = {
    rendererVersion: VISUAL_CODE_RENDERER_VERSION,
    media: [0, 14, 15, 29].map(still),
    diagnostics: [],
    motion: { stillSpans: [{ startFrame: 16, endFrame: 29 }], cuts: [15] },
  };

  /** Runs one preview against a renderer that answers with `body`. */
  async function execute(body: unknown) {
    const { service, fetchMock } = fixture();
    fetchMock.mockImplementation(async (request, options) => {
      const url = String(request);
      if (url.endsWith('/result')) {
        const payload = Buffer.from(JSON.stringify(body));
        const header = Buffer.alloc(4);
        header.writeUInt32BE(payload.length);
        return new Response(new Uint8Array(Buffer.concat([header, payload])));
      }
      const input = JSON.parse(String(options?.body));
      return Response.json({
        id: input.id,
        inputHash: createHash('sha256')
          .update(String(options?.body))
          .digest('hex'),
        sourceHash: createHash('sha256').update(input.sourceCode).digest('hex'),
        status: 'completed',
        startedAt: 1,
        finishedAt: 2,
        computeSeconds: 1,
      });
    });
    return service.execute(
      {
        id: 'preview-0',
        mode: 'preview',
        sourceCode: 'export const VisualComposition = () => null;',
        props: {},
        settings: { width: 640, height: 360, fps: 30, durationFrames: 30 },
        assets: [],
        outputs: [{ format: 'mp4' }],
      },
      async () => false,
    );
  }

  it('passes on a preview with its frame numbers and movement report', async () => {
    expect((await execute(result)).result).toEqual(result);
  });

  it.each([
    ['without a movement report', { ...result, motion: undefined }],
    [
      'whose still span runs past the composition',
      {
        ...result,
        motion: { stillSpans: [{ startFrame: 16, endFrame: 30 }], cuts: [] },
      },
    ],
    ['that skips the last frame', { ...result, media: [0, 14, 15].map(still) }],
  ])('refuses a preview %s', async (_label, body) => {
    await expect(execute(body)).rejects.toThrow(
      'visual_renderer_invalid_result',
    );
  });
});
