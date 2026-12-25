import type { AgentTurnClaimHandle } from '@api/collections/agent-threads/interfaces/agent-turn-claim.interface';
import { AgentTurnClaimsService } from '@api/collections/agent-threads/services/agent-turn-claims.service';
import {
  explore,
  type Scenario,
  type Simulation,
} from '@genfeedai/utils/model-checking/interleaving-explorer';
import { describe, expect, it } from 'vitest';

/**
 * Two computers, or a computer and the cloud, want the same thread. This model runs the real
 * claim service against a Postgres double whose every transaction is one
 * atomic step, with any runner crashing and any hold running out at any
 * moment.
 *
 * Harms it rules out:
 * - a turn that lost its hold still changes the thread;
 * - a fence is given to two turns, so both would pass as the holder;
 * - the thread cannot run again after every runner is gone.
 */

type Row = Record<string, unknown>;

type World = {
  claim: Row | null;
  /** A turn could start once all the others had ended or crashed. */
  isUsableAfterwards: boolean;
  /** Fence of each turn that changed the thread, with the fence held then. */
  writes: Array<{ current: number; fence: number }>;
  thread: Row;
};

const PAST = new Date(0);
const ORGANIZATION = 'org';
const THREAD = 'thread';

/** The part of a Prisma `where` the service uses; anything else throws. */
function matches(row: Row, where: Row): boolean {
  return Object.entries(where).every(([key, condition]) => {
    if (key === 'OR')
      return (condition as Row[]).some((part) => matches(row, part));
    // The model has no removed computers and no archived thread.
    if (key === 'executionDevice') return false;
    const value = row[key];
    if (condition === null || typeof condition !== 'object')
      return value === condition;
    return Object.entries(condition as Row).every(([operator, operand]) => {
      if (operator === 'not') return value !== operand;
      if (operator === 'lt')
        return (value as Date).getTime() < (operand as Date).getTime();
      throw new Error(`The model does not know the filter ${key}.${operator}.`);
    });
  });
}

function apply(row: Row, data: Row): void {
  for (const [key, value] of Object.entries(data)) {
    row[key] =
      value !== null && typeof value === 'object' && 'increment' in value
        ? Number(row[key]) + Number(value.increment)
        : value;
  }
}

function prismaDouble(sim: Simulation, world: World) {
  const statement = async <T>(label: string, run: () => T): Promise<T> => {
    await sim.step(label);
    const result = run();
    sim.observed(result);
    return result;
  };
  const tables = (atomic: boolean) => {
    const run = <T>(label: string, body: () => T): Promise<T> =>
      atomic ? Promise.resolve(body()) : statement(label, body);
    return {
      agentDevice: {
        createMany: async () => ({ count: 1 }),
        updateManyAndReturn: async ({ where }: { where: Row }) => [
          { id: where.installKey },
        ],
      },
      // No turn of the model answers a message from another client.
      agentDeviceCommand: {
        findFirst: async () => null,
        updateMany: async () => ({ count: 0 }),
      },
      agentThread: {
        updateMany: ({ data, where }: { data: Row; where: Row }) =>
          run('UPDATE thread', () => {
            if (!matches(world.thread, where)) return { count: 0 };
            apply(world.thread, data);
            if (data.runtimeKey) {
              world.writes.push({
                current: Number(world.claim?.fence),
                fence: Number(data.runtimeKey),
              });
            }
            return { count: 1 };
          }),
      },
      agentTurnClaim: {
        createMany: ({ data }: { data: Row[] }) =>
          run('INSERT claim', () => {
            world.claim ??= {
              deviceId: null,
              fence: 0,
              turnId: null,
              ...data[0],
            };
            return { count: 1 };
          }),
        updateMany: ({ data, where }: { data: Row; where: Row }) =>
          run('UPDATE claim', () => {
            if (!world.claim || !matches(world.claim, where))
              return { count: 0 };
            apply(world.claim, data);
            return { count: 1 };
          }),
        updateManyAndReturn: ({ data, where }: { data: Row; where: Row }) =>
          run('TAKE claim', () => {
            if (!world.claim || !matches(world.claim, where)) return [];
            apply(world.claim, data);
            return [{ fence: world.claim.fence }];
          }),
      },
    };
  };
  return {
    ...tables(false),
    /** The claim row lock serialises these, so each is one step. */
    $transaction: async <T>(
      body: (tx: ReturnType<typeof tables>) => Promise<T>,
    ): Promise<T> => {
      await sim.step('TRANSACTION');
      const claim = world.claim ? { ...world.claim } : null;
      const thread = { ...world.thread };
      const writes = [...world.writes];
      try {
        const result = await body(tables(true));
        sim.observed(result);
        return result;
      } catch (error) {
        world.claim = claim;
        world.thread = thread;
        world.writes = writes;
        sim.observed('rolled back');
        throw error;
      }
    },
  };
}

