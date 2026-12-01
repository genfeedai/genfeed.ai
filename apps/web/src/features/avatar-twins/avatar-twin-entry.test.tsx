import { render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import AvatarTwinEntry from './avatar-twin-entry';

const searchParams = vi.hoisted(() => ({ value: new URLSearchParams() }));

vi.mock('next/navigation', () => ({
  useSearchParams: () => searchParams.value,
}));

vi.mock('next-intl', () => ({
  useTranslations: () => (key: string) => key,
}));

vi.mock('@hooks/navigation/use-org-url', () => ({
  useOrgUrl: () => ({ href: (path: string) => `/acme/moonrise${path}` }),
}));

describe('AvatarTwinEntry', () => {
  it('offers the digital twin while the Library lists avatars', () => {
    searchParams.value = new URLSearchParams('type=avatar');

    render(<AvatarTwinEntry />);

    expect(screen.getByRole('link', { name: 'action' })).toHaveAttribute(
      'href',
      '/acme/moonrise/library/avatars/twin',
    );
  });

  it.each([[''], ['type=image']])('stays out of the way on ?%s', (query) => {
    searchParams.value = new URLSearchParams(query);

    render(<AvatarTwinEntry />);

    expect(screen.queryByRole('link')).not.toBeInTheDocument();
  });
});
