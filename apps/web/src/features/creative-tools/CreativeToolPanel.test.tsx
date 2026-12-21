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
  it('keeps only the tool title and Close in the top bar; the rest is in a toolbar', () => {
    render(<CreativeToolPanel />);

    const close = screen.getByRole('button', { name: 'Close' });
    const topBar = close.parentElement;
    const fullPage = screen.getByRole('link', { name: 'Open full page' });
    const toolbar = screen.getByTestId('creative-tool-panel-toolbar');

    expect(topBar?.querySelectorAll('button, a')).toHaveLength(1);
    expect(topBar).not.toContainElement(fullPage);
    expect(toolbar).toContainElement(fullPage);
    expect(topBar?.nextElementSibling).toBe(toolbar);
  });
});
