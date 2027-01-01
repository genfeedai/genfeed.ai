import { Readable } from 'node:stream';
import { WorkflowEngineExecutorHelperService } from '@api/collections/workflows/services/workflow-engine-executor-helper.service';
import { registerStoryActions } from '@api/collections/workflows/utils/story-actions';
import {
  fitScore,
  radioMix,
  storyEncoder,
} from '@api/collections/workflows/utils/story-audio';
import { pictureBook } from '@api/collections/workflows/utils/story-book';
import { fakeFilesClient } from '@api/services/files-microservice/client/image-process.fixture';
import { generationKindsWithOff } from '@api/shared/services/generation-kind-access/generation-kind-access.testing';
import { IngredientCategory, IngredientStatus } from '@genfeedai/contracts';
import { EDITOR_RENDERER_VERSION } from '@genfeedai/contracts/interfaces';
import { WorkflowEngine } from '@genfeedai/workflows/engine';
import { asConfigService } from '@libs/config/config.mock';
import sharp from 'sharp';
import { describe, expect, it, vi } from 'vitest';

vi.mock(
  '@api/collections/workflows/utils/story-audio',
  async (importOriginal) => ({
    ...(await importOriginal<
      typeof import('@api/collections/workflows/utils/story-audio')
    >()),
    generateSong: async () => Buffer.from('song'),
  }),
);

const tone = (seconds: number): Buffer => {
  const rate = 44100;
  const samples = rate * seconds;
  const wav = Buffer.alloc(44 + samples * 2);
  wav.write('RIFF', 0, 'ascii');
  wav.writeUInt32LE(36 + samples * 2, 4);
  wav.write('WAVEfmt ', 8, 'ascii');
  wav.writeUInt32LE(16, 16);
  wav.writeUInt16LE(1, 20);
  wav.writeUInt16LE(1, 22);
  wav.writeUInt32LE(rate, 24);
  wav.writeUInt32LE(rate * 2, 28);
  wav.writeUInt16LE(2, 32);
  wav.writeUInt16LE(16, 34);
  wav.write('data', 36, 'ascii');
  wav.writeUInt32LE(samples * 2, 40);
  for (let index = 0; index < samples; index++) {
    wav.writeInt16LE(
      Math.round(Math.sin((2 * Math.PI * 440 * index) / rate) * 8000),
      44 + index * 2,
    );
  }
  return wav;
};

type Row = Record<string, unknown>;

/** A Library in memory, behind the real helper the steps save through. */
function buildLibrary(brandId = 'brand') {
  const assets = new Map<string, Row>();
  const labels = new Map<string, unknown>();
  const files = new Map<string, Buffer>();
  const add = (id: string, category: IngredientCategory, s3Key: string) =>
    assets.set(id, {
      brandId,
      category,
      id,
      s3Key,
      status: IngredientStatus.GENERATED,
    });
  const helper = new WorkflowEngineExecutorHelperService(
    asConfigService({ ingredientsEndpoint: 'https://cdn.test/ingredients' }),
    {
      createMediaDocumentsInternal: async (document: Row) => {
        const id = `made-${assets.size}`;
        assets.set(id, { ...document, id });
        return { ingredientData: { id }, metadataData: { id } };
      },
    } as never,
    {
      patch: async (id: string, { label }: Row) => labels.set(id, label),
    } as never,
    {
      findOneSelect: async ({ id }: Row) => assets.get(String(id)) ?? null,
      patchAll: async ({ id, status }: Row, data: Row) => {
        const asset = assets.get(String(id));
        if (asset?.status !== status) return { modifiedCount: 0 };
        assets.set(String(id), { ...asset, ...data });
        return { modifiedCount: 1 };
      },
    } as never,
  );
  const client = {
    ...fakeFilesClient,
    extractMetadataFromUrl: async (): Promise<{ duration?: number }> => ({}),
    getFileFromS3: async (key: string) =>
      Readable.from([files.get(key) ?? Buffer.alloc(0)]),
    getPresignedDownloadUrlForObjectKey: async (key: string, seconds: number) =>
      `https://signed.test/${key}?expires=${seconds}`,
    uploadToS3: async (
      key: string,
      type: string,
      { data }: { data: Buffer },
    ) => {
      files.set(key, data);
      return { s3Key: `ingredients/${type}/${key}` };
    },
  };
  /** The assets a step made, without the ones it was given. */
  const made = () =>
    [...assets.values()].filter(({ id }) => String(id).startsWith('made-'));
  return { add, client, files, helper, labels, made };
}

