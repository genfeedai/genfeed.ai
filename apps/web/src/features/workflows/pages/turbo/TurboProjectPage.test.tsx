import '@testing-library/jest-dom/vitest';
import { render, screen } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import TurboProjectPage from './TurboProjectPage';

vi.mock('next-intl', async () => {
  const { translateFromCatalog } = await import('@app-tests/next-intl.stub');
  return { useLocale: () => 'en', useTranslations: translateFromCatalog };
});
vi.mock('@contexts/user/brand-context/brand-context', () => ({
  useBrand: () => ({ brandId: 'brand-1', credentials: [] }),
}));
vi.mock('@hooks/navigation/use-org-url', () => ({
  useOrgUrl: () => ({ href: (path: string) => `/acme/moonrise${path}` }),
}));
vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn() }),
}));
vi.mock('@/hooks/feature-flags/use-feature-flag', () => ({
  useFeatureFlag: () => true,
}));
vi.mock('@hooks/auth/use-authed-service/use-authed-service', () => ({
  useAuthedService: () => vi.fn(),
}));
vi.mock('./useTurboProject', () => ({
  useTurboProject: () => ({
    error: 'Could not load this project.',
    hasUnsavedChanges: false,
    isSaving: false,
    project: null,
    retrySave: vi.fn(),
    update: vi.fn(),
    write: vi.fn(),
  }),
}));

it('shows a project that cannot be loaded in the shared empty state', () => {
  render(<TurboProjectPage projectId="project-1" />);

  expect(screen.getByRole('alert')).toContainElement(
    screen.getByRole('heading', { name: 'Could not load this project.' }),
  );
});
