import { KnowledgeTranscriptIngestService } from '@api/collections/contexts/services/knowledge-transcript-ingest.service';
import { KNOWLEDGE_SOURCE_MAX_BYTES } from '@api/collections/contexts/utils/extract-source-text.util';
import {
  BRAND,
  type CreditsWorld,
  createCreditsWorld,
  MEMBER,
  NOW,
  ORG,
} from '@api/collections/credits/services/credits.world.testing';
import { SpeechToTextService } from '@api/services/speech-to-text/speech-to-text.service';
import { guardTenant } from '@api/shared/testing/guard-tenant';
import type { Row } from '@api/shared/testing/in-memory-tables';
import {
  CreditReservationStatus,
  CreditTransactionCategory,
  KnowledgeCaptureRequestStatus,
  KnowledgeProcessingState,
  KnowledgeSourceKind,
  KnowledgeTranscriptState,
} from '@genfeedai/contracts';
import { runWithTenantContext } from '@libs/prisma/tenant-context';

vi.unmock('@genfeedai/prisma');

type Page = { body: string; status?: number; type: string };
const web = vi.hoisted(() => ({
  asked: [] as string[],
  pages: {} as Record<string, unknown>,
}));
vi.mock('@libs/security/destination-guard', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  safeFetch: async (url: string) => {
    web.asked.push(url);
    const page = web.pages[url] as Page | undefined;
    return new Response(page?.body ?? 'Nothing here', {
      headers: { 'content-type': page?.type ?? 'text/html' },
      status: page ? (page.status ?? 200) : 404,
    });
  },
}));

const PAGE = 'https://brand.example/episode';
const AUDIO = 'https://cdn.example.com/episode.mp3';
const CAPTIONS = 'https://cdn.example.com/episode.vtt';
const VTT = `WEBVTT

00:00:01.000 --> 00:00:02.000
Published words.

00:00:03.000 --> 00:00:04.000
And more.
`;
const SRT = `1
00:00:01,000 --> 00:00:02,000
Published words.

2
00:00:03,000 --> 00:00:04,000
And more.
`;
const PUBLISHED = [
  { endMs: 2000, startMs: 1000, text: 'Published words.' },
  { endMs: 4000, startMs: 3000, text: 'And more.' },
];
const HEARD = [
  { endMs: 2500, startMs: 0, text: 'Hello world' },
  { endMs: 4001, startMs: 2500, text: 'Good  bye' },
];
const MINUTE = 60_000;
const VERSION = 'version-1';
const SOURCE = 'source-1';
const { GENERATED, PROHIBITED, RESOLVED, UNAVAILABLE } =
  KnowledgeTranscriptState;
const { EXPIRED, RELEASED, RESERVED, SETTLED } = CreditReservationStatus;
const { FAILED, PROCESSING, QUEUED } = KnowledgeProcessingState;

