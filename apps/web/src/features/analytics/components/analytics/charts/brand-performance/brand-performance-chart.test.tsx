import { BrandPerformanceChart } from '@/features/analytics/components/analytics/charts/brand-performance/brand-performance-chart';
import '@testing-library/jest-dom/vitest';
import { AnalyticsMetric } from '@genfeedai/contracts';
import { fireEvent, render, screen, within } from '@testing-library/react';
import type { ReactNode } from 'react';
import { describe, expect, it, vi } from 'vitest';

vi.mock('next-intl', async () => {
  const { translateFromCatalog } = await import('@app-tests/next-intl.stub');
  return { useTranslations: translateFromCatalog };
});

vi.mock('@ui/card/Card', () => ({
  default: ({
    children,
    className,
    label,
  }: {
    children: ReactNode;
    className?: string;
    label?: string;
  }) => (
    <div data-testid="card" className={className}>
      {label ? <h3>{label}</h3> : null}
      {children}
    </div>
  ),
}));

const mockData = [
  {
    engagement: 2500,
    id: 'brand-A',
    name: 'Brand A',
    posts: 120,
    views: 50000,
  },
  { engagement: 3200, id: 'brand-B', name: 'Brand B', posts: 85, views: 35000 },
  { engagement: 1800, id: 'brand-C', name: 'Brand C', posts: 95, views: 42000 },
];

const mockDataLarge = [
  {
    engagement: 2500,
    id: 'brand-A',
    name: 'Brand A',
    posts: 120,
    views: 50000,
  },
  { engagement: 3200, id: 'brand-B', name: 'Brand B', posts: 85, views: 35000 },
  { engagement: 1800, id: 'brand-C', name: 'Brand C', posts: 95, views: 42000 },
  { engagement: 1500, id: 'brand-D', name: 'Brand D', posts: 65, views: 28000 },
  {
    engagement: 4000,
    id: 'brand-E',
    name: 'Brand E',
    posts: 150,
    views: 55000,
  },
  { engagement: 900, id: 'brand-F', name: 'Brand F', posts: 40, views: 18000 },
  {
    engagement: 3500,
    id: 'brand-G',
    name: 'Brand G',
    posts: 180,
    views: 62000,
  },
  { engagement: 1200, id: 'brand-H', name: 'Brand H', posts: 70, views: 31000 },
  {
    engagement: 2800,
    id: 'brand-I',
    name: 'Brand I',
    posts: 110,
    views: 45000,
  },
  {
    engagement: 2100,
    id: 'brand-J',
    name: 'Brand J',
    posts: 100,
    views: 38000,
  },
  { engagement: 1100, id: 'brand-K', name: 'Brand K', posts: 55, views: 22000 },
  { engagement: 800, id: 'brand-L', name: 'Brand L', posts: 35, views: 15000 },
];

/** Row texts in reading order: name, then value. */
function rowTexts(): string[] {
  const list = screen.getByRole('list', { name: 'Top Brands Performance' });
  return within(list)
    .getAllByRole('listitem')
    .map((row) => row.querySelector('.text-sm')?.textContent ?? '');
}

function barOffsets(container: HTMLElement): string[] {
  return [
    ...container.querySelectorAll<HTMLElement>('[role="progressbar"] > *'),
  ].map((bar) => bar.style.transform);
}

