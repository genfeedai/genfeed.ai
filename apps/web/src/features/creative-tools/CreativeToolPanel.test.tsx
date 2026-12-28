// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest';
import { render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

vi.mock('next-intl', async () => {
  const { translateFromCatalog } = await import('@app-tests/next-intl.stub');
  return { useTranslations: translateFromCatalog };
});
vi.mock('@app-i18n/AppPageIntlProvider', () => ({
  default: ({ children }: { children: React.ReactNode }) => children,
}));
vi.mock('next/dynamic', () => ({ default: () => () => null }));
vi.mock('@hooks/navigation/use-org-url', () => ({
  useOrgUrl: () => ({ activeHref: (path: string) => `/acme/moonrise${path}` }),
}));
vi.mock('./use-creative-tool-panel', () => ({
  useCreativeToolPanel: () => ({
    close: vi.fn(),
    open: vi.fn(),
    project: { projectId: 'p1', tool: 'clipper' },
  }),
}));
vi.mock('@/components/workspace-shell/WorkspaceContextSidebar', () => ({
  WorkspaceContextSidebarRail: () => null,
}));

import CreativeToolPanel from './CreativeToolPanel';

describe('CreativeToolPanel', () => {
  it('adds one toolbar and no close control: the side panel tab closes it', () => {
    render(<CreativeToolPanel />);

    expect(screen.queryByRole('button', { name: 'Close' })).toBeNull();
    expect(screen.getByTestId('creative-tool-panel-toolbar')).toContainElement(
      screen.getByRole('link', { name: 'Open Full Page' }),
    );
  });
});
