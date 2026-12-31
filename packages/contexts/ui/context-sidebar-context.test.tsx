import {
  ContextSidebarOutlet,
  ContextSidebarPanel,
  ContextSidebarProvider,
  useContextSidebar,
} from '@genfeedai/contexts/ui/context-sidebar-context';
import type { ContextSidebarSelection } from '@props/ui/context-sidebar.props';
import { fireEvent, render, screen } from '@testing-library/react';
import { createContext, type ReactNode, useContext, useState } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';

const PageContext = createContext<string | null>(null);

function PageValue() {
  return <p>{useContext(PageContext) ?? 'no page context'}</p>;
}

function ShellProbe() {
  const contextSidebar = useContextSidebar();

  return (
    <div>
      <p data-testid="probe">
        {JSON.stringify({
          isMobileOpen: contextSidebar?.isMobileOpen,
          isOpen: contextSidebar?.isOpen,
          selection: contextSidebar?.selection?.title ?? null,
        })}
      </p>
      <button type="button" onClick={contextSidebar?.close}>
        close
      </button>
      <button type="button" onClick={contextSidebar?.hide}>
        hide
      </button>
      <button type="button" onClick={contextSidebar?.collapse}>
        collapse
      </button>
      <button type="button" onClick={contextSidebar?.reveal}>
        reveal
      </button>
      <button
        type="button"
        onClick={() => contextSidebar?.setIsMobileOpen(true)}
      >
        open drawer
      </button>
      <button
        type="button"
        onClick={() => contextSidebar?.holdAutomaticSelections(true)}
      >
        hold automatic
      </button>
    </div>
  );
}

function Shell({ children }: { readonly children: ReactNode }) {
  return (
    <ContextSidebarProvider>
      <ShellProbe />
      <ContextSidebarOutlet testId="rail-outlet" />
      <ContextSidebarOutlet target="mobile" testId="drawer-outlet" />
      {children}
    </ContextSidebarProvider>
  );
}

function readProbe(): {
  readonly isMobileOpen: boolean;
  readonly isOpen: boolean;
  readonly selection: string | null;
} {
  return JSON.parse(screen.getByTestId('probe').textContent ?? '{}');
}

const ASSET: ContextSidebarSelection = {
  id: 'asset-1',
  kind: 'asset',
  origin: 'user',
  title: 'Launch still',
};

function stubCompactViewport(isCompact: boolean): void {
  vi.stubGlobal(
    'matchMedia',
    vi.fn((query: string) => ({
      addEventListener: vi.fn(),
      matches: isCompact,
      media: query,
      removeEventListener: vi.fn(),
    })),
  );
}

afterEach(() => {
  vi.unstubAllGlobals();
});

function PickingPage() {
  const [selection, setSelection] = useState<ContextSidebarSelection | null>(
    null,
  );

  return (
    <>
      <button
        type="button"
        onClick={() => setSelection({ ...ASSET, origin: 'automatic' })}
      >
        page picks
      </button>
      <button
        type="button"
        onClick={() => setSelection({ ...ASSET, origin: 'user' })}
      >
        person picks
      </button>
      <ContextSidebarPanel selection={selection}>
        <p>asset detail</p>
      </ContextSidebarPanel>
    </>
  );
}

function DeselectingPage() {
  const [selection, setSelection] = useState<ContextSidebarSelection | null>(
    ASSET,
  );

  return (
    <ContextSidebarPanel
      onClose={() => setSelection(null)}
      selection={selection}
    >
      <p>asset detail</p>
    </ContextSidebarPanel>
  );
}

function HidingPage({ isKept }: { readonly isKept: boolean }) {
  const [selection, setSelection] = useState<ContextSidebarSelection | null>(
    ASSET,
  );

  return (
    <ContextSidebarPanel
      onClose={() => setSelection(null)}
      onHide={isKept ? () => undefined : undefined}
      selection={selection}
    >
      <p>asset detail</p>
    </ContextSidebarPanel>
  );
}

function SelectedPage({
  selection,
}: {
  readonly selection: ContextSidebarSelection;
}) {
  return (
    <ContextSidebarPanel onClose={() => undefined} selection={selection}>
      <p>{selection.title}</p>
    </ContextSidebarPanel>
  );
}

function SwitchingPage() {
  const [selection, setSelection] = useState<ContextSidebarSelection>({
    ...ASSET,
    origin: 'automatic',
  });

  return (
    <>
      <button
        type="button"
        onClick={() =>
          setSelection({ ...ASSET, id: 'asset-2', origin: 'user' })
        }
      >
        tap asset
      </button>
      <ContextSidebarPanel selection={selection}>
        <p>{selection.id}</p>
      </ContextSidebarPanel>
    </>
  );
}

