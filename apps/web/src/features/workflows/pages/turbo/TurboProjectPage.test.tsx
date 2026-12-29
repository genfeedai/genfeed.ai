import '@testing-library/jest-dom/vitest';
import {
  TurboProjectKind,
  TurboProjectStatus,
  TurboProjectStep,
} from '@genfeedai/contracts';
import type { ITurboProject } from '@genfeedai/contracts/interfaces';
import { render, screen } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';
import TurboProjectPage from './TurboProjectPage';

const state = vi.hoisted(() => ({
  genfeedBalance: 1000,
  project: null as ITurboProject | null,
}));

vi.mock('@/hooks/data/billing/use-topbar-balances/use-topbar-balances', () => ({
  useTopbarBalances: () => state,
}));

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
  usePathname: () => '/',
  useSearchParams: () => new URLSearchParams(),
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
    error: state.project ? null : 'Could not load this project.',
    hasUnsavedChanges: false,
    isSaving: false,
    project: state.project,
    retrySave: vi.fn(),
    update: vi.fn(),
    write: vi.fn(),
  }),
}));

const line = {
  attempt: 1,
  billingMode: 'platform' as const,
  credits: 15,
  format: 'image' as const,
  model: 'google/nano-banana-2',
};

const quoted: ITurboProject = {
  brandId: 'brand-1',
  id: 'project-1',
  itemCounts: {} as ITurboProject['itemCounts'],
  items: [],
  kind: TurboProjectKind.IDEAS,
  name: 'Launch week',
  quote: {
    createdAt: '2026-12-20T00:00:00.000Z',
    expiresAt: '2099-01-01T00:00:00.000Z',
    id: 'quote-1',
    items: [
      { ...line, itemId: 'item-1', key: 'line-1' },
      { ...line, itemId: 'item-2', key: 'line-2' },
    ],
    revision: 1,
    total: 30,
  },
  revision: 1,
  settings: { ideas: { count: 2, formats: ['image'] } },
  status: TurboProjectStatus.REVIEWING,
  step: TurboProjectStep.REVIEW,
};

beforeEach(() => {
  state.genfeedBalance = 1000;
  state.project = null;
});

it('quotes a batch without credits or a model name', () => {
  state.project = quoted;
  const { container } = render(<TurboProjectPage projectId="project-1" />);

  expect(
    screen.getByText('2 items. Only usable output is charged.'),
  ).toBeInTheDocument();
  expect(container.textContent).not.toMatch(/credits|nano-banana|usage/i);
});

it('leaves the way back to the shell breadcrumb', () => {
  state.project = quoted;
  render(<TurboProjectPage projectId="project-1" />);

  expect(
    screen.queryByRole('link', { name: 'All projects' }),
  ).not.toBeInTheDocument();
});

it('warns on a batch that takes a large share of what is left', () => {
  state.genfeedBalance = 60;
  state.project = quoted;
  render(<TurboProjectPage projectId="project-1" />);

  expect(
    screen.getByText('Uses about 50% of your remaining usage'),
  ).toBeInTheDocument();
});

it('shows a project that cannot be loaded in the shared empty state', () => {
  render(<TurboProjectPage projectId="project-1" />);

  expect(screen.getByRole('alert')).toContainElement(
    screen.getByRole('heading', { name: 'Could not load this project.' }),
  );
});