type Finish = (
  service: AgentTurnClaimsService,
  claim: AgentTurnClaimHandle,
  prisma: ReturnType<typeof prismaDouble>,
) => Promise<unknown>;

/** The turn writes its own fence, so the double can compare it. */
const realFinish: Finish = (service, claim) =>
  service.finishLocal(claim, { runtimeKey: String(claim.fence) });

/** A save that does not check its hold: the behaviour before this service. */
const unfencedFinish: Finish = (_service, claim, prisma) =>
  prisma.agentThread.updateMany({
    data: { runtimeKey: String(claim.fence) },
    where: { id: THREAD },
  });

type Runner = 'cloud' | 'computer a' | 'computer b';

function scenarioOf(finish: Finish, runners: Runner[]): () => Scenario {
  return () => {
    const holders = new Map<number, string>();
    const world: World = {
      claim: null,
      isUsableAfterwards: false,
      thread: {
        executionDeviceId: null,
        id: THREAD,
        isDeleted: false,
        organizationId: ORGANIZATION,
        status: 'active',
        userId: 'member',
      },
      writes: [],
    };
    return {
      final: () =>
        world.isUsableAfterwards
          ? null
          : 'the thread could not run again after every turn ended',
      invariant: () => {
        if (
          world.claim?.deviceId &&
          world.claim.apiKeyId !== world.claim.deviceId
        )
          return 'the running turn lost its login';
        if (world.claim && !world.claim.deviceId && world.claim.apiKeyId)
          return 'a finished or cloud turn kept a Desktop login';
        const late = world.writes.find(
          ({ current, fence }) => current !== fence,
        );
        if (late)
          return `a turn with fence ${late.fence} wrote while fence ${late.current} held the thread`;
        return null;
      },
      snapshot: () =>
        JSON.stringify([
          world.claim && [
            world.claim.turnId,
            world.claim.deviceId,
            world.claim.fence,
            world.claim.expiresAt === PAST,
          ],
          world.thread.executionDeviceId,
          world.writes,
          world.isUsableAfterwards,
          [...holders],
        ]),
      start: (sim) => {
        const prisma = prismaDouble(sim, world);
        const service = new AgentTurnClaimsService(prisma as never);
        const note = (claim: AgentTurnClaimHandle) => {
          const other = holders.get(claim.fence);
          if (other && other !== claim.turnId)
            throw new Error(`fence ${claim.fence} was given out twice`);
          holders.set(claim.fence, claim.turnId);
        };
        const computer = (deviceId: string) => async () => {
          const claim = await service
            .startLocal({
              apiKeyId: deviceId,
              deviceName: 'Mac',
              installKey: deviceId,
              organizationId: ORGANIZATION,
              threadId: THREAD,
              turnId: `turn-${deviceId}`,
              userId: 'member',
            })
            .catch(() => null);
          if (!claim) return;
          note(claim);
          await service.renew(claim);
          await finish(service, claim, prisma);
        };
        sim.environment(
          'a hold runs out',
          () => Boolean(world.claim?.turnId) && world.claim?.expiresAt !== PAST,
          () => {
            if (world.claim) world.claim.expiresAt = PAST;
          },
        );
        for (const name of runners) {
          if (name === 'cloud') continue;
          sim.spawn(name, computer(name), { crashable: true });
        }
        if (runners.includes('cloud'))
          sim.spawn(
            'cloud',
            async () => {
              await service.moveToCloud(THREAD, ORGANIZATION);
              const claim = await service.startHosted({
                organizationId: ORGANIZATION,
                threadId: THREAD,
                turnId: 'turn-cloud',
              });
              if (!claim) return;
              note(claim);
              await service.release(claim);
            },
            { crashable: true },
          );
        sim.onQuiescence(() =>
          sim.spawn('later', async () => {
            await service.moveToCloud(THREAD, ORGANIZATION);
            const claim = await service.startHosted({
              organizationId: ORGANIZATION,
              threadId: THREAD,
              turnId: 'turn-later',
            });
            world.isUsableAfterwards = claim !== null;
          }),
        );
      },
    };
  };
}

describe('agent turn claims, every order of the runners', () => {
  it.each<Runner[][]>([
    [['computer a', 'computer b']],
    [['computer a', 'cloud']],
  ])('lets only the current holder change the thread: %j', async (runners) => {
    const { schedules, violation } = await explore(
      scenarioOf(realFinish, runners),
    );

    expect(violation).toBeNull();
    expect(schedules).toBeGreaterThan(1);
  });

  it('finds the harm in a save that does not check its hold', async () => {
    const { violation } = await explore(
      scenarioOf(unfencedFinish, ['computer a', 'cloud']),
    );

    expect(violation?.message).toContain('held the thread');
  });
});
