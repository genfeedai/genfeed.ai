import type { CreateKnowledgeSourceDto } from '@api/collections/contexts/dto/create-knowledge-source.dto';
import {
  buildCaptureVersion,
  hashKnowledgeContent,
} from '@api/collections/contexts/services/knowledge-capture.service';
import {
  ADMIN,
  BRAND,
  createKnowledgeCaptureWorld,
  MEMBER,
  ORG,
  STRANGER,
} from '@api/collections/contexts/services/knowledge-capture.world.testing';
import type { Row } from '@api/shared/testing/in-memory-tables';
import {
  KnowledgeMemoryScope,
  KnowledgeProcessingState,
  KnowledgeSourceKind,
  KnowledgeSourcePurpose,
} from '@genfeedai/contracts';
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
} from '@nestjs/common';

vi.unmock('@genfeedai/prisma');

const web = vi.hoisted(() => ({
  /** The addresses that were fetched, oldest first. */
  fetched: [] as string[],
  page: 'Plans start at $29.',
}));
vi.mock('@libs/security/destination-guard', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  safeFetch: async (url: string) => {
    web.fetched.push(url);
    return new Response(web.page, {
      headers: { 'content-type': 'text/plain' },
    });
  },
}));

const PAGE = 'https://brand.example/pricing';
const KEY = 'capture-key-123';
const NOW = new Date('2026-09-06T10:00:00.000Z');
const { FAILED, PROCESSING, QUEUED, READY } = KnowledgeProcessingState;

