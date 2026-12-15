import type { IActivity } from '@genfeedai/contracts/interfaces';
import type { FilterMenuProps } from '@genfeedai/props/ui/forms/filter-menu.props';
import { fireEvent, render, screen, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import WorkspaceActivitySurface from './workspace-activity-surface';

function activity(id: string, href: string, createdAt: string): IActivity {
  return {
    brandId: 'brand-1',
    createdAt,
    id,
    key: 'post-created',
    organizationId: 'org-1',
    value: JSON.stringify({ href }),
  } as IActivity;
}

const activities = [
  activity('library-item', '/library/images', '2026-12-10T10:00:00.000Z'),
  activity('publishing-item', '/publishing/posts', '2026-12-11T10:00:00.000Z'),
];

vi.mock('next-intl', () => ({
  useTranslations: () => (key: string) => key,
}));
vi.mock('@contexts/user/brand-context/brand-context', () => ({
  useBrand: () => ({ brands: [{ id: 'brand-1', slug: 'moonrise' }] }),
}));
vi.mock('@hooks/navigation/use-collection-scope/use-collection-scope', () => ({
  useCollectionScope: () => ({ brandId: 'brand-1' }),
}));
vi.mock('@/hooks/data/activities/use-activities/use-activities', () => ({
  useActivities: () => ({
    filteredActivities: activities,
    isError: false,
    isLoading: false,
    refresh: vi.fn(),
  }),
}));
vi.mock('@/hooks/i18n/useActivityMessageFormatter', () => ({
  useActivityMessageFormatter: () => vi.fn(),
}));
vi.mock('@/features/activities/components/ActivityThumbnailCell', () => ({
  default: () => null,
}));
vi.mock('@/features/activities/activities-list.utils', async (original) => ({
  ...(await original<
    typeof import('@/features/activities/activities-list.utils')
  >()),
  getActivityDescription: (item: IActivity) => item.id,
}));
vi.mock('@ui/navigation/filter-menu/FilterMenu', () => ({
  default: ({ facets }: FilterMenuProps) => (
    <div data-testid="filter-menu">
      {facets.map((facet) =>
        facet.selection === 'single'
          ? facet.options.map((option) => (
              <button
                aria-checked={facet.value === option.value}
                key={option.value}
                onClick={() => facet.onChange(option.value)}
                role="menuitemradio"
                type="button"
              >
                {option.label}
              </button>
            ))
          : null,
      )}
    </div>
  ),
}));

describe('WorkspaceActivitySurface', () => {
  it('narrows the rows by module from a Filters menu on the title row, not a pill row', () => {
    render(
      <WorkspaceActivitySurface
        activityHref="/acme/moonrise/activity"
        brandSlug="moonrise"
        orgSlug="acme"
      />,
    );
    const titleRow = screen.getByRole('heading', {
      name: 'home.activity.title',
    }).parentElement?.parentElement as HTMLElement;
    expect(within(titleRow).getByTestId('filter-menu')).toBeInTheDocument();
    expect(document.querySelector('[aria-pressed]')).toBeNull();
    expect(screen.getAllByTestId('operational-home-activity-row')).toHaveLength(
      2,
    );

    fireEvent.click(
      screen.getByRole('menuitemradio', {
        name: 'home.activity.modules.publishing',
      }),
    );

    const rows = screen.getAllByTestId('operational-home-activity-row');
    expect(rows).toHaveLength(1);
    expect(rows[0]).toHaveTextContent('publishing-item');
  });
});