describe('BrandPerformanceChart', () => {
  describe('Basic Rendering', () => {
    it('renders the chart in a card', () => {
      render(<BrandPerformanceChart data={mockData} />);
      expect(screen.getByTestId('card')).toBeInTheDocument();
    });

    it('renders default title', () => {
      const { container } = render(<BrandPerformanceChart data={mockData} />);
      const heading = screen.getByRole('heading', {
        name: 'Top Brands Performance',
      });

      expect(heading).toBeInTheDocument();
      expect(screen.getByTestId('card')).not.toContainElement(heading);
      expect(
        container.querySelector('[data-slot="workspace-surface-body"]'),
      ).not.toContainElement(heading);
    });

    it('renders custom title', () => {
      render(<BrandPerformanceChart data={mockData} title="Custom Title" />);
      expect(screen.getByText('Custom Title')).toBeInTheDocument();
    });

    it('applies custom className', () => {
      render(
        <BrandPerformanceChart data={mockData} className="custom-class" />,
      );
      expect(screen.getByTestId('card')).toHaveClass('custom-class');
    });
  });

  describe('Loading State', () => {
    it('shows loading spinner when isLoading is true', () => {
      const { container } = render(
        <BrandPerformanceChart data={mockData} isLoading />,
      );
      expect(container.querySelector('[aria-busy="true"]')).toBeInTheDocument();
    });

    it('disables metric buttons when loading', () => {
      render(<BrandPerformanceChart data={mockData} isLoading />);
      const buttons = screen.getAllByRole('radio');
      buttons.forEach((button) => {
        expect(button).toHaveAttribute('aria-disabled', 'true');
      });
    });
  });

  describe('Empty State', () => {
    it('shows empty message when data is empty array', () => {
      render(<BrandPerformanceChart data={[]} />);
      expect(screen.getByText('No brand performance yet')).toBeInTheDocument();
    });

    it('hides metric buttons when empty (no signal)', () => {
      render(<BrandPerformanceChart data={[]} />);
      expect(screen.queryAllByRole('radio')).toHaveLength(0);
    });

    it('does not show empty message when loading', () => {
      render(<BrandPerformanceChart data={[]} isLoading />);
      expect(
        screen.queryByText('No brand performance yet'),
      ).not.toBeInTheDocument();
    });

    it('offers the next step when no brand has activity', () => {
      const onClick = vi.fn();
      render(
        <BrandPerformanceChart
          data={[]}
          emptyAction={{ label: 'Connect accounts', onClick }}
        />,
      );
      fireEvent.click(screen.getByRole('button', { name: 'Connect accounts' }));
      expect(onClick).toHaveBeenCalledTimes(1);
    });
  });

  describe('Posts published, metrics not synced', () => {
    const postsOnlyData = [
      { engagement: 0, id: 'brand-A', name: 'Brand A', posts: 4, views: 0 },
      { engagement: 0, id: 'brand-B', name: 'Brand B', posts: 2, views: 0 },
    ];

    it('explains the missing engagement instead of drawing empty bars', () => {
      render(<BrandPerformanceChart data={postsOnlyData} />);
      expect(
        screen.getByRole('heading', { name: 'No engagement yet' }),
      ).toBeInTheDocument();
      expect(screen.queryByRole('list')).not.toBeInTheDocument();
    });

    it('switches to the posts ranking from the empty state', () => {
      render(<BrandPerformanceChart data={postsOnlyData} />);
      fireEvent.click(screen.getByRole('button', { name: 'Show posts' }));
      expect(screen.getByRole('radio', { name: 'Posts' })).toHaveAttribute(
        'aria-checked',
        'true',
      );
      expect(rowTexts()).toEqual(['Brand A4', 'Brand B2']);
    });
  });

  describe('Metric Toggle Buttons', () => {
    it('renders all three metric buttons', () => {
      render(<BrandPerformanceChart data={mockData} />);
      expect(screen.getByText('Views')).toBeInTheDocument();
      expect(screen.getByText('Engagement')).toBeInTheDocument();
      expect(screen.getByText('Posts')).toBeInTheDocument();
    });

    it('defaults to engagement metric', () => {
      render(<BrandPerformanceChart data={mockData} />);
      const engagementButton = screen.getByRole('radio', {
        name: 'Engagement',
      });
      expect(engagementButton).toHaveAttribute('aria-checked', 'true');
    });

    it('accepts custom initial metric', () => {
      render(
        <BrandPerformanceChart
          data={mockData}
          metric={AnalyticsMetric.VIEWS}
        />,
      );
      const viewsButton = screen.getByRole('radio', { name: 'Views' });
      expect(viewsButton).toHaveAttribute('aria-checked', 'true');
    });

    it('changes active metric on button click', () => {
      render(<BrandPerformanceChart data={mockData} />);

      const viewsButton = screen.getByRole('radio', { name: 'Views' });
      if (viewsButton) {
        fireEvent.click(viewsButton);
      }

      expect(viewsButton).toHaveAttribute('aria-checked', 'true');
    });

    it('marks the active metric with the shared segment, not a primary border', () => {
      render(<BrandPerformanceChart data={mockData} />);
      expect(
        screen.getByRole('radio', { name: 'Engagement' }).className,
      ).not.toContain('border-primary');
    });
  });

  describe('Height Configuration', () => {
    it('reserves the chart height while empty', () => {
      const { container } = render(
        <BrandPerformanceChart data={[]} height={450} />,
      );
      expect(container.querySelector('div.relative[style]')).toHaveStyle({
        height: '450px',
      });
    });
  });

  describe('Ranking', () => {
    it('ranks brands by the active metric and shows full numbers', () => {
      render(<BrandPerformanceChart data={mockData} />);
      expect(rowTexts()).toEqual([
        'Brand B3,200',
        'Brand A2,500',
        'Brand C1,800',
      ]);

      fireEvent.click(screen.getByRole('radio', { name: 'Views' }));
      expect(rowTexts()).toEqual([
        'Brand A50,000',
        'Brand C42,000',
        'Brand B35,000',
      ]);
    });

    it('keeps the five best brands', () => {
      render(<BrandPerformanceChart data={mockDataLarge} />);
      expect(rowTexts()).toEqual([
        'Brand E4,000',
        'Brand G3,500',
        'Brand B3,200',
        'Brand I2,800',
        'Brand A2,500',
      ]);
    });

    it('scales bars to the leading brand and leaves zero empty', () => {
      const { container } = render(
        <BrandPerformanceChart
          data={[
            { engagement: 40, id: 'a', name: 'Brand A', posts: 1, views: 1 },
            { engagement: 10, id: 'b', name: 'Brand B', posts: 1, views: 1 },
            { engagement: 0, id: 'c', name: 'Brand C', posts: 1, views: 1 },
          ]}
        />,
      );
      expect(barOffsets(container)).toEqual([
        'translateX(-0%)',
        'translateX(-75%)',
        'translateX(-100%)',
      ]);
      expect(rowTexts()[2]).toBe('Brand C0');
    });
  });

  describe('Edge Cases', () => {
    it('handles data with zero values as empty', () => {
      const zeroData = [
        { engagement: 0, id: 'brand-A', name: 'Brand A', posts: 0, views: 0 },
      ];
      render(<BrandPerformanceChart data={zeroData} />);
      expect(screen.getByText('No brand performance yet')).toBeInTheDocument();
      expect(screen.queryByRole('list')).not.toBeInTheDocument();
    });
  });
});
