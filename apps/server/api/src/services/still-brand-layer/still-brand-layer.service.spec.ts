import { StillBrandLayerListener } from '@api/services/still-brand-layer/still-brand-layer.listener';
import { StillBrandLayerService } from '@api/services/still-brand-layer/still-brand-layer.service';
import { IngredientStatus } from '@genfeedai/contracts';
import { describe, expect, it, vi } from 'vitest';

const { readVersionedBytes } = vi.hoisted(() => ({
  readVersionedBytes: vi.fn(async () => ({ bytes: new Uint8Array([1, 2]) })),
}));
vi.mock('@genfeedai/storage', () => ({
  createStorageProvider: () => ({ readVersionedBytes }),
  STORAGE_READ_MAX_BYTES: 100,
}));

const SIGNATURE = {
  logoStorageKey: 'logos/dark.png',
  opacity: 1,
  position: 'bottom-right',
  scale: 0.1,
};

function build(
  options: {
    lightLogo?: string;
    request?: Record<string, unknown>;
    signature?: Record<string, unknown> | null;
    render?: () => Promise<{ storageKey: string }>;
    upload?: () => Promise<Record<string, unknown>>;
  } = {},
) {
  const clean = {
    brandId: 'brand-1',
    generationHarness: {
      brandPalette: { colors: ['#fff'] },
      enhancedPrompt: 'a croissant',
      ...(options.request
        ? {
            brandLayer: { ...options.request, status: 'pending', version: 1 },
          }
        : {}),
    } as Record<string, unknown>,
    id: 'image-1',
    s3Key: 'images/image-1.png',
    status: IngredientStatus.GENERATED,
    userId: 'user-1',
  };
  const findFirst = vi.fn(
    async ({ where }: { where: { organizationId: string } }) =>
      where.organizationId === 'org-1' ? { ...clean } : null,
  );
  const updateMany = vi.fn(
    async ({
      data,
      where,
    }: {
      data: { generationHarness: Record<string, unknown> };
      where: { generationHarness: { equals: unknown } };
    }) => {
      if (
        JSON.stringify(where.generationHarness.equals) !==
        JSON.stringify(clean.generationHarness)
      )
        return { count: 0 };
      clean.generationHarness = data.generationHarness;
      return { count: 1 };
    },
  );
  const signature =
    options.signature === undefined ? SIGNATURE : options.signature;
  const resolveCoverStyle = vi.fn(
    async (_brand: string, _org: string, variant?: string) => ({
      ...(signature
        ? {
            signature:
              variant === 'light' && options.lightLogo
                ? { ...signature, logoStorageKey: options.lightLogo }
                : signature,
          }
        : {}),
      title: { fontFamily: 'Zodiak' },
    }),
  );
  const files = {
    uploadToS3: vi.fn(
      options.upload ??
        (async () => ({
          height: 20,
          s3Key: 'images/copy-1.png',
          size: 2,
          width: 10,
        })),
    ),
    watermarkExport: vi.fn(
      options.render ?? (async () => ({ storageKey: 'exports/x.png' })),
    ),
  };
  const images = { patch: vi.fn(async () => undefined) };
  const metadata = { patch: vi.fn(async () => undefined) };
  const shared = {
    createMediaDocumentsInternal: vi.fn(async () => ({
      ingredientData: { id: 'copy-1' },
      metadataData: { id: 'metadata-1' },
    })),
  };
  const logger = { error: vi.fn() };
  const service = new StillBrandLayerService(
    { ingredient: { findFirst, updateMany } } as never,
    { resolveCoverStyle } as never,
    files as never,
    images as never,
    metadata as never,
    shared as never,
    logger as never,
  );
  return { clean, files, images, logger, service, shared };
}

