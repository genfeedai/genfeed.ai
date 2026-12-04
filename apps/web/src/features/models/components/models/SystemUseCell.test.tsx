import { render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import SystemUseCell from '@/features/models/components/models/SystemUseCell';

vi.mock('next-intl', async () => {
  const { translateFromCatalog } = await import(
    '../../../../../tests/next-intl.stub'
  );
  return { useTranslations: translateFromCatalog };
});

describe('SystemUseCell', () => {
  it('shows a dash for a model the system does not pin', () => {
    render(<SystemUseCell modelKey="not/pinned" />);

    expect(screen.getByText('-')).toBeInTheDocument();
  });

  it('names the operation when one operation pins the model', () => {
    render(<SystemUseCell modelKey="google/veo-3" />);

    expect(screen.getByText('Upgrade')).toBeInTheDocument();
    expect(screen.getByText('CLI defaults')).toBeInTheDocument();
  });

  it('counts the operations when several pin the model', () => {
    render(<SystemUseCell modelKey="google/imagen-4" />);

    expect(screen.getByText('Upgrade')).toBeInTheDocument();
    expect(screen.getByText(/\d+ operations/)).toBeInTheDocument();
  });
});
