import type { ApifyActorRun } from '@api/services/integrations/apify/interfaces/apify.interfaces';
import type { ApifyBaseService } from '@api/services/integrations/apify/services/modules/apify-base.service';
import { ResearchAccessService } from '@api/services/research-access/research-access.service';
import {
  buildResearchCollectionRequestKey,
  ResearchCollectionJobService,
} from '@api/services/research-access/research-collection-job.service';
import { ResearchCollectionRunner } from '@api/services/research-access/research-collection-runner.service';
import {
  createInMemoryPrisma,
  createInMemoryTables,
  type Row,
} from '@api/shared/testing/in-memory-tables';
import { createMockLogger } from '@libs/logger/logger.mock';
import { asPrismaService } from '@libs/prisma/prisma.mock';
import type { HttpService } from '@nestjs/axios';
import { from } from 'rxjs';

export const ACTOR = 'apify/facebook-ads-scraper';
export const INPUT = { query: 'acme' };
export const ORG = 'org-1';

export const apifyRun = (overrides: Partial<ApifyActorRun> = {}) =>
  ({
    defaultDatasetId: 'dataset-1',
    id: 'run-1',
    status: 'SUCCEEDED',
    usageTotalUsd: 0.02,
    ...overrides,
  }) as ApifyActorRun;

export const listedRun = (startedAt: string, id = 'run-9') =>
  apifyRun({ id, startedAt, status: 'RUNNING' });

export function createResearchRunnerWorld() {
  const tables = createInMemoryTables({
    defaults: {
      researchCollectionJob: {
        actualCostMicroUsd: null,
        datasetId: null,
        isDeleted: false,
        leaseExpiresAt: null,
        leaseToken: null,
        reconciledAt: null,
        reservationKey: null,
        reservedMicroUsd: null,
        startAttemptedAt: null,
        terminalReason: null,
        upstreamRunId: null,
        usageKey: null,
      },
    },
    unique: { researchCollectionJob: ['inflightRequestKey'] },
  });
  const prisma = asPrismaService(createInMemoryPrisma(tables) as object);
  const jobs = () => tables.table('researchCollectionJob');

  /** What Apify answers, and each request that reached it. */
  const apify = {
    /** Answers of each run's status, in order; the last one repeats. */
    runs: { 'run-1': [apifyRun()] } as Record<string, unknown[]>,
    datasets: { 'dataset-1': [{ id: 'ad-1' }] } as Record<string, unknown>,
    /** Pages of the actor's run list, in order; the last one repeats. */
    pages: [[]] as ApifyActorRun[][],
    /** What the start call answers: a run, an error or a pending promise. */
    start: apifyRun({ status: 'RUNNING' }) as unknown,
  };
  const requests: string[] = [];
  const starts: Array<{ body: unknown; headers: unknown }> = [];
  const hooks: {
    onAdmission?: () => void;
    onList?: () => void;
    onStart?: () => void;
    onToken?: () => void;
  } = {};
  const nextOf = (queue: unknown[]) =>
    queue.length > 1 ? queue.shift() : queue[0];
  const settle = async (value: unknown) => {
    const answer = await value;
    if (answer instanceof Error) throw answer;
    return answer;
  };
  const respond = (url: string): unknown => {
    const path = url.replace('https://api.apify.com/v2/', '');
    requests.push(path);
    const [kind, id] = path.split('/');
    if (kind === 'datasets') return { data: apify.datasets[id] };
    if (kind === 'actor-runs') {
      const answer = nextOf(apify.runs[id]);
      return answer instanceof Error ? answer : { data: { data: answer } };
    }
    hooks.onList?.();
    return { data: { data: { items: nextOf(apify.pages) } } };
  };
  const http = {
    get: (url: string) => {
      const answer = respond(url);
      return from(
        settle(answer).then(async (response) => {
          const data = await settle((response as { data: unknown }).data);
          return { data };
        }),
      );
    },
    post: (_url: string, body: unknown, options: { headers: unknown }) => {
      starts.push({ body, headers: options.headers });
      hooks.onStart?.();
      return from(settle(apify.start).then((data) => ({ data: { data } })));
    },
  } as unknown as HttpService;

  const tokens = {
    requested: [] as string[],
    value: { source: 'hosted', token: 'token' } as {
      source: string;
      token: string;
    } | null,
  };
  const admission = { error: null as Error | null, asked: [] as string[] };
  const failures: unknown[][] = [];
  const logged: { finished: unknown[]; started: unknown[] } = {
    finished: [],
    started: [],
  };
  const unscoped: unknown[][] = [];
  const baseService = {
    assertCollectionAdmission: (scope: string) => {
      admission.asked.push(scope);
      hooks.onAdmission?.();
      if (admission.error) throw admission.error;
    },
    assertRegisteredHostedActor: () => undefined,
    buildActorRunUrl: () => 'https://api.apify.com/v2/acts/run',
    logRunFinished: (run: unknown) => logged.finished.push(run),
    logRunStarted: (run: unknown) => logged.started.push(run),
    normalizeActorId: () => 'apify~facebook-ads-scraper',
    recordCollectionFailure: (...failure: unknown[]) => failures.push(failure),
    resolveCollectionToken: async (organizationId: string, mode: string) => {
      tokens.requested.push(`${organizationId} ${mode}`);
      hooks.onToken?.();
      return tokens.value;
    },
    runActor: async (...args: unknown[]) => {
      unscoped.push(args);
      return [{ id: 'legacy-row' }];
    },
  } as unknown as ApifyBaseService;

  const runner = new ResearchCollectionRunner(
    new ResearchAccessService(prisma),
    new ResearchCollectionJobService(prisma),
    baseService,
    http,
    createMockLogger(),
  );

  /** Gives the organization the paid plan hosted collection needs. */
  const subscribe = (organizationId = ORG) =>
    tables.insert('subscription', {
      cancelAtPeriodEnd: false,
      currentPeriodEnd: new Date('2027-01-01T00:00:00.000Z'),
      isDeleted: false,
      organizationId,
      plan: 'monthly',
      status: 'active',
    });
  const unsubscribe = () => {
    tables.table('subscription').length = 0;
  };

  /** A job already stored for `INPUT`, by default running a recorded run. */
  const addJob = (overrides: Row = {}) => {
    const requestKey = buildResearchCollectionRequestKey({
      actorId: ACTOR,
      input: INPUT,
      organizationId: ORG,
    });
    return tables.insert('researchCollectionJob', {
      actorId: ACTOR,
      datasetId: 'dataset-1',
      inflightRequestKey: requestKey,
      leaseExpiresAt: new Date('2026-09-24T12:15:00.000Z'),
      leaseToken: 'lease-1',
      organizationId: ORG,
      requestKey,
      scope: 'hosted',
      startAttemptedAt: new Date('2026-09-24T12:00:00.000Z'),
      status: 'running',
      upstreamRunId: 'run-1',
      ...overrides,
    });
  };

  return {
    addJob,
    admission,
    apify,
    failures,
    hooks,
    jobs,
    logged,
    requests,
    run: () => runner.run<Row>(ORG, ACTOR, INPUT),
    runner,
    starts,
    subscribe,
    tokens,
    unscoped,
    unsubscribe,
  };
}
