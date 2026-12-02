import { PlatformStatusState } from '@genfeedai/contracts';
import { render, screen } from '@testing-library/react';
import PlatformStatus from '@ui/display/platform-status/PlatformStatus';
import PlatformStatusList from '@ui/display/platform-status/PlatformStatusList';
import { describe, expect, it, vi } from 'vitest';
import '@testing-library/jest-dom/vitest';

const LABELS: Record<string, string> = {
  available: 'Available',
  failed: 'Failed',
};

vi.mock('next-intl', () => ({
  useTranslations: () => (key: string) => LABELS[key] ?? key,
}));

describe('PlatformStatus', () => {
  it('shows the platform name and the translated state in plain text', () => {
    render(
      <PlatformStatus
        platform="instagram"
        state={PlatformStatusState.AVAILABLE}
      />,
    );

    expect(screen.getByText('Instagram')).toBeInTheDocument();
    expect(screen.getByText('Available')).toBeInTheDocument();
  });

  it('is never boxed or uppercased', () => {
    const { container } = render(
      <PlatformStatus platform="tiktok" state={PlatformStatusState.FAILED} />,
    );

    expect(container.firstElementChild?.className).not.toMatch(
      /\b(border|bg-|uppercase)/,
    );
  });

  it('renders a dash without a platform', () => {
    render(<PlatformStatus state={PlatformStatusState.AVAILABLE} />);

    expect(screen.getByText('-')).toBeInTheDocument();
  });

  it('lists each row as one item', () => {
    render(
      <PlatformStatusList ariaLabel="Platform status">
        <PlatformStatus platform="x" state={PlatformStatusState.AVAILABLE} />
        <PlatformStatus platform="youtube" state={PlatformStatusState.FAILED} />
      </PlatformStatusList>,
    );

    expect(
      screen.getByRole('list', { name: 'Platform status' }),
    ).toBeInTheDocument();
    expect(screen.getAllByRole('listitem')).toHaveLength(2);
  });
});