describe('KnowledgeTranscriptIngestService', () => {
  let world: CreditsWorld;
  let service: KnowledgeTranscriptIngestService;
  /** The names of the files the transcription provider was given. */
  let heard: string[];
  /** How long the recording is, and what the provider makes of it. */
  let recording: {
    seconds: number;
    transcribe: () => Promise<{ segments?: Row[] }>;
  };

  type Input = Parameters<KnowledgeTranscriptIngestService['resolve']>[0];
  type Args = ConstructorParameters<typeof KnowledgeTranscriptIngestService>;
  type SpeechArgs = ConstructorParameters<typeof SpeechToTextService>;

  beforeEach(() => {
    vi.useFakeTimers({ now: NOW, toFake: ['Date'] });
    web.asked = [];
    web.pages = {
      [AUDIO]: { body: 'sound', type: 'audio/mpeg' },
      [CAPTIONS]: { body: VTT, type: 'text/vtt' },
    };
    heard = [];
    recording = {
      seconds: 4,
      transcribe: async () => ({
        segments: [
          { end: 2.5, start: 0, text: ' Hello world ' },
          { end: 4.0006, start: 2.5, text: 'Good  bye' },
          { end: 5, start: 4.5, text: '  ' },
          { end: 5, start: 6, text: 'Backwards' },
        ],
      }),
    };
    world = createCreditsWorld({
      defaults: {
        knowledgeSourceVersion: { provenance: {}, transcriptState: null },
      },
    });
    world.world.onQuery = (statement, args) => {
      if (statement.startsWith('knowledge')) guardTenant(statement, args);
    };
    const provider = {
      transcribeAudio: async ({ audio }: { audio: { filename: string } }) => {
        heard.push(audio.filename);
        return recording.transcribe();
      },
    } as unknown as Args[1];
    service = new KnowledgeTranscriptIngestService(
      world.prisma,
      provider,
      new SpeechToTextService(
        {
          measureSeconds: async () => recording.seconds,
        } as unknown as SpeechArgs[0],
        provider,
        {} as unknown as SpeechArgs[2],
        {} as unknown as SpeechArgs[3],
        world.logger,
      ),
      world.service,
      world.logger,
    );
    world.seed('knowledgeSource', {
      brandId: BRAND,
      id: SOURCE,
      organizationId: ORG,
    });
    world.seed('knowledgeCaptureRequest', {
      organizationId: ORG,
      sourceId: SOURCE,
      status: KnowledgeCaptureRequestStatus.QUEUED,
    });
    world.seed('knowledgeSourceVersion', {
      id: VERSION,
      organizationId: ORG,
      payload: { note: 'kept' },
      processingState: PROCESSING,
      provenance: { capturedBy: MEMBER },
      sourceId: SOURCE,
    });
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  const version = (): Row => world.rows('knowledgeSourceVersion')[0];
  const payload = (): Row => version().payload as Row;
  const captured = () => world.rows('knowledgeCaptureRequest')[0];
  const holds = () =>
    world
      .rows('creditReservation')
      .map(({ amount, status }) => [amount, status]);
  /** What the organization paid, oldest first. */
  const charges = () =>
    world
      .rows('creditTransaction')
      .filter(({ category }) => category === CreditTransactionCategory.DEDUCT)
      .map(({ amount }) => Math.abs(Number(amount)));
  const wallet = () => ({
    balance: world.wallet.balance,
    held: world.wallet.heldAmount,
  });
  const untouched = { balance: 100, held: 0 };

  const resolve = (input: Partial<Input> = {}) =>
    runWithTenantContext({ organizationId: ORG }, () =>
      service.resolve({
        kind: KnowledgeSourceKind.AUDIO,
        organizationId: ORG,
        payload: {},
        referenceUrl: AUDIO,
        sourceId: SOURCE,
        userId: MEMBER,
        versionId: VERSION,
        ...input,
      }),
    );
  /** Somebody agreed to pay for a transcript when none is published. */
  const generate = (input: Partial<Input> = {}) =>
    resolve({ payload: { isTranscriptGenerationAllowed: true }, ...input });
  const wait = (ms: number) => vi.setSystemTime(Date.now() + ms);

  const expectNothingPaid = () => {
    expect(charges()).toEqual([]);
    expect(wallet()).toEqual(untouched);
  };

  describe('published captions', () => {
    it('are used and stored for nothing', async () => {
      await expect(
        resolve({ payload: { referenceUrl: PAGE, transcriptUrl: CAPTIONS } }),
      ).resolves.toEqual({
        cues: PUBLISHED,
        mediaUrl: PAGE,
        mimeType: 'text/vtt',
        text: 'Published words. And more.',
        transcriptState: RESOLVED,
        transcriptUrl: CAPTIONS,
      });

      expect(version()).toMatchObject({
        payload: {
          mediaUrl: PAGE,
          note: 'kept',
          text: 'Published words. And more.',
          transcriptCues: PUBLISHED,
          transcriptState: RESOLVED,
          transcriptUrl: CAPTIONS,
        },
        provenance: {
          capturedBy: MEMBER,
          transcriptProvider: 'published-caption',
        },
        transcriptState: RESOLVED,
      });
      expect(holds()).toEqual([]);
      expectNothingPaid();
    });

    it('win from a paid transcript, also when one is allowed', async () => {
      web.pages[PAGE] = {
        body: `<audio src="${AUDIO}"><track src="/episode.vtt"></audio>`,
        type: 'text/html',
      };
      web.pages['https://brand.example/episode.vtt'] = {
        body: VTT,
        type: 'text/vtt',
      };

      await expect(generate({ referenceUrl: PAGE })).resolves.toMatchObject({
        cues: PUBLISHED,
        mediaUrl: AUDIO,
        transcriptState: RESOLVED,
      });
      expect(heard).toEqual([]);
      expectNothingPaid();
    });

    it.each([
      ['SRT', SRT, 'application/x-subrip', 'https://cdn.example.com/a.srt'],
      [
        'VTT by its address',
        VTT,
        'text/plain',
        'https://cdn.example.com/a.VTT',
      ],
      ['VTT by its first line', VTT, 'text/plain', 'https://cdn.example.com/a'],
      [
        'VTT by its type',
        `\uFEFF${VTT}`,
        'text/vtt',
        'https://cdn.example.com/a',
      ],
    ])('are read as %s', async (_format, body, type, transcriptUrl) => {
      web.pages[transcriptUrl] = { body, type };

      await expect(
        resolve({ payload: { transcriptUrl } }),
      ).resolves.toMatchObject({ cues: PUBLISHED });
    });

    it.each([
      ['type', 'text/vtt', 'https://cdn.example.com/a'],
      ['address', 'text/plain', 'https://cdn.example.com/a.VTT'],
    ])(
      'must be VTT when their %s says so',
      async (_what, type, transcriptUrl) => {
        web.pages[transcriptUrl] = { body: SRT, type };

        await expect(resolve({ payload: { transcriptUrl } })).rejects.toThrow(
          'Transcript is not a valid WebVTT document',
        );
      },
    );

    it('are read again when none were stored', async () => {
      version().payload = { transcriptCues: [], transcriptUrl: CAPTIONS };
      version().transcriptState = RESOLVED;

      await expect(resolve()).resolves.toMatchObject({ cues: PUBLISHED });
    });

    it('are stored before the version is marked as in progress as well', async () => {
      version().processingState = QUEUED;

      await resolve({ payload: { transcriptUrl: CAPTIONS } });

      expect(version().transcriptState).toBe(RESOLVED);
    });

    it('without a single line are refused', async () => {
      web.pages[CAPTIONS] = { body: 'WEBVTT\n', type: 'text/vtt' };

      await expect(
        resolve({ payload: { transcriptUrl: CAPTIONS } }),
      ).rejects.toMatchObject({
        message: 'The published transcript has no timestamped cues',
        transcriptState: UNAVAILABLE,
      });
      expect(version().transcriptState).toBeNull();
    });

    it('are not read again once they are stored', async () => {
      await resolve({ payload: { transcriptUrl: CAPTIONS } });
      web.asked = [];

      await expect(resolve()).resolves.toMatchObject({
        cues: PUBLISHED,
        text: 'Published words. And more.',
        transcriptState: RESOLVED,
        transcriptUrl: CAPTIONS,
      });
      expect(web.asked).toEqual([]);
    });
  });

  describe('a recording without captions', () => {
    it('is transcribed, stored and paid once', async () => {
      await expect(generate()).resolves.toMatchObject({
        cues: HEARD,
        mediaUrl: AUDIO,
        mimeType: 'audio/mpeg',
        text: 'Hello world Good bye',
        transcriptState: GENERATED,
      });

      const [hold] = world.rows('creditReservation');
      expect(version()).toMatchObject({
        payload: {
          mediaUrl: AUDIO,
          note: 'kept',
          text: 'Hello world Good bye',
          transcriptCues: HEARD,
          transcriptReservationId: hold.id,
          transcriptState: GENERATED,
        },
        provenance: {
          capturedBy: MEMBER,
          transcriptProvider: 'replicate-whisper',
        },
        transcriptState: GENERATED,
      });
      expect(payload()).not.toHaveProperty('transcriptGeneration');
      expect(hold).toMatchObject({
        actorUserId: MEMBER,
        brandId: BRAND,
        organizationId: ORG,
        settledAmount: 1,
        status: SETTLED,
        workloadId: VERSION,
        workloadType: 'knowledge-transcript',
      });
      expect(charges()).toEqual([1]);
      expect(wallet()).toEqual({ balance: 99, held: 0 });
      expect(captured()).toMatchObject({
        reservationId: hold.id,
        status: KnowledgeCaptureRequestStatus.COMPLETED,
      });

      await expect(generate()).resolves.toMatchObject({ cues: HEARD });
      expect(heard).toEqual(['knowledge-media.mp3']);
      expect(charges()).toEqual([1]);
    });

    it('completes only the captures that wait for it', async () => {
      const failed = world.seed('knowledgeCaptureRequest', {
        organizationId: ORG,
        sourceId: SOURCE,
        status: KnowledgeCaptureRequestStatus.FAILED,
      });

      await generate();

      expect(captured().status).toBe(KnowledgeCaptureRequestStatus.COMPLETED);
      expect(failed.status).toBe(KnowledgeCaptureRequestStatus.FAILED);
    });

    it('costs what its length costs', async () => {
      recording.seconds = 5 * 60 + 40;

      await generate();

      expect(charges()).toEqual([12]);
      expect(wallet()).toEqual({ balance: 88, held: 0 });
    });

    it.each([
      ['by itself', AUDIO],
      ['on a page', PAGE],
    ])('may be larger than a page %s', async (_name, referenceUrl) => {
      web.pages[PAGE] = { body: `<audio src="${AUDIO}">`, type: 'text/html' };
      web.pages[AUDIO] = {
        body: 'x'.repeat(KNOWLEDGE_SOURCE_MAX_BYTES + 1),
        type: 'audio/mpeg',
      };

      await expect(generate({ referenceUrl })).resolves.toMatchObject({
        cues: HEARD,
      });
    });

    it('is found on its page', async () => {
      web.pages[PAGE] = {
        body: `<audio><source src="${AUDIO}"></audio>`,
        type: 'text/html',
      };

      await expect(generate({ referenceUrl: PAGE })).resolves.toMatchObject({
        cues: HEARD,
        mediaUrl: AUDIO,
      });
      expect(charges()).toEqual([1]);
    });

    it.each([
      [KnowledgeSourceKind.AUDIO, 'audio/mpeg', 'mp3'],
      [KnowledgeSourceKind.AUDIO, 'audio/wav', 'wav'],
      [KnowledgeSourceKind.AUDIO, 'audio/x-wav', 'wav'],
      [KnowledgeSourceKind.AUDIO, 'audio/ogg', 'ogg'],
      [KnowledgeSourceKind.AUDIO, 'audio/flac', 'flac'],
      [KnowledgeSourceKind.AUDIO, 'audio/webm', 'webm'],
      [KnowledgeSourceKind.AUDIO, 'audio/mp4', 'mp4'],
      [KnowledgeSourceKind.VIDEO, 'video/webm', 'webm'],
      [KnowledgeSourceKind.VIDEO, 'video/mp4', 'mp4'],
    ])('as %s of type %s is sent as .%s', async (kind, type, extension) => {
      web.pages[AUDIO] = { body: 'sound', type };

      await generate({ kind });

      expect(heard).toEqual([`knowledge-media.${extension}`]);
    });
  });

  describe('is refused before anything is held or sent', () => {
    afterEach(() => {
      expect(heard).toEqual([]);
      expect(holds()).toEqual([]);
      expectNothingPaid();
    });

    it.each<[string, Page, string, KnowledgeTranscriptState]>([
      [
        'a page that asks not to be indexed',
        {
          body: `<meta name="robots" content="noai"><audio src="${AUDIO}">`,
          type: 'text/html',
        },
        'The page prohibits automated indexing',
        PROHIBITED,
      ],
      [
        'a page behind a login',
        { body: '', status: 403, type: 'text/html' },
        'Access to the source was denied',
        PROHIBITED,
      ],
      [
        'a page without a recording',
        { body: '<p>Soon</p>', type: 'text/html' },
        'No matching media element was found on the page',
        UNAVAILABLE,
      ],
    ])('%s', async (_name, page, message, transcriptState) => {
      web.pages[PAGE] = page;

      await expect(generate({ referenceUrl: PAGE })).rejects.toMatchObject({
        message,
        transcriptState,
      });
    });

    it.each<[string, Page, string, KnowledgeTranscriptState]>([
      [
        'may not be downloaded',
        { body: '', status: 451, type: 'audio/mpeg' },
        'The source prohibits automated access',
        PROHIBITED,
      ],
      [
        'is something else',
        { body: '<p>Moved</p>', type: 'text/html' },
        'The media resource is not a supported public file',
        UNAVAILABLE,
      ],
    ])('a page whose recording %s', async (_name, file, message, state) => {
      web.pages[PAGE] = { body: `<audio src="${AUDIO}">`, type: 'text/html' };
      web.pages[AUDIO] = file;

      await expect(generate({ referenceUrl: PAGE })).rejects.toMatchObject({
        message,
        transcriptState: state,
      });
    });

    it.each([
      ['a recording', AUDIO],
      ['a page with a recording', PAGE],
    ])('%s when nobody agreed to pay', async (_name, referenceUrl) => {
      web.pages[PAGE] = { body: `<audio src="${AUDIO}">`, type: 'text/html' };

      await expect(resolve({ referenceUrl })).rejects.toMatchObject({
        message: 'No transcript is available for this media source',
        transcriptState: UNAVAILABLE,
      });
    });

    it.each([
      ['too long', 31 * 60, /longer than 30 minutes/],
      ['of unknown length', 0, /could not read the length/],
    ])('a recording that is %s', async (_name, seconds, message) => {
      recording.seconds = seconds;

      await expect(generate()).rejects.toMatchObject({
        message: expect.stringMatching(message),
        transcriptState: UNAVAILABLE,
      });
    });

    it('a recording the wallet cannot pay, with its price', async () => {
      recording.seconds = 90;
      Object.assign(world.wallet, { balance: 2 });

      await expect(generate()).rejects.toMatchObject({
        message: 'Transcript generation needs 3 available credits',
        transcriptState: UNAVAILABLE,
      });
      Object.assign(world.wallet, { balance: 100 });
    });
  });

  describe('when something fails', () => {
    it('gives the credits back when the provider fails', async () => {
      recording.transcribe = async () => {
        throw new Error('Provider is away');
      };

      await expect(generate()).rejects.toThrow('Provider is away');

      expect(holds()).toEqual([[1, RELEASED]]);
      expectNothingPaid();
      expect(version().transcriptState).toBeNull();
      expect(captured().status).toBe(KnowledgeCaptureRequestStatus.QUEUED);
    });

    it.each([
      ['no', undefined],
      ['only empty', [{ end: 1, start: 0, text: ' ' }]],
    ])(
      'gives the credits back when there are %s words',
      async (_name, segments) => {
        recording.transcribe = async () => ({ segments });

        await expect(generate()).rejects.toThrow(
          'Generated transcript has no timestamped cues',
        );
        expect(holds()).toEqual([[1, RELEASED]]);
        expectNothingPaid();
      },
    );

    it('gives the credits back when the transcript cannot be stored', async () => {
      const guard = world.world.onQuery;
      const { transcribe } = recording;
      recording.transcribe = async () => {
        world.world.onQuery = (statement, args) => {
          guard(statement, args);
          if (statement === 'knowledgeSourceVersion.updateMany')
            throw new Error('Database is away');
        };
        return transcribe();
      };

      await expect(generate()).rejects.toThrow('Database is away');

      expect(holds()).toEqual([[1, RELEASED]]);
      expectNothingPaid();
    });

    it.each<[string, Row]>([
      ['failed', { processingState: FAILED }],
      ['was deleted', { isDeleted: true }],
    ])(
      'charges nothing when the source %s during the transcription',
      async (_what, change) => {
        const { transcribe } = recording;
        recording.transcribe = async () => {
          Object.assign(version(), change);
          return transcribe();
        };

        await expect(generate()).rejects.toMatchObject({
          message:
            'The source stopped being processed, so its transcript was not saved',
          transcriptState: UNAVAILABLE,
        });

        expect(holds()).toEqual([[1, RELEASED]]);
        expectNothingPaid();
        expect(payload()).not.toHaveProperty('transcriptCues');
        expect(captured().status).toBe(KnowledgeCaptureRequestStatus.QUEUED);
      },
    );

    it('charges once for a source that is processed again after it stopped', async () => {
      const { transcribe } = recording;
      recording.transcribe = async () => {
        version().processingState = FAILED;
        return transcribe();
      };
      await expect(generate()).rejects.toThrow('stopped being processed');

      recording.transcribe = transcribe;
      version().processingState = PROCESSING;
      wait(11 * MINUTE);
      await expect(
        generate({
          payload: { ...payload(), isTranscriptGenerationAllowed: true },
        }),
      ).resolves.toMatchObject({ cues: HEARD });

      expect(charges()).toEqual([1]);
      expect(version().transcriptState).toBe(GENERATED);
    });

    it('charges a stored transcript later when the charge failed', async () => {
      const guard = world.world.onQuery;
      world.world.onQuery = (statement, args) => {
        guard(statement, args);
        if (statement === 'creditTransaction.create')
          throw new Error('Ledger is away');
      };

      await expect(generate()).rejects.toThrow('Ledger is away');
      expect(version().transcriptState).toBe(GENERATED);
      expect(holds()).toEqual([[1, RESERVED]]);
      expect(charges()).toEqual([]);

      // The charge is still owed, so the transcript is not handed out.
      await expect(generate()).rejects.toThrow('Ledger is away');

      world.world.onQuery = guard;
      await expect(generate()).resolves.toMatchObject({ cues: HEARD });

      expect(heard).toHaveLength(1);
      expect(holds()).toEqual([[1, SETTLED]]);
      expect(charges()).toEqual([1]);
    });

    it.each([
      [
        'a stored transcript whose hold expired',
        () =>
          Object.assign(world.rows('creditReservation')[0], {
            status: EXPIRED,
          }),
      ],
      [
        'a stored transcript whose hold is gone',
        () =>
          Object.assign(world.rows('creditReservation')[0], {
            isDeleted: true,
          }),
      ],
    ])('still gives %s', async (_name, change) => {
      await generate();
      change();

      await expect(generate()).resolves.toMatchObject({ cues: HEARD });
      expect(charges()).toEqual([1]);
    });
  });

  describe('a second run', () => {
    const interrupted = async () => {
      recording.transcribe = async () => {
        throw new Error('Provider is away');
      };
      await expect(generate()).rejects.toThrow('Provider is away');
      recording.transcribe = async () => ({
        segments: [{ end: 1, start: 0, text: 'Hello' }],
      });
    };

    it('waits while the first may still be at work', async () => {
      const { transcribe } = recording;
      const second: string[] = [];
      recording.transcribe = async () => {
        recording.transcribe = transcribe;
        await generate().then(
          () => second.push('transcribed'),
          (error: Error) => second.push(error.message),
        );
        return transcribe();
      };

      await generate();

      expect(second).toEqual([expect.stringMatching(/already in progress/)]);
      expect(heard).toHaveLength(1);
      expect(charges()).toEqual([1]);
    });

    it('starts anew with a hold of its own ten minutes later', async () => {
      await interrupted();
      wait(9 * MINUTE);
      await expect(generate()).rejects.toThrow(/already in progress/);
      wait(2 * MINUTE);

      await expect(generate()).resolves.toMatchObject({ text: 'Hello' });

      expect(holds()).toEqual([
        [1, RELEASED],
        [1, SETTLED],
      ]);
      expect(charges()).toEqual([1]);
    });

    it.each([RELEASED, EXPIRED])(
      'starts anew when the hold of the first is %s and its note was never stored',
      async (status) => {
        await interrupted();
        version().payload = {};
        Object.assign(world.rows('creditReservation')[0], { status });

        await expect(generate()).resolves.toMatchObject({ text: 'Hello' });
        expect(holds()).toEqual([
          [1, status],
          [1, SETTLED],
        ]);
      },
    );

    it('is refused when the version was paid but holds no transcript', async () => {
      await generate();
      Object.assign(version(), { payload: {}, transcriptState: null });

      await expect(generate()).rejects.toMatchObject({
        message: 'Transcript generation was already billed for this version',
        transcriptState: UNAVAILABLE,
      });
      expect(heard).toHaveLength(1);
      expect(charges()).toEqual([1]);
    });
  });

  it('leaves a version alone that is no longer being processed', async () => {
    version().processingState = FAILED;

    await resolve({ payload: { transcriptUrl: CAPTIONS } });

    expect(version()).toMatchObject({
      payload: { note: 'kept' },
      transcriptState: null,
    });
  });
});