function TappedPage() {
  const [selection, setSelection] = useState<ContextSidebarSelection>({
    ...ASSET,
    origin: 'automatic',
  });

  return (
    <>
      <button
        type="button"
        onClick={() => setSelection({ ...ASSET, origin: 'user' })}
      >
        tap same asset
      </button>
      <ContextSidebarPanel selection={selection}>
        <p>{selection.origin}</p>
      </ContextSidebarPanel>
    </>
  );
}

describe('ContextSidebarPanel', () => {
  it('renders nothing without the shell provider', () => {
    render(
      <ContextSidebarPanel selection={ASSET}>
        <p>asset detail</p>
      </ContextSidebarPanel>,
    );

    expect(screen.queryByText('asset detail')).toBeNull();
  });

  it('portals the selection into the rail and keeps the page providers', () => {
    render(
      <Shell>
        <PageContext value="page-owned state">
          <ContextSidebarPanel selection={ASSET}>
            <PageValue />
          </ContextSidebarPanel>
        </PageContext>
      </Shell>,
    );

    expect(screen.getByTestId('rail-outlet')).toHaveTextContent(
      'page-owned state',
    );
    expect(readProbe()).toEqual({
      isMobileOpen: false,
      isOpen: true,
      selection: 'Launch still',
    });
  });

  it('hands close to the page and closes when the page deselects', () => {
    render(
      <Shell>
        <DeselectingPage />
      </Shell>,
    );
    fireEvent.click(screen.getByRole('button', { name: 'close' }));

    expect(screen.queryByText('asset detail')).toBeNull();
    expect(readProbe()).toEqual({
      isMobileOpen: false,
      isOpen: false,
      selection: null,
    });
  });

  it('keeps the selection of a page that hides, and deselects any other', () => {
    const kept = render(
      <Shell>
        <HidingPage isKept />
      </Shell>,
    );
    fireEvent.click(screen.getByRole('button', { name: 'hide' }));
    expect(readProbe()).toMatchObject({
      isOpen: false,
      selection: 'Launch still',
    });
    fireEvent.click(screen.getByRole('button', { name: 'reveal' }));
    expect(readProbe().isOpen).toBe(true);
    kept.unmount();

    render(
      <Shell>
        <HidingPage isKept={false} />
      </Shell>,
    );
    fireEvent.click(screen.getByRole('button', { name: 'hide' }));
    expect(readProbe()).toMatchObject({ isOpen: false, selection: null });
  });

  it("brings an asset back when another page's record goes, as open as the panel is", () => {
    const post: ContextSidebarSelection = {
      id: 'post-1',
      kind: 'post',
      origin: 'user',
      title: 'Launch post',
    };
    const tree = (page: ReactNode) => (
      <Shell>
        <ContextSidebarPanel selection={ASSET}>
          <p>asset detail</p>
        </ContextSidebarPanel>
        {page}
      </Shell>
    );
    const postPage = (
      <ContextSidebarPanel key="post" selection={post}>
        <p>post detail</p>
      </ContextSidebarPanel>
    );
    const { rerender } = render(tree(null));

    rerender(tree(postPage));
    expect(screen.getByText('post detail')).toBeVisible();
    expect(screen.queryByText('asset detail')).toBeNull();
    rerender(tree(null));
    expect(screen.getByText('asset detail')).toBeVisible();
    expect(readProbe()).toMatchObject({
      isOpen: true,
      selection: 'Launch still',
    });

    rerender(tree(postPage));
    fireEvent.click(screen.getByRole('button', { name: 'collapse' }));
    rerender(tree(null));
    expect(readProbe()).toMatchObject({
      isOpen: false,
      selection: 'Launch still',
    });
  });

  it('reopens for a new selection but never fights a collapse of the same one', () => {
    const { rerender } = render(
      <Shell>
        <SelectedPage selection={ASSET} />
      </Shell>,
    );
    fireEvent.click(screen.getByRole('button', { name: 'collapse' }));
    expect(readProbe().isOpen).toBe(false);

    // Same selection, refreshed title: stays collapsed.
    rerender(
      <Shell>
        <SelectedPage selection={{ ...ASSET, title: 'Launch still v2' }} />
      </Shell>,
    );
    expect(readProbe()).toMatchObject({
      isOpen: false,
      selection: 'Launch still v2',
    });

    rerender(
      <Shell>
        <SelectedPage
          selection={{ ...ASSET, id: 'asset-2', title: 'Second asset' }}
        />
      </Shell>,
    );
    expect(readProbe()).toMatchObject({
      isOpen: true,
      selection: 'Second asset',
    });
  });

  it('keeps a closed-by-default selection closed until revealed', () => {
    render(
      <Shell>
        <ContextSidebarPanel
          selection={{ ...ASSET, isOpenByDefault: false, kind: 'run' }}
        >
          <p>run detail</p>
        </ContextSidebarPanel>
      </Shell>,
    );

    expect(readProbe()).toMatchObject({ isOpen: false });
    fireEvent.click(screen.getByRole('button', { name: 'reveal' }));
    expect(readProbe()).toMatchObject({ isOpen: true });
  });

  it('opens the mobile drawer for a user tap, never for an automatic selection', () => {
    stubCompactViewport(true);
    render(
      <Shell>
        <SwitchingPage />
      </Shell>,
    );
    expect(readProbe().isMobileOpen).toBe(false);
    expect(screen.getByTestId('rail-outlet')).toHaveTextContent('asset-1');

    fireEvent.click(screen.getByRole('button', { name: 'tap asset' }));
    expect(readProbe().isMobileOpen).toBe(true);
    // An open drawer takes the panel from the (hidden) rail.
    expect(screen.getByTestId('drawer-outlet')).toHaveTextContent('asset-2');
    expect(screen.getByTestId('rail-outlet')).toBeEmptyDOMElement();
  });

  it('keeps the drawer closed on desktop widths', () => {
    stubCompactViewport(false);

    render(
      <Shell>
        <ContextSidebarPanel selection={{ ...ASSET, origin: 'user' }}>
          <p>asset detail</p>
        </ContextSidebarPanel>
      </Shell>,
    );

    expect(readProbe()).toMatchObject({ isMobileOpen: false, isOpen: true });
  });

  it('moves the panel into the drawer when the topbar opens it', () => {
    render(
      <Shell>
        <ContextSidebarPanel selection={ASSET}>
          <p>asset detail</p>
        </ContextSidebarPanel>
      </Shell>,
    );
    fireEvent.click(screen.getByRole('button', { name: 'open drawer' }));

    expect(screen.getByTestId('drawer-outlet')).toHaveTextContent(
      'asset detail',
    );
  });

  it('opens the drawer when the user taps the item the page picked automatically', () => {
    stubCompactViewport(true);
    render(
      <Shell>
        <TappedPage />
      </Shell>,
    );
    expect(readProbe().isMobileOpen).toBe(false);

    fireEvent.click(screen.getByRole('button', { name: 'tap same asset' }));

    expect(readProbe()).toMatchObject({ isMobileOpen: true, isOpen: true });
    expect(screen.getByTestId('drawer-outlet')).toHaveTextContent('user');
  });

  it('reveals a collapsed selection, and the drawer on compact widths', () => {
    stubCompactViewport(true);
    render(
      <Shell>
        <ContextSidebarPanel selection={{ ...ASSET, origin: 'automatic' }}>
          <p>asset detail</p>
        </ContextSidebarPanel>
      </Shell>,
    );
    fireEvent.click(screen.getByRole('button', { name: 'collapse' }));
    expect(readProbe()).toMatchObject({ isMobileOpen: false, isOpen: false });

    fireEvent.click(screen.getByRole('button', { name: 'reveal' }));

    expect(readProbe()).toMatchObject({ isMobileOpen: true, isOpen: true });
  });

  it('reveals nothing when nothing is selected', () => {
    render(<Shell>{null}</Shell>);

    fireEvent.click(screen.getByRole('button', { name: 'reveal' }));

    expect(readProbe()).toMatchObject({ isMobileOpen: false, isOpen: false });
  });

  it('keeps a held automatic selection closed, but opens one a person picks', () => {
    render(
      <Shell>
        <PickingPage />
      </Shell>,
    );
    fireEvent.click(screen.getByRole('button', { name: 'hold automatic' }));

    fireEvent.click(screen.getByRole('button', { name: 'page picks' }));
    expect(readProbe()).toMatchObject({
      isOpen: false,
      selection: 'Launch still',
    });

    fireEvent.click(screen.getByRole('button', { name: 'person picks' }));
    expect(readProbe()).toMatchObject({ isOpen: true });
  });
});
