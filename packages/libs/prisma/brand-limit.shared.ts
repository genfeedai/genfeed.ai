import type { BrandLimit } from './brand-limit.context';
import { brandScope, type Where } from './brand-limit.schema';

/** Relations that lead from a character or an element to its pictures. */
const REFERENCE_IMAGE_RELATIONS: ReadonlySet<string> = new Set([
  'LibraryElementReference.ingredient',
  'Persona.avatarIngredient',
  'PersonaReference.ingredient',
]);

/**
 * Links that use a shared character or its pictures without changing them: what
 * was made with it, and what it was made from.
 */
const USE_RELATIONS: ReadonlySet<string> = new Set([
  'Ingredient.parent',
  'Ingredient.persona',
  'Ingredient.sources',
  'Post.persona',
]);

/** Shared with every brand of its organization, or with one of the limit's. */
function availability(brandIds: readonly string[]): Where {
  return {
    OR: [
      { availabilityMode: 'ALL_BRANDS' },
      {
        availabilityMode: 'SELECTED_BRANDS',
        availableBrandIds: { hasSome: [...brandIds] },
      },
    ],
  };
}

/** A grant from another organization that is live and reaches the limit. */
function liveGrant({ brandIds, sharedCharactersIn }: BrandLimit): Where {
  return {
    ...availability(brandIds),
    recipientOrganizationId: sharedCharactersIn,
    revokedAt: null,
  };
}

/**
 * Rows of other brands that a member may read because they were shared with one
 * of their brands: characters, Library elements, grants, and the pictures
 * attached to those. Empty for a limited API key, which sees its brands only.
 */
function sharedScopes(model: string, limit: BrandLimit): Where[] {
  const { brandIds, sharedCharactersIn } = limit;
  if (!sharedCharactersIn || brandIds.length === 0) {
    return [];
  }
  const shared = {
    ...availability(brandIds),
    isDeleted: false,
    organizationId: sharedCharactersIn,
  };
  switch (model) {
    case 'Persona':
      return [shared, { grants: { some: liveGrant(limit) }, isDeleted: false }];
    case 'LibraryElement':
      return [shared];
    case 'PersonaGrant':
      return [{ ...liveGrant(limit), persona: { is: { isDeleted: false } } }];
    case 'PersonaReference':
      return [{ persona: { is: readScope('Persona', limit) } }];
    case 'LibraryElementReference':
      return [{ element: { is: readScope('LibraryElement', limit) } }];
    case 'Ingredient':
      // Only what the character check of this request let in, so another
      // brand's files stay out of lists, whatever they are attached to.
      return limit.admittedImageIds?.size
        ? [{ id: { in: [...limit.admittedImageIds] } }]
        : [];
    default:
      return [];
  }
}

/** The filter on what a limited execution reads. Writes keep `brandScope`. */
export function readScope(model: string, limit: BrandLimit): Where | undefined {
  const own = brandScope(model, limit.brandIds);
  const shared = own ? sharedScopes(model, limit) : [];
  return shared.length > 0 ? { OR: [own, ...shared] } : own;
}

/** The filter on a record read through `field` of a row already in reach. */
export function relatedReadScope(
  model: string,
  field: string,
  target: string,
  limit: BrandLimit,
): Where | undefined {
  // The row holding the link was checked, and the link is the attachment.
  return limit.sharedCharactersIn &&
    REFERENCE_IMAGE_RELATIONS.has(`${model}.${field}`)
    ? undefined
    : readScope(target, limit);
}

/** Whether linking to a record through this field only uses it. */
export function isUseRelation(model: string, field: string): boolean {
  return USE_RELATIONS.has(`${model}.${field}`);
}

/**
 * Finds the live files attached, as pictures, to a character or an element the
 * limit may read. Undefined when nothing is shared with the caller.
 */
export function sharedReferenceImageWhere(
  limit: BrandLimit,
): Where | undefined {
  if (!limit.sharedCharactersIn || limit.brandIds.length === 0) {
    return undefined;
  }
  const live = (model: string) => ({
    AND: [{ isDeleted: false }, readScope(model, limit) ?? {}],
  });
  return {
    isDeleted: false,
    OR: [
      { personaReferences: { some: { persona: { is: live('Persona') } } } },
      {
        libraryElementReferences: {
          some: { element: { is: live('LibraryElement') } },
        },
      },
      // A character without stored references has its one picture here.
      {
        personaAvatars: {
          some: { ...live('Persona'), references: { none: {} } },
        },
      },
    ],
  };
}
