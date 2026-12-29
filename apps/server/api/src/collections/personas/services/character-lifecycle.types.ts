import type { PersonaReferenceScope } from '@api/collections/personas/services/persona-references.types';
import type { Prisma } from '@genfeedai/prisma';

/** One merge: `personaId` is kept, `duplicateId` goes away. */
export interface CharacterMergeScope extends PersonaReferenceScope {
  duplicateId: string;
}

/** Everything a merge reads from both characters. */
export const MERGE_PERSONA_SELECT = {
  availabilityMode: true,
  availableBrandIds: true,
  avatarIngredient: { select: { isDeleted: true } },
  avatarIngredientId: true,
  brandId: true,
  config: true,
  handle: true,
  id: true,
  isAutopilotEnabled: true,
  label: true,
  references: {
    orderBy: { position: 'asc' },
    select: {
      ingredient: { select: { isDeleted: true } },
      ingredientId: true,
      position: true,
    },
  },
  userId: true,
  voiceExternalId: true,
  voiceIngredientId: true,
  voiceProvider: true,
} as const;

export type MergePersonaRow = Prisma.PersonaGetPayload<{
  select: typeof MERGE_PERSONA_SELECT;
}>;
