import { generateKeyPairSync } from 'node:crypto';
import { IngredientsService } from '@api/collections/ingredients/services/ingredients.service';
import { MetadataService } from '@api/collections/metadata/services/metadata.service';
import { DEFAULT_TEXT_MODEL } from '@api/constants/default-text-model.constant';
import type { ByokService } from '@api/services/byok/byok.service';
import type { FilesClientService } from '@api/services/files-microservice/client/files-client.service';
import type { ElevenLabsService } from '@api/services/integrations/elevenlabs/services/elevenlabs.service';
import type { ReplicateService } from '@api/services/integrations/replicate/services/replicate.service';
import { MediaLocalizationService } from '@api/services/media-localization/media-localization.service';
import { MediaUrlService } from '@api/services/media-urls/media-url.service';
import type { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import { SharedService } from '@api/shared/services/shared/shared.service';
import {
  createInMemoryPrisma,
  createInMemoryTables,
  type Row,
} from '@api/shared/testing/in-memory-tables';
import { getActionDefinition } from '@genfeedai/actions';
import { ByokProvider } from '@genfeedai/contracts';
import { compileActionContract } from '@genfeedai/workflows/engine';
import { createMockLogger } from '@libs/logger/logger.mock';
import type { MediaUrlConfig } from '@libs/media/media-url.util';
import type { ModuleRef } from '@nestjs/core';
import { describe, expect, it, vi } from 'vitest';

vi.unmock('@genfeedai/prisma');

// The Library refuses ownership IDs that are not shaped like database IDs.
const ORG = 'corganization000000000001';
const OTHER_ORG = 'corganization000000000002';
const BRAND = 'cbrand0000000000000000001';
const USER = 'cuser00000000000000000001';
const VIDEO = 'cvideo0000000000000000001';

const request = {
  organizationId: ORG,
  targetLanguage: 'es',
  userId: USER,
  videoId: VIDEO,
  voiceId: 'voice',
};
const TRANSCRIPT = [
  { end: 4, start: 1, text: 'Hello.' },
  { end: 14, start: 10, text: 'Try Genfeed.' },
];

type Speech = {
  language: unknown;
  text: string;
  voice: string;
  voiceKey: unknown;
};

/**
 * The Library services and tables are real. File storage and the speech, text
 * and separation providers are fakes.
 */
function createWorld(cdn: MediaUrlConfig = { cdnUrl: 'https://cdn.example' }) {
  const tables = createInMemoryTables({
    defaults: { ingredient: { brandId: BRAND, organizationId: ORG } },
    relations: {
      ingredient: {
        metadata: { from: 'metadataId', table: 'metadata', to: 'id' },
      },
    },
  });
  const prisma = createInMemoryPrisma(tables) as PrismaService;
  const logger = createMockLogger();
  const services = new Map<unknown, unknown>();
  const moduleRef = {
    get: (token: unknown) => services.get(token),
  } as unknown as ModuleRef;
  const ingredients = new IngredientsService(prisma, logger, moduleRef);
  const metadata = new MetadataService(prisma, logger);
  services.set(IngredientsService, ingredients);
  services.set(MetadataService, metadata);

  const world = {
    /** Runs while the finished audio is assembled. */
    assemble: (): { duration: number; publicUrl?: string; s3Key: string } => ({
      duration: 30,
      publicUrl: 'https://cdn.example/audio.wav',
      s3Key: 'ingredients/audios/audio.wav',
    }),
    /** What storage says about a file, by its address. */
    measure: (url: string): { duration?: number; hasAudio?: boolean } =>
      url.includes('speech.mp3')
        ? { duration: 2 }
        : { duration: 30, hasAudio: true },
    remove: (_key: string): void => {},
    separate: (): string => 'https://provider.example/background.wav',
    segments: TRANSCRIPT as unknown,
    store: (): { publicUrl?: string; s3Key?: string } => ({
      publicUrl: 'https://cdn.example/background.wav',
      s3Key: 'ingredients/musics/audio.wav',
    }),
    translate: (): string => 'Hola.',
    keys: new Set<string>(Object.values(ByokProvider)),
  };
  /** What reached the providers and storage. */
  const sent = {
    assembled: [] as Array<{
      durationSeconds: number;
      segments: Array<{
        audioUrl: string;
        endSeconds: number;
        startSeconds: number;
      }>;
    }>,
    measured: [] as string[],
    removed: [] as string[],
    separated: [] as unknown[][],
    signed: [] as string[][],
    speech: [] as Speech[],
    temporary: [] as string[],
    transcribed: [] as unknown[],
    translations: [] as Array<{
      key: unknown;
      model: unknown;
      prompt: string;
    }>,
    uploads: [] as unknown[][],
  };

  const service = new MediaLocalizationService(
    ingredients,
    metadata,
    new SharedService(moduleRef),
    {
      assembleSpeech: async (job: (typeof sent.assembled)[number]) => {
        sent.assembled.push(job);
        return world.assemble();
      },
      deleteStoredObject: async (key: string) => {
        sent.removed.push(key);
        world.remove(key);
      },
      extractMetadataFromUrl: async (url: string) => {
        sent.measured.push(url);
        return world.measure(url);
      },
      getPresignedDownloadUrl: async (key: string, type: string) => {
        sent.signed.push([key, type]);
        return 'https://cdn.example/video.mp4';
      },
      uploadToS3: async (...args: unknown[]) => {
        sent.uploads.push(args);
        return world.store();
      },
    } as unknown as FilesClientService,
    {
      generateTextCompletionSync: async (
        model: string,
        input: { prompt: string },
        key: unknown,
      ) => {
        sent.translations.push({ key, model, prompt: input.prompt });
        return world.translate();
      },
      separateDialogue: async (...args: unknown[]) => {
        sent.separated.push(args);
        return { backgroundUrl: world.separate() };
      },
      transcribeAudio: async (_input: unknown, key: unknown) => {
        sent.transcribed.push(key);
        return {
          language: 'en',
          segments: world.segments,
          text: 'Hello. Try Genfeed.',
        };
      },
    } as unknown as ReplicateService,
    {
      generateAndUploadAudio: async (
        voice: string,
        text: string,
        id: string,
        _organizationId: string,
        _userId: string,
        voiceKey: unknown,
        options: { languageCode: string },
      ) => {
        sent.temporary.push(`ingredients/musics/${id}`);
        sent.speech.push({
          language: options.languageCode,
          text,
          voice,
          voiceKey,
        });
        return { audioUrl: 'https://cdn.example/speech.mp3', duration: 2 };
      },
      getSpeechModelId: () => 'eleven_multilingual_v2',
    } as unknown as ElevenLabsService,
    {
      resolveApiKey: async (organizationId: string, provider: string) =>
        organizationId === ORG && world.keys.has(provider)
          ? { apiKey: `${provider}-key` }
          : undefined,
    } as unknown as ByokService,
    new MediaUrlService({ mediaUrlConfig: cdn } as never),
  );

  const source = tables.insert('ingredient', {
    category: 'VIDEO',
    id: VIDEO,
    status: 'UPLOADED',
  });

  return {
    output: () =>
      tables.table('ingredient').find((row) => row !== source) as Row,
    rows: (table: string) => tables.table(table),
    sent,
    service,
    source,
    world,
  };
}

const localizationOf = (row: Row) =>
  (row.providerData as { localization: Row }).localization;

const METHODS = ['localize', 'separateDialogue'] as const;

describe('MediaLocalizationService', () => {
  it.each<[string, Row]>([
    ['of another organization', { organizationId: OTHER_ORG }],
    ['that was deleted', { isDeleted: true }],
    ['still processing', { status: 'PROCESSING' }],
    ['that is an image', { category: 'IMAGE' }],
    ['that is an empty draft', { s3Key: '', status: 'DRAFT' }],
    ['that is a draft without a file', { s3Key: null, status: 'DRAFT' }],
  ])(
    'touches no provider for a source %s, whichever way it is used',
    async (_name, columns) => {
      const h = createWorld();
      Object.assign(h.source, columns);

      for (const method of METHODS)
        await expect(h.service[method](request)).rejects.toThrow(
          /Source video is not available|Ready source media/,
        );

      expect(h.sent.signed).toEqual([]);
      expect(h.rows('ingredient')).toHaveLength(1);
    },
  );

  it.each(METHODS)(
    'refuses to put the result of %s under another brand',
    async (method) => {
      const h = createWorld();

      await expect(
        h.service[method]({
          ...request,
          brandId: 'cbrand0000000000000000002',
        }),
      ).rejects.toThrow('must use the source');

      expect(h.sent.signed).toEqual([]);
      expect(h.rows('ingredient')).toHaveLength(1);
    },
  );

  it.each(['UPLOADED', 'VALIDATED', 'DRAFT'])(
    'localizes ready Library media in %s state from its stored key',
    async (status) => {
      const h = createWorld();
      Object.assign(h.source, {
        s3Key: 'ingredients/videos/compositions/final.mp4',
        status,
      });

      await h.service.localize(request);

      expect(h.sent.signed).toEqual([['compositions/final.mp4', 'videos']]);
    },
  );

  it('refuses a stored key that climbs out of its folder', async () => {
    const h = createWorld();
    h.source.s3Key = 'ingredients/videos/../secrets';

    await expect(h.service.localize(request)).rejects.toThrow(
      'invalid storage key',
    );
    expect(h.sent.signed).toEqual([]);
  });

  it.each<[string, { duration?: number; hasAudio?: boolean }, string]>([
    ['unreadable', {}, 'readable duration'],
    ['silent and has no script', { duration: 30, hasAudio: false }, 'dialogue'],
  ])(
    'generates nothing for a video that is %s',
    async (_name, measured, message) => {
      const h = createWorld();
      h.world.measure = () => measured;

      await expect(h.service.localize(request)).rejects.toThrow(message);

      expect(h.rows('ingredient')).toHaveLength(1);
      expect(h.sent.transcribed).toEqual([]);
    },
  );

  it('translates each passage in its place and stores the editable script with its source', async () => {
    const h = createWorld();

    const result = await h.service.localize(request);

    expect(h.sent.assembled).toMatchObject([
      {
        durationSeconds: 30,
        segments: [
          {
            audioUrl: 'https://cdn.example/speech.mp3',
            endSeconds: 4,
            startSeconds: 1,
          },
          { endSeconds: 14, startSeconds: 10 },
        ],
      },
    ]);
    expect(h.sent.speech).toMatchObject([
      { language: 'es', text: 'Hola.', voice: 'voice' },
      { language: 'es', text: 'Hola.', voice: 'voice' },
    ]);
    const id = h.output().id;
    expect(result).toMatchObject({
      audio: { duration: 30, id, status: 'GENERATED' },
      duration: 30,
      transcript: { text: 'Hello. Try Genfeed.' },
      translatedScript: 'Hola. Hola.',
    });
    expect(result.segments[0]).toMatchObject({
      duration: 2,
      sourceText: 'Hello.',
      text: 'Hola.',
    });
    expect(result.segments[0]).not.toHaveProperty('audioUrl');
    expect(h.output()).toMatchObject({
      brandId: BRAND,
      category: 'AUDIO',
      organizationId: ORG,
      parentId: VIDEO,
      s3Key: 'ingredients/audios/audio.wav',
      status: 'GENERATED',
      userId: USER,
    });
    expect(localizationOf(h.output())).toMatchObject({
      segments: result.segments,
      sourceLanguage: 'en',
      sourceVideoId: VIDEO,
      targetLanguage: 'es',
      transcriptSource: 'source-audio',
      translatedScript: 'Hola. Hola.',
      usage: {
        synthesis: { calls: 2, characters: 10, generatedSeconds: 4 },
        transcription: { calls: 1 },
        translation: { calls: 2 },
        vendorCost: null,
      },
    });
    expect(h.rows('metadata')).toMatchObject([
      { duration: 30, hasAudio: true },
    ]);
    expect(h.sent.removed).toEqual(h.sent.temporary);
    expect(h.sent.temporary).toHaveLength(2);
  });

  it("keeps each of the organization's provider keys with its own provider", async () => {
    const h = createWorld();

    await h.service.localize(request);

    expect(h.sent.transcribed).toEqual([`${ByokProvider.REPLICATE}-key`]);
    expect(h.sent.translations[0]).toMatchObject({
      key: `${ByokProvider.OPENROUTER}-key`,
      model: DEFAULT_TEXT_MODEL,
    });
    expect(h.sent.speech[0].voiceKey).toBe(`${ByokProvider.ELEVENLABS}-key`);
  });

  it('translates on the platform key when the organization has no text key', async () => {
    const h = createWorld();
    h.world.keys.delete(ByokProvider.OPENROUTER);

    await h.service.localize(request);

    expect(h.sent.translations.map((call) => call.key)).toEqual([
      undefined,
      undefined,
    ]);
  });

  it('speaks approved segments as written, each in its own voice and language', async () => {
    const h = createWorld();

    await h.service.localize({
      ...request,
      segments: [
        {
          end: 3,
          language: 'fr',
          start: 0,
          text: 'Bonjour',
          voiceId: 'french-voice',
        },
        { end: 12, start: 3, text: 'Hola' },
      ],
    });

    expect(h.sent.speech).toMatchObject([
      { language: 'fr', text: 'Bonjour', voice: 'french-voice' },
      { language: 'es', text: 'Hola', voice: 'voice' },
    ]);
    expect(h.sent.translations).toEqual([]);
    expect(localizationOf(h.output()).segments).toMatchObject([
      { sourceText: 'Hello.' },
      { sourceText: 'Hello. Try Genfeed.' },
    ]);
  });

  it('uses a supplied script for a silent video and counts no transcription', async () => {
    const h = createWorld();
    h.world.measure = (url) =>
      url.includes('speech.mp3')
        ? { duration: 2 }
        : { duration: 30, hasAudio: false };

    const result = await h.service.localize({
      ...request,
      script: 'Hola Genfeed',
    });

    expect(h.sent.transcribed).toEqual([]);
    expect(result.transcript).toEqual({
      segments: [{ end: 30, start: 0, text: 'Hola Genfeed' }],
      text: 'Hola Genfeed',
    });
    expect(localizationOf(h.output())).toMatchObject({
      suppliedScript: 'Hola Genfeed',
      transcriptSource: 'provided-script',
      usage: {
        outputSeconds: 30,
        sourceSeconds: 30,
        synthesis: { calls: 1, characters: 12, generatedSeconds: 2 },
        transcription: { calls: 0, modelId: 'victor-upmeet/whisperx' },
      },
    });
  });

  it('lets approved segments stand when the transcript cannot be used', async () => {
    const h = createWorld();
    h.world.segments = 'no timestamps';

    const result = await h.service.localize({
      ...request,
      segments: [{ end: 5, start: 0, text: 'Hola' }],
    });

    expect(result.segments).toMatchObject([{ sourceText: '', text: 'Hola' }]);
  });

  it.each([
    [{ targetLanguage: 'spanish' }, 'two-letter'],
    [{ voiceId: '  ' }, 'two-letter'],
    [{ timingToleranceSeconds: 3 }, 'Timing tolerance'],
    [{ timingToleranceSeconds: -1 }, 'Timing tolerance'],
  ])('refuses %j before reading the video', async (change, message) => {
    const h = createWorld();

    await expect(h.service.localize({ ...request, ...change })).rejects.toThrow(
      message,
    );
    expect(h.sent.signed).toEqual([]);
  });

  it.each([
    [
      'overlapping',
      [
        { end: 4, start: 1, text: 'Hola' },
        { end: 5, start: 3, text: 'Prueba' },
      ],
    ],
    ['past the end', [{ end: 31, start: 1, text: 'Hola' }]],
    ['empty', [{ end: 4, start: 1, text: ' ' }]],
    [
      'in no real language',
      [{ end: 4, language: 'fra', start: 1, text: 'Hola' }],
    ],
    [
      'too many',
      Array.from({ length: 201 }, (_, index) => ({
        end: (index + 1) / 10,
        start: index / 10,
        text: 'x',
      })),
    ],
  ])('generates no voice when the segments are %s', async (_name, segments) => {
    const h = createWorld();

    await expect(h.service.localize({ ...request, segments })).rejects.toThrow(
      /segments/,
    );

    expect(h.sent.speech).toEqual([]);
    expect(h.output().status).toBe('FAILED');
  });

  it('asks for one shorter translation when speech overruns its window', async () => {
    const h = createWorld();
    let spoken = 0;
    h.world.segments = [TRANSCRIPT[0]];
    h.world.measure = (url) =>
      url.includes('speech.mp3')
        ? { duration: spoken++ === 0 ? 6 : 2 }
        : { duration: 30, hasAudio: true };

    const result = await h.service.localize(request);

    expect(h.sent.speech).toHaveLength(2);
    expect(h.sent.translations.map((call) => call.prompt)).toEqual([
      expect.stringContaining('at most 3.00 seconds'),
      expect.stringContaining('at most 0.75 seconds'),
    ]);
    expect(result.segments).toMatchObject([{ duration: 2 }]);
  });

  it('never cuts speech that still overruns after one rewrite', async () => {
    const h = createWorld();
    h.world.measure = () => ({ duration: 30, hasAudio: true });

    await expect(h.service.localize(request)).rejects.toThrow('exceeds');

    expect(h.sent.speech).toHaveLength(2);
    expect(h.sent.assembled).toEqual([]);
    expect(h.output().status).toBe('FAILED');
    expect(localizationOf(h.output()).unfitSegment).toMatchObject({
      generatedDuration: 30,
      index: 0,
      text: 'Hola.',
    });
    expect(h.sent.removed).toEqual(h.sent.temporary);
    expect(h.sent.temporary).toHaveLength(2);
  });

  it('never rewrites approved text that is too long', async () => {
    const h = createWorld();

    await expect(
      h.service.localize({
        ...request,
        segments: [{ end: 1, start: 0, text: 'Texto aprobado' }],
      }),
    ).rejects.toThrow('exceeds');

    expect(h.sent.translations).toEqual([]);
    expect(h.sent.speech).toHaveLength(1);
  });

  it.each([
    [
      'the translation comes back empty',
      { translate: () => '  ' },
      'empty dialogue',
    ],
    [
      'speech has no measurable length',
      {
        measure: (url: string) =>
          url.includes('speech.mp3') ? {} : { duration: 30, hasAudio: true },
      },
      'could not be verified',
    ],
    [
      'assembly changes the duration',
      {
        assemble: () => ({
          duration: 15,
          publicUrl: 'https://cdn.example/audio.wav',
          s3Key: 'key',
        }),
      },
      'preserve',
    ],
    [
      'assembly returns no address',
      { assemble: () => ({ duration: 30, s3Key: 'key' }) },
      'preserve',
    ],
  ])('marks the output failed when %s', async (_name, fault, message) => {
    const h = createWorld();
    Object.assign(h.world, fault);

    await expect(h.service.localize(request)).rejects.toThrow(message);

    expect(h.output().status).toBe('FAILED');
  });

  it('pulls small provider overlaps and overruns into line without losing speech', async () => {
    const h = createWorld();
    h.world.segments = [
      { end: 4, start: 0, text: 'One.' },
      { end: 4.5, start: 4, text: '   ' },
      { end: 30.1, start: 3.95, text: 'Two.' },
    ];

    const result = await h.service.localize(request);

    expect(result.transcript.segments).toEqual([
      { end: 4, start: 0, text: 'One.' },
      { end: 30, start: 4, text: 'Two.' },
    ]);
  });

  it.each([
    [
      'overlapping',
      [
        { end: 4, start: 0, text: 'One.' },
        { end: 6, start: 3, text: 'Two.' },
      ],
      'corrected timed segments',
    ],
    ['malformed', [{ end: 3, start: 0, text: null }], 'malformed'],
    ['missing', undefined, 'no timestamped segments'],
    ['past the video', [{ end: 31, start: 0, text: 'x' }], 'exceeds the video'],
  ])(
    'asks for edited segments when the transcript is %s and keeps what the provider sent',
    async (_name, segments, message) => {
      const h = createWorld();
      h.world.segments = segments;

      await expect(h.service.localize(request)).rejects.toThrow(message);

      expect(h.sent.speech).toEqual([]);
      expect(h.output().status).toBe('FAILED');
      expect(localizationOf(h.output()).originalProviderSegments).toEqual(
        segments ?? [],
      );
    },
  );

  it('tries each temporary upload twice and records those it could not delete', async () => {
    const h = createWorld();
    h.world.remove = () => {
      throw new Error('storage down');
    };

    await h.service.localize(request);

    expect(h.sent.removed).toHaveLength(4);
    expect(localizationOf(h.output()).cleanupPendingStorageKeys).toEqual(
      h.sent.temporary,
    );
    expect(h.output().status).toBe('GENERATED');
  });

  it('separates the background into a music stem that must be reviewed', async () => {
    const h = createWorld();

    const result = await h.service.separateDialogue(request);

    const output = h.output();
    expect(result).toEqual({
      audio: {
        audioUrl: 'https://cdn.example/background.wav',
        duration: 30,
        id: output.id,
        status: 'GENERATED',
      },
      reviewRequired: true,
    });
    const action = getActionDefinition('separateDialogue');
    compileActionContract('separateDialogue', {
      inputSchema: action?.inputSchema as Readonly<Record<string, unknown>>,
      outputSchema: action?.outputSchema as Readonly<Record<string, unknown>>,
    }).validateOutput(result, {
      nodeId: 'node',
      runId: 'run',
      workflowId: 'workflow',
      workflowVersionId: 'version',
    });
    expect(h.sent.separated).toEqual([
      ['https://cdn.example/video.mp4', `${ByokProvider.REPLICATE}-key`],
    ]);
    expect(h.sent.uploads).toEqual([
      [
        `${output.id}.wav`,
        'musics',
        { type: 'url', url: 'https://provider.example/background.wav' },
      ],
    ]);
    expect(output).toMatchObject({
      brandId: BRAND,
      category: 'MUSIC',
      organizationId: ORG,
      parentId: VIDEO,
      s3Key: 'ingredients/musics/audio.wav',
      status: 'GENERATED',
    });
    expect(output.providerData).toMatchObject({
      dialogueSeparation: { reviewRequired: true, sourceVideoId: VIDEO },
    });
  });

  it.each([
    ['AUDIO', 'audios'],
    ['MUSIC', 'musics'],
    ['VOICE', 'voices'],
  ])('separates dialogue from saved %s media', async (category, folder) => {
    const h = createWorld();
    h.source.category = category;

    await h.service.separateDialogue(request);

    expect(h.sent.signed).toEqual([[VIDEO, folder]]);
  });

  it('separates nothing from a video without sound', async () => {
    const h = createWorld();
    h.world.measure = () => ({ duration: 30, hasAudio: false });

    await expect(h.service.separateDialogue(request)).rejects.toThrow(
      'must have audio',
    );
    expect(h.rows('ingredient')).toHaveLength(1);
  });

  it.each([
    [
      'the separation provider fails',
      {
        separate: () => {
          throw new Error('Provider unavailable');
        },
      },
      'Provider unavailable',
    ],
    ['the stem cannot be stored', { store: () => ({}) }, 'could not be stored'],
    [
      'the stem has another length than the source',
      {
        measure: (url: string) => ({
          duration: url.includes('background') ? 29 : 30,
          hasAudio: true,
        }),
      },
      'differs from source',
    ],
  ])('marks the stem failed when %s', async (_name, fault, message) => {
    const h = createWorld();
    Object.assign(h.world, fault);

    await expect(h.service.separateDialogue(request)).rejects.toThrow(message);

    expect(h.output().status).toBe('FAILED');
  });

  it.each(METHODS)(
    'keeps a generation the member stopped during %s failed (#9735)',
    async (method) => {
      const h = createWorld();
      const stop = () => {
        h.output().status = 'FAILED';
      };
      const { assemble, store } = h.world;
      h.world.assemble = () => {
        stop();
        return assemble();
      };
      h.world.store = () => {
        stop();
        return store();
      };

      await expect(h.service[method](request)).rejects.toThrow(
        'stopped before it finished',
      );
      expect(h.output().status).toBe('FAILED');
    },
  );

  it('measures and assembles through signed links on a CDN that requires them', async () => {
    const { privateKey } = generateKeyPairSync('rsa', {
      modulusLength: 2048,
      privateKeyEncoding: { format: 'pem', type: 'pkcs8' },
      publicKeyEncoding: { format: 'pem', type: 'spki' },
    });
    const h = createWorld({
      cdnUrl: 'https://cdn.example',
      signing: { keyPairId: 'KEYPAIR', privateKey, ttlSeconds: 900 },
    });
    const isSigned = (link: string) =>
      new URL(link).searchParams.get('Key-Pair-Id') === 'KEYPAIR' &&
      new URL(link).searchParams.has('Signature');

    await h.service.localize(request);
    await h.service.separateDialogue(request);

    const own = h.sent.measured.filter((link) => !link.endsWith('video.mp4'));
    expect(own.map((link) => new URL(link).pathname)).toEqual([
      '/speech.mp3',
      '/speech.mp3',
      '/background.wav',
    ]);
    expect(own.every(isSigned)).toBe(true);
    expect(
      h.sent.assembled[0].segments.every((part) => isSigned(part.audioUrl)),
    ).toBe(true);
  });
});
