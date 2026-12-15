import type { CreatorHeaderProps } from '@props/content/creator.props';
import { render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import CreatorHeader from './CreatorHeader';

vi.mock('./ViewTracker', () => ({ default: () => null }));
vi.mock('./SupportCreatorButton', () => ({
  default: ({ className, label }: { className?: string; label?: string }) => (
    <button className={className} type="button">
      {label}
    </button>
  ),
}));
vi.mock('./CreatorAccounts', () => ({ default: () => null }));
vi.mock('./ClaimProfileButton', () => ({ default: () => null }));

const brand = {
  description: 'Living my best life',
  id: 'brand-1',
  label: 'Shayla Monroe',
  logoUrl: 'https://cdn.example.com/logo.jpg',
} as CreatorHeaderProps['brand'];

function renderHeader(overrides: Partial<CreatorHeaderProps> = {}) {
  return render(
    <CreatorHeader
      brand={brand}
      handle="shayla"
      profileUrl="https://genfeed.ai/@shayla"
      {...overrides}
    />,
  );
}

describe('CreatorHeader', () => {
  it('centers the picture, the name and the bio on one column', () => {
    renderHeader();

    const header = screen.getByRole('banner');
    expect(header.className).toContain('items-center');
    expect(header.className).toContain('text-center');
    expect(
      screen.getByRole('heading', { level: 1, name: 'Shayla Monroe' }),
    ).toBeVisible();
    expect(screen.getByText('Living my best life')).toBeVisible();
  });

  it('leads with Subscribe and has no sign-up button of its own', () => {
    renderHeader();

    expect(screen.queryByRole('link', { name: /join genfeed/i })).toBeNull();
    expect(screen.getByRole('button', { name: 'Subscribe' })).toBeVisible();
    expect(screen.getByRole('button', { name: 'Share profile' })).toBeVisible();
  });

  it('gives Subscribe and Support the same full-width pill size', () => {
    renderHeader();

    for (const name of ['Subscribe', 'Support']) {
      const classes = Array.from(
        screen.getByRole('button', { name }).classList,
      );
      expect(classes).toEqual(
        expect.arrayContaining(['h-14', 'w-full', 'rounded-full']),
      );
    }
  });

  it('shows the creator reach under the bio, and nothing without data', () => {
    const { rerender } = renderHeader({
      reach: { engagements: 48210, followers: 12400, views: 386420 },
    });

    expect(screen.getByTestId('creator-reach')).toHaveTextContent(
      /12K\s*followers.*386K\s*views.*48K\s*engagements/,
    );

    rerender(
      <CreatorHeader
        brand={brand}
        handle="shayla"
        profileUrl="https://genfeed.ai/@shayla"
        reach={null}
      />,
    );

    expect(screen.queryByTestId('creator-reach')).toBeNull();
  });

  it('puts Analytics next to Support, in the same pill size, when the creator shows their numbers', () => {
    renderHeader({
      hasAnalytics: true,
      reach: { engagements: 1, followers: 1, views: 1 },
    });

    const analytics = screen.getByRole('link', { name: 'Analytics' });
    expect(analytics.getAttribute('href')).toBe('/@shayla/analytics');
    expect(Array.from(analytics.classList)).toEqual(
      expect.arrayContaining(['h-14', 'w-full', 'rounded-full']),
    );
    expect(screen.getByRole('button', { name: 'Support' }).parentElement).toBe(
      analytics.parentElement,
    );
  });

  it('has no Analytics button for a creator who turned Public analytics off', () => {
    renderHeader({ hasAnalytics: false, reach: null });

    expect(screen.queryByRole('link', { name: 'Analytics' })).toBeNull();
  });

  it('has no Analytics button while the analytics page cannot be served, even with reach to show', () => {
    renderHeader({
      hasAnalytics: false,
      reach: { engagements: 1, followers: 1, views: 1 },
    });

    expect(screen.getByTestId('creator-reach')).toBeTruthy();
    expect(screen.queryByRole('link', { name: 'Analytics' })).toBeNull();
  });
});
