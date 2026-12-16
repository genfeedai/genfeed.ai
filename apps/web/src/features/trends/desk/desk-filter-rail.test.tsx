import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { describe, expect, it, vi } from 'vitest';
import DeskFilterRail from '@/features/trends/desk/desk-filter-rail';
import type { DiscoveryDeskContentTypeFilter } from '@/features/trends/desk/desk-state';
import type {
  DiscoveryDeskItem,
  DiscoveryDeskOriginFilter,
  DiscoveryDeskSort,
} from '@/features/trends/props/discovery-desk.props';
import '@testing-library/jest-dom/vitest';

vi.mock('next-intl', async () => {
  const { translateFromCatalog } = await import('@app-tests/next-intl.stub');
  return { useTranslations: translateFromCatalog };
});

function StatefulDeskFilters({ items = [] }: { items?: DiscoveryDeskItem[] }) {
  const [activePlatforms, setActivePlatforms] = useState(
    () => new Set(['youtube']),
  );
  const [contentType, setContentType] =
    useState<DiscoveryDeskContentTypeFilter>('all');
  const [origin, setOrigin] = useState<DiscoveryDeskOriginFilter>('all');
  const [provenOnly, setProvenOnly] = useState(false);
  const [sort, setSort] = useState<DiscoveryDeskSort>('velocity');
  const [source, setSource] = useState('all');

  const handleTogglePlatform = (platform: string) => {
    setActivePlatforms((previous) => {
      const next = new Set(previous);
      if (next.has(platform)) next.delete(platform);
      else next.add(platform);
      return next;
    });
  };

  return (
    <div>
      <output data-testid="filter-state">
        {JSON.stringify({
          contentType,
          origin,
          platforms: Array.from(activePlatforms).sort(),
          provenOnly,
          sort,
          source,
        })}
      </output>
      <DeskFilterRail
        activePlatforms={activePlatforms}
        contentType={contentType}
        items={items}
        onClearPlatforms={() => setActivePlatforms(new Set())}
        onContentTypeChange={setContentType}
        onOriginChange={setOrigin}
        onProvenOnlyChange={setProvenOnly}
        onSort={setSort}
        onSourceChange={setSource}
        onTogglePlatform={handleTogglePlatform}
        origin={origin}
        provenOnly={provenOnly}
        sort={sort}
        source={source}
        summary={{
          connectedPlatforms: ['youtube'],
          lockedPlatforms: ['instagram'],
          totalItems: items.length,
          totalTrends: items.length,
        }}
      />
    </div>
  );
}

function readState() {
  return JSON.parse(screen.getByTestId('filter-state').textContent || '{}');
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
    render(<StatefulDeskFilters />);
    const user = await openFacet(/^Platforms/);
    await user.click(
      await screen.findByRole('menuitemcheckbox', { name: /instagram/ }),
    );
    expect(readState().platforms).toEqual(['instagram', 'youtube']);
    expect(
      screen.getByRole('menuitemcheckbox', { name: /youtube/ }),
    ).toBeChecked();
    expect(
      screen.getByRole('menuitemcheckbox', { name: /instagram/ }),
    ).toBeChecked();
    await user.click(screen.getByRole('menuitemcheckbox', { name: /youtube/ }));
    expect(readState().platforms).toEqual(['instagram']);
  });

  it('offers the sources as one nested facet instead of a tab strip', async () => {
    render(<StatefulDeskFilters />);
    const user = await openFacet(/^Source/);
    await user.click(
      await screen.findByRole('menuitemradio', { name: /Imported/ }),
    );
    expect(readState().source).toBe('imported');
    expect(
      screen.queryByRole('menuitemradio', { name: /Imported/ }),
    ).not.toBeInTheDocument();
  });

  it('lists the outlier library as a source and counts nothing for it', async () => {
    render(<StatefulDeskFilters />);
    const user = await openFacet(/^Source/);
    const outliers = await screen.findByRole('menuitemradio', {
      name: 'Outliers',
    });
    expect(outliers).toHaveTextContent(/^Outliers$/);
    await user.click(outliers);
    expect(readState().source).toBe('outliers');
  });

  it('offers Paid / Organic filtering inside the shared Filters menu', async () => {
    render(<StatefulDeskFilters />);
    const user = await openFacet(/^Paid \/ Organic/);
    await user.click(
      await screen.findByRole('menuitemradio', { name: /^Paid/ }),
    );
    expect(readState().origin).toBe('paid');
  });

  it('clears the platform, origin, source, and content type filters together', async () => {
    render(<StatefulDeskFilters />);
    const user = await openFacet(/^Paid \/ Organic/);
    await user.click(
      await screen.findByRole('menuitemradio', { name: /^Paid/ }),
    );
    await user.click(screen.getByRole('button', { name: /^Filters/ }));
    await user.click(screen.getByRole('menuitem', { name: 'Clear filters' }));
    expect(readState()).toEqual({
      contentType: 'all',
      origin: 'all',
      platforms: [],
      provenOnly: false,
      sort: 'velocity',
      source: 'all',
    });
    expect(
      screen.queryByRole('menuitem', { name: 'Clear filters' }),
    ).not.toBeInTheDocument();
  });

  it('exposes Proven filter and Days running sort inside the shared Filters menu (#12361)', async () => {
    render(<StatefulDeskFilters />);
    const user = await openFacet(/^Proven/);
    await user.click(
      await screen.findByRole('menuitemradio', {
        name: /Proven \(14d\+ or 3\+ versions\)/,
      }),
    );
    expect(readState().provenOnly).toBe(true);

    const sortUser = await openFacet(/^Sort/);
    await sortUser.click(
      await screen.findByRole('menuitemradio', { name: 'Days running' }),
    );
    expect(readState().sort).toBe('days_running');

    await sortUser.click(screen.getByRole('button', { name: /^Filters/ }));
    await sortUser.click(
      screen.getByRole('menuitem', { name: 'Clear filters' }),
    );
    expect(readState().provenOnly).toBe(false);
  });

  it('exposes content type and sorting as nested single choices', async () => {
    render(<StatefulDeskFilters />);
    const user = await openFacet(/^Content type/);
    await user.click(
      await screen.findByRole('menuitemradio', { name: 'Video' }),
    );
    expect(readState().contentType).toBe('video');
    expect(
      screen.queryByRole('combobox', { name: 'Sort' }),
    ).not.toBeInTheDocument();
  });
});
