import {
  ACTOR,
  apifyRun,
  createResearchRunnerWorld,
  INPUT,
  listedRun,
  ORG,
} from '@api/services/research-access/research-collection-runner.world.testing';
import {
  type ResearchScanGrant,
  runWithResearchScanGrant,
} from '@api/services/research-access/research-scan.context';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.unmock('@genfeedai/prisma');

/** Plans and denial only exist on hosted installs, so both modes pin this. */
const deployment = vi.hoisted(() => ({ isHosted: true }));
vi.mock('@genfeedai/config', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@genfeedai/config')>()),
  isSaaS: () => deployment.isHosted,
}));

const STARTED = '2026-09-24T12:00:00.000Z';
const AFTER_LEASE = new Date('2026-09-24T12:16:00.000Z');
const PENDING = 'research_collection_recovery_pending';
const DENIED = 'research_paid_access_required';

describe('ResearchCollectionRunner', () => {
  let world: ReturnType<typeof createResearchRunnerWorld>;

  beforeEach(() => {
    deployment.isHosted = true;
    vi.useFakeTimers({ now: new Date(STARTED), toFake: ['Date'] });
    world = createResearchRunnerWorld();
    world.subscribe();
  });

  afterEach(() => vi.useRealTimers());

  const job = () => world.jobs()[0];
  /** A job whose start was made and never answered. */
  const addUnrecorded = (status = 'starting') =>
    world.addJob({ datasetId: null, status, upstreamRunId: null });
  const scan = (hasStartedRun = false): ResearchScanGrant => ({
    hasStartedRun,
    library: 'ads',
    organizationId: ORG,
    scanId: 'scan-1',
  });

  describe('a new collection', () => {
    it('starts one run, returns its rows and records its verified cost', async () => {
      world.apify.datasets['dataset-1'] = [{ id: 'row-1' }, { id: 'row-2' }];

      await expect(world.run()).resolves.toEqual([
        { id: 'row-1' },
        { id: 'row-2' },
      ]);

      expect(world.starts).toEqual([
        {
          body: INPUT,
          headers: {
            Authorization: 'Bearer token',
            'Content-Type': 'application/json',
          },
        },
      ]);
      expect(world.jobs()).toMatchObject([
        {
          actualCostMicroUsd: 20_000,
          inflightRequestKey: null,
          organizationId: ORG,
          scope: 'hosted',
          status: 'succeeded',
          upstreamRunId: 'run-1',
        },
      ]);
      expect(world.logged).toEqual({
        finished: [
          {
            actorId: ACTOR,
            costUsd: 0.02,
            items: 2,
            runId: 'run-1',
            scope: 'hosted',
            status: 'SUCCEEDED',
          },
        ],
        started: [{ actorId: ACTOR, runId: 'run-1', scope: 'hosted' }],
      });
    });

    it('passes admission, then records the submission time, then posts', async () => {
      const submitted: unknown[] = [];
      world.hooks.onAdmission = () => {
        submitted.push(job().startAttemptedAt);
        vi.setSystemTime(new Date('2026-09-24T12:00:20.000Z'));
      };
      world.hooks.onStart = () => submitted.push(job().startAttemptedAt);

      await world.run();

      expect(submitted).toEqual([null, new Date('2026-09-24T12:00:20.000Z')]);
    });

    it('counts the scan once a run starts', async () => {
      const grant = scan();

      await runWithResearchScanGrant(grant, world.run);

      expect(grant.hasStartedRun).toBe(true);
    });

    it('buys nothing and stores no job without paid access', async () => {
      world.unsubscribe();

      await expect(world.run()).rejects.toThrow(DENIED);

      expect(world.jobs()).toEqual([]);
      expect(world.starts).toEqual([]);
      expect(world.requests).toEqual([]);
    });

    it('does not post when access is revoked before the start, and settles at zero cost', async () => {
      world.hooks.onAdmission = world.unsubscribe;

      await expect(world.run()).rejects.toThrow(DENIED);

      expect(world.starts).toEqual([]);
      expect(job()).toMatchObject({
        actualCostMicroUsd: 0,
        inflightRequestKey: null,
        status: 'failed',
        terminalReason: 'no_start:access_denied',
      });
    });

    it('does not post for a suspended account', async () => {
      world.admission.error = new Error('account suspended');

      await expect(world.run()).rejects.toThrow('account suspended');

      expect(world.starts).toEqual([]);
      expect(world.failures).toEqual([
        ['hosted', ACTOR, world.admission.error],
      ]);
      expect(job()).toMatchObject({
        actualCostMicroUsd: 0,
        terminalReason: 'no_start:admission_rejected',
      });
    });

    it('does not post without a collection token', async () => {
      world.tokens.value = null;

      await expect(world.run()).rejects.toThrow(
        'paid_creative_apify_token_missing',
      );

      expect(world.starts).toEqual([]);
      expect(job()).toMatchObject({
        actualCostMicroUsd: 0,
        status: 'failed',
        terminalReason: 'no_start:collection_token_missing',
      });
    });

    it('does not post when another owner took the job before the start', async () => {
      world.hooks.onAdmission = () => {
        job().leaseToken = 'another-owner';
      };

      await expect(world.run()).rejects.toThrow(PENDING);

      expect(world.starts).toEqual([]);
      expect(job()).toMatchObject({
        leaseToken: 'another-owner',
        status: 'starting',
      });
    });

    it('does not post when the start lease has already run out', async () => {
      world.hooks.onToken = () => {
        vi.setSystemTime(new Date('2026-09-24T13:00:00.000Z'));
      };

      await expect(world.run()).rejects.toThrow(PENDING);

      expect(world.starts).toEqual([]);
      expect(job()).toMatchObject({ status: 'requested' });
    });

    it('settles a refused start at zero cost and reports it as a submission failure', async () => {
      const refused = Object.assign(new Error('Forbidden'), {
        response: { status: 403 },
      });
      world.apify.start = refused;

      await expect(world.run()).rejects.toBe(refused);

      expect(world.failures).toEqual([
        ['hosted', ACTOR, refused, 'submission'],
      ]);
      expect(job()).toMatchObject({
        actualCostMicroUsd: 0,
        inflightRequestKey: null,
        terminalReason: 'no_start:start_rejected',
      });
    });

    it('keeps the job and refuses another start after an ambiguous timeout', async () => {
      world.apify.start = new Error('timeout');

      await expect(world.run()).rejects.toThrow(PENDING);
      await expect(world.run()).rejects.toThrow(PENDING);

      expect(world.starts).toHaveLength(1);
      expect(world.requests).toEqual([]);
      expect(world.jobs()).toMatchObject([
        { status: 'ambiguous', upstreamRunId: null },
      ]);
      expect(job().inflightRequestKey).not.toBeNull();
    });

    it.each([
      { counted: false, earlier: false, status: 402 },
      { counted: true, earlier: true, status: 402 },
      { counted: true, earlier: false, status: 503 },
    ])(
      'counts the scan as $counted after HTTP $status with an earlier start of $earlier',
      async ({ counted, earlier, status }) => {
        world.apify.start = Object.assign(new Error('Start failed'), {
          response: { status },
        });
        const grant = scan(earlier);

        await expect(
          runWithResearchScanGrant(grant, world.run),
        ).rejects.toThrow();

        expect(grant.hasStartedRun).toBe(counted);
        expect(world.starts).toHaveLength(1);
      },
    );

    it('gives the scan back when the run fails at a confirmed zero cost', async () => {
      vi.useFakeTimers({ now: new Date(STARTED) });
      world.apify.runs['run-1'] = [
        apifyRun({ status: 'FAILED', usageTotalUsd: 0 }),
      ];
      const grant = scan();

      const settled = expect(
        runWithResearchScanGrant(grant, world.run),
      ).rejects.toThrow('ended with status: FAILED');
      await vi.advanceTimersByTimeAsync(10_000);
      await settled;

      expect(grant.hasStartedRun).toBe(false);
      expect(world.requests).toEqual(['actor-runs/run-1', 'actor-runs/run-1']);
    });

    it('lets the owner finish one run while a duplicate sees none yet', async () => {
      let answer: (run: unknown) => void = () => undefined;
      world.apify.start = new Promise((resolve) => {
        answer = resolve;
      });

      const first = world.run();
      await vi.waitFor(() => expect(world.starts).toHaveLength(1));
      await expect(world.run()).rejects.toThrow(PENDING);
      answer(apifyRun({ status: 'RUNNING' }));

      await expect(first).resolves.toEqual([{ id: 'ad-1' }]);
      expect(world.starts).toHaveLength(1);
      expect(world.jobs()).toHaveLength(1);
    });
  });

  describe('a recorded run', () => {
    it('is resumed instead of starting another', async () => {
      world.addJob();

      await expect(world.run()).resolves.toEqual([{ id: 'ad-1' }]);

      expect(world.starts).toEqual([]);
      expect(world.requests).toEqual([
        'actor-runs/run-1',
        'datasets/dataset-1/items',
      ]);
      expect(job()).toMatchObject({
        actualCostMicroUsd: 20_000,
        status: 'succeeded',
      });
    });

    it('is never resumed by another organization asking for the same thing', async () => {
      world.addJob();
      world.subscribe('org-2');
      world.apify.start = apifyRun({ id: 'run-2', status: 'RUNNING' });
      world.apify.runs['run-2'] = [apifyRun({ id: 'run-2' })];

      await world.runner.run('org-2', ACTOR, INPUT);

      expect(world.starts).toHaveLength(1);
      expect(world.jobs()).toMatchObject([
        { organizationId: ORG, status: 'running' },
        { organizationId: 'org-2', status: 'succeeded' },
      ]);
    });

    it('does not ask account admission again', async () => {
      world.addJob();
      world.admission.error = new Error('account suspended');

      await expect(world.run()).resolves.toEqual([{ id: 'ad-1' }]);

      expect(world.admission.asked).toEqual([]);
    });

    it.each([
      { when: 'before the call', revoke: 'unsubscribe' },
      { when: 'while the run is being resumed', revoke: 'onToken' },
    ])(
      'settles its cost but reads no data when access is revoked $when',
      async ({ revoke }) => {
        world.addJob();
        if (revoke === 'onToken') world.hooks.onToken = world.unsubscribe;
        else world.unsubscribe();

        await expect(world.run()).rejects.toThrow(DENIED);

        expect(world.requests).toEqual(['actor-runs/run-1']);
        expect(job()).toMatchObject({
          actualCostMicroUsd: 20_000,
          inflightRequestKey: null,
          status: 'succeeded',
        });
      },
    );

    it('is left alone for a denied caller asking under another request scope', async () => {
      world.addJob();
      world.unsubscribe();

      await expect(
        world.runner.run(ORG, ACTOR, INPUT, {
          requestScope: 'social-source-hosted',
        }),
      ).rejects.toThrow(DENIED);

      expect(world.requests).toEqual([]);
      expect(job().status).toBe('running');
    });

    it('stays recoverable when the dataset cannot be read', async () => {
      world.addJob();
      world.apify.datasets['dataset-1'] = new Error('dataset unavailable');

      await expect(world.run()).rejects.toThrow('dataset unavailable');

      expect(world.starts).toEqual([]);
      expect(job()).toMatchObject({
        status: 'running',
        upstreamRunId: 'run-1',
      });
      expect(job().inflightRequestKey).not.toBeNull();
    });

    it('never switches accounts when its own token is gone', async () => {
      world.addJob({ scope: `byok:${ORG}` });
      world.tokens.value = null;

      await expect(world.run()).rejects.toThrow(PENDING);

      expect(world.tokens.requested).toEqual([`${ORG} byok-only`]);
      expect(world.requests).toEqual([]);
    });

    it.each([undefined, Number.NaN, -1])(
      'stays open while its usage is unverified (%s)',
      async (usageTotalUsd) => {
        world.addJob();
        world.apify.runs['run-1'] = [apifyRun({ usageTotalUsd })];

        await expect(world.run()).rejects.toThrow(
          'research_collection_cost_unverified',
        );

        expect(world.requests).toEqual(['actor-runs/run-1']);
        expect(job().status).toBe('running');
      },
    );

    it.each(['FAILED', 'TIMED-OUT'] as const)(
      'records the cost of a %s run without reading data',
      async (status) => {
        world.addJob();
        world.apify.runs['run-1'] = [apifyRun({ status })];

        await expect(world.run()).rejects.toThrow(
          `ended with status: ${status}`,
        );

        expect(world.requests).toEqual(['actor-runs/run-1']);
        expect(job()).toMatchObject({
          actualCostMicroUsd: 20_000,
          status: 'failed',
          terminalReason: `run_${status.toLowerCase()}`,
        });
      },
    );

    it('is read again after a status check fails with a 502', async () => {
      vi.useFakeTimers({ now: new Date(STARTED) });
      world.addJob();
      world.apify.runs['run-1'] = [
        Object.assign(new Error('Request failed with status code 502'), {
          isAxiosError: true,
          response: { data: '<html></html>', status: 502 },
        }),
        apifyRun(),
      ];

      const settled = world.run();
      await vi.advanceTimersByTimeAsync(5_000);

      await expect(settled).resolves.toEqual([{ id: 'ad-1' }]);
    });

    it('keeps its identity when it is still running after the wait', async () => {
      vi.useFakeTimers({ now: new Date(STARTED) });
      world.addJob();
      world.apify.runs['run-1'] = [apifyRun({ status: 'RUNNING' })];

      const settled = expect(world.run()).rejects.toThrow(PENDING);
      await vi.advanceTimersByTimeAsync(125_000);
      await settled;

      expect(world.starts).toEqual([]);
      expect(job()).toMatchObject({
        status: 'running',
        upstreamRunId: 'run-1',
      });
    });
  });

  describe('recovering a start that recorded no run', () => {
    beforeEach(() => vi.setSystemTime(AFTER_LEASE));

    const expectOpen = () => expect(job().inflightRequestKey).not.toBeNull();

    it.each([STARTED, '2026-09-24T12:00:10.000Z'])(
      'stays pending when a run started at %s could be ours',
      async (startedAt) => {
        addUnrecorded('ambiguous');
        world.apify.pages = [[listedRun(startedAt)]];

        await expect(world.run()).rejects.toThrow(PENDING);

        expectOpen();
        expect(world.starts).toEqual([]);
      },
    );

    it('does not even list runs while the start lease is active', async () => {
      vi.setSystemTime(new Date(STARTED));
      addUnrecorded('requested');

      await expect(world.run()).rejects.toThrow(PENDING);

      expect(world.requests).toEqual([]);
      expectOpen();
    });

    it.each([
      { listed: 'no run', runs: [] },
      {
        listed: 'only a run far outside the start window',
        runs: [listedRun('2026-09-24T12:10:00.000Z')],
      },
    ])(
      'closes it as unreconciled, not failed, when the list holds $listed',
      async ({ runs }) => {
        addUnrecorded();
        world.apify.pages = [runs];

        await expect(world.run()).rejects.toThrow(
          'research_collection_start_unreconciled',
        );

        expect(world.starts).toEqual([]);
        expect(job()).toMatchObject({
          actualCostMicroUsd: 0,
          inflightRequestKey: null,
          status: 'unreconciled_start',
          terminalReason: 'start_unreconciled',
        });
      },
    );

    const busyPage = Array.from({ length: 20 }, (_, index) =>
      listedRun('2026-09-24T12:05:00.000Z', `run-busy-${index}`),
    );

    it('pages back past a busy shared actor to find the run', async () => {
      addUnrecorded();
      world.apify.pages = [busyPage, [listedRun('2026-09-24T12:00:01.000Z')]];

      await expect(world.run()).rejects.toThrow(PENDING);

      expect(world.requests).toEqual([
        'acts/apify~facebook-ads-scraper/runs?desc=1&limit=20&offset=0',
        'acts/apify~facebook-ads-scraper/runs?desc=1&limit=20&offset=20',
      ]);
      expectOpen();
    });

    it('treats the page limit as inconclusive, not as no match', async () => {
      addUnrecorded();
      world.apify.pages = [busyPage];

      await expect(world.run()).rejects.toThrow(PENDING);

      expect(world.requests).toHaveLength(5);
      expectOpen();
    });

    it('stays pending when the job changes owner while runs are listed', async () => {
      addUnrecorded();
      world.hooks.onList = () => {
        job().leaseToken = 'another-owner';
      };

      await expect(world.run()).rejects.toThrow(PENDING);

      expectOpen();
      expect(job().status).toBe('starting');
    });
  });

  describe('rows stored before start times and lease tokens', () => {
    const legacy = {
      leaseExpiresAt: null,
      leaseToken: null,
      startAttemptedAt: null,
    };

    it('settles a recorded run, then starts a new collection', async () => {
      world.addJob(legacy);
      world.apify.start = apifyRun({ id: 'run-2', status: 'RUNNING' });
      world.apify.runs['run-2'] = [apifyRun({ id: 'run-2' })];

      await world.run();
      await world.run();

      expect(world.starts).toHaveLength(1);
      expect(world.jobs()).toMatchObject([
        { inflightRequestKey: null, leaseToken: expect.any(String) },
        { inflightRequestKey: null, upstreamRunId: 'run-2' },
      ]);
    });

    it('finishes an ambiguous row only when no run is listed at all', async () => {
      world.addJob({
        ...legacy,
        datasetId: null,
        status: 'ambiguous',
        upstreamRunId: null,
      });
      world.apify.pages = [[listedRun(STARTED)], []];

      await expect(world.run()).rejects.toThrow(PENDING);
      expect(job().inflightRequestKey).not.toBeNull();
      await expect(world.run()).rejects.toThrow(
        'research_collection_start_unconfirmed',
      );

      expect(job()).toMatchObject({
        inflightRequestKey: null,
        leaseToken: expect.any(String),
        status: 'failed',
        terminalReason: 'start_not_recorded',
      });
    });
  });

  describe('a self-hosted install', () => {
    beforeEach(() => {
      deployment.isHosted = false;
    });

    it('runs the actor directly for a caller without an organization', async () => {
      await expect(world.runner.run(undefined, ACTOR, INPUT)).resolves.toEqual([
        { id: 'legacy-row' },
      ]);

      expect(world.unscoped).toEqual([[ACTOR, INPUT]]);
      expect(world.jobs()).toEqual([]);
    });

    it('refuses a scoped request without an organization', async () => {
      await expect(
        world.runner.run(undefined, ACTOR, INPUT, { requestScope: 'social' }),
      ).rejects.toThrow(DENIED);

      expect(world.unscoped).toEqual([]);
    });
  });
});
