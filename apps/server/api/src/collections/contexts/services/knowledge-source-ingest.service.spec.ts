import type { CreateKnowledgeSourceDto } from '@api/collections/contexts/dto/create-knowledge-source.dto';
import {
  ADMIN,
  BRAND,
  createKnowledgeWorld,
  MEMBER,
  ORG,
  STRANGER,
} from '@api/collections/contexts/services/knowledge.world.testing';
import {
  type KnowledgeSourceIngestResult,
  type KnowledgeSourceIngestState,
  toSafeFailureReason,
} from '@api/collections/contexts/services/knowledge-source-ingest.service';
import { KNOWLEDGE_SOURCE_MAX_BYTES } from '@api/collections/contexts/utils/extract-source-text.util';
import { MAX_FOR_EACH_ITEMS } from '@api/collections/workflows/system-workflow-for-each.util';
import { actionContractFor } from '@api/shared/testing/action-contract.fixture';
import type { Row } from '@api/shared/testing/in-memory-tables';
import {
  KnowledgeMemoryScope,
  KnowledgeProcessingState,
  KnowledgeSourceKind,
  KnowledgeSourcePurpose,
} from '@genfeedai/contracts';
import type { KnowledgeSourceIngestWorkflowInput } from '@genfeedai/contracts/interfaces';
import { ForbiddenException } from '@nestjs/common';

vi.unmock('@genfeedai/prisma');

const web = vi.hoisted(() => ({
  headers: {} as Record<string, string>,
  page: '',
  /** What an address answers instead of `page`. */
  pages: {} as Record<string, string>,
  status: 200,
}));
vi.mock('@libs/security/destination-guard', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  safeFetch: async (url: string) =>
    new Response(web.pages[url] ?? web.page, {
      headers: web.headers,
      status: web.status,
    }),
}));

const PAGE = 'https://brand.example/pricing';
const VIDEO = 'https://brand.example/video.mp4';
const TEXT = 'Plans start at $29 per month.';
const CAPTIONS = `WEBVTT

00:00:01.000 --> 00:00:03.000
Plans start at $29.

00:00:03.500 --> 00:00:05.000
Billed monthly.

00:01:30.000 --> 00:01:32.500
Cancel any time.
`;
const NOW = new Date('2026-09-06T10:00:00.000Z');
const { FAILED, PROCESSING, QUEUED, READY } = KnowledgeProcessingState;

