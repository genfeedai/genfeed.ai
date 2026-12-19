import '@testing-library/jest-dom/vitest';
import type { Ingredient } from '@models/content/ingredient.model';
import { render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

vi.mock('next-intl', async () => {
  const { translateFromCatalog } = await import('@app-tests/next-intl.stub');
  return { useTranslations: translateFromCatalog };
});

vi.mock('@hooks/navigation/use-org-url', () => ({
  useOrgUrl: () => ({ href: (path: string) => `/acme/moonrise${path}` }),
}));

import { WorkspaceTaskOutputsCard } from './workspace-task-outputs-card';

const OUTPUT_ID = 'cmb2k7x9p0001output';

function renderCard(output: Partial<Ingredient>) {
  render(
    <WorkspaceTaskOutputsCard
      approvedOutputIds={[]}
      isBusy={false}
      linkedOutputGroups={[
        { children: [], root: { id: OUTPUT_ID, ...output } as Ingredient },
      ]}
      linkedOutputSummary={{ error: null, isLoading: false, outputs: [] }}
      onKeepOutput={vi.fn()}
      onTrashOutput={vi.fn()}
      onUnkeepOutput={vi.fn()}
      outputType="image"
      taskId="task-1"
    />,
  );
}

describe('WorkspaceTaskOutputsCard', () => {
  it('names an output by its title and never shows its ID', () => {
    renderCard({ metadataLabel: 'Spring launch banner' });

    // Once for the group, once for the output itself.
    expect(screen.getAllByText('Spring launch banner')).toHaveLength(2);
    expect(screen.queryByText(new RegExp(OUTPUT_ID))).not.toBeInTheDocument();
  });

  it('calls an output with no title, description or prompt an untitled asset', () => {
    renderCard({});

    expect(screen.getAllByText('Untitled asset')).toHaveLength(2);
    expect(screen.queryByText(new RegExp(OUTPUT_ID))).not.toBeInTheDocument();
  });
});