async function runStoryStep(
  library: ReturnType<typeof buildLibrary>,
  actionId: string,
  parameters: Row,
  { brandId, queue = {} }: { brandId?: string; queue?: Row } = {},
) {
  const engine = new WorkflowEngine();
  registerStoryActions(engine, {
    base: 'https://test.invalid',
    byok: { resolveApiKey: async () => ({ apiKey: 'key' }) } as never,
    fal: {} as never,
    files: library.client as never,
    generationKinds: generationKindsWithOff(),
    helper: library.helper,
    queue: queue as never,
  });
  const run = await engine.execute(
    {
      id: 'workflow',
      versionId: 'v1',
      userId: 'owner',
      organizationId: 'org',
      ...(brandId ? { brandId } : {}),
      lockedNodeIds: [],
      edges: [],
      nodes: [
        {
          id: 'step',
          label: 'step',
          type: 'genfeedAction',
          inputs: [],
          config: { actionId, parameters },
        },
      ],
    },
    { maxRetries: 0 },
  );
  const step = run.nodeResults.get('step');
  return { error: step?.error ?? run.error, output: step?.output };
}

async function buildLibraryWithPicture() {
  const library = buildLibrary();
  library.add('art', IngredientCategory.IMAGE, 'ingredients/images/art');
  library.files.set(
    'art',
    await sharp({
      create: { background: 'red', channels: 3, height: 96, width: 54 },
    })
      .jpeg()
      .toBuffer(),
  );
  return library;
}

describe('what a story step makes', () => {
  it.each([
    {
      action: 'story.poster-overlay',
      category: IngredientCategory.IMAGE,
      folder: 'images',
      link: 'posterUrl',
      parameters: { imageUrl: 'art', title: 'Our story' },
      sourceIds: ['art'],
    },
    {
      action: 'story.picture-book',
      category: IngredientCategory.DOCUMENT,
      folder: 'documents',
      link: 'pdfUrl',
      parameters: {
        pageCount: 12,
        scenes: Array.from({ length: 12 }, () => ({
          imageUrl: 'art',
          narration: 'Snow fell.',
        })),
        title: 'Our story',
      },
      sourceIds: ['art'],
    },
    {
      action: 'story.generate-song',
      category: IngredientCategory.MUSIC,
      folder: 'musics',
      link: 'songUrl',
      parameters: { lyrics: 'La la la' },
      sourceIds: [],
    },
  ])(
    'stays in the Library of the brand: $action',
    async ({ action, category, folder, link, parameters, sourceIds }) => {
      const library = await buildLibraryWithPicture();
      const { error, output } = await runStoryStep(
        library,
        action,
        parameters,
        { brandId: 'brand' },
      );

      expect(error).toBeUndefined();
      const [asset, ...others] = library.made();
      expect(others).toEqual([]);
      expect(asset).toMatchObject({
        brandId: 'brand',
        category,
        organizationId: 'org',
        s3Key: `ingredients/${folder}/${asset?.id}`,
        sourceIds,
        status: IngredientStatus.GENERATED,
      });
      expect(library.files.get(String(asset?.id))?.byteLength).toBeGreaterThan(
        0,
      );
      // The asset's own link, which does not run out.
      expect(output).toEqual({
        id: asset?.id,
        [link]: `https://cdn.test/ingredients/${folder}/${asset?.id}`,
        status: IngredientStatus.GENERATED,
      });
    },
    30000,
  );

  it('goes to the brand of the picture when the workflow has none', async () => {
    const library = await buildLibraryWithPicture();
    const { error } = await runStoryStep(library, 'story.poster-overlay', {
      imageUrl: 'art',
      title: 'Our story',
    });

    expect(error).toBeUndefined();
    expect(library.made()).toEqual([
      expect.objectContaining({ brandId: 'brand' }),
    ]);
  });

  it('is not a song when no brand can keep it', async () => {
    const library = buildLibrary();
    const { error } = await runStoryStep(library, 'story.generate-song', {
      lyrics: 'La la la',
    });

    expect(String(error)).toContain('Choose a brand');
    expect(library.made()).toEqual([]);
  });

  it('is marked failed when its file could not be stored', async () => {
    const library = await buildLibraryWithPicture();
    library.client.uploadToS3 = async () => {
      throw new Error('Storage is down');
    };
    const { error } = await runStoryStep(library, 'story.poster-overlay', {
      imageUrl: 'art',
      title: 'Our story',
    });

    expect(String(error)).toContain('Storage is down');
    expect(library.made()).toEqual([
      expect.objectContaining({ status: IngredientStatus.FAILED }),
    ]);
  });
});

