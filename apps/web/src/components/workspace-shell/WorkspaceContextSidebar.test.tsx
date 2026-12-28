import { readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import type { ContextSidebarContextValue } from '@genfeedai/props/ui/context-sidebar.props';
import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { WorkspaceContextSidebarRail } from './WorkspaceContextSidebar';

vi.mock('next-intl', async () => {
  const { translateFromCatalog } = await import(
    '../../../tests/next-intl.stub'
  );
  return { useTranslations: translateFromCatalog };
});

function buildContextSidebar(
  overrides: Partial<ContextSidebarContextValue> = {},
): ContextSidebarContextValue {
  return {
    close: vi.fn(),
    collapse: vi.fn(),
    holdAutomaticSelections: vi.fn(),
    isMobileOpen: true,
    isOpen: true,
    portalTarget: null,
    registerSelection: vi.fn(() => () => undefined),
    reveal: vi.fn(),
    selection: {
      id: 'asset-1',
      kind: 'asset',
      origin: 'user',
      title: 'Launch still',
    },
    headerTargets: { desktop: null, mobile: null },
    setDesktopTarget: vi.fn(),
    setHeaderTarget: vi.fn(),
    setIsMobileOpen: vi.fn(),
    setMobileTarget: vi.fn(),
    ...overrides,
  };
}

describe('WorkspaceContextSidebarRail', () => {
  it('renders its own topbar and close control when it is the only chrome', () => {
    const contextSidebar = buildContextSidebar();

    render(<WorkspaceContextSidebarRail contextSidebar={contextSidebar} />);

    fireEvent.click(screen.getByTestId('context-sidebar-close'));
    expect(contextSidebar.close).toHaveBeenCalledTimes(1);
    expect(screen.getByTestId('context-sidebar-title')).toHaveTextContent(
      'Launch still',
    );
  });
});

// The side panel is opened and closed from the top bar. What a page shows in it
// never brings its own collapse button or sidebar-toggle icon.
describe('side panel single toggle guard', () => {
  const repoRoot = path.resolve(__dirname, '../../../../..');
  const SIDEBAR_ICONS =
    /\b(PanelRightClose|PanelRightOpen|PanelLeftClose|PanelLeftOpen)\b/;
  const ALLOWED_SIDEBAR_ICON_FILES = new Set([
    'apps/web/src/components/workspace-shell/WorkspaceContextSidebar.tsx',
    // The phone drawer's close button; the top bar is behind the drawer.
    'apps/web/src/components/side-panel/SidePanelFrame.tsx',
    // The top bar's side panel toggle.
    'apps/web/src/components/side-panel/TopbarSidePanelToggle.tsx',
    // The top bar's menu toggle.
    'apps/web/src/components/shell/topbar-leading/SidebarToggleButton.tsx',
    'apps/web/src/components/prompt-bars/components/essentials/PromptBarEssentials.tsx',
  ]);

  function listSources(directory: string): string[] {
    return readdirSync(directory).flatMap((entry) => {
      if (entry === 'node_modules' || entry === '.next') {
        return [];
      }
      const fullPath = path.join(directory, entry);
      if (statSync(fullPath).isDirectory()) {
        return listSources(fullPath);
      }
      return /\.tsx$/.test(entry) && !/\.(test|spec)\.tsx$/.test(entry)
        ? [fullPath]
        : [];
    });
  }

  const sources = ['apps/web', 'packages/ui/src'].flatMap((root) =>
    listSources(path.join(repoRoot, root)),
  );

  it('keeps the context-sidebar close control in the rail header only', () => {
    const offenders = sources
      .filter((file) =>
        /\sdata-testid="context-sidebar-close"/.test(
          readFileSync(file, 'utf8'),
        ),
      )
      .map((file) => path.relative(repoRoot, file));

    expect(offenders).toEqual([
      'apps/web/src/components/workspace-shell/WorkspaceContextSidebar.tsx',
    ]);
  });

  it('keeps sidebar collapse icons out of detail panel content', () => {
    const offenders = sources
      .map((file) => path.relative(repoRoot, file))
      .filter(
        (file) =>
          !ALLOWED_SIDEBAR_ICON_FILES.has(file) &&
          SIDEBAR_ICONS.test(readFileSync(path.join(repoRoot, file), 'utf8')),
      );

    // Review's row actions open the sidebar from a list; they are triggers,
    // not a second close control inside it.
    expect(
      offenders.filter(
        (file) =>
          !file.endsWith('ReviewItemsTable.tsx') &&
          !file.endsWith('ReviewPostHoverPreview.tsx'),
      ),
    ).toEqual([]);
  });
});
