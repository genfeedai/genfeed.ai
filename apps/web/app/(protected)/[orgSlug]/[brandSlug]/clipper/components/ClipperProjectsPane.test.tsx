import '@testing-library/jest-dom/vitest';
import { render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import ClipperProjectsPane from './ClipperProjectsPane';

const mocks = vi.hoisted(() => ({
  pageTotals: { totalDocs: 1, totalPages: 1 },
}));

vi.mock('next-intl', async () => {
  const { translateFromCatalog } = await import('@app-tests/next-intl.stub');
  return { useLocale: () => 'en', useTranslations: translateFromCatalog };
});
vi.mock('next/navigation', () => ({
  usePathname: () => '/acme/brand/clipper',
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
  useSearchParams: () => new URLSearchParams(),
}));
vi.mock(
  '@/hooks/agent/use-creative-app-agent-context/use-creative-app-agent-context',
  () => ({ useCreativeAppAgentContext: vi.fn() }),
);
vi.mock('./ClipperProjectList', () => ({ default: () => null }));
vi.mock('../useStudioClipperProjects', () => ({
  useStudioClipperProjects: () => ({
    deleteProject: vi.fn(),
    error: null,
    isLoading: false,
    pageTotals: mocks.pageTotals,
    projects: [{ id: 'project-1', name: 'Podcast clips' }],
    renameProject: vi.fn(),
  }),
}));

describe('ClipperProjectsPane', () => {
  beforeEach(() => {
    mocks.pageTotals = { totalDocs: 1, totalPages: 1 };
  });

  it('counts a single project in the singular', () => {
    render(<ClipperProjectsPane />);

    expect(screen.getByText('1 project')).toBeVisible();
  });

  it('counts every project, not only the ones on this page', () => {
    mocks.pageTotals = { totalDocs: 61, totalPages: 5 };
    render(<ClipperProjectsPane />);

    expect(screen.getByText('61 projects')).toBeVisible();
  });
});
