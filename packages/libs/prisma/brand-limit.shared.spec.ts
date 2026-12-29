import { describe, expect, it } from 'vitest';
import {
  admitSharedImages,
  type BrandLimit,
  getFullBrandLimit,
  narrowestLimit,
  runWithBrandLimit,
} from './brand-limit.context';
import { planBrandLimit } from './brand-limit.extension';
import { sharedReferenceImageWhere } from './brand-limit.shared';

/** Without shared characters, as a limited key saved its work at first. */
const plain: BrandLimit = { brandIds: ['brand-b'] };
const member: BrandLimit = { ...plain, sharedCharactersIn: 'org-1' };

const whereOf = (model: string, operation: string, limit: BrandLimit) =>
  JSON.stringify(
    planBrandLimit(model, operation, { where: { id: 'x' } }, limit).args,
  );

describe('characters shared with a limited caller', () => {
  it.each(['LibraryElement', 'Persona', 'PersonaGrant'])(
    'adds a shared %s to what a member reads, not to what they change',
    (model) => {
      expect(whereOf(model, 'findMany', member)).toContain('ALL_BRANDS');
      expect(whereOf(model, 'count', member)).toContain('ALL_BRANDS');
      for (const operation of ['delete', 'update', 'updateMany']) {
        expect(whereOf(model, operation, member)).toBe(
          whereOf(model, operation, plain),
        );
      }
    },
  );

  it.each(['LibraryElement', 'Persona', 'PersonaGrant', 'PersonaReference'])(
    'adds nothing of a %s without shared characters or without brands',
    (model) => {
      expect(whereOf(model, 'findMany', plain)).not.toContain('availability');
      expect(
        whereOf(model, 'findMany', { ...member, brandIds: [] }),
      ).not.toContain('availability');
    },
  );

  it('leaves other work of another brand closed to a member', () => {
    for (const model of ['Ingredient', 'Post', 'Workflow']) {
      expect(whereOf(model, 'findMany', member)).toBe(
        whereOf(model, 'findMany', plain),
      );
    }
  });

  it('keeps the pictures of a shared character in what a member selects', () => {
    const select = {
      references: { select: { ingredient: { select: { isDeleted: true } } } },
    };
    const selected = (limit: BrandLimit) =>
      JSON.stringify(
        planBrandLimit('Persona', 'findMany', { select }, limit).args.select,
      );

    // The plain rule: the picture itself must be in the brand.
    expect(selected(plain)).toContain('{"ingredient":{"is":');
    expect(selected(member)).toContain('ALL_BRANDS');
    expect(selected(member)).not.toContain('{"AND":[{"ingredient":{"is":');
  });

  it('opens a picture to a member only once it was allowed', () => {
    const opened = (sharedCharactersIn?: string) =>
      runWithBrandLimit(
        ['brand-b'],
        () => {
          admitSharedImages(['picture']);
          const limit = getFullBrandLimit() ?? plain;
          return whereOf('Ingredient', 'findMany', limit).includes('picture');
        },
        sharedCharactersIn,
      );

    expect(opened('org-1')).toBe(true);
    expect(opened()).toBe(false);
  });

  it('lets a result name what it was made with, and nothing change it', () => {
    const uses = (model: string, data: Record<string, unknown>) =>
      planBrandLimit(model, 'create', { data }, member).checks.map((check) => [
        check.model,
        check.isUse,
      ]);

    expect(
      uses('Ingredient', {
        personaId: 'p',
        sources: { connect: [{ id: 'picture' }] },
      }),
    ).toEqual(
      expect.arrayContaining([
        ['Persona', true],
        ['Ingredient', true],
      ]),
    );
    expect(
      uses('PersonaReference', { ingredientId: 'i', personaId: 'p' }),
    ).toEqual(
      expect.arrayContaining([
        ['Persona', false],
        ['Ingredient', false],
      ]),
    );
  });

  it('finds usable pictures for a member only', () => {
    expect(sharedReferenceImageWhere(plain)).toBeUndefined();
    expect(sharedReferenceImageWhere({ ...member, brandIds: [] })).toBe(
      undefined,
    );
    expect(sharedReferenceImageWhere(member)).toMatchObject({
      isDeleted: false,
    });
  });

  it('are left out when any limit involved leaves them out', () => {
    expect(narrowestLimit([member, undefined])).toEqual(member);
    expect(narrowestLimit([member, plain])).toEqual(plain);
    expect(narrowestLimit([undefined])).toBeUndefined();
  });
});
