import {
  type GenerationKind,
  type GenerationKindAccessService,
  GenerationKindOffException,
} from '@api/shared/services/generation-kind-access/generation-kind-access.service';

/** Generation switches for specs: everything is on except `kindsOff`. */
export function generationKindsWithOff(
  ...kindsOff: GenerationKind[]
): GenerationKindAccessService {
  return {
    assertGenerationKindAllowed: async (
      _organizationId: string,
      ...kinds: GenerationKind[]
    ) => {
      const refused = kinds.find((kind) => kindsOff.includes(kind));
      if (refused) throw new GenerationKindOffException(refused);
    },
  } as GenerationKindAccessService;
}