describe('StillBrandLayerService', () => {
  it('lays the logo and headline over a copy and links the two', async () => {
    const f = build({ request: { headline: 'Open on Sunday', logo: true } });
    const { s3Key, status } = f.clean;

    await f.service.apply('org-1', 'image-1');

    expect(f.files.watermarkExport).toHaveBeenCalledWith({
      category: 'images',
      // The headline takes the bottom edge, so the logo moves up.
      layers: [{ ...SIGNATURE, position: 'top-right' }],
      storageKey: 'images/image-1.png',
      title: {
        style: { fontFamily: 'Zodiak', placement: 'bottom' },
        text: 'Open on Sunday',
      },
    });
    expect(f.clean.generationHarness.brandLayer).toEqual({
      headline: 'Open on Sunday',
      ingredientId: 'copy-1',
      logo: true,
      status: 'applied',
      version: 1,
    });
    expect(f.clean).toMatchObject({ s3Key, status });
    const [copy] = f.shared.createMediaDocumentsInternal.mock
      .calls[0] as unknown as [Record<string, unknown>];
    expect(copy).toMatchObject({
      brandId: 'brand-1',
      generationHarness: {
        brandLayer: {
          layerHash: expect.stringMatching(/^sha256:[0-9a-f]{64}$/),
          sourceIngredientId: 'image-1',
          status: 'applied',
        },
        enhancedPrompt: 'a croissant',
      },
      organizationId: 'org-1',
      parentId: 'image-1',
    });
    expect(copy.generationHarness).not.toHaveProperty('brandPalette');
    expect(f.images.patch).toHaveBeenCalledExactlyOnceWith(
      'copy-1',
      expect.objectContaining({
        s3Key: 'images/copy-1.png',
        status: IngredientStatus.GENERATED,
      }),
    );
  });

  it('offers the light logo and leaves a logo on its own where the kit puts it', async () => {
    const f = build({ lightLogo: 'logos/light.png', request: { logo: true } });

    await f.service.apply('org-1', 'image-1');

    expect(f.files.watermarkExport).toHaveBeenCalledWith({
      category: 'images',
      layers: [{ ...SIGNATURE, lightLogoStorageKey: 'logos/light.png' }],
      storageKey: 'images/image-1.png',
    });
  });

  it('still sets the headline when the kit has no logo, and says so', async () => {
    const f = build({
      request: { headline: 'Open on Sunday', logo: true },
      signature: { position: 'bottom-right', text: '@brand' },
    });

    await f.service.apply('org-1', 'image-1');

    expect(f.files.watermarkExport).toHaveBeenCalledWith(
      expect.objectContaining({ layers: [] }),
    );
    expect(f.clean.generationHarness.brandLayer).toMatchObject({
      ingredientId: 'copy-1',
      reason: 'no_brand_logo',
      status: 'applied',
    });
  });

  it('makes no copy when only a logo was asked for and there is none', async () => {
    const f = build({ request: { logo: true }, signature: null });

    await f.service.apply('org-1', 'image-1');

    expect(f.shared.createMediaDocumentsInternal).not.toHaveBeenCalled();
    expect(f.clean.generationHarness.brandLayer).toMatchObject({
      reason: 'no_brand_logo',
      status: 'failed',
    });
  });

  it('leaves the clean picture delivered when the layer cannot be rendered', async () => {
    const f = build({
      render: async () => {
        throw new Error('renderer down');
      },
      request: { logo: true },
    });

    await f.service.apply('org-1', 'image-1');

    expect(f.images.patch).not.toHaveBeenCalled();
    expect(f.clean.status).toBe(IngredientStatus.GENERATED);
    expect(f.clean.generationHarness.brandLayer).toEqual({
      logo: true,
      reason: 'render_failed',
      status: 'failed',
      version: 1,
    });
  });

  it('marks the copy failed when its file cannot be saved', async () => {
    const f = build({ request: { logo: true }, upload: async () => ({}) });

    await f.service.apply('org-1', 'image-1');

    expect(f.images.patch).toHaveBeenCalledExactlyOnceWith('copy-1', {
      status: IngredientStatus.FAILED,
    });
    expect(f.clean.generationHarness.brandLayer).not.toHaveProperty(
      'ingredientId',
    );
  });

  it('makes one copy when the delivery event arrives twice', async () => {
    const f = build({ request: { logo: true } });

    await Promise.all([
      f.service.apply('org-1', 'image-1'),
      f.service.apply('org-1', 'image-1'),
    ]);
    await f.service.apply('org-1', 'image-1');

    expect(f.shared.createMediaDocumentsInternal).toHaveBeenCalledTimes(1);
  });

  it('does nothing for another organization or a still that asked for no layer', async () => {
    const other = build({ request: { logo: true } });
    const plain = build();

    await other.service.apply('org-2', 'image-1');
    await plain.service.apply('org-1', 'image-1');

    expect(other.files.watermarkExport).not.toHaveBeenCalled();
    expect(other.clean.generationHarness.brandLayer).toMatchObject({
      status: 'pending',
    });
    expect(plain.files.watermarkExport).not.toHaveBeenCalled();
  });
});

describe('StillBrandLayerListener', () => {
  const event = { ingredientId: 'image-1', organizationId: 'org-1' };

  it('lays the brand over a delivered output only', async () => {
    const apply = vi.fn(async () => undefined);
    const listener = new StillBrandLayerListener(
      { apply } as never,
      { error: vi.fn() } as never,
    );

    await listener.handleOutputTerminal({
      ...event,
      outcome: 'released',
    } as never);
    expect(apply).not.toHaveBeenCalled();

    await listener.handleOutputTerminal({
      ...event,
      outcome: 'settled',
    } as never);
    expect(apply).toHaveBeenCalledWith('org-1', 'image-1');
  });

  it('never throws into the billing step', async () => {
    const listener = new StillBrandLayerListener(
      { apply: vi.fn().mockRejectedValue(new Error('down')) } as never,
      { error: vi.fn() } as never,
    );

    await expect(
      listener.handleOutputTerminal({ ...event, outcome: 'settled' } as never),
    ).resolves.toBeUndefined();
  });
});
