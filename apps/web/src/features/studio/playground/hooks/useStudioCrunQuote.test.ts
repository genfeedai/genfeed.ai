import type { IModel } from '@genfeedai/contracts/interfaces';
import { renderHook } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { getDefaultStudioPlaygroundSettings } from '@/features/studio/playground/utils/studio-playground-settings';

vi.mock(
  '@/hooks/prompt-bar/use-crun-generation-quote/use-crun-generation-quote',
  () => ({ useCrunGenerationQuote: () => ({}) }),
);

import {
  type UseStudioCrunQuoteParams,
  useStudioCrunQuote,
} from './useStudioCrunQuote';

describe('useStudioCrunQuote', () => {
  it('prices only the character pictures the chosen model takes', () => {
    const modelKey = 'crun/portrait-one';
    const params = {
      brandId: 'brand-1',
      characterMentions: [],
      characterModelLimit: { label: 'Portrait One', maxReferences: 2 },
      crunRestoreStatus: null,
      hasKnowledgeSelection: false,
      isUploading: false,
      knowledgeSelection: {},
      models: [{ key: modelKey, provider: 'crun' } as IModel],
      prompt: '@Ada',
      promptDocumentRef: { current: null },
      quoteDocumentRevision: 0,
      referenceValidation: { errors: [] },
      resolveCharacterMentions: ({
        modelLimit,
        text,
      }: Parameters<
        UseStudioCrunQuoteParams['resolveCharacterMentions']
      >[0]) => ({
        text,
        referenceIds: ['ada-1', 'ada-2', 'ada-3'].slice(
          0,
          modelLimit?.maxReferences,
        ),
        notices: [],
      }),
      resolvePromptCommands: () => ({ content: '@Ada', skillSlugs: [] }),
      resolvedReferences: {
        audioReferenceIds: [],
        imageReferenceIds: [],
        videoReferenceIds: [],
      },
      settings: { ...getDefaultStudioPlaygroundSettings('image'), modelKey },
      type: 'image',
    } as unknown as UseStudioCrunQuoteParams;

    const { result } = renderHook(() => useStudioCrunQuote(params));

    expect(result.current.crunPreparedIntent.referenceIds).toEqual([
      'ada-1',
      'ada-2',
    ]);
  });
});
