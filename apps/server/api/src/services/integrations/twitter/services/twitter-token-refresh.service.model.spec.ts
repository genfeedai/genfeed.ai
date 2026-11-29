import type { Simulation } from '@genfeedai/utils/model-checking/interleaving-explorer';

/**
 * The provider's token endpoint. A scenario installs it before its actors run;
 * the mocked SDK below forwards to it.
 */
let providerRefresh: (token: string) => Promise<{
  accessToken: string;
  expiresIn: number;
  refreshToken: string;
}> = async () => {
  throw new Error('no scenario is running');
};

vi.mock('twitter-api-v2', () => ({
  TwitterApi: vi.fn(function TwitterApiMock() {
    return {
      refreshOAuth2Token: (token: string) => providerRefresh(token),
    };
  }),
}));

vi.mock('@libs/utils/encryption/encryption.util', () => ({
  EncryptionUtil: { decrypt: vi.fn((value: string) => value) },
}));

import type { CredentialDocument } from '@api/collections/credentials/credential.types';
import { CredentialRefreshRejectedException } from '@api/collections/credentials/credential-refresh-rejected.exception';
import type {
  ConditionalCredentialWriter,
  ServerCredentialStore,
} from '@api/server.dependencies';
import type { ActivityRecorderService } from '@api/services/activity-recording/activity-recorder.service';
import { TwitterTokenRefreshService } from '@api/services/integrations/twitter/services/twitter-token-refresh.service';
import {
  explore,
  type Scenario,
} from '@genfeedai/utils/model-checking/interleaving-explorer';
import type { ConfigService } from '@libs/config/config.service';
import type { LoggerService } from '@libs/logger/logger.service';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * X rotates the refresh token on every refresh: the old one stops working the
 * moment the new one is issued. Two workers of one deploy can refresh the same
 * channel at once, and a worker can die between the provider's answer and the
 * write that stores it. This model runs the real service over a credential row
 * whose every statement is an atomic step, with a provider that honours a
 * refresh token once, time passing at any moment, and either worker crashing
 * before any step.
 *
 * Harm it states: a channel the provider still serves (the stored refresh
 * token is the newest one it issued) is marked disconnected, so its scheduled
 * posts fail until a person reconnects it.
 */

const ORG = 'org-1';
const BRAND = 'brand-1';
const CREDENTIAL_ID = 'credential-1';
const START = new Date('2026-11-29T12:00:00.000Z');
const TIME_STEP_MS = 750;

type Row = {
  accessToken: string;
  accessTokenExpiry: Date;
  id: string;
  isConnected: boolean;
  refreshToken: string;
  /** Moves on every write, like the row's `updatedAt`. */
  version: number;
};

type World = {
  /** Disconnect alerts recorded. */
  alerts: number;
  /** Refresh tokens the provider has issued; the last is the one that works. */
  issued: string[];
  row: Row;
};

function startingRow(): Row {
  return {
    accessToken: 'access-0',
    accessTokenExpiry: new Date(START.getTime() - 60_000),
    id: CREDENTIAL_ID,
    isConnected: true,
    refreshToken: 'refresh-0',
    version: 0,
  };
}

const newestToken = (world: World) => world.issued.at(-1) as string;

function document(row: Row): CredentialDocument {
  return {
    ...row,
    updatedAt: new Date(START.getTime() + row.version),
    userId: 'user-1',
  } as unknown as CredentialDocument;
}

function installProvider(sim: Simulation, world: World): void {
  providerRefresh = async (token) => {
    await sim.step('provider refresh');
    if (token !== newestToken(world)) {
      sim.observed('rejected');
      throw Object.assign(new Error('invalid_grant'), {
        code: 400,
        data: { error: 'invalid_grant' },
      });
    }
    const next = `refresh-${world.issued.length}`;
    world.issued.push(next);
    sim.observed(next);
    return {
      accessToken: `access-${world.issued.length - 1}`,
      expiresIn: 7_200,
      refreshToken: next,
    };
  };
}

type StoreOptions = {
  /** The store before the disconnect matched on `updatedAt`: it always writes. */
  ignoresUpdatedAt?: boolean;
};