describe('KnowledgeCaptureService', () => {
  let world: ReturnType<typeof createKnowledgeCaptureWorld>;

  const dto = (
    overrides: Partial<CreateKnowledgeSourceDto> = {},
  ): CreateKnowledgeSourceDto => ({
    kind: KnowledgeSourceKind.TEXT,
    purpose: KnowledgeSourcePurpose.BRAND_TRUTH,
    scope: KnowledgeMemoryScope.BRAND,
    title: 'Pricing',
    ...overrides,
  });
  const text = (value = 'Plans start at $29.') => dto({ text: value });
  const page = () => dto({ kind: KnowledgeSourceKind.URL, referenceUrl: PAGE });
  const capture = (
    source: CreateKnowledgeSourceDto,
    { by = ADMIN, key }: { by?: string; key?: string } = {},
  ) => world.as(by, (service, actor) => service.capture(actor, source, key));
  const retry = (sourceId: string, by = ADMIN) =>
    world.as(by, (service, actor) => service.retry(actor, sourceId));
  const refresh = (sourceId: string, tickKey?: string, by = ADMIN) =>
    world.as(by, (service, actor) =>
      service.refreshExisting(actor, sourceId, undefined, tickKey),
    );
  const addVersion = (sourceId: string, value: string) =>
    world.as(ADMIN, (service, actor) =>
      service.createVersion(
        actor,
        sourceId,
        buildCaptureVersion({ text: value, title: 'Pricing' }),
      ),
    );
  /** A source whose first version is in the state its ingestion left. */
  const captured = async (
    source: CreateKnowledgeSourceDto,
    processingState = READY,
  ) => {
    const result = await capture(source);
    const version = world.row('knowledgeSourceVersion', result.version?.id);
    version.processingState = processingState;
    world.endRuns(processingState === FAILED ? 'failed' : 'completed');
    return { source: world.row('knowledgeSource', result.source.id), version };
  };
  const waitingRequests = () =>
    world.waiting.map(
      ({ inputValues }) => (inputValues as { request: Row }).request,
    );
  const requestFor = (sourceId: unknown, versionId: unknown): Row => ({
    initiatingActor: {
      isApiKey: false,
      organizationId: ORG,
      scopes: [],
      userId: ADMIN,
    },
    organizationId: ORG,
    sourceId,
    versionId,
  });
  const expectNothingStored = (): void => {
    for (const table of [
      'knowledgeSource',
      'knowledgeSourceVersion',
      'knowledgeCaptureRequest',
      'knowledgeSpaceMembership',
    ])
      expect(world.rows(table)).toEqual([]);
    expect(world.waiting).toEqual([]);
  };

  beforeEach(() => {
    vi.useFakeTimers({ now: NOW });
    vi.stubEnv('GENFEED_CLOUD', '1');
    web.fetched = [];
    web.page = 'Plans start at $29.';
    world = createKnowledgeCaptureWorld();
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllEnvs();
  });

  describe('capturing a source', () => {
    it('stores it with its first version, files it in the inbox and queues its ingestion', async () => {
      const result = await capture(text());

      const [source] = world.rows('knowledgeSource');
      const [version] = world.rows('knowledgeSourceVersion');
      expect(source).toMatchObject({
        brandId: BRAND,
        organizationId: ORG,
        scope: KnowledgeMemoryScope.BRAND,
        title: 'Pricing',
        userId: ADMIN,
      });
      expect(version).toMatchObject({
        contentHash: hashKnowledgeContent('Plans start at $29.'),
        isCurrent: true,
        observedAt: NOW,
        payload: { text: 'Plans start at $29.' },
        processingState: QUEUED,
        provenance: {
          capturedAt: NOW.toISOString(),
          capturedBy: 'api',
          initiatingActor: { organizationId: ORG, userId: ADMIN },
          title: 'Pricing',
        },
        sourceId: source.id,
        version: 1,
      });
      const [inbox] = world.rows('knowledgeSpace');
      expect(inbox).toMatchObject({ isInbox: true, brandId: BRAND });
      expect(world.rows('knowledgeSpaceMembership')).toMatchObject([
        { sourceId: source.id, spaceId: inbox.id },
      ]);
      expect(waitingRequests()).toEqual([requestFor(source.id, version.id)]);
      expect(result).toMatchObject({
        jobId: world.waiting[0].jobId,
        source: { id: source.id },
        version: { id: version.id },
      });
    });

    it('keeps only the description when nothing is captured yet', async () => {
      const result = await capture(dto());

      expect(result).toEqual({
        source: expect.objectContaining({ title: 'Pricing' }),
      });
      expect(world.rows('knowledgeSourceVersion')).toEqual([]);
      expect(world.waiting).toEqual([]);
    });

    it.each<[string, Partial<CreateKnowledgeSourceDto>, string]>([
      [
        'a page without an address',
        { kind: KnowledgeSourceKind.URL, text: 'no url' },
        'URL sources require a reference URL',
      ],
      [
        'a text without text',
        { referenceUrl: PAGE },
        'TEXT sources require captured text',
      ],
    ])('refuses %s and stores nothing', async (_name, source, message) => {
      await expect(capture(dto(source))).rejects.toThrow(message);
      await expect(capture(dto(source), { key: KEY })).rejects.toThrow(message);

      expectNothingStored();
    });

    it('can be retried when the queue was away', async () => {
      world.redis.isDown = true;
      await expect(capture(text())).rejects.toThrow('Redis is away');
      world.redis.isDown = false;

      const [source] = world.rows('knowledgeSource');
      const [version] = world.rows('knowledgeSourceVersion');
      await retry(String(source.id));

      expect(waitingRequests()).toEqual([requestFor(source.id, version.id)]);
      expect(world.rows('knowledgeSourceVersion')).toHaveLength(1);
    });
  });

  describe('capturing with a key', () => {
    it('captures once however often it is asked', async () => {
      const first = await capture(text(), { key: KEY });
      const second = await capture(text(), { key: KEY });

      expect(second).toEqual(first);
      expect(world.rows('knowledgeSource')).toHaveLength(1);
      expect(world.rows('knowledgeSourceVersion')).toHaveLength(1);
      expect(waitingRequests()).toEqual([
        requestFor(first.source.id, first.version?.id),
      ]);
    });

    it('queues the stored capture when the queue was away the first time', async () => {
      world.redis.isDown = true;
      await expect(capture(text(), { key: KEY })).rejects.toThrow(
        'Redis is away',
      );
      world.redis.isDown = false;

      const { source, version } = await capture(text(), { key: KEY });

      expect(world.rows('knowledgeSource')).toHaveLength(1);
      expect(waitingRequests()).toEqual([requestFor(source.id, version?.id)]);
    });

    it.each([PROCESSING, READY, FAILED])(
      'does not start over a capture that is %s',
      async (state) => {
        const { version } = await capture(text(), { key: KEY });
        world.row('knowledgeSourceVersion', version?.id).processingState =
          state;
        world.endRuns('completed');

        const again = await capture(text(), { key: KEY });

        expect(again.version).toMatchObject({
          id: version?.id,
          processingState: state,
        });
        expect(again.jobId).toBeUndefined();
        expect(world.waiting).toEqual([]);
      },
    );

    it.each<[string, Partial<CreateKnowledgeSourceDto>]>([
      ['text', { text: 'Plans start at $39.' }],
      ['title', { title: 'Prices' }],
      ['purpose', { purpose: KnowledgeSourcePurpose.RESEARCH }],
      ['scope', { scope: KnowledgeMemoryScope.ORG }],
      ['origin', { provenance: { capturedBy: 'extension' } }],
    ])('refuses the key for another %s', async (_name, change) => {
      await capture(text(), { key: KEY });

      await expect(
        capture({ ...text(), ...change }, { key: KEY }),
      ).rejects.toBeInstanceOf(ConflictException);

      expect(world.rows('knowledgeSource')).toHaveLength(1);
      expect(world.waiting).toHaveLength(1);
    });

    it('refuses a malformed key, or a key for nothing captured', async () => {
      await expect(capture(text(), { key: 'bad key' })).rejects.toThrow(
        'Idempotency-Key',
      );
      await expect(capture(dto(), { key: KEY })).rejects.toThrow(
        'requires text',
      );

      expectNothingStored();
    });

    it('stores nothing when a part of the capture fails', async () => {
      world.failures.set(
        'knowledgeSourceVersion.create',
        new Error('Database is away'),
      );

      await expect(capture(text(), { key: KEY })).rejects.toThrow(
        'Database is away',
      );

      expectNothingStored();
    });
  });

  it('identifies a fetched source by its address and keeps what the caller says of its origin', () => {
    const version = buildCaptureVersion(
      {
        isTranscriptGenerationAllowed: true,
        provenance: { capturedBy: 'extension', selection: true },
        referenceUrl: PAGE,
        title: 'Pricing',
        transcriptUrl: `${PAGE}.vtt`,
      },
      NOW,
    );

    expect(version).toEqual({
      contentHash: hashKnowledgeContent(PAGE),
      observedAt: NOW.toISOString(),
      payload: {
        isTranscriptGenerationAllowed: true,
        referenceUrl: PAGE,
        transcriptUrl: `${PAGE}.vtt`,
      },
      provenance: {
        capturedAt: NOW.toISOString(),
        capturedBy: 'extension',
        selection: true,
        title: 'Pricing',
        url: PAGE,
      },
    });
    expect(version.contentHash).toMatch(/^sha256:[a-f0-9]{64}$/);
  });

  describe('retrying', () => {
    it('ingests the same version again after a failure', async () => {
      const { source, version } = await captured(text(), FAILED);
      version.processingError = 'The model is away';

      const result = await retry(String(source.id));

      expect(result.version.id).toBe(version.id);
      expect(version).toMatchObject({
        processingError: null,
        processingState: QUEUED,
      });
      expect(world.rows('knowledgeSourceVersion')).toHaveLength(1);
      expect(waitingRequests()).toEqual([requestFor(source.id, version.id)]);
    });

    it.each<[KnowledgeProcessingState, string]>([
      [READY, 'already ingested'],
      [PROCESSING, 'still being ingested'],
    ])('is refused while the source is %s', async (state, message) => {
      const { source, version } = await captured(text(), state);

      await expect(retry(String(source.id))).rejects.toThrow(message);

      expect(version.processingState).toBe(state);
      expect(world.waiting).toEqual([]);
    });

    it('is refused for a source nothing was captured for', async () => {
      const { source } = await capture(dto());

      await expect(retry(source.id)).rejects.toBeInstanceOf(
        BadRequestException,
      );
    });

    it('is only for people who can see the source', async () => {
      const { source } = await captured(
        dto({ scope: KnowledgeMemoryScope.PERSONAL, text: 'Private' }),
        FAILED,
      );

      for (const by of [MEMBER, STRANGER])
        await expect(retry(String(source.id), by)).rejects.toMatchObject({
          status: 404,
        });

      expect(world.waiting).toEqual([]);
    });
  });

  describe('capturing a new version of a source', () => {
    it('leaves the ingested version in use until the new one is ready', async () => {
      const { source, version } = await captured(text());

      const added = await addVersion(String(source.id), 'Plans start at $39.');

      expect(version.isCurrent).toBe(true);
      expect(added.version).toMatchObject({ isCurrent: false, version: 2 });
      expect(world.rows('knowledgeSourceRefreshRun')).toMatchObject([
        {
          candidateVersionId: added.version.id,
          expectedCurrentVersionId: version.id,
          status: 'PROCESSING',
        },
      ]);
      expect(waitingRequests()).toEqual([
        requestFor(source.id, added.version.id),
      ]);
    });

    it('is refused while another one is on its way', async () => {
      const { source } = await captured(text());
      await addVersion(String(source.id), 'Plans start at $39.');

      await expect(
        addVersion(String(source.id), 'Plans start at $49.'),
      ).rejects.toBeInstanceOf(ConflictException);

      expect(world.rows('knowledgeSourceVersion')).toHaveLength(2);
      expect(world.waiting).toHaveLength(1);
    });

    /** A new version whose ingestion failed, next to the one in use. */
    const failedVersion = async () => {
      const first = await captured(text());
      const sourceId = String(first.source.id);
      const added = await addVersion(sourceId, 'Plans start at $39.');
      const candidate = world.row('knowledgeSourceVersion', added.version.id);
      candidate.processingState = FAILED;
      const [run] = world.rows('knowledgeSourceRefreshRun');
      Object.assign(run, { error: 'Ingestion failed', status: 'FAILED' });
      world.endRuns('failed');
      return { ...first, candidate, run, sourceId };
    };

    it('retries the new version, not the one in use', async () => {
      const { candidate, run, sourceId, version } = await failedVersion();

      const result = await retry(sourceId);

      expect(result.version.id).toBe(candidate.id);
      expect(candidate).toMatchObject({
        isCurrent: false,
        processingState: QUEUED,
      });
      expect(run).toMatchObject({ error: null, status: 'PROCESSING' });
      expect(version.processingState).toBe(READY);
      expect(waitingRequests()).toEqual([requestFor(sourceId, candidate.id)]);
    });

    it('does not retry it when the version in use has changed', async () => {
      const { candidate, run, sourceId } = await failedVersion();
      run.expectedCurrentVersionId = 'an earlier version';

      await expect(retry(sourceId)).rejects.toThrow('predecessor changed');

      expect(candidate.processingState).toBe(FAILED);
      expect(world.waiting).toEqual([]);
    });
  });

  describe('refreshing a source', () => {
    it('fetches its page again and ingests what it says now', async () => {
      const { source, version } = await captured(page());
      web.page = 'Plans start at $39.';

      const result = await capture(dto({ sourceId: String(source.id) }));

      expect(web.fetched).toEqual([PAGE]);
      const [, candidate] = world.rows('knowledgeSourceVersion');
      expect(candidate).toMatchObject({
        contentHash: hashKnowledgeContent('Plans start at $39.'),
        isCurrent: false,
        payload: { referenceUrl: PAGE, text: 'Plans start at $39.' },
        version: 2,
      });
      expect(waitingRequests()).toEqual([requestFor(source.id, candidate.id)]);
      expect(result).toMatchObject({
        jobId: world.waiting[0].jobId,
        source: { id: source.id },
        version: { id: version.id },
      });
      expect(world.rows('knowledgeSource')).toHaveLength(1);
    });

    it('on a schedule waits until the source is due, and runs once per tick', async () => {
      const { source } = await captured(page());
      const sourceId = String(source.id);
      const later = (minutes: number) =>
        new Date(NOW.getTime() + minutes * 60_000);

      await refresh(sourceId, 'fire-1');
      Object.assign(source, { isRefreshEnabled: true, nextCheckAt: later(1) });
      await refresh(sourceId, 'fire-1');
      expect(web.fetched).toEqual([]);

      vi.setSystemTime(later(2));
      await refresh(sourceId, 'fire-1');
      await refresh(sourceId, 'fire-1');

      expect(web.fetched).toEqual([PAGE]);
      expect(world.rows('knowledgeSourceRefreshRun')).toMatchObject([
        { tickKey: 'fire-1' },
      ]);
      expect(world.waiting).toHaveLength(1);
    });

    it.each<[string, () => Promise<unknown>, string]>([
      ['a text', () => captured(text()), 'URL and RSS'],
      [
        'a page that was never captured',
        () => capture(dto({ kind: KnowledgeSourceKind.URL })),
        'no captured version',
      ],
      [
        'a page whose address was purged',
        async () => {
          const { version } = await captured(page());
          version.payload = null;
        },
        'no captured reference URL',
      ],
    ])('is refused for %s', async (_name, arrange, message) => {
      await arrange();
      const [source] = world.rows('knowledgeSource');

      await expect(refresh(String(source.id))).rejects.toThrow(message);

      expect(web.fetched).toEqual([]);
      expect(world.rows('knowledgeSourceRefreshRun')).toEqual([]);
    });

    it('stops its schedule', async () => {
      const { source } = await captured(page());
      const workflow = world.seed('workflow', {
        id: 'workflow-1',
        isScheduleEnabled: true,
        organizationId: ORG,
      });
      Object.assign(source, {
        isRefreshEnabled: true,
        refreshWorkflowId: workflow.id,
      });
      world.redis.schedules.add('workflow-schedule:workflow-1');

      await world.as(ADMIN, (service, actor) =>
        service.unscheduleRefresh(actor, String(source.id)),
      );

      expect(source.isRefreshEnabled).toBe(false);
      expect(workflow.isScheduleEnabled).toBe(false);
      expect([...world.redis.schedules]).toEqual([]);
    });
  });

  describe('ingesting everything that was left behind', () => {
    const backfill = (by = ADMIN) =>
      world.as(by, (service, actor) => service.backfill(actor));

    it('queues one run for the organization, however often it is asked', async () => {
      const first = await backfill();

      await expect(backfill()).resolves.toEqual(first);
      expect(world.waiting.map(({ jobId }) => jobId)).toEqual([first.jobId]);
      expect(waitingRequests()).toEqual([
        {
          initiatingActor: {
            isApiKey: false,
            organizationId: ORG,
            scopes: [],
            userId: ADMIN,
          },
          organizationId: ORG,
        },
      ]);
    });

    it('is for admins', async () => {
      await expect(backfill(MEMBER)).rejects.toBeInstanceOf(ForbiddenException);

      expect(world.waiting).toEqual([]);
    });
  });
});
