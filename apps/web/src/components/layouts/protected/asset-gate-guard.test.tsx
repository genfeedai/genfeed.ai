// @vitest-environment jsdom
import { fireEvent, render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import AssetGateGuard from './asset-gate-guard';

const mockAccessState = vi.hoisted(() => ({
  dismissAssetGate: vi.fn(),
  isAssetGateLocked: false,
}));

const mockPathname = vi.hoisted(() => ({
  value: '/acme/brand-x/library/assets?type=video',
}));

vi.mock(
  '@genfeedai/contexts/providers/access-state/access-state.provider',
  () => ({
    useAccessState: () => mockAccessState,
  }),
);

vi.mock('@genfeedai/contexts/user/brand-context/brand-context', () => ({
  useBrand: () => ({
    selectedBrand: { slug: 'stale-brand', organization: { slug: 'acme' } },
  }),
}));

vi.mock('next/navigation', () => ({
  usePathname: () => mockPathname.value,
  useParams: () => ({}),
}));

describe('AssetGateGuard', () => {
  beforeEach(() => {
    mockAccessState.isAssetGateLocked = false;
    mockAccessState.dismissAssetGate = vi.fn().mockResolvedValue(undefined);
    mockPathname.value = '/acme/brand-x/library/assets';
  });

  it('renders children when the asset gate is not locked', () => {
    render(
      <AssetGateGuard>
        <div data-testid="protected-child">Protected content</div>
      </AssetGateGuard>,
    );

    expect(screen.getByTestId('protected-child')).toBeInTheDocument();
    expect(
      screen.queryByRole('heading', {
        name: 'Generate your first asset to unlock',
      }),
    ).not.toBeInTheDocument();
  });

  it('renders children on a non-gated section even while locked', () => {
    mockAccessState.isAssetGateLocked = true;
    mockPathname.value = '/acme/brand-x/agent';

    render(
      <AssetGateGuard>
        <div data-testid="protected-child">Protected content</div>
      </AssetGateGuard>,
    );

    expect(screen.getByTestId('protected-child')).toBeInTheDocument();
    expect(
      screen.queryByRole('heading', {
        name: 'Generate your first asset to unlock',
      }),
    ).not.toBeInTheDocument();
  });

  it('shows the teaser and hides children on a gated section while locked', () => {
    mockAccessState.isAssetGateLocked = true;
    mockPathname.value = '/acme/brand-x/library/assets';

    render(
      <AssetGateGuard>
        <div data-testid="protected-child">Protected content</div>
      </AssetGateGuard>,
    );

    expect(
      screen.getByRole('heading', {
        name: 'Generate your first asset to unlock',
      }),
    ).toBeInTheDocument();
    expect(screen.queryByTestId('protected-child')).not.toBeInTheDocument();
  });

  it.each(['brand-x', '~'])(
    'keeps the %s route scope in the unlock action',
    (scope) => {
      mockAccessState.isAssetGateLocked = true;
      mockPathname.value = `/acme/${scope}/library/assets`;
      render(<AssetGateGuard>Protected content</AssetGateGuard>);
      expect(
        screen.getByRole('link', {
          name: 'Go to the agent to generate your first asset',
        }),
      ).toHaveAttribute('href', `/acme/${scope}/agent/new`);
    },
  );

  it('dismisses the gate when clicking "Explore anyway"', () => {
    mockAccessState.isAssetGateLocked = true;
    mockPathname.value = '/acme/brand-x/library/assets';

    render(
      <AssetGateGuard>
        <div data-testid="protected-child">Protected content</div>
      </AssetGateGuard>,
    );

    fireEvent.click(
      screen.getByRole('button', {
        name: 'Explore the app without generating an asset first',
      }),
    );

    expect(mockAccessState.dismissAssetGate).toHaveBeenCalledTimes(1);
  });
});
