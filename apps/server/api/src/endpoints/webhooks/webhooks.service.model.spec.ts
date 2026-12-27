import { GENERATION_CANCELLED_BY_USER } from '@api/collections/ingredients/constants/generation-cancellation.constants';
import { INGREDIENT_PROCESSING_TIMEOUT_ERROR } from '@api/collections/ingredients/constants/processing-timeout.constants';
import {
  createWebhookWorld,
  INGREDIENT,
  type WebhookWorld,
} from '@api/endpoints/webhooks/fixtures/webhooks.world.fixture';
import { IngredientCategory, IngredientStatus } from '@genfeedai/contracts';
import {
  explore,
  type Scenario,
  type Simulation,
} from '@genfeedai/utils/model-checking/interleaving-explorer';
import { describe, expect, it } from 'vitest';

/**
 * A generation has several writers that do not wait for each other: the
 * provider's completion, its failure, the timeout sweep, the user's cancel and
 * the sweep that reconciles credit holds. This model runs the real webhooks
 * service against them in every order and states the harm over the stored rows:
 * a delivered output nobody paid for, a charge for a failed one, or a user told
 * something other than what is stored.
 */

const TIMED_OUT = {
  generationError: INGREDIENT_PROCESSING_TIMEOUT_ERROR,
  status: IngredientStatus.FAILED,
};

const succeed = (world: WebhookWorld) =>
  world.service.processMediaForIngredient(
    INGREDIENT,
    IngredientCategory.IMAGE,
    'https://provider.example/output.png',
  );
const fail = (world: WebhookWorld) =>
  world.service.handleFailedGenerationForIngredient(
    INGREDIENT,
    'Content policy',
  );

const ACTORS = {
  cancel: (world: WebhookWorld) => world.cancelByUser(),
  'completion 1': succeed,
  'completion 2': succeed,
  failure: fail,
  timeout: (world: WebhookWorld) => world.timeOut(),
} satisfies Record<string, (world: WebhookWorld) => Promise<unknown>>;

/** The reconcile sweep: it reads the outcome, then settles or releases the hold. */
async function reconcileHold(sim: Simulation, world: WebhookWorld) {
  await sim.step('read the outcome');
  const { status } = world.generation();
  sim.observed(status);
  if (status === IngredientStatus.GENERATED) await world.billing.settleOutput();
  if (status === IngredientStatus.FAILED) await world.billing.releaseOutput();
}

function harm(world: WebhookWorld, isCrashable: boolean): string | null {
  const { generationError, status } = world.generation();
  const { charges, hold } = world.credits;
  if (status === IngredientStatus.PROCESSING) {
    return 'the generation never ends';
  }
  if (hold === 'reserved') return 'the credit hold is never resolved';
  const isDelivered = status === IngredientStatus.GENERATED;
  if (isDelivered && charges === 0) return 'the output is delivered for free';
  if (!isDelivered && charges > 0) return 'a failed generation is charged';
  if (isDelivered && generationError) return 'the output still has an error';
  const told = world.events.map((event) => event.status);
  if (told.length > 1) return `the user is told twice: ${told.join(', ')}`;
  if (told[0] && (told[0] === 'completed') !== isDelivered) {
    return `the user is told ${told[0]} about a ${status} generation`;
  }
  if (isDelivered && !isCrashable && told.length === 0) {
    return 'the user is not told about the output';
  }
  return null;
}

type Plan = {
  actors: Array<keyof typeof ACTORS>;
  /** Stricter rule for this plan, on top of `harm`. */
  final?: (world: WebhookWorld) => string | null;
  initial?: Record<string, unknown>;
  /** The process may die at any step; the provider then delivers again. */
  isCrashable?: boolean;
  isStatusWriteUnchecked?: boolean;
};

function scenario(plan: Plan): () => Scenario {
  return () => {
    let world: WebhookWorld;
    return {
      final: () =>
        harm(world, plan.isCrashable ?? false) ?? plan.final?.(world) ?? null,
      snapshot: () => {
        const { generationError, status } = world.generation();
        return JSON.stringify([
          generationError,
          status,
          world.credits,
          world.events,
        ]);
      },
      start: (sim) => {
        world = createWebhookWorld({
          isStatusWriteUnchecked: plan.isStatusWriteUnchecked,
          observed: (value) => sim.observed(value),
          step: (label) => sim.step(label),
        });
        world.seedGeneration(plan.initial);
        for (const name of plan.actors) {
          sim.spawn(name, () => ACTORS[name](world), {
            crashable: plan.isCrashable,
          });
        }
        if (plan.isCrashable) {
          sim.onQuiescence(() => sim.spawn('redelivery', () => succeed(world)));
        }
        sim.spawn('early hold sweep', () => reconcileHold(sim, world));
        sim.onQuiescence(() =>
          sim.spawn('final hold sweep', () => reconcileHold(sim, world)),
        );
      },
    };
  };
}

describe('generation webhooks against concurrent outcomes', () => {
  it('finds the harm when a status write does not check the status it replaces', async () => {
    const { violation } = await explore(
      scenario({
        actors: ['completion 1', 'failure'],
        isStatusWriteUnchecked: true,
      }),
    );

    expect(violation).not.toBeNull();
  });

  it.each<{ name: string; plan: Plan }>([
    {
      name: 'the provider reports success and failure',
      plan: { actors: ['completion 1', 'failure'] },
    },
    {
      name: 'the provider reports success twice',
      plan: { actors: ['completion 1', 'completion 2'] },
    },
    {
      name: 'the timeout sweep runs while the provider finishes',
      plan: { actors: ['completion 1', 'timeout'] },
    },
    {
      name: 'the timeout sweep runs while the provider fails',
      plan: {
        actors: ['failure', 'timeout'],
        final: (world) =>
          world.generation().generationError === 'Content policy'
            ? null
            : 'the confirmed failure does not replace the timeout',
      },
    },
    {
      name: 'success and failure arrive after the timeout',
      plan: { actors: ['completion 1', 'failure'], initial: TIMED_OUT },
    },
    {
      name: 'success, failure and the timeout sweep overlap',
      plan: { actors: ['completion 1', 'failure', 'timeout'] },
    },
    {
      name: 'the process dies while it completes, and the provider retries',
      plan: { actors: ['completion 1'], isCrashable: true },
    },
  ])('ends in one consistent outcome when $name', async ({ plan }) => {
    const { schedules, violation } = await explore(scenario(plan));

    expect(violation).toBeNull();
    expect(schedules).toBeGreaterThan(1);
  });

  it.each<Array<keyof typeof ACTORS>>([
    ['cancel', 'completion 1'],
    ['cancel', 'failure'],
  ])('keeps a %s that came first when a %s follows', async (...actors) => {
    const { violation } = await explore(
      scenario({
        actors,
        // Whoever moved the row out of PROCESSING decides; nothing reopens it.
        final: (world) => {
          const { generationError, status } = world.generation();
          return generationError === GENERATION_CANCELLED_BY_USER &&
            status !== IngredientStatus.FAILED
            ? 'a cancelled generation came back'
            : null;
        },
      }),
    );

    expect(violation).toBeNull();
  });
});
