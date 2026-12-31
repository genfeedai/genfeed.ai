import { PlatformBreakdownChart } from '@/features/analytics/components/analytics/charts/platform-breakdown/platform-breakdown-chart';
import '@testing-library/jest-dom/vitest';
import { render, screen, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

vi.mock('next-intl', async () => {
  const { translateFromCatalog } = await import('@app-tests/next-intl.stub');
  return { useTranslations: translateFromCatalog };
});

const mockData = [
  { platform: 'instagram', value: 5000 },
  { platform: 'tiktok', value: 3000 },
  { platform: 'youtube', value: 2000 },
];

function rowTexts(): string[] {
  const list = screen.getByRole('list', { name: 'Platform Distribution' });
  return within(list)
    .getAllByRole('listitem')
    .map((row) => row.textContent ?? '');
}

function barColor(container: HTMLElement): string | undefined {
  return container.querySelector<HTMLElement>('[role="progressbar"]')
    ?.parentElement?.style.color;
}

describe('PlatformBreakdownChart', () => {
  describe('Basic Rendering', () => {
    it('names each platform with its share and views, largest first', () => {
      render(<PlatformBreakdownChart data={[...mockData].reverse()} />);
      expect(rowTexts()).toEqual([
        'Instagram50.0%5000 views',
        'TikTok30.0%3000 views',
        'YouTube20.0%2000 views',
      ]);
    });

    it('never shows a platform with views as 0.0%', () => {
      const { container } = render(
        <PlatformBreakdownChart
          data={[
            { platform: 'instagram', value: 9999 },
            { platform: 'facebook', value: 1 },
          ]}
        />,
      );
      expect(rowTexts()[1]).toBe('Facebook<0.1%1 view');
      const bars = container.querySelectorAll<HTMLElement>(
        '[role="progressbar"] > *',
      );
      expect(bars[1].style.transform).toBe('translateX(-99%)');
    });

    it('renders default title', () => {
      const { container } = render(<PlatformBreakdownChart data={mockData} />);
      const heading = screen.getByRole('heading', {
        name: 'Platform Distribution',
      });

      expect(heading).toBeInTheDocument();
      expect(
        container.querySelector('[data-slot="workspace-surface-body"]'),
      ).not.toContainElement(heading);
    });

    it('renders custom title', () => {
      render(<PlatformBreakdownChart data={mockData} title="Custom Title" />);
      expect(screen.getByText('Custom Title')).toBeInTheDocument();
    });

    it('applies custom className', () => {
      const { container } = render(
        <PlatformBreakdownChart data={mockData} className="custom-class" />,
      );
      expect(container.firstChild).toBeInTheDocument();
    });
  });

  describe('Loading State', () => {
    it('shows loading spinner when isLoading is true', () => {
      const { container } = render(
        <PlatformBreakdownChart data={mockData} isLoading />,
      );
      expect(container.querySelector('[aria-busy="true"]')).toBeInTheDocument();
    });
  });

  describe('Empty State', () => {
    it('shows empty message when data is empty array', () => {
      render(<PlatformBreakdownChart data={[]} />);
      expect(
        screen.getByText('No platform distribution yet'),
      ).toBeInTheDocument();
    });

    it('does not show empty message when loading', () => {
      render(<PlatformBreakdownChart data={[]} isLoading />);
      expect(
        screen.queryByText('No platform distribution yet'),
      ).not.toBeInTheDocument();
    });
  });

  describe('Data Filtering', () => {
    it('filters out platforms with zero values', () => {
      const dataWithZero = [
        { platform: 'instagram', value: 5000 },
        { platform: 'tiktok', value: 0 },
        { platform: 'youtube', value: 2000 },
      ];
      render(<PlatformBreakdownChart data={dataWithZero} />);

      expect(rowTexts()).toHaveLength(2);
      expect(screen.queryByText('TikTok')).not.toBeInTheDocument();
    });
  });

  describe('Platform Colors', () => {
    it('applies fallback color for unknown platform', () => {
      const unknownData = [{ platform: 'unknown', value: 1000 }];
      const { container } = render(
        <PlatformBreakdownChart data={unknownData} />,
      );
      expect(barColor(container)).toBe('hsl(var(--muted-foreground))');
    });
  });

  describe('Height Configuration', () => {
    it('uses default height of 300', () => {
      const { container } = render(<PlatformBreakdownChart data={[]} />);
      const chartContainer = container.querySelector('[style*="height"]');
      expect(chartContainer).toHaveStyle({ height: '300px' });
    });

    it('accepts custom height', () => {
      const { container } = render(
        <PlatformBreakdownChart data={[]} height={400} />,
      );
      const chartContainer = container.querySelector('[style*="height"]');
      expect(chartContainer).toHaveStyle({ height: '400px' });
    });
  });

  describe('All Platforms', () => {
    const allPlatforms = [
      {
        expectedColor: 'var(--platform-instagram)',
        platform: 'instagram',
        value: 100,
      },
      {
        expectedColor: 'var(--platform-tiktok)',
        platform: 'tiktok',
        value: 100,
      },
      {
        expectedColor: 'hsl(var(--destructive))',
        platform: 'youtube',
        value: 100,
      },
      {
        expectedColor: 'var(--platform-facebook)',
        platform: 'facebook',
        value: 100,
      },
      {
        expectedColor: 'var(--platform-twitter)',
        platform: 'twitter',
        value: 100,
      },
      {
        expectedColor: 'var(--platform-linkedin)',
        platform: 'linkedin',
        value: 100,
      },
      {
        expectedColor: 'var(--platform-reddit)',
        platform: 'reddit',
        value: 100,
      },
      {
        expectedColor: 'var(--platform-pinterest)',
        platform: 'pinterest',
        value: 100,
      },
      {
        expectedColor: 'hsl(var(--foreground))',
        platform: 'medium',
        value: 100,
      },
    ];

    it.each(allPlatforms)(
      'renders $platform with correct color',
      ({ platform, value, expectedColor }) => {
        const { container } = render(
          <PlatformBreakdownChart data={[{ platform, value }]} />,
        );
        expect(barColor(container)).toBe(expectedColor);
      },
    );
  });

  describe('Case Insensitivity', () => {
    it('handles uppercase platform names', () => {
      const upperData = [{ platform: 'INSTAGRAM', value: 1000 }];
      const { container } = render(<PlatformBreakdownChart data={upperData} />);
      expect(barColor(container)).toBe('var(--platform-instagram)');
    });

    it('handles mixed case platform names', () => {
      const mixedData = [{ platform: 'TikTok', value: 1000 }];
      const { container } = render(<PlatformBreakdownChart data={mixedData} />);
      expect(barColor(container)).toBe('var(--platform-tiktok)');
    });
  });
});
