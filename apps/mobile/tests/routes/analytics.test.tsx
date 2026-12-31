import { nativeThemeColors } from '@genfeedai/ui/semantic/mobile';
import { render, screen } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import AnalyticsScreen from '@/app/(protected)/analytics';

vi.mock('@/contexts/theme-context', () => ({
  useMobileTheme: () => ({ colors: nativeThemeColors.dark }),
}));
vi.mock('@/hooks/use-analytics', () => ({
  useAnalytics: () => ({
    data: {
      engagement: null,
      overview: null,
      platformStats: [
        { engagementRate: 4.2, platform: 'youtube', postCount: 3, views: 900 },
        { engagementRate: 5.1, platform: 'tiktok', postCount: 2, views: 800 },
      ],
      topContent: [],
    },
    error: null,
    isLoading: false,
    refetch: vi.fn(),
  }),
}));

it('shows views for YouTube and an engagement rate for other platforms only', () => {
  render(<AnalyticsScreen />);

  expect(screen.getByText('900 views | 3 posts')).toBeTruthy();
  expect(screen.queryByText('4.2%')).toBeNull();
  expect(screen.getByText('5.1%')).toBeTruthy();
});
