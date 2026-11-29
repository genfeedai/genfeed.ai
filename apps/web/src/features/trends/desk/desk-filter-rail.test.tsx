import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import DeskFilterRail from '@/features/trends/desk/desk-filter-rail';
import '@testing-library/jest-dom/vitest';

vi.mock('next-intl', async () => {
  const { translateFromCatalog } = await import('@app-tests/next-intl.stub');
  return { useTranslations: translateFromCatalog };
});

function renderFilters() {
  const props = {
    activePlatforms: new Set(['youtube']),
    contentType: 'all' as const,
    sort: 'velocity' as const,
    items: [],
    summary: {
      connectedPlatforms: ['youtube'],
      lockedPlatforms: ['instagram'],
      totalItems: 0,
      totalTrends: 0,
    },
    onTogglePlatform: vi.fn(),
    onClearPlatforms: vi.fn(),
    onSort: vi.fn(),
    onContentTypeChange: vi.fn(),
    onSourceChange: vi.fn(),
    source: 'all',
  };
  render(<DeskFilterRail {...props} />);
  return props;
}

async function openFacet(name: RegExp) {
  const user = userEvent.setup();
  await user.click(screen.getByRole('button', { name: /^Filters/ }));
  screen.getByRole('menuitem', { name }).focus();
  await user.keyboard('{ArrowRight}');
  return user;
}

describe('Discovery filter menu', () => {
  it('offers each platform inside one nested menu and toggles one at a time', async () => {
    const props = renderFilters();
    const user = await openFacet(/^Platforms/);
    await user.click(
      await screen.findByRole('menuitemcheckbox', { name: /instagram/ }),
    );
    expect(props.onTogglePlatform).toHaveBeenCalledWith('instagram');
    expect(
      screen.getByRole('menuitemcheckbox', { name: /youtube/ }),
    ).toBeChecked();
    expect(
      screen.getByRole('menuitemcheckbox', { name: /instagram/ }),
    ).not.toBeChecked();
    await user.click(screen.getByRole('menuitemcheckbox', { name: /youtube/ }));
    expect(props.onTogglePlatform).toHaveBeenCalledWith('youtube');
  });

  it('offers the sources as one nested facet instead of a tab strip', async () => {
    const props = renderFilters();
    const user = await openFacet(/^Source/);
    await user.click(
      await screen.findByRole('menuitemradio', { name: /Imported/ }),
    );
    expect(props.onSourceChange).toHaveBeenCalledWith('imported');
    expect(
      screen.queryByRole('menuitemradio', { name: /Imported/ }),
    ).not.toBeInTheDocument();
  });

  it('lists the outlier library as a source and counts nothing for it', async () => {
    const props = renderFilters();
    const user = await openFacet(/^Source/);
    const outliers = await screen.findByRole('menuitemradio', {
      name: 'Outliers',
    });
    expect(outliers).toHaveTextContent(/^Outliers$/);
    await user.click(outliers);
    expect(props.onSourceChange).toHaveBeenCalledWith('outliers');
  });

  it('clears the platform and content type filters together', async () => {
    const props = renderFilters();
    const user = userEvent.setup();
    await user.click(screen.getByRole('button', { name: /^Filters/ }));
    await user.click(screen.getByRole('menuitem', { name: 'Clear filters' }));
    expect(props.onClearPlatforms).toHaveBeenCalledOnce();
    expect(props.onContentTypeChange).toHaveBeenCalledWith('all');
    expect(props.onSourceChange).toHaveBeenCalledWith('all');
    expect(
      screen.queryByRole('menuitem', { name: 'Clear filters' }),
    ).not.toBeInTheDocument();
  });

  it('exposes content type and sorting as nested single choices', async () => {
    const props = renderFilters();
    const user = await openFacet(/^Content type/);
    await user.click(
      await screen.findByRole('menuitemradio', { name: 'Video' }),
    );
    expect(props.onContentTypeChange).toHaveBeenCalledWith('video');
    expect(
      screen.queryByRole('combobox', { name: 'Sort' }),
    ).not.toBeInTheDocument();
  });
});
