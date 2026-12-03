import type { Simulation } from '@genfeedai/utils/model-checking/interleaving-explorer';

vi.mock('@libs/utils/encryption/encryption.util', () => ({
  EncryptionUtil: { decrypt: vi.fn((value: string) => value) },
}));

import type { CredentialDocument } from '@api/collections/credentials/credential.types';
import type {
  ConditionalCredentialWriter,
  ServerCredentialStore,
} from '@api/server.dependencies';
import { TiktokService } from '@api/services/integrations/tiktok/services/tiktok.service';
import {
  explore,
  type Scenario,
} from '@genfeedai/utils/model-checking/interleaving-explorer';
import type { ConfigService } from '@libs/config/config.service';
import type { LoggerService } from '@libs/logger/logger.service';
import type { HttpService } from '@nestjs/axios';
import { defer } from 'rxjs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * TikTok rotates the refresh token on every refresh: "A refresh request will
 * return a different refresh_token from the one you sent", and a replaced one
 * stops working. Two workers of one deploy can refresh the same channel at
 * once, and a worker can die between the provider's answer and the write that
 * stores it. This model runs the real service over a credential row whose every
 * statement is an atomic step, with a provider that honours a refresh token
 * once, time passing at any moment, and either worker crashing before any step.
 *
 * Harm it states: a channel the provider still serves (the stored refresh
 * token is the newest one it issued) is marked disconnected, so its scheduled
 * posts fail until a person reconnects it.
 */

const ORG = 'org-1';
const BRAND = 'brand-1';
const CREDENTIAL_ID = 'credential-1';
const START = new Date('2026-12-03T12:00:00.000Z');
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
    organizationId: ORG,
    updatedAt: new Date(START.getTime() + row.version),
  } as unknown as CredentialDocument;
}

function providerRejection(): Error {
  return Object.assign(new Error('invalid_grant'), {
    response: { data: { error: 'invalid_grant' }, status: 400 },
  });
}

function httpService(sim: Simulation, world: World): HttpService {
  return {
    post: (_url: string, body: string) =>
      defer(async () => {
        await sim.step('provider refresh');
        const sent = new URLSearchParams(body).get('refresh_token');
        if (sent !== newestToken(world)) {
          sim.observed('rejected');
          throw providerRejection();
        }
        const next = `refresh-${world.issued.length}`;
        world.issued.push(next);
        sim.observed(next);
        return {
          data: {
            access_token: `access-${world.issued.length - 1}`,
            expires_in: 86_400,
            refresh_expires_in: 31_536_000,
            refresh_token: next,
          },
        };
      }),
  } as unknown as HttpService;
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
    resolveBrandAccount: async () => {
      await sim.step('postgres SELECT credential');
      sim.observed({ ...world.row, accessTokenExpiry: null, version: null });
      return document(world.row);
    },
  } as unknown as ServerCredentialStore & ConditionalCredentialWriter;
}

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
    const world: World = { issued: ['refresh-0'], row: startingRow() };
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
          Date.now() - START.getTime(),
        ]),
      start: (sim) => {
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
    const service = new TiktokService(
      config,
      credentialStore(sim, world, options),
      quietLogger,
      httpService(sim, world),
    );
    try {
      await service.refreshToken(ORG, BRAND, CREDENTIAL_ID);
    } catch (error) {
      // The loser of the race is told the grant is refused.
      if ((error as Error).message !== 'invalid_grant') throw error;
    }
  };
}

describe('TikTok token refresh, every interleaving', () => {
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

    expect(result.violation?.message).toBe(
      'the stored refresh token is the newest the provider issued, yet the channel is marked disconnected',
    );
    expect(result.violation?.trace.at(-1)).toBe(
      'worker 2: postgres UPDATE credential WHERE updatedAt',
    );
  });
});
