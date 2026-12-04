import { render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import AdminAccessState from '@/components/states/AdminAccessState';
import '@testing-library/jest-dom/vitest';

vi.mock('next-intl', async () => {
  const { translateFromCatalog } = await import('@app-tests/next-intl.stub');
  return { useTranslations: translateFromCatalog };
});

describe('AdminAccessState', () => {
  it('tells the admin their address is not on the allowlist and names it', () => {
    render(<AdminAccessState clientIp="198.51.100.9" />);

    expect(
      screen.getByText('Admin access is limited to allowed networks'),
    ).toBeVisible();
    expect(screen.getByText(/198\.51\.100\.9/)).toBeVisible();
  });

  it('still explains the refusal when the server saw no address', () => {
    render(<AdminAccessState clientIp="" />);

    expect(
      screen.getByText('Admin access is limited to allowed networks'),
    ).toBeVisible();
    expect(screen.getByText(/not on the admin allowlist/)).toBeVisible();
  });
});
