import type { AgentApiService } from '@genfeedai/agent/services/agent-api.service';
import { renderHook, waitFor } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { useStudioCharacterMentions } from './use-studio-character-mentions';

describe('Studio character mentions', () => {
  it('sends the pictures the model takes and says how many were left out', async () => {
    const api = {
      getCharacterMentions: async () => [
        {
          avatarIngredientId: 'anna-1',
          handle: 'anna',
          hasReferenceImage: true,
          id: 'char-1',
          label: 'Anna',
          referenceIngredientIds: ['anna-1', 'anna-2', 'anna-3'],
        },
      ],
    } as unknown as AgentApiService;
    const { result } = renderHook(() => useStudioCharacterMentions(api));
    await waitFor(() => expect(result.current.mentions).toHaveLength(1));

    const prepared = result.current.resolveSubmit({
      document: null,
      existingReferenceIds: [],
      modelLimit: { label: 'Portrait One', maxReferences: 2 },
      text: '@anna walking',
    });

    expect(prepared.referenceIds).toEqual(['anna-1', 'anna-2']);
    expect(prepared.notices).toHaveLength(1);
    expect(prepared.notices[0]).toContain('2 of 3 pictures of Anna');
  });
});