function credentialStore(
  sim: Simulation,
  world: World,
  options: StoreOptions = {},
): ServerCredentialStore & ConditionalCredentialWriter {
  return {
    patch: async (_id: string, update: Partial<Row>) => {
      await sim.step('postgres UPDATE credential');
      Object.assign(world.row, update);
      world.row.version += 1;
      sim.observed('patched');
      return document(world.row);
    },
    patchIfUnchanged: async (
      _id: string,
      _organizationId: string,
      expectedUpdatedAt: Date,
      update: Partial<Row>,
    ) => {
      await sim.step('postgres UPDATE credential WHERE updatedAt');
      const unchanged =
        options.ignoresUpdatedAt ||
        expectedUpdatedAt.getTime() === START.getTime() + world.row.version;
      if (unchanged) {
        Object.assign(world.row, update);
        world.row.version += 1;
      }
      sim.observed(unchanged);
      return unchanged;
    },
  } as unknown as ServerCredentialStore & ConditionalCredentialWriter;
}

const recorder = (world: World) =>
  ({
    record: async () => {
      world.alerts += 1;
    },
  }) as unknown as ActivityRecorderService;

const quietLogger = {
  debug: vi.fn(),
  error: vi.fn(),
  log: vi.fn(),
  warn: vi.fn(),
} as unknown as LoggerService;

const config = {
  get: () => 'client-credential',
} as unknown as ConfigService;

type Refresh = (actor: string) => Promise<unknown>;

function refreshScenario(
  makeRefresh: (sim: Simulation, world: World) => Refresh,
): () => Scenario {
  return () => {
    vi.clearAllTimers();
    vi.setSystemTime(START);
    const world: World = {
      alerts: 0,
      issued: ['refresh-0'],
      row: startingRow(),
    };
    return {
      final: () => {
        // A worker that died holding the newest token before it stored it
        // lost that token for good; nothing the other worker does can bring it
        // back. Only a channel whose newest token IS stored must stay up.
        if (
          world.row.refreshToken === newestToken(world) &&
          !world.row.isConnected
        ) {
          return 'the stored refresh token is the newest the provider issued, yet the channel is marked disconnected';
        }
        return null;
      },
      snapshot: () =>
        JSON.stringify([
          world.row.refreshToken,
          world.row.isConnected,
          world.issued.length,
          world.alerts,
          Date.now() - START.getTime(),
        ]),
      start: (sim) => {
        installProvider(sim, world);
        sim.environment(
          'time passes',
          () => vi.getTimerCount() > 0,
          () => {
            vi.advanceTimersByTime(TIME_STEP_MS);
          },
        );
        const refresh = makeRefresh(sim, world);
        sim.spawn('worker 1', () => refresh('worker 1'), { crashable: true });
        sim.spawn('worker 2', () => refresh('worker 2'), { crashable: true });
      },
    };
  };
}

function refreshWith(options: StoreOptions) {
  return (sim: Simulation, world: World): Refresh =>
    realRefresh(sim, world, options);
}

function realRefresh(
  sim: Simulation,
  world: World,
  options: StoreOptions = {},
): Refresh {
  return async () => {
    const store = credentialStore(sim, world, options);
    const service = new TwitterTokenRefreshService(
      config,
      quietLogger,
      recorder(world),
      store,
      async () => {
        await sim.step('postgres SELECT credential');
        sim.observed({ ...world.row, accessTokenExpiry: null, version: null });
        return document(world.row);
      },
    );
    try {
      await service.refreshToken(ORG, BRAND, CREDENTIAL_ID);
    } catch (error) {
      if (!(error instanceof CredentialRefreshRejectedException)) throw error;
    }
  };
}

describe('X token refresh, every interleaving', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout'] });
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('never disconnects a channel whose newest token is stored', async () => {
    const result = await explore(refreshScenario(realRefresh));

    expect(result.violation).toBeNull();
    expect(result.schedules).toBeGreaterThan(50);
  });

  it('fails when the disconnect ignores a write that landed after the read (replay)', async () => {
    const result = await explore(
      refreshScenario(refreshWith({ ignoresUpdatedAt: true })),
    );

    expect(result.violation).toEqual({
      message:
        'the stored refresh token is the newest the provider issued, yet the channel is marked disconnected',
      trace: [
        'worker 1: postgres SELECT credential',
        'worker 2: postgres SELECT credential',
        'worker 1: provider refresh',
        'worker 2: provider refresh',
        'worker 2: postgres SELECT credential',
        'environment: time passes',
        'worker 2: postgres SELECT credential',
        'worker 1: postgres UPDATE credential',
        'worker 2: postgres UPDATE credential WHERE updatedAt',
      ],
    });
  });
});
