// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest';
import { render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import IngredientWorkspacePanel from '@/features/ingredients/components/detail/shared/IngredientWorkspacePanel';

describe('IngredientWorkspacePanel', () => {
  it('uses shared navigation for dense asset details', () => {
    render(
      <IngredientWorkspacePanel
        activeTab="info"
        onTabChange={vi.fn()}
        tabs={[
          { id: 'info', label: 'Info' },
          { id: 'quality', label: 'Quality' },
        ]}
        title="Refine image details"
      >
        <div>Details</div>
      </IngredientWorkspacePanel>,
    );

    expect(
      screen.getByRole('radiogroup', { name: 'Refine image details' }),
    ).toBeInTheDocument();
    expect(screen.getByRole('radio', { name: 'Info' })).toBeChecked();
    expect(screen.getByRole('radio', { name: 'Quality' })).not.toBeChecked();
    expect(screen.queryByText('Asset Workspace')).not.toBeInTheDocument();
    expect(screen.getByText('Details')).toBeInTheDocument();
  });
});
