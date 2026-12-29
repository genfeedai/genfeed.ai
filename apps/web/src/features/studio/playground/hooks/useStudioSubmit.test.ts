import { act, renderHook } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { type UseStudioSubmitParams, useStudioSubmit } from './useStudioSubmit';

/** Submits "@Ada" (three pictures) beside two brand default images. */
async function submitWithLimit(
  characterModelLimit: UseStudioSubmitParams['characterModelLimit'],
) {
  const submit = vi.fn(async () => false);
  const params = {
    agentPromptSeed: null,
    attachedReferenceSources: [],
    brandReferences: { referenceIds: ['logo', 'product'] },
    characterModelLimit,
    crunQuote: {},
    crunRestoreStatus: null,
    jobs: [],
    latestPromptRef: { current: '@Ada' },
    notificationsService: { warning: vi.fn() },
    prompt: '@Ada',
    promptDocumentRef: { current: null },
    referenceMentions: [],
    resolveCharacterMentions: ({
      existingReferenceIds,
      modelLimit,
      text,
    }: Parameters<UseStudioSubmitParams['resolveCharacterMentions']>[0]) => ({
      text,
      referenceIds: [
        ...existingReferenceIds,
        ...['ada-1', 'ada-2', 'ada-3'],
      ].slice(0, modelLimit?.maxReferences),
      notices: [],
    }),
    resolvePromptCommands: () => ({ content: '@Ada', skillSlugs: [] }),
    resolvedReferences: { imageReferenceIds: [] },
    restoredRolesRef: { current: new Map() },
    submit,
    type: 'image',
  } as unknown as UseStudioSubmitParams;
  const { result } = renderHook(() => useStudioSubmit(params));

  await act(async () => result.current.handleSubmit());

  return submit;
}

describe('useStudioSubmit character pictures', () => {
  it("sends the named character before the brand's default images", async () => {
    const submit = await submitWithLimit({
      label: 'Portrait One',
      maxReferences: 4,
    });

    expect(submit).toHaveBeenCalledWith(
      '@Ada',
      { imageReferenceIds: ['ada-1', 'ada-2', 'ada-3', 'logo'] },
      expect.anything(),
    );
  });

  it('lets no brand image take the place of a character picture', async () => {
    const submit = await submitWithLimit({
      label: 'Portrait One',
      maxReferences: 2,
    });

    expect(submit).toHaveBeenCalledWith(
      '@Ada',
      { imageReferenceIds: ['ada-1', 'ada-2'] },
      expect.anything(),
    );
  });
});
