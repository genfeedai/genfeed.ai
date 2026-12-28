'use client';

import { useBrand } from '@contexts/user/brand-context/brand-context';
import { LIBRARY_OUTPUT_ORIGINS } from '@genfeedai/contracts';
import type {
  IIngredient,
  IPaginatedResponse,
} from '@genfeedai/contracts/interfaces';
import { useAuthedQuery } from '@hooks/auth/use-authed-query/use-authed-query';
import { IngredientsService } from '@services/content/ingredients.service';

const MADE_WITH_LIMIT = 9;

/** The newest assets a character appears in, and how many there are. */
export function useCharacterAssets(characterId: string) {
  const { brandId, organizationId } = useBrand();

  return useAuthedQuery<IngredientsService, IPaginatedResponse<IIngredient>>({
    enabled: Boolean(brandId),
    queryFn: (service, signal) =>
      service.findAllPage(
        {
          brandId,
          characters: [characterId],
          limit: MADE_WITH_LIMIT,
          // The same assets the Library lists under this character.
          origins: [...LIBRARY_OUTPUT_ORIGINS],
          page: 1,
          sort: 'createdAt: -1',
        },
        signal,
      ),
    queryKey: ['character-assets', organizationId, brandId, characterId],
    service: (token: string) => IngredientsService.getInstance(token),
  });
}
