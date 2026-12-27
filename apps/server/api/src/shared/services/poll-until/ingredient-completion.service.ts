import { type IngredientDocument } from '@api/collections/ingredients/schemas/ingredient.schema';
import { IngredientsService } from '@api/collections/ingredients/services/ingredients.service';
import { PollUntilService } from '@api/shared/services/poll-until/poll-until.service';
import { IngredientStatus } from '@genfeedai/contracts';
import type { PopulateOption } from '@genfeedai/contracts/interfaces';
import { Traced } from '@libs/tracing/traced';
import { HttpException, HttpStatus, Injectable } from '@nestjs/common';

/** Statuses that end an ingredient's generation, success or failure. */
const TERMINAL_STATUSES: string[] = [
  IngredientStatus.GENERATED,
  IngredientStatus.FAILED,
];

function isTerminalStatus(status: unknown): boolean {
  return TERMINAL_STATUSES.includes(String(status));
}

/**
 * Ingredient-completion adapter over {@link PollUntilService}.
 *
 * Replaces the retired `PollingService`, which re-implemented its own polling
 * loop. This delegates all loop mechanics (interval, deadline, timeout) to the
 * single {@link PollUntilService} engine and only owns the ingredient-specific
 * concerns: reading the ingredient and deciding when its status is terminal.
 *
 * On timeout {@link PollUntilService} throws `PollTimeoutException`; callers
 * that want to surface the ingredient's current state re-read it in their own
 * catch block (see the image/video/music operation handlers).
 */
@Traced()
@Injectable()
export class IngredientCompletionService {
  constructor(
    private readonly pollUntilService: PollUntilService,
    private readonly ingredientsService: IngredientsService,
  ) {}

  /**
   * Wait for a single ingredient to reach a terminal status (GENERATED or
   * FAILED).
   *
   * @throws NotFound HttpException if the ingredient disappears mid-poll.
   * @throws PollTimeoutException if the timeout is reached first.
   */
  async waitForIngredientCompletion(
    ingredientId: string,
    timeoutMs: number,
    pollIntervalMs: number,
    populate: PopulateOption[] = [],
    signal?: AbortSignal,
  ): Promise<IngredientDocument> {
    const { value } = await this.pollUntilService.poll(
      () => this.readCurrentIngredient(ingredientId, populate),
      (ingredient) => isTerminalStatus(ingredient.status),
      { intervalMs: pollIntervalMs, signal, timeoutMs },
    );
    return value;
  }

  /**
   * Wait for every ingredient in `ingredientIds` to reach a terminal status.
   * Returns the completed ingredients in input order.
   *
   * @throws NotFound HttpException if any ingredient disappears mid-poll.
   * @throws PollTimeoutException if the timeout is reached before all complete.
   */
  async waitForMultipleIngredientsCompletion(
    ingredientIds: string[],
    timeoutMs: number,
    pollIntervalMs: number,
    populate: PopulateOption[] = [],
    signal?: AbortSignal,
  ): Promise<IngredientDocument[]> {
    const uniqueIds = [...new Set(ingredientIds)];
    if (uniqueIds.length === 0) {
      return [];
    }

    const terminalIds = new Set<string>();

    await this.pollUntilService.poll(
      async () => {
        const incompleteIds = uniqueIds.filter((id) => !terminalIds.has(id));
        const { docs } = await this.ingredientsService.findAll(
          {
            select: { id: true, status: true },
            where: { id: { in: incompleteIds } },
          },
          { pagination: false },
          false,
        );
        const rowsById = new Map(docs.map((row) => [row.id, row]));

        for (const id of incompleteIds) {
          const row = rowsById.get(id);
          if (!row) {
            throw new HttpException(
              {
                detail: `Ingredient with id ${id} not found`,
                title: 'Ingredient not found',
              },
              HttpStatus.NOT_FOUND,
            );
          }
          if (isTerminalStatus(row.status)) {
            terminalIds.add(id);
          }
        }

        return terminalIds;
      },
      (completedIds) => completedIds.size === uniqueIds.length,
      { intervalMs: pollIntervalMs, signal, timeoutMs },
    );

    const hydrated = await Promise.all(
      uniqueIds.map((id) => this.readCurrentIngredient(id, populate)),
    );
    const hydratedById = new Map(
      hydrated.map((ingredient, index) => [uniqueIds[index], ingredient]),
    );

    return ingredientIds
      .map((id) => hydratedById.get(id))
      .filter(
        (ingredient): ingredient is IngredientDocument =>
          ingredient !== undefined,
      );
  }

  /** Read the saved outcome once, even when it is still processing. */
  async readCurrentIngredient(
    ingredientId: string,
    populate: PopulateOption[],
  ): Promise<IngredientDocument> {
    const ingredient = await this.ingredientsService.findOne(
      { id: ingredientId },
      populate,
    );

    if (!ingredient) {
      throw new HttpException(
        {
          detail: `Ingredient with id ${ingredientId} not found`,
          title: 'Ingredient not found',
        },
        HttpStatus.NOT_FOUND,
      );
    }

    return ingredient;
  }
}
