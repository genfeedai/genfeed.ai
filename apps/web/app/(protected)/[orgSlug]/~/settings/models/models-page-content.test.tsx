import { PageScope } from '@genfeedai/contracts';
import { render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import ModelsTypePageClientContent from './models-page-content';

const refreshModels = vi.fn();
const refreshTrainings = vi.fn();

vi.mock('@contexts/models/models-context/models-context', () => ({
  useModelsContext: () => ({ setRefreshModels: refreshModels }),
}));

vi.mock('@contexts/models/trainings-context/trainings-context', () => ({
  useTrainingsContext: () => ({ setRefreshTrainings: refreshTrainings }),
}));

vi.mock('@/features/models/list/models-list', () => ({
  default: ({
    onRefreshRegister,
    scope,
    type,
  }: {
    onRefreshRegister: unknown;
    scope: string;
    type: string;
  }) => (
    <div
      data-registers-models-refresh={String(
        onRefreshRegister === refreshModels,
      )}
      data-scope={scope}
      data-testid="models-list"
      data-type={type}
    />
  ),
}));

vi.mock('@/features/trainings/list/trainings-list', () => ({
  default: ({
    onRefreshRegister,
    scope,
  }: {
    onRefreshRegister: unknown;
    scope: string;
  }) => (
    <div
      data-registers-trainings-refresh={String(
        onRefreshRegister === refreshTrainings,
      )}
      data-scope={scope}
      data-testid="trainings-list"
    />
  ),
}));

describe('ModelsTypePageClientContent', () => {
  it('renders the models list, scoped to the organization, for model categories other than trainings', () => {
    render(<ModelsTypePageClientContent type="videos" />);

    const list = screen.getByTestId('models-list');
    expect(list.dataset.type).toBe('videos');
    expect(list.dataset.scope).toBe(PageScope.ORGANIZATION);
    expect(list.dataset.registersModelsRefresh).toBe('true');
    expect(screen.queryByTestId('trainings-list')).toBeNull();
  });

  it('renders the trainings list, scoped to the organization, when the type is trainings', () => {
    render(<ModelsTypePageClientContent type="trainings" />);

    const list = screen.getByTestId('trainings-list');
    expect(list.dataset.scope).toBe(PageScope.ORGANIZATION);
    expect(list.dataset.registersTrainingsRefresh).toBe('true');
    expect(screen.queryByTestId('models-list')).toBeNull();
  });
});