describe('reusable story actions', () => {
  it.each([
    // A picture beside its neighbour, or above it, and the paper around them.
    ['upright', false, [54, 96], [140, 460], [600, 460]],
    ['wide', true, [96, 54], [200, 160], [100, 460]],
  ] as const)(
    'embeds every %s scene in a flattened twelve-page book with a valid cross-reference table',
    async (_shape, isWide, [width, height], picture, paper) => {
      const art = await sharp({
        create: { width, height, channels: 3, background: 'red' },
      })
        .jpeg()
        .toBuffer();
      const pages = Array.from({ length: 24 }, (_, i) => ({
        read: async () => art,
        narration: `Noël & <${i}> in the snow.`,
      }));
      const pdf = await pictureBook(
        fakeFilesClient,
        'Noël & Friends',
        pages,
        12,
        isWide,
      );
      const bytes = pdf.toString('latin1');
      expect(bytes.startsWith('%PDF-1.4')).toBe(true);
      expect(bytes.match(/\/Type \/Page /g)).toHaveLength(12);
      const index = Number(bytes.split('startxref\n')[1].split('\n')[0]);
      expect(bytes.slice(index, index + 4)).toBe('xref');
      for (const [i, row] of bytes
        .slice(index)
        .split('\n')
        .slice(3, 41)
        .entries()) {
        const start = Number(row.slice(0, 10));
        expect(bytes.startsWith(`${i + 1} 0 obj`, start)).toBe(true);
      }
      const first = bytes.indexOf('stream\n') + 7;
      const image = pdf.subarray(first, bytes.indexOf('\nendstream', first));
      const colorAt = async (left: number, top: number) => [
        ...(await sharp(image)
          .extract({ left, top, width: 1, height: 1 })
          .raw()
          .toBuffer()),
      ];
      const [red, green] = await colorAt(picture[0], picture[1]);
      expect(red - green).toBeGreaterThan(200);
      // The paper shows around a scene, never a black bar.
      expect(Math.min(...(await colorAt(paper[0], paper[1])))).toBeGreaterThan(
        200,
      );
    },
    30000,
  );
  it('sets the picture book in a font the files service has installed', async () => {
    const pages: string[] = [];
    await pictureBook(
      {
        ...fakeFilesClient,
        processImage: async (
          ...[input, request]: Parameters<typeof fakeFilesClient.processImage>
        ) => {
          pages.push(input.toString());
          return fakeFilesClient.processImage(input, request);
        },
      } as typeof fakeFilesClient,
      'Noël',
      [
        {
          narration: 'In the snow.',
          read: () =>
            sharp({
              create: {
                width: 54,
                height: 96,
                channels: 3,
                background: '#234',
              },
            })
              .png()
              .toBuffer(),
        },
      ],
      12,
    );
    const fonts = pages.flatMap((page) =>
      [...page.matchAll(/font-family="([^",]+)/g)].map(([, font]) => font),
    );
    expect(fonts).toEqual(['Liberation Serif']);
  });
  it('validates encoder availability and mixes real MP3 with a repeating score when installed', async () => {
    if (!(await storyEncoder())) {
      await expect(radioMix(tone(2), tone(1), 5)).rejects.toThrow(
        'Story audio requires FFmpeg',
      );
      return;
    }
    const mp3 = await radioMix(tone(2), tone(1), 5);
    expect(mp3.toString('ascii', 0, 3)).toBe('ID3');
    expect(mp3.byteLength).toBeGreaterThan(75000);
    expect(mp3.subarray(0, 4096).includes('TCOP')).toBe(false);
    const credited = await radioMix(
      tone(2),
      tone(1),
      5,
      'Music: “Jul” by Scott Buckley, CC BY 4.0',
    );
    // The ID3 header leads the file; TCOP is its copyright frame.
    const tags = credited.subarray(0, 4096);
    expect(tags.includes('TCOP')).toBe(true);
    expect(tags.includes('Music: “Jul” by Scott Buckley, CC BY 4.0')).toBe(
      true,
    );
  }, 20000);
  it('loops a short carol to the film length and rejects impossible lengths', async () => {
    await expect(fitScore(tone(1), 2)).rejects.toThrow('Invalid score length');
    if (!(await storyEncoder())) {
      await expect(fitScore(tone(1), 12)).rejects.toThrow(
        'Story audio requires FFmpeg',
      );
      return;
    }
    const mp3 = await fitScore(tone(1), 12);
    expect(mp3.toString('ascii', 0, 3)).toBe('ID3');
    // 12 s at 160 kbit/s is about 240 kB; one unlooped second would be ~20 kB.
    expect(mp3.byteLength).toBeGreaterThan(200000);
  }, 20000);
  it('rejects a tenant poster before reading another brand’s source', async () => {
    const engine = new WorkflowEngine();
    const read = vi.fn(async () => Readable.from([]));
    registerStoryActions(engine, {
      generationKinds: generationKindsWithOff(),
      helper: {
        requireMediaAsset: async () => ({ brandId: 'other' }),
      } as never,
      files: { getFileFromS3: read } as never,
      base: 'https://test.invalid',
      queue: {} as never,
    });
    const result = await engine.execute(
      {
        id: 'workflow',
        versionId: 'v1',
        userId: 'owner',
        organizationId: 'org',
        brandId: 'brand',
        lockedNodeIds: [],
        edges: [],
        nodes: [
          {
            id: 'p',
            label: 'poster',
            type: 'genfeedAction',
            inputs: [],
            config: {
              actionId: 'story.poster-overlay',
              parameters: { title: 'Title', imageUrl: 'asset' },
            },
          },
        ],
      },
      { maxRetries: 0 },
    );
    expect(result.status).toBe('failed');
    expect(read).not.toHaveBeenCalled();
  });
  it.each([
    [undefined, 'portrait'],
    ['9:16', 'portrait'],
    ['16:9', 'landscape'],
  ])(
    'joins the shots of a %s film into one %s film and takes no picture',
    async (aspectRatio, format) => {
      const films: Record<string, string[]> = {};
      const library = buildLibrary();
      library.client.extractMetadataFromUrl = async () => ({ duration: 7.04 });
      const each = <T>(make: (index: number) => T) =>
        Array.from({ length: 2 }, (_, i) => make(i));
      library.add(
        'score',
        IngredientCategory.MUSIC,
        'ingredients/musics/score',
      );
      each((i) => {
        library.add(
          `voice-${i}`,
          IngredientCategory.VOICE,
          `ingredients/voices/voice-${i}`,
        );
        library.add(
          `shot-${i}`,
          IngredientCategory.VIDEO,
          `ingredients/videos/shot-${i}`,
        );
      });
      let stored = '';
      const queue = {
        processVideo: async ({
          id,
          ingredientId,
          params,
        }: {
          id: string;
          ingredientId: string;
          params: {
            assetManifest: { ingredientUrl: string; type: string }[];
            snapshot: { settings: { format: string } };
          };
        }) => {
          stored = `ingredients/videos/${ingredientId}`;
          films[params.snapshot.settings.format] = params.assetManifest
            .filter(({ type }) => type === 'video')
            .map(({ ingredientUrl }) => ingredientUrl.split('/').at(-1) ?? '');
          return { jobId: id };
        },
        waitForJob: async () => ({
          durationFrames: 720,
          durationSeconds: 30,
          fps: 24,
          height: 1920,
          rendererVersion: EDITOR_RENDERER_VERSION,
          s3Key: stored,
          size: 1,
          url: 'https://test.invalid/film.mp4',
          width: 1080,
        }),
      };
      const { error, output } = await runStoryStep(
        library,
        'story.compose-film',
        {
          musicUrl: 'score',
          names: 'Anna, Tom',
          narration: each((i) => ({ audioUrl: `voice-${i}`, duration: 4 })),
          clips: each((i) => ({ videoUrl: `shot-${i}` })),
          title: 'Our story',
          ...(aspectRatio ? { aspectRatio } : {}),
        },
        { brandId: 'brand', queue },
      );
      expect(error).toBeUndefined();
      expect(films).toEqual({ [format]: each((i) => `shot-${i}`) });
      const [film, ...others] = library.made();
      expect(others).toEqual([]);
      expect(film).toMatchObject({
        category: IngredientCategory.VIDEO,
        s3Key: `ingredients/videos/${film?.id}`,
        sourceIds: ['voice-0', 'voice-1', 'shot-0', 'shot-1', 'score'],
        status: IngredientStatus.GENERATED,
      });
      expect(library.labels.get(String(film?.id))).toBe('Our story');
      expect(output).toEqual({
        id: film?.id,
        status: IngredientStatus.GENERATED,
        videoUrl: `https://cdn.test/ingredients/videos/${film?.id}`,
      });
    },
  );
});