describe('KnowledgeSourceIngestService', () => {
  let world: ReturnType<typeof createKnowledgeWorld>;
  let executions: number;

  /** Captures a source and gives it with its version and its ingestion. */
  const capture = async (
    overrides: Partial<CreateKnowledgeSourceDto> = {},
    { by = ADMIN, key }: { by?: string; key?: string } = {},
  ) => {
    const result = await world.as(by, (service, actor) =>
      service.capture(
        actor,
        {
          kind: KnowledgeSourceKind.TEXT,
          purpose: KnowledgeSourcePurpose.BRAND_TRUTH,
          scope: KnowledgeMemoryScope.BRAND,
          title: 'Pricing',
          ...overrides,
        },
        key,
      ),
    );
    return {
      request: queuedRequest(),
      source: world.row('knowledgeSource', result.source.id),
      version: world.row('knowledgeSourceVersion', result.version?.id),
    };
  };
  const capturePage = (options?: { key: string }) =>
    capture({ kind: KnowledgeSourceKind.URL, referenceUrl: PAGE }, options);
  const queuedRequest = (): KnowledgeSourceIngestWorkflowInput => {
    const [run] = world.waiting.slice(-1);
    return (run.inputValues as { request: KnowledgeSourceIngestWorkflowInput })
      .request;
  };
  const load = (request: KnowledgeSourceIngestWorkflowInput) =>
    world.ingest((service) => service.loadSource(request));

  /**
   * Runs the steps in the order of the workflow. Each gets what the one before
   * stored, and a step that throws goes to the last one with its reason.
   */
  const ingest = (
    request: KnowledgeSourceIngestWorkflowInput,
    beforeExtract: () => void = () => undefined,
  ): Promise<KnowledgeSourceIngestResult> => {
    executions += 1;
    const execution = `execution-${executions}`;
    return world.ingest(async (service) => {
      let state = await service.loadSource(request);
      const stored = () => structuredClone(state);
      try {
        state = await service.markSource(stored());
        beforeExtract();
        state = await service.extractSource(stored());
        state = await service.chunkSource(stored());
        state = await service.replaceChunks(stored(), execution);
      } catch (error: unknown) {
        return service.finalizeSource(stored(), (error as Error).message);
      }
      return service.finalizeSource(stored());
    });
  };
  /** Adds what `page` says now as the next version of an ingested source. */
  const refreshed = async (page: string) => {
    const first = await capturePage();
    await ingest(first.request);
    await world.embed();
    world.endRuns('completed');
    web.page = page;
    await world.as(ADMIN, (service, actor) =>
      service.refreshExisting(actor, String(first.source.id)),
    );
    const request = queuedRequest();
    return {
      ...first,
      candidate: world.row('knowledgeSourceVersion', request.versionId),
      request,
      run: world.rows('knowledgeSourceRefreshRun')[0],
    };
  };
  const contents = (): unknown[] =>
    world.live('contextEntry').map(({ data }) => (data as Row).content);

  beforeEach(() => {
    vi.useFakeTimers({ now: NOW, toFake: ['Date'] });
    vi.stubEnv('GENFEED_CLOUD', '1');
    Object.assign(web, {
      headers: { 'content-type': 'text/plain' },
      page: 'Plans start at $29.',
      pages: {},
      status: 200,
    });
    executions = 0;
    world = createKnowledgeWorld();
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllEnvs();
  });

  describe('a captured text', () => {
    it('is stored in the library of its brand and is ready once it is embedded', async () => {
      const { request, source, version } = await capture(
        { text: TEXT },
        { key: 'capture-key-1' },
      );

      await expect(ingest(request)).resolves.toEqual({
        chunkCount: 1,
        sourceId: source.id,
        status: 'queued',
        versionId: version.id,
      });

      const [library] = world.rows('contextBase');
      expect(library).toMatchObject({
        data: { entryCount: 1, knowledgeScope: KnowledgeMemoryScope.BRAND },
        organizationId: ORG,
        sourceBrandId: BRAND,
      });
      expect(world.rows('contextEntry')).toMatchObject([
        {
          contextBaseId: library.id,
          data: {
            content: TEXT,
            metadata: {
              chunkIndex: 0,
              mimeType: 'text/plain',
              purpose: KnowledgeSourcePurpose.BRAND_TRUTH,
              sourceId: source.id,
              sourceKind: KnowledgeSourceKind.TEXT,
              sourceTitle: 'Pricing',
              versionId: version.id,
            },
          },
          knowledgeSourceId: source.id,
          knowledgeSourceVersionId: version.id,
        },
      ]);
      expect(world.rows('knowledgeEmbeddingManifest')).toMatchObject([
        {
          admissionExecutionId: 'execution-1',
          initiatingActor: { organizationId: ORG, userId: ADMIN },
        },
      ]);
      expect(world.embeddings).toHaveLength(1);
      expect(version.processingState).toBe(PROCESSING);
      expect(world.rows('knowledgeCaptureRequest')).toMatchObject([
        { status: 'queued' },
      ]);

      await world.embed();

      expect(version.processingState).toBe(READY);
      expect(source).toMatchObject({
        lastSuccessfulSyncAt: NOW,
        syncState: 'CURRENT',
      });
      expect(world.rows('knowledgeCaptureRequest')).toMatchObject([
        { status: 'completed' },
      ]);
    });

    it('is split into overlapping chunks, in order', async () => {
      const text = Array.from({ length: 500 }, (_, index) => `w${index}`).join(
        ' ',
      );
      const { request } = await capture({ text });

      const { chunkCount } = await ingest(request);

      const chunks = contents().map(String);
      expect(chunkCount).toBe(chunks.length);
      expect(chunks.length).toBeGreaterThan(1);
      expect(chunks.reduce((whole, chunk) => whole + chunk.slice(200))).toBe(
        text,
      );
      expect(
        world.rows('contextEntry').map((entry) => entry.knowledgeChunkIndex),
      ).toEqual(chunks.map((_, index) => index));
    });

    it('keeps the end of a long text', async () => {
      const text = `${'word '.repeat(39_990)}the end.`;
      const { request, version } = await capture({ text });

      await ingest(request);
      await world.embed();

      expect(version.processingState).toBe(READY);
      expect(String(contents().at(-1)).endsWith('the end.')).toBe(true);
    });

    it('shares one library with the sources of the same scope and owner', async () => {
      const { BRAND: brand, ORG: org, PERSONAL } = KnowledgeMemoryScope;
      for (const [scope, by] of [
        [brand, ADMIN],
        [brand, MEMBER],
        [PERSONAL, ADMIN],
        [PERSONAL, MEMBER],
        [PERSONAL, ADMIN],
        [org, ADMIN],
        [org, MEMBER],
      ] as const)
        await ingest((await capture({ scope, text: TEXT }, { by })).request);

      expect(
        world
          .rows('contextBase')
          .map(({ createdById, data, sourceBrandId }) => [
            (data as Row).knowledgeScope,
            sourceBrandId ?? createdById ?? null,
            (data as Row).entryCount,
          ]),
      ).toEqual([
        [brand, BRAND, 2],
        [PERSONAL, ADMIN, 2],
        [PERSONAL, MEMBER, 1],
        [org, null, 2],
      ]);
    });

    it('shares the library with a source ingested at the same moment', async () => {
      const first = await capture({ text: 'First' });
      const second = await capture({ text: 'Second' });

      await Promise.all([ingest(first.request), ingest(second.request)]);

      expect(world.rows('contextBase')).toMatchObject([
        { data: { entryCount: 2 } },
      ]);
    });

    it('is on its way as soon as its run starts', async () => {
      const { request, version } = await capture({ text: TEXT });
      const states: unknown[] = [];

      await ingest(request, () => {
        states.push(version.processingState);
      });

      expect(states).toEqual([PROCESSING]);
    });

    it('is not failed by an error after its chunks were stored', async () => {
      const { request, version } = await capture({ text: TEXT });

      await expect(
        world.ingest(async (service) => {
          const state = await service.chunkSource(
            await service.extractSource(await service.loadSource(request)),
          );
          await service.replaceChunks(state, 'execution');
          return service.finalizeSource(state, 'The answer was lost');
        }),
      ).resolves.toMatchObject({ chunkCount: 1, status: 'queued' });
      await world.embed();

      expect(version.processingState).toBe(READY);
    });

    it('is stored once when a step is delivered twice', async () => {
      const { request } = await capture({ text: TEXT });

      await world.ingest(async (service) => {
        const state = await service.chunkSource(
          await service.extractSource(await service.loadSource(request)),
        );
        const first = await service.replaceChunks(state, 'execution');
        const again = await service.replaceChunks(state, 'execution');
        expect(again.embeddingManifestId).toBe(first.embeddingManifestId);
      });

      expect(contents()).toEqual([TEXT]);
      expect(world.embeddings).toHaveLength(1);
    });

    it('stays due when the embedding queue is away', async () => {
      const { request, version } = await capture({ text: TEXT });
      world.redis.isDown = true;

      await expect(ingest(request)).resolves.toMatchObject({
        status: 'queued',
      });
      await world.embed();

      expect(version.processingState).toBe(READY);
    });

    it('is embedded anew when it is retried after a failed embedding', async () => {
      const { request, source, version } = await capture({ text: TEXT });
      await ingest(request);
      await world.embed('FAILED');
      expect(version).toMatchObject({
        processingError: 'Knowledge indexing failed',
        processingState: FAILED,
      });
      world.endRuns('failed');

      await world.as(ADMIN, (service, actor) =>
        service.retry(actor, String(source.id)),
      );
      await ingest(queuedRequest());
      await world.embed();

      expect(version.processingState).toBe(READY);
      expect(contents()).toEqual([TEXT]);
      expect(world.rows('contextEntry')).toHaveLength(2);
      expect(world.rows('contextBase')).toMatchObject([
        { data: { entryCount: 1 } },
      ]);
    });
  });

  describe('a page', () => {
    it('is fetched, and what identifies its state is kept for the next refresh', async () => {
      const etag = 'W/"abc123"';
      const lastModified = 'Sat, 05 Sep 2026 09:00:00 GMT';
      web.page = '<title>Pricing</title><nav>Menu</nav><main>From $29</main>';
      web.headers = {
        'content-type': 'text/html',
        etag,
        'last-modified': lastModified,
      };
      const { request, source } = await capturePage();

      await ingest(request);
      expect(source.etag).toBeUndefined();
      await world.embed();

      expect(contents()).toEqual(['Pricing From $29']);
      expect(world.rows('contextEntry')).toMatchObject([
        { data: { metadata: { mimeType: 'text/html', referenceUrl: PAGE } } },
      ]);
      expect(source).toMatchObject({ etag, lastModified });
    });

    it('that cannot be fetched fails the version and its capture', async () => {
      web.status = 503;
      const { request, version } = await capturePage({ key: 'capture-key-1' });

      await expect(ingest(request)).resolves.toMatchObject({
        chunkCount: 0,
        status: 'failed',
      });

      const error = 'Failed to fetch source (503)';
      expect(version).toMatchObject({
        processingError: error,
        processingState: FAILED,
      });
      expect(world.rows('knowledgeCaptureRequest')).toMatchObject([
        { error, status: 'failed' },
      ]);
      expect(world.rows('contextEntry')).toEqual([]);
    });

    it('that was replaced during the run leaves the capture to the version after it', async () => {
      web.status = 503;
      const { request, version } = await capturePage({ key: 'capture-key-1' });

      await ingest(request, () => {
        version.isCurrent = false;
      });

      expect(world.rows('knowledgeCaptureRequest')).toMatchObject([
        { status: 'queued' },
      ]);
    });
  });

  describe('a refreshed page', () => {
    it('takes the place of the version before it once it is embedded', async () => {
      const { candidate, request, run, version } = await refreshed(
        'Plans start at $39.',
      );

      await ingest(request);
      expect(version.isCurrent).toBe(true);
      expect(contents()).toEqual([
        'Plans start at $29.',
        'Plans start at $39.',
      ]);
      await world.embed();

      expect(candidate).toMatchObject({
        isCurrent: true,
        processingState: READY,
      });
      expect(version).toMatchObject({
        isCurrent: false,
        retrievalState: 'SUPERSEDED',
        supersededByVersionId: candidate.id,
      });
      expect(contents()).toEqual(['Plans start at $39.']);
      expect(run).toMatchObject({ outcome: 'CHANGED', status: 'COMPLETED' });
    });

    it('stores what the refresh read, also when the page changed since and the run starts over', async () => {
      const { candidate, request } = await refreshed('Plans start at $39.');
      web.page = 'Plans start at $49.';
      candidate.processingState = PROCESSING;

      await ingest(request);
      await world.embed();

      expect(contents()).toEqual(['Plans start at $39.']);
    });

    const DAY = 24 * 60;
    it.each<[string, Row, Row]>([
      [
        'tries again soon after a first failure',
        {},
        { consecutiveFailures: 1, minutes: 15, syncState: 'FAILED' },
      ],
      [
        'waits longer after each failure',
        { consecutiveFailures: 2, firstFailureAt: NOW },
        { consecutiveFailures: 3, minutes: 60, syncState: 'FAILED' },
      ],
      [
        'waits two hours at most',
        { consecutiveFailures: 9, firstFailureAt: NOW },
        { consecutiveFailures: 10, minutes: 120, syncState: 'FAILED' },
      ],
      [
        'waits no longer than its own interval',
        {
          consecutiveFailures: 9,
          firstFailureAt: NOW,
          refreshIntervalMinutes: 30,
        },
        { consecutiveFailures: 10, minutes: 30, syncState: 'FAILED' },
      ],
      [
        'is out of date when it fails for longer than allowed',
        {
          consecutiveFailures: 1,
          firstFailureAt: new Date(NOW.getTime() - DAY * 60_000),
          gracePeriodMinutes: DAY,
        },
        {
          consecutiveFailures: 2,
          minutes: 30,
          staleAt: NOW,
          syncState: 'STALE',
        },
      ],
    ])('%s', async (_name, columns, { minutes, ...expected }) => {
      const { candidate, request, run, source, version } = await refreshed(
        'Plans start at $39.',
      );
      Object.assign(source, columns);

      await expect(
        world.ingest(async (service) =>
          service.finalizeSource(
            await service.loadSource(request),
            'The run was stopped',
          ),
        ),
      ).resolves.toMatchObject({ status: 'failed' });

      const next = new Date(NOW.getTime() + Number(minutes) * 60_000);
      const error = 'The run was stopped';
      expect(source).toMatchObject({
        ...expected,
        lastSyncError: error,
        nextCheckAt: next,
      });
      expect(run).toMatchObject({
        completedAt: NOW,
        error,
        nextAttemptAt: next,
        status: 'FAILED',
      });
      expect(candidate.processingState).toBe(FAILED);
      expect(version).toMatchObject({
        isCurrent: true,
        processingState: READY,
      });
      expect(contents()).toEqual(['Plans start at $29.']);
    });
  });

  describe('a video', () => {
    const captureVideo = (overrides: Partial<CreateKnowledgeSourceDto> = {}) =>
      capture({
        kind: KnowledgeSourceKind.VIDEO,
        referenceUrl: VIDEO,
        ...overrides,
      });

    it('is stored by its captions, with the moment each is spoken', async () => {
      web.page = CAPTIONS;
      web.headers = { 'content-type': 'text/vtt' };
      const { request } = await captureVideo({ transcriptUrl: `${VIDEO}.vtt` });

      await ingest(request);

      expect(world.rows('contextEntry').map(({ data }) => data)).toMatchObject([
        {
          content: 'Plans start at $29. Billed monthly.',
          metadata: { endMs: 5000, mediaUrl: VIDEO, startMs: 1000 },
        },
        {
          content: 'Cancel any time.',
          metadata: { endMs: 92_500, mediaUrl: VIDEO, startMs: 90_000 },
        },
      ]);
    });

    it('on a page is stored with the address of the video, not of the page', async () => {
      web.headers = { 'content-type': 'text/html' };
      web.pages = {
        [`${VIDEO}.vtt`]: CAPTIONS,
        [PAGE]: `<video src="${VIDEO}"><track kind="captions" srclang="en" src="${VIDEO}.vtt"></video>`,
      };
      const { request } = await captureVideo({ referenceUrl: PAGE });

      await ingest(request);

      expect(world.rows('contextEntry')[0].data).toMatchObject({
        content: 'Plans start at $29. Billed monthly.',
        metadata: { mediaUrl: VIDEO, referenceUrl: PAGE },
      });
    });

    it('with more passages than a source may have fails and says why', async () => {
      const minutes = Array.from(
        { length: 2501 },
        (_, minute) =>
          `${Math.floor(minute / 60) + 10}:${String(minute % 60).padStart(2, '0')}`,
      );
      web.page = `WEBVTT\n\n${minutes
        .map((time) => `${time}:01.000 --> ${time}:02.000\nHello.`)
        .join('\n\n')}`;
      web.headers = { 'content-type': 'text/vtt' };
      const { request, version } = await captureVideo({
        transcriptUrl: `${VIDEO}.vtt`,
      });

      await ingest(request);

      expect(version).toMatchObject({
        processingError: 'Source text is too long to be indexed',
        processingState: FAILED,
      });
      expect(contents()).toEqual([]);
    });

    it('without captions fails and says why', async () => {
      web.page = 'media';
      web.headers = { 'content-type': 'video/mp4' };
      const { request, version } = await captureVideo();

      await ingest(request);

      expect(version).toMatchObject({
        processingError: 'No transcript is available for this media source',
        processingState: FAILED,
        transcriptState: 'unavailable',
      });
    });

    it('passes its transcript options through the contract of the next step', async () => {
      const { request } = await captureVideo({
        isTranscriptGenerationAllowed: true,
        transcriptUrl: `${VIDEO}.vtt`,
      });

      const state = await load(request);

      expect(state.version).toMatchObject({
        isTranscriptGenerationAllowed: true,
        transcriptUrl: `${VIDEO}.vtt`,
      });
      actionContractFor('knowledge.source.load').validateOutput(state);
      actionContractFor('knowledge.source.mark-processing').validateInput({
        state,
      });
    });
  });

  describe('a version that is not to be ingested', () => {
    it.each<[string, Row]>([
      ['was deleted', { isDeleted: true }],
      ['was purged', { retentionState: 'PAYLOAD_PURGED' }],
      ['is an older one', { isCurrent: false, processingState: READY }],
    ])('is left alone when it %s', async (_name, columns) => {
      const { request, version } = await capture({ text: TEXT });
      Object.assign(version, columns);
      const before = structuredClone(version);

      await expect(load(request)).resolves.toMatchObject({ status: 'skipped' });

      expect(version).toEqual(before);
      expect(world.rows('contextEntry')).toEqual([]);
    });

    it('changes nothing in the steps after it', async () => {
      const { request, version } = await capture({ text: TEXT });
      Object.assign(version, { isCurrent: false, processingState: READY });

      await expect(ingest(request)).resolves.toEqual({
        chunkCount: 0,
        sourceId: request.sourceId,
        status: 'skipped',
        versionId: request.versionId,
      });

      expect(version.processingState).toBe(READY);
      expect(world.rows('contextEntry')).toEqual([]);
    });

    it.each<[KnowledgeSourceKind, string]>([
      [KnowledgeSourceKind.TEXT, 'Source is missing captured text'],
      [KnowledgeSourceKind.URL, 'Source is missing a reference URL'],
    ])('fails when a %s has nothing to read', async (kind, error) => {
      const { request, source, version } = await capture(
        { text: TEXT },
        { key: 'capture-key-1' },
      );
      source.kind = kind;
      version.payload = {};

      await expect(ingest(request)).resolves.toMatchObject({
        chunkCount: 0,
        status: 'failed',
      });

      expect(version).toMatchObject({
        processingError: error,
        processingState: FAILED,
      });
      expect(world.rows('knowledgeCaptureRequest')).toMatchObject([
        { error, status: 'failed' },
      ]);
    });

    it('fails when its text is too large', async () => {
      const { request, version } = await capture({
        text: 'é'.repeat(KNOWLEDGE_SOURCE_MAX_BYTES / 2 + 1),
      });

      await expect(ingest(request)).resolves.toMatchObject({
        status: 'failed',
      });

      expect(version.processingError).toContain('byte ingest limit');
    });
  });

  it('gives a failure as one short line', () => {
    expect(toSafeFailureReason(new Error('First\nSecond'))).toBe('First');
    expect(toSafeFailureReason(new Error('a'.repeat(600)))).toHaveLength(500);
    expect(toSafeFailureReason(undefined)).toBe('Unknown error');
  });

  describe('a person who loses access during the run', () => {
    const steps: Array<
      [
        string,
        (
          service: Parameters<Parameters<typeof world.ingest>[0]>[0],
          state: KnowledgeSourceIngestState,
        ) => Promise<unknown>,
      ]
    > = [
      ['marking', (service, state) => service.markSource(state)],
      ['extracting', (service, state) => service.extractSource(state)],
      ['chunking', (service, state) => service.chunkSource(state)],
      ['storing', (service, state) => service.replaceChunks(state, 'run')],
      ['finishing', (service, state) => service.finalizeSource(state)],
    ];

    it.each(steps)('stops it before %s', async (_name, step) => {
      const { request, version } = await capture(
        { text: TEXT },
        { by: MEMBER },
      );
      const state: KnowledgeSourceIngestState = {
        ...(await load(request)),
        chunks: [TEXT],
        extracted: { text: TEXT },
      };
      world.row('brand', BRAND).assignedTo = null;

      await expect(
        world.ingest((service) => step(service, state)),
      ).rejects.toBeInstanceOf(ForbiddenException);

      expect(version.processingState).toBe(QUEUED);
      expect(world.rows('contextEntry')).toEqual([]);
    });

    it('is refused at the start without a person', async () => {
      const { request } = await capture({ text: TEXT });

      await expect(
        load({ ...request, initiatingActor: undefined }),
      ).rejects.toBeInstanceOf(ForbiddenException);
    });
  });

  describe('looking for what was left behind', () => {
    const scan = (userId = ADMIN) =>
      world.ingest((service) =>
        service.scanForBackfill({
          initiatingActor: {
            isApiKey: false,
            organizationId: ORG,
            scopes: [],
            userId,
          },
          organizationId: ORG,
        }),
      );

    it('finds each version in use that is not ready, the longest untouched first', async () => {
      const add = async (
        columns: Row,
        dto: Partial<CreateKnowledgeSourceDto> = {},
        by = ADMIN,
      ) => {
        vi.setSystemTime(Date.now() + 1000);
        const { version } = await capture({ text: TEXT, ...dto }, { by });
        return Object.assign(version, columns);
      };
      const waiting = await add({});
      const stuck = await add({ processingState: PROCESSING });
      const failed = await add({ processingState: FAILED });
      const personal = { scope: KnowledgeMemoryScope.PERSONAL };
      const own = await add({}, personal);
      await add({ processingState: READY });
      await add({ retentionState: 'PAYLOAD_PURGED' });
      await add({ isCurrent: false });
      await add({ isDeleted: true });
      await add({}, personal, MEMBER);
      await add({}, { scope: KnowledgeMemoryScope.ORG }, STRANGER);

      const { queued } = await scan();

      expect(queued.map(({ versionId }) => versionId)).toEqual(
        [waiting, stuck, failed, own].map(({ id }) => id),
      );
      expect(queued[0]).toMatchObject({
        initiatingActor: { userId: ADMIN },
        organizationId: ORG,
        sourceId: waiting.sourceId,
      });
    });

    it('fills one run and leaves the rest for the next, even when all fail', async () => {
      await capturePage();
      const [source] = world.rows('knowledgeSource');
      const [version] = world.rows('knowledgeSourceVersion');
      for (let index = 1; index <= MAX_FOR_EACH_ITEMS; index += 1) {
        world.seed('knowledgeSource', { ...source, id: `s${index}` });
        world.seed('knowledgeSourceVersion', {
          ...version,
          id: `v${index}`,
          sourceId: `s${index}`,
        });
      }
      web.status = 500;

      const first = await scan();
      vi.setSystemTime(Date.now() + 1000);
      for (const request of first.queued) await ingest(request);
      const second = await scan();

      expect(first.queued).toHaveLength(MAX_FOR_EACH_ITEMS);
      expect(second.queued).toHaveLength(MAX_FOR_EACH_ITEMS);
      const tried = first.queued.map(({ versionId }) => versionId);
      expect(tried).not.toContain(second.queued[0].versionId);
    });

    it('is for admins', async () => {
      await expect(scan(MEMBER)).rejects.toBeInstanceOf(ForbiddenException);
    });
  });

  it('runs without a person on a self-hosted installation', async () => {
    const { request, version } = await capture({ text: TEXT });
    vi.stubEnv('GENFEED_CLOUD', '');
    const unattended = { ...request, initiatingActor: undefined };

    await expect(load(unattended)).resolves.toMatchObject({ status: 'ready' });
    await expect(
      world.ingest((service) =>
        service.scanForBackfill({ organizationId: ORG }),
      ),
    ).resolves.toMatchObject({ queued: [{ versionId: version.id }] });
  });
});
