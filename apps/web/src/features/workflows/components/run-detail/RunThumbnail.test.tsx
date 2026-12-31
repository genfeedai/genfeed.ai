// @vitest-environment jsdom
import { IngredientCategory } from '@genfeedai/contracts';
import { render } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import RunThumbnail from '@/features/workflows/components/run-detail/RunThumbnail';
import type { ExecutionResult } from '@/features/workflows/services/workflow-api';

describe('RunThumbnail', () => {
  it.each([
    [IngredientCategory.DOCUMENT, 'lucide-file-text'],
    [IngredientCategory.MUSIC, 'lucide-audio-lines'],
  ])('shows what a run that made a %s made', (category, icon) => {
    const { container } = render(
      <RunThumbnail
        execution={
          {
            id: 'run-1',
            outputPreview: { category, id: 'asset-1' },
          } as ExecutionResult
        }
      />,
    );

    expect(container.querySelector(`.${icon}`)).not.toBeNull();
  });
});
