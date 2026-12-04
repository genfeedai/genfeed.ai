import { traced } from '@libs/tracing/traced';

export type GraphSchedulerStep<TResult> =
  | { kind: 'continue' }
  | { kind: 'suspended' }
  | { kind: 'break' }
  | { kind: 'return'; result: TResult };

export type GraphSchedulerOptions<TResult> = {
  /** Node ids still to run. Mutated in place: scheduled and settled ids are removed. */
  pending: string[];
  maxParallel: number;
  /** True when the node already completed, was skipped or is suspended. */
  isSettled: (nodeId: string) => boolean;
  areDependenciesReady: (nodeId: string) => boolean;
  /** Barrier nodes run alone: nothing else is in flight while they execute. */
  isBarrier: (nodeId: string) => boolean;
  execute: (nodeId: string) => Promise<GraphSchedulerStep<TResult>>;
};

/**
 * Runs graph nodes with bounded parallelism. A node starts once its
 * dependencies are ready; barrier nodes wait for the in-flight set to drain and
 * then run alone. A `return` or `break` step stops scheduling new nodes, lets
 * the in-flight ones finish, and the first `return` result is handed back.
 */
export const scheduleGraphNodes = traced(
  'scheduleGraphNodes',
  async <TResult>(
    options: GraphSchedulerOptions<TResult>,
  ): Promise<{ earlyReturnResult?: TResult }> => {
    const { pending } = options;
    const inFlight = new Set<Promise<void>>();
    let stopScheduling = false;
    let earlyReturnResult: TResult | undefined;

    const start = (nodeId: string): void => {
      const task = options
        .execute(nodeId)
        .then((step) => {
          if (step.kind === 'return') {
            earlyReturnResult ??= step.result;
            stopScheduling = true;
          } else if (step.kind === 'break') {
            stopScheduling = true;
          }
        })
        .finally(() => {
          inFlight.delete(task);
        });
      inFlight.add(task);
    };

    while (pending.length > 0 || inFlight.size > 0) {
      let index = 0;
      while (
        !stopScheduling &&
        index < pending.length &&
        inFlight.size < options.maxParallel
      ) {
        const nodeId = pending[index];
        if (options.isSettled(nodeId)) {
          pending.splice(index, 1);
          continue;
        }
        if (!options.areDependenciesReady(nodeId)) {
          index += 1;
          continue;
        }
        const isBarrier = options.isBarrier(nodeId);
        if (isBarrier && inFlight.size > 0) {
          index += 1;
          continue;
        }
        pending.splice(index, 1);
        start(nodeId);
        if (isBarrier) {
          break;
        }
      }

      if (inFlight.size === 0) {
        break;
      }
      await Promise.race(inFlight);
    }

    return { earlyReturnResult };
  },
);
