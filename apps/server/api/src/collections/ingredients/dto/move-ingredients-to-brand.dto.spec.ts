import { MoveIngredientsToBrandDto } from '@api/collections/ingredients/dto/move-ingredients-to-brand.dto';
import { LIBRARY_BULK_MOVE_LIMIT } from '@genfeedai/contracts/constants';
import { testId, testIds } from '@helpers/testing/test-id.helper';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';

function build(overrides: Record<string, unknown> = {}) {
  return plainToInstance(MoveIngredientsToBrandDto, {
    ids: testIds('ingredient', 3),
    targetBrandId: testId('brand'),
    ...overrides,
  });
}

describe('MoveIngredientsToBrandDto', () => {
  it('accepts a few assets and a target brand', async () => {
    expect(await validate(build())).toHaveLength(0);
  });

  it('accepts exactly the limit of assets', async () => {
    const dto = build({ ids: testIds('ingredient', LIBRARY_BULK_MOVE_LIMIT) });

    expect(await validate(dto)).toHaveLength(0);
  });

  it('rejects more than the limit and states the limit', async () => {
    const errors = await validate(
      build({ ids: testIds('ingredient', LIBRARY_BULK_MOVE_LIMIT + 1) }),
    );

    expect(errors).toHaveLength(1);
    expect(errors[0]?.property).toBe('ids');
    expect(errors[0]?.constraints?.arrayMaxSize).toContain(
      String(LIBRARY_BULK_MOVE_LIMIT),
    );
  });

  it('rejects an empty selection', async () => {
    const errors = await validate(build({ ids: [] }));

    expect(errors.map((error) => error.property)).toContain('ids');
  });

  it('rejects a malformed asset id or target brand id', async () => {
    for (const [field, value] of [
      ['ids', [testId('ingredient'), 'not an id!']],
      ['targetBrandId', 'not an id!'],
      ['targetBrandId', undefined],
    ] as const) {
      const errors = await validate(build({ [field]: value }));

      expect(errors.map((error) => error.property)).toContain(field);
    }
  });
});
