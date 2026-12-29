import { IngredientCategory, IngredientStatus } from '@genfeedai/contracts';
import type { IIngredient, IMetadata } from '@genfeedai/contracts/interfaces';
import { createIngredientFixture } from '@genfeedai/helpers/testing/entity-fixtures';
import { resourceDocument } from '@genfeedai/services/__mocks__/http.mock';
import {
  type FakeHttpRoutes,
  installFakeHttpRoutes,
} from '@genfeedai/services/__mocks__/http-routes.fake';
import { IngredientsService } from '@genfeedai/services/content/ingredients.service';
import { act, renderHook } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { useIngredientMetadata } from '@/features/ingredients/hooks/use-ingredient-metadata/use-ingredient-metadata';

const TOKEN = 'ingredient-metadata-token';
const ROUTE = 'PATCH ingredient-1/metadata';

/** The messages the person was shown, in order. */
const messages = vi.hoisted(() => [] as Array<[kind: string, text: string]>);

vi.mock('@hooks/auth/use-authed-service/use-authed-service', () => ({
  useAuthedService: (factory: (token: string) => unknown) => async () =>
    factory('ingredient-metadata-token'),
}));
vi.mock('@genfeedai/services/core/logger.service', () => ({
  logger: { error: vi.fn(), info: vi.fn(), warn: vi.fn() },
}));
vi.mock('@genfeedai/services/core/notifications.service', () => ({
  NotificationsService: {
    getInstance: () => ({
      error: (text: string) => messages.push(['error', text]),
      success: (text: string) => messages.push(['success', text]),
    }),
  },
}));

const ingredient: IIngredient = createIngredientFixture({
  category: IngredientCategory.VIDEO,
  id: 'ingredient-1',
  metadata: { description: 'Kept', label: 'Original' } as IMetadata,
  status: IngredientStatus.VALIDATED,
});

describe('useIngredientMetadata', () => {
  let http: FakeHttpRoutes;

  function serve(route: unknown) {
    http = installFakeHttpRoutes(IngredientsService.getInstance(TOKEN), {
      [ROUTE]: route,
    });
  }

  beforeEach(() => {
    messages.length = 0;
    serve(
      resourceDocument(
        { status: IngredientStatus.VALIDATED },
        { id: 'ingredient-1', type: 'ingredient' },
      ),
    );
  });

  it.each([
    ['no ingredient', null, 'Ingredient ID is required'],
    [
      'an ingredient without metadata',
      { ...ingredient, metadata: undefined },
      'Ingredient does not have metadata',
    ],
    [
      'metadata that is only an id',
      { ...ingredient, metadata: 'metadata-1' },
      'Invalid metadata format',
    ],
  ])('sends nothing for %s and says why', async (_case, target, message) => {
    const { result } = renderHook(() =>
      useIngredientMetadata(target as IIngredient | null),
    );

    await act(async () => {
      await result.current.updateMetadata('label', 'Updated');
    });

    expect(messages).toEqual([['error', message]]);
    expect(http.bodies).toEqual({});
  });

  it('saves the changed field with the rest of the metadata and hands back the reloaded ingredient', async () => {
    const reloaded = {
      ...ingredient,
      metadata: { label: 'Updated' } as IMetadata,
    };
    let shown: IIngredient | undefined;
    const { result } = renderHook(() =>
      useIngredientMetadata(
        ingredient,
        (updated) => {
          shown = updated;
        },
        async () => reloaded,
      ),
    );

    let returned: unknown;
    await act(async () => {
      returned = await result.current.updateMetadata('label', 'Updated');
    });

    expect(http.bodies[ROUTE]).toEqual([
      {
        data: expect.objectContaining({
          attributes: expect.objectContaining({
            description: 'Kept',
            label: 'Updated',
          }),
        }),
      },
    ]);
    expect(messages).toEqual([['success', 'Updated successfully']]);
    expect(shown).toBe(reloaded);
    expect(returned).toBe(reloaded);
    expect(result.current.isUpdating).toBe(false);
  });

  it('is busy until the save is answered', async () => {
    let answer: () => void = () => {};
    serve(
      () =>
        new Promise((resolve) => {
          answer = () =>
            resolve(
              resourceDocument(
                { status: IngredientStatus.VALIDATED },
                { id: 'ingredient-1', type: 'ingredient' },
              ),
            );
        }),
    );
    const { result } = renderHook(() => useIngredientMetadata(ingredient));

    let save: Promise<unknown> = Promise.resolve();
    act(() => {
      save = result.current.updateMetadata('label', 'Updated');
    });
    expect(result.current.isUpdating).toBe(true);

    await vi.waitFor(() => expect(http.bodies[ROUTE]).toHaveLength(1));
    await act(async () => {
      answer();
      await save;
    });
    expect(result.current.isUpdating).toBe(false);
  });

  it('says the update failed, stops being busy and passes the failure on', async () => {
    serve(() => {
      throw new Error('Update failed');
    });
    let isShown = false;
    const { result } = renderHook(() =>
      useIngredientMetadata(
        ingredient,
        () => {
          isShown = true;
        },
        async () => ingredient,
      ),
    );

    await act(async () => {
      await expect(
        result.current.updateMetadata('label', 'Updated'),
      ).rejects.toThrow('Update failed');
    });

    expect(messages).toEqual([['error', 'Failed to update']]);
    expect(isShown).toBe(false);
    expect(result.current.isUpdating).toBe(false);
  });
});
