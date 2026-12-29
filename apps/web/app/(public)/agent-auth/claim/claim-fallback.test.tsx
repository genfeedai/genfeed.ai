// @vitest-environment jsdom

import { render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import AgentAuthClaimFallback from './claim-fallback';
import '@testing-library/jest-dom/vitest';

vi.mock('next-intl', async () => {
  const { translateFromCatalog } = await import('@app-tests/next-intl.stub');
  return { useTranslations: translateFromCatalog };
});

vi.mock('@genfeedai/hooks/ui/use-theme-logo/use-theme-logo', () => ({
  useThemeLogo: () => null,
}));

describe('AgentAuthClaimFallback', () => {
  it('shows the claim frame, heading and footer before the request is read', () => {
    render(<AgentAuthClaimFallback />);

    expect(
      screen.getByRole('heading', { level: 1, name: 'Authorize an agent' }),
    ).toBeInTheDocument();
    expect(screen.getByText(/^The credential is scoped/)).toBeInTheDocument();
    expect(screen.queryByRole('button')).not.toBeInTheDocument();
  });
});
