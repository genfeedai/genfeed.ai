import { CommandPaletteProvider } from '@genfeedai/contexts/features/command-palette.provider';
import type { TopbarProps } from '@genfeedai/props/navigation/topbar.props';
import {
  fireEvent,
  render as renderWithoutPalette,
  screen,
  waitFor,
  within,
} from '@testing-library/react';
import Container from '@ui/layout/container/Container';
import type { ReactElement } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import AppLayout from '@/components/layouts/app/AppLayout';

const navigationState = vi.hoisted(() => ({
  pathname: '/acme/brand/workspace',
}));
const routerMock = vi.hoisted(() => ({ back: vi.fn(), forward: vi.fn() }));
vi.mock('next-intl', async () => {
  const { translateFromCatalog } = await import('@ui/tests/next-intl.stub');

  return { useTranslations: translateFromCatalog };
});

vi.mock('next/navigation', async (importOriginal) => ({
  ...(await importOriginal<typeof import('next/navigation')>()),
  usePathname: () => navigationState.pathname,
  useRouter: () => routerMock,
}));

// The top bar's Search opens the command palette.
function render(ui: ReactElement) {
  return renderWithoutPalette(ui, { wrapper: CommandPaletteProvider });
}

function MenuComponent(): ReactElement {
  return <div data-testid="menu-component">Menu</div>;
}

function RailComponent({
  onNavigate,
}: {
  onNavigate?: () => void;
}): ReactElement {
  return (
    <button type="button" data-testid="rail-component" onClick={onNavigate}>
      Studio
    </button>
  );
}

function ClosableMenu({
  onClose,
  onRender,
}: {
  onClose?: () => void;
  onRender: (onClose?: () => void) => void;
}): ReactElement {
  onRender(onClose);
  return <div data-testid="closable-menu">Menu</div>;
}

function DrawerClosingMenu({
  onCloseDrawer,
}: {
  onCloseDrawer?: () => void;
}): ReactElement | null {
  return onCloseDrawer ? (
    <button onClick={onCloseDrawer} type="button">
      Close the drawer
    </button>
  ) : null;
}

function MenuToggleTopbar({ onMenuToggle }: TopbarProps): ReactElement {
  return (
    <button type="button" onClick={onMenuToggle}>
      Open navigation
    </button>
  );
}

function SwitcherTopbar({ isBesideMenu }: TopbarProps): ReactElement {
  return <span>{isBesideMenu ? 'beside the menu' : 'alone'}</span>;
}

function TopbarMock() {
  return <div data-testid="topbar-mock" />;
}

describe('AppLayout', () => {
  const localStorageStore = new Map<string, string>();

  beforeEach(() => {
    if (!window.localStorage) {
      Object.defineProperty(window, 'localStorage', {
        configurable: true,
        value: {
          clear: () => localStorageStore.clear(),
          getItem: (key: string) => localStorageStore.get(key) ?? null,
          removeItem: (key: string) => localStorageStore.delete(key),
          setItem: (key: string, value: string) =>
            localStorageStore.set(key, value),
        },
      });
    }

    window.localStorage.clear();
  });

  it('renders layout shell', () => {
    render(
      <AppLayout>
        <div>Content</div>
      </AppLayout>,
    );

    const contentShell = screen.getByTestId('app-content-shell');
    const mainContent = screen.getByTestId('app-main-content');

    expect(contentShell).toBeInTheDocument();
    expect(mainContent).toBeInTheDocument();
    expect(contentShell).toHaveClass(
      'relative',
      'flex',
      'flex-col',
      'min-h-screen',
      'bg-background',
    );
    expect(contentShell).toHaveClass(
      'md:pl-[calc(var(--desktop-rail-width)+var(--desktop-sidebar-width))]',
    );
    expect(mainContent).toHaveClass('flex', 'flex-1', 'flex-col');
    expect(mainContent).not.toHaveClass('overflow-y-auto');
    expect(screen.getByText('Content')).toBeInTheDocument();
  });

  it('renders a shell banner before page content inside the main region', () => {
    render(
      <AppLayout bannerComponent={<div data-testid="shell-banner">Banner</div>}>
        <div data-testid="page-content">Content</div>
      </AppLayout>,
    );

    const mainContent = screen.getByTestId('app-main-content');
    const bannerShell = screen.getByTestId('app-banner-shell');
    const pageContent = screen.getByTestId('page-content');

    expect(bannerShell).toBeInTheDocument();
    expect(
      bannerShell.compareDocumentPosition(pageContent) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    expect(mainContent.firstElementChild).toBe(bannerShell);
  });

  it('shows only the first shell banner that has something to say', () => {
    render(
      <AppLayout
        bannerComponent={
          <>
            <div data-testid="quiet-banner" />
            <div data-testid="first-banner">Viewing as someone</div>
            <div data-testid="second-banner">Production data</div>
          </>
        }
      >
        <div>Content</div>
      </AppLayout>,
    );

    // jsdom has no Tailwind build: apply the shell's own variant as CSS.
    const bannerShell = screen.getByTestId('app-banner-shell');
    const variant = bannerShell.className.match(/\[(&[^\]]+)\]:hidden/)?.[1];
    const style = document.createElement('style');
    style.textContent = `${(variant ?? 'none').replace(
      '&',
      '[data-testid="app-banner-shell"]',
    )} { display: none; }`;
    document.head.append(style);

    expect(screen.getByTestId('first-banner')).toBeVisible();
    expect(screen.getByTestId('second-banner')).not.toBeVisible();
    style.remove();
  });

  it('uses document scrolling instead of trapping vertical overflow in the center shell', () => {
    render(
      <AppLayout>
        <div>Content</div>
      </AppLayout>,
    );

    const layoutRoot = screen.getByTestId('app-content-shell').parentElement;
    const contentShell = screen.getByTestId('app-content-shell');

    expect(layoutRoot).toHaveClass(
      'min-h-screen',
      'overflow-x-hidden',
      'bg-background',
    );
    expect(layoutRoot).not.toHaveClass('h-dvh', 'overflow-hidden');
    expect(contentShell).toHaveClass('flex', 'flex-col');
    expect(contentShell).not.toHaveClass('overflow-y-auto', 'min-h-0');
    expect(screen.getByTestId('app-main-content')).toHaveClass(
      'flex',
      'flex-1',
      'flex-col',
    );
    expect(screen.getByTestId('app-main-content')).not.toHaveClass(
      'min-h-0',
      'overflow-hidden',
    );
  });

  it('locks the conversation shell to the viewport so banners cannot double-scroll', () => {
    render(
      <AppLayout
        bannerComponent={<div data-testid="shell-banner">Banner</div>}
        lockViewportHeight
      >
        <div data-testid="page-content">Content</div>
      </AppLayout>,
    );

    const layoutRoot = screen.getByTestId('app-content-shell').parentElement;
    const contentShell = screen.getByTestId('app-content-shell');
    const mainContent = screen.getByTestId('app-main-content');

    expect(layoutRoot).toHaveClass('h-dvh', 'overflow-hidden');
    expect(contentShell).toHaveClass('h-dvh', 'overflow-hidden', 'flex');
    // Every box between the shell and the page may shrink at every width.
    // One that cannot pushes the prompt bar below the screen on phones.
    const contentPanel = screen.getByTestId('app-content-panel');
    expect(contentPanel).toHaveClass('min-h-0', 'flex-1');
    expect(contentPanel.parentElement).toHaveClass('min-h-0', 'flex-1');
    expect(mainContent).toHaveClass(
      'flex',
      'min-h-0',
      'flex-1',
      'overflow-hidden',
    );
    expect(screen.getByTestId('shell-banner')).toBeInTheDocument();
    expect(screen.getByTestId('page-content')).toBeInTheDocument();
  });

  it('renders a distinct left rail when a menu component is provided', () => {
    render(
      <AppLayout menuComponent={<MenuComponent />}>
        <div>Content</div>
      </AppLayout>,
    );

    const rail = screen.getByTestId('desktop-sidebar-rail');
    expect(rail).toBeInTheDocument();
    // The shell's one tinted band; the right edge is the page divider.
    expect(rail).toHaveClass('bg-menu', 'after:bg-border');
    expect(rail).toHaveClass('fixed', 'bottom-0');
    expect(rail).toHaveStyle({
      left: 'var(--desktop-rail-width, 0px)',
      top: 'var(--desktop-titlebar-height)',
    });
    expect(screen.getAllByTestId('menu-component')).toHaveLength(1);
    expect(screen.queryByTestId('desktop-app-rail')).not.toBeInTheDocument();
    expect(screen.getByTestId('app-content-shell').parentElement).toHaveStyle({
      '--desktop-rail-width': '0px',
    });
  });
  it('marks the shell chrome only when a rail is present, for the desktop title bar', () => {
    const { rerender } = render(
      <AppLayout>
        <div>Content</div>
      </AppLayout>,
    );
    const layoutRoot = screen.getByTestId('app-content-shell').parentElement;
    expect(layoutRoot).not.toHaveAttribute('data-shell-chrome');

    rerender(
      <AppLayout railComponent={<RailComponent />}>
        <div>Content</div>
      </AppLayout>,
    );
    expect(
      screen.getByTestId('app-content-shell').parentElement,
    ).toHaveAttribute('data-shell-chrome', 'true');
  });

  it('renders the app rail at the far left, under the top bar, with no logo or border', () => {
    render(
      <AppLayout
        menuComponent={<MenuComponent />}
        railComponent={<RailComponent />}
        topbarComponent={MenuToggleTopbar}
      >
        <div>Content</div>
      </AppLayout>,
    );

    const appRail = screen.getByTestId('desktop-app-rail');
    expect(appRail).toHaveClass(
      'fixed',
      'left-0',
      'w-[var(--desktop-rail-width)]',
    );
    // On the window's own background: the panel beside it has the only edge.
    expect(appRail).not.toHaveClass('border-r');
    expect(appRail).not.toHaveClass('bg-gray-100');
    expect(appRail).toHaveStyle({
      top: 'calc(var(--desktop-titlebar-height) + var(--shell-topbar-offset, 0px))',
    });
    expect(appRail.querySelector('img')).toBeNull();
    expect(appRail).toContainElement(
      screen.getAllByTestId('rail-component')[0],
    );
    // The menu toggle and Search open the top bar, outside the rail.
    const topbar = screen.getByTestId('app-topbar-shell');
    const collapse = screen.getByRole('button', { name: 'Collapse sidebar' });
    expect(topbar).toContainElement(collapse);
    expect(appRail).not.toContainElement(collapse);
    expect(
      within(topbar).getByRole('button', { name: 'Search' }),
    ).toBeInTheDocument();
    expect(screen.getByTestId('app-content-shell').parentElement).toHaveStyle({
      '--desktop-rail-width': '48px',
      '--shell-topbar-height': '48px',
    });
    expect(screen.getByTestId('app-content-panel')).not.toContainElement(
      topbar,
    );
  });
  it('runs the menu and the page to the window edges as full-height columns', () => {
    render(
      <AppLayout
        hasShellChrome
        menuComponent={<MenuComponent />}
        topbarComponent={MenuToggleTopbar}
      >
        <div>Content</div>
      </AppLayout>,
    );

    const panel = screen.getByTestId('app-content-panel');
    const mainContent = screen.getByTestId('app-main-content');
    const sidebar = screen.getByTestId('desktop-sidebar-rail');
    const topbar = screen.getByTestId('app-topbar-shell');

    expect(screen.getByTestId('app-content-shell')).toHaveClass(
      'md:pt-[var(--desktop-titlebar-height)]',
      'md:h-dvh',
      'md:overflow-hidden',
    );
    // No box around the app: no outline, no rounded corners, no gutter.
    for (const wrapper of [panel, panel.parentElement]) {
      expect(wrapper?.className).not.toMatch(
        /(?:^|\s)(?:md:)?(?:border|rounded|p[xrblt]?-)/,
      );
    }
    expect(panel).toContainElement(sidebar);
    expect(panel).toContainElement(mainContent);
    expect(sidebar).toHaveClass('relative', 'bg-menu');
    // The bar lies over the columns' header rows: it takes no height, draws no
    // line across them and lets clicks through between its controls.
    expect(topbar).toHaveClass(
      'md:absolute',
      'md:border-b-0',
      'md:bg-transparent',
      'md:pointer-events-none',
    );
    // The page keeps clear of its header row and of the open side panel.
    expect(mainContent).toHaveClass(
      'md:mt-[var(--shell-topbar-height)]',
      'md:mr-[var(--workspace-inspector-width,0px)]',
      'md:overflow-y-auto',
    );
    expect(mainContent.style.transition).toBe('');
    expect(mainContent).toHaveAttribute('data-scroll-container', 'shell');
  });

  it("puts the menu's header in the menu while it is open, and in the top bar once closed", () => {
    render(
      <AppLayout
        hasShellChrome
        menuComponent={<MenuComponent />}
        sidebarHeader={<div>Switchers</div>}
        topbarComponent={SwitcherTopbar}
      >
        <div>Content</div>
      </AppLayout>,
    );

    const sidebar = screen.getByTestId('desktop-sidebar-rail');
    const topbar = screen.getByTestId('app-topbar-shell');
    expect(within(sidebar).getByText('Switchers')).toBeInTheDocument();
    expect(within(topbar).getByText('beside the menu')).toBeInTheDocument();
    expect(screen.getByTestId('topbar-menu-header')).toHaveStyle({
      minWidth:
        'calc(var(--desktop-rail-width) + var(--desktop-sidebar-width))',
    });

    fireEvent.click(
      within(topbar).getByRole('button', { name: /collapse|hide|close/i }),
    );

    expect(screen.queryByText('Switchers')).not.toBeInTheDocument();
    expect(within(topbar).getByText('alone')).toBeInTheDocument();
  });

  it("renders a page's title and controls in the page header instead of the top bar", () => {
    render(
      <AppLayout railComponent={<RailComponent />} topbarComponent={TopbarMock}>
        <Container
          label="Inbox"
          right={<button type="button">Filters</button>}
          titleVisibility="sr-only"
        >
          <div>Rows</div>
        </Container>
      </AppLayout>,
    );

    const header = screen.getByTestId('page-header');
    expect(
      within(header).getByRole('heading', { level: 1, name: 'Inbox' }),
    ).not.toHaveClass('sr-only');
    expect(
      within(header).getByRole('button', { name: 'Filters' }),
    ).toBeInTheDocument();
    expect(screen.getByTestId('app-topbar-shell')).not.toContainElement(
      screen.getByRole('button', { name: 'Filters' }),
    );
  });

  it('fades the page under its header only where the page itself scrolls', () => {
    const { rerender } = render(
      <AppLayout railComponent={<RailComponent />} topbarComponent={TopbarMock}>
        <div>Rows</div>
      </AppLayout>,
    );
    expect(screen.getByTestId('app-main-content')).toContainElement(
      screen.getByTestId('scroll-fade-strip'),
    );

    rerender(
      <AppLayout
        lockViewportHeight
        railComponent={<RailComponent />}
        topbarComponent={TopbarMock}
      >
        <div>Rows</div>
      </AppLayout>,
    );
    expect(screen.queryByTestId('scroll-fade-strip')).toBeNull();
  });

  it('keeps the page header on phones, without pinning it', () => {
    const original = window.matchMedia;
    window.matchMedia = ((query: string) => ({
      addEventListener: () => undefined,
      matches: false,
      media: query,
      removeEventListener: () => undefined,
    })) as unknown as typeof window.matchMedia;
    try {
      render(
        <AppLayout
          railComponent={<RailComponent />}
          topbarComponent={TopbarMock}
        >
          <Container
            label="Inbox"
            right={<button type="button">Filters</button>}
            titleVisibility="sr-only"
          >
            <div>Rows</div>
          </Container>
        </AppLayout>,
      );

      const header = screen.getByTestId('page-header');
      expect(
        within(header).getByRole('heading', { level: 1, name: 'Inbox' }),
      ).not.toHaveClass('sr-only');
      expect(
        within(header).getByRole('button', { name: 'Filters' }),
      ).toBeInTheDocument();
      expect(header).not.toHaveClass('sticky');
    } finally {
      window.matchMedia = original;
    }
  });

  it("puts a page's controls on the title row when it has no search, and under it when it has one", () => {
    const { unmount } = render(
      <AppLayout railComponent={<RailComponent />} topbarComponent={TopbarMock}>
        <Container
          label="Inbox"
          right={<button type="button">Filters</button>}
          titleVisibility="sr-only"
        >
          <div>Rows</div>
        </Container>
      </AppLayout>,
    );

    let header = screen.getByTestId('page-header');
    expect(
      within(within(header).getByTestId('page-header-controls')).getByRole(
        'button',
        { name: 'Filters' },
      ),
    ).toBeInTheDocument();
    expect(
      within(header).getByTestId('page-header-tools'),
    ).toBeEmptyDOMElement();
    unmount();

    render(
      <AppLayout railComponent={<RailComponent />} topbarComponent={TopbarMock}>
        <Container
          label="Inbox"
          leading={<input aria-label="Search inbox" />}
          right={<button type="button">Filters</button>}
          titleVisibility="sr-only"
        >
          <div>Rows</div>
        </Container>
      </AppLayout>,
    );

    header = screen.getByTestId('page-header');
    expect(
      within(within(header).getByTestId('page-header-tools')).getByRole(
        'button',
        { name: 'Filters' },
      ),
    ).toBeInTheDocument();
    expect(
      within(header).getByTestId('page-header-controls'),
    ).toBeEmptyDOMElement();
  });

  it('starts every route at the top of the panel scroll', () => {
    const { rerender } = render(
      <AppLayout railComponent={<RailComponent />}>
        <div>Content</div>
      </AppLayout>,
    );
    const mainContent = screen.getByTestId('app-main-content');
    // jsdom has no layout, so give scrollTop real state to observe the reset.
    let scrollTop = 240;
    Object.defineProperty(mainContent, 'scrollTop', {
      configurable: true,
      get: () => scrollTop,
      set: (value: number) => {
        scrollTop = value;
      },
    });

    navigationState.pathname = '/acme/brand/library/assets';
    rerender(
      <AppLayout railComponent={<RailComponent />}>
        <div>Content</div>
      </AppLayout>,
    );

    expect(scrollTop).toBe(0);
  });

  it('keeps the app rail and the toggle in place when the sidebar collapses', async () => {
    window.localStorage.setItem('genfeed:sidebar:collapsed:auth', 'true');

    render(
      <AppLayout
        menuComponent={<MenuComponent />}
        railComponent={<RailComponent />}
        topbarComponent={MenuToggleTopbar}
      >
        <div>Content</div>
      </AppLayout>,
    );

    await waitFor(() => {
      expect(screen.getByTestId('desktop-sidebar-rail')).toHaveStyle({
        width: '0px',
      });
    });
    expect(screen.getByTestId('desktop-app-rail')).toBeInTheDocument();
    const expand = screen.getByRole('button', { name: 'Expand sidebar' });
    expect(screen.getByTestId('topbar-leading-controls')).toContainElement(
      expand,
    );

    // The collapsed state persists in storage; leave it as found.
    fireEvent.click(expand);
    expect(
      screen.getByRole('button', { name: 'Collapse sidebar' }),
    ).toBeInTheDocument();
  });
  it('keeps the app rail on routes without a module sidebar', () => {
    render(
      <AppLayout railComponent={<RailComponent />}>
        <div>Content</div>
      </AppLayout>,
    );

    expect(screen.getByTestId('desktop-app-rail')).toBeInTheDocument();
    expect(
      screen.queryByTestId('desktop-sidebar-rail'),
    ).not.toBeInTheDocument();
    expect(screen.queryByTestId('mobile-app-rail')).not.toBeInTheDocument();
  });

  it('puts the app rail in the mobile drawer and closes the drawer on navigation', () => {
    render(
      <AppLayout
        menuComponent={<MenuComponent />}
        railComponent={<RailComponent />}
        topbarComponent={MenuToggleTopbar}
      >
        <div>Content</div>
      </AppLayout>,
    );

    expect(screen.queryByTestId('mobile-app-rail')).not.toBeInTheDocument();
    expect(screen.getAllByTestId('menu-component')).toHaveLength(1);

    fireEvent.click(screen.getByRole('button', { name: 'Open navigation' }));

    const mobileRail = screen.getByTestId('mobile-app-rail');
    const drawer = screen.getByRole('dialog', { name: 'Navigation' });

    // Clears the 48px fixed topbar band at the top of the drawer.
    expect(mobileRail).toHaveClass('pt-[var(--shell-topbar-height)]');
    expect(drawer).toContainElement(mobileRail);
    // The drawer renders before the desktop rounded block, so the mobile menu
    // is the first menu-component, next to the rail.
    expect(
      mobileRail.nextElementSibling?.querySelector(
        '[data-testid="menu-component"]',
      ),
    ).not.toBeNull();

    const mobileRailItem = mobileRail.querySelector(
      '[data-testid="rail-component"]',
    );
    expect(mobileRailItem).not.toBeNull();
    fireEvent.click(mobileRailItem as Element);

    expect(drawer).not.toBeInTheDocument();
    expect(screen.queryByTestId('mobile-app-rail')).not.toBeInTheDocument();
    expect(screen.getAllByTestId('menu-component')).toHaveLength(1);

    fireEvent.click(screen.getByRole('button', { name: 'Open navigation' }));
    expect(screen.getByTestId('mobile-app-rail')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    expect(screen.queryByTestId('mobile-app-rail')).not.toBeInTheDocument();
    expect(screen.getAllByTestId('menu-component')).toHaveLength(1);
  });

  it('gives the phone menu the same close handler on every render', () => {
    const closeHandlers: unknown[] = [];
    const renderLayout = (content: string) => (
      <AppLayout
        menuComponent={
          <ClosableMenu onRender={(onClose) => closeHandlers.push(onClose)} />
        }
        topbarComponent={MenuToggleTopbar}
      >
        <div>{content}</div>
      </AppLayout>
    );
    const { rerender } = render(renderLayout('First'));
    fireEvent.click(screen.getByRole('button', { name: 'Open navigation' }));
    rerender(renderLayout('Second'));

    // The desktop menu gets no handler; the open drawer's is always the same.
    const phoneHandlers = closeHandlers.filter(Boolean);
    expect(phoneHandlers.length).toBeGreaterThan(1);
    expect(new Set(phoneHandlers).size).toBe(1);
  });

  it('lets the menu outside the drawer close it', () => {
    render(
      <AppLayout
        menuComponent={<DrawerClosingMenu />}
        topbarComponent={MenuToggleTopbar}
      >
        <div>Content</div>
      </AppLayout>,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Open navigation' }));
    const drawer = screen.getByRole('dialog', { name: 'Navigation' });

    // Only the menu outside the drawer is given it.
    fireEvent.click(screen.getByText('Close the drawer'));

    expect(drawer).not.toBeInTheDocument();
  });

  it('lets the mobile menu shrink to the drawer instead of its longest line', () => {
    render(
      <AppLayout
        menuComponent={<MenuComponent />}
        topbarComponent={MenuToggleTopbar}
      >
        <div>Content</div>
      </AppLayout>,
    );

    fireEvent.click(screen.getByRole('button', { name: 'Open navigation' }));

    // Every flex item between the drawer and the menu needs min-w-0: one
    // without it takes the width of its longest unwrapped line.
    const drawer = screen.getByRole('dialog', { name: 'Navigation' });
    const menu = drawer.querySelector('[data-testid="menu-component"]');
    const menuColumn = menu?.parentElement;
    expect(menuColumn).toHaveClass('min-w-0');
    expect(menuColumn?.parentElement).toHaveClass('min-w-0');
    expect(menuColumn?.parentElement?.parentElement).toBe(drawer);
  });

  it('sizes the mobile drawer from variables set on the drawer itself', () => {
    render(
      <AppLayout
        menuComponent={<MenuComponent />}
        topbarComponent={MenuToggleTopbar}
      >
        <div>Content</div>
      </AppLayout>,
    );

    fireEvent.click(screen.getByRole('button', { name: 'Open navigation' }));

    // The drawer is portalled out of the layout root, so it inherits nothing.
    const drawer = screen.getByRole('dialog', { name: 'Navigation' });
    expect(drawer.style.getPropertyValue('--shell-topbar-height')).toBe('48px');
    expect(drawer.style.getPropertyValue('--desktop-rail-width')).toBe('0px');
  });

  it('closes the mobile drawer on Escape', () => {
    render(
      <AppLayout
        menuComponent={<MenuComponent />}
        railComponent={<RailComponent />}
        topbarComponent={MenuToggleTopbar}
      >
        <div>Content</div>
      </AppLayout>,
    );

    fireEvent.click(screen.getByRole('button', { name: 'Open navigation' }));
    fireEvent.keyDown(screen.getByRole('dialog', { name: 'Navigation' }), {
      key: 'Escape',
    });

    expect(
      screen.queryByRole('dialog', { name: 'Navigation' }),
    ).not.toBeInTheDocument();
  });

  it('returns focus to the navigation toggle when the mobile drawer closes', async () => {
    render(
      <AppLayout
        menuComponent={<MenuComponent />}
        railComponent={<RailComponent />}
        topbarComponent={MenuToggleTopbar}
      >
        <div>Content</div>
      </AppLayout>,
    );

    const toggle = screen.getByRole('button', { name: 'Open navigation' });
    toggle.focus();
    fireEvent.click(toggle);
    fireEvent.keyDown(screen.getByRole('dialog', { name: 'Navigation' }), {
      key: 'Escape',
    });

    await waitFor(() => expect(toggle).toHaveFocus());
  });

  it('marks the workspace shell root without renaming the nav column', () => {
    render(
      <AppLayout isWorkspaceShell menuComponent={<MenuComponent />}>
        <div>Content</div>
      </AppLayout>,
    );

    // The column is the active module's, not the conversation's.
    expect(screen.getByLabelText('Navigation')).toBeInTheDocument();
    expect(
      screen.getByTestId('app-content-shell').parentElement,
    ).toHaveAttribute('data-workspace-shell', 'true');
  });

  it('keeps one floating sidebar toggle when a shell without a rail or top bar collapses', async () => {
    window.localStorage.setItem('genfeed:sidebar:collapsed:auth', 'true');

    render(
      <AppLayout menuComponent={<MenuComponent />}>
        <div>Content</div>
      </AppLayout>,
    );

    await waitFor(() => {
      expect(screen.getByTestId('desktop-sidebar-rail')).toHaveStyle({
        minWidth: '0px',
        width: '0px',
      });
    });

    const rail = screen.getByTestId('desktop-sidebar-rail');
    const content = screen.getByTestId('desktop-sidebar-content');
    expect(rail.style.transition).toBe('');
    expect(content.style.transition).toBe('');
    expect(content).toHaveAttribute('inert');
    expect(content).toHaveStyle({ opacity: '0' });

    const expandToggles = screen.getAllByRole('button', {
      name: 'Expand sidebar',
    });
    expect(expandToggles).toHaveLength(1);
    expect(expandToggles[0].parentElement).toHaveStyle({
      left: 'calc(var(--desktop-rail-width, 0px) + 0.75rem)',
    });
    expect(expandToggles[0].querySelector('img')).toBeNull();

    fireEvent.click(expandToggles[0]);

    expect(rail.style.transition).toBe('');
    expect(content.style.transition).toBe('');
    expect(content).not.toHaveAttribute('inert');
    expect(content).toHaveStyle({ opacity: '1' });
    expect(rail).toHaveStyle({
      minWidth: 'var(--desktop-sidebar-width)',
      width: 'var(--desktop-sidebar-width)',
    });
    expect(
      screen.queryByRole('button', { name: 'Expand sidebar' }),
    ).not.toBeInTheDocument();
  });
  it('restores a persisted expanded sidebar width on first paint', async () => {
    window.localStorage.setItem('genfeed:sidebar:width', '340');

    render(
      <AppLayout menuComponent={<MenuComponent />}>
        <div>Content</div>
      </AppLayout>,
    );

    await waitFor(() => {
      expect(screen.getByTestId('app-content-shell').parentElement).toHaveStyle(
        {
          '--desktop-sidebar-width': '340px',
        },
      );
    });

    const resizeHandle = screen.getByRole('separator', {
      name: 'Resize navigation sidebar',
    });
    expect(resizeHandle).toHaveAttribute('aria-valuenow', '340');
    expect(resizeHandle).toHaveAttribute('aria-valuemin', '220');
    expect(resizeHandle).toHaveAttribute('aria-valuemax', '420');
  });

  it('resizes the sidebar with keyboard arrows and clamps at Home/End', async () => {
    window.localStorage.setItem('genfeed:sidebar:width', '280');

    render(
      <AppLayout menuComponent={<MenuComponent />}>
        <div>Content</div>
      </AppLayout>,
    );

    const resizeHandle = await screen.findByRole('separator', {
      name: 'Resize navigation sidebar',
    });

    fireEvent.keyDown(resizeHandle, { key: 'ArrowRight' });
    await waitFor(() => {
      expect(resizeHandle).toHaveAttribute('aria-valuenow', '296');
    });

    fireEvent.keyDown(resizeHandle, { key: 'ArrowLeft', shiftKey: true });
    await waitFor(() => {
      expect(resizeHandle).toHaveAttribute('aria-valuenow', '264');
    });

    fireEvent.keyDown(resizeHandle, { key: 'Home' });
    await waitFor(() => {
      expect(resizeHandle).toHaveAttribute('aria-valuenow', '220');
    });

    fireEvent.keyDown(resizeHandle, { key: 'End' });
    await waitFor(() => {
      expect(resizeHandle).toHaveAttribute('aria-valuenow', '420');
    });
  });

  it('updates the CSS var while dragging the resize handle', async () => {
    window.localStorage.setItem('genfeed:sidebar:width', '280');
    // jsdom lacks PointerEvent capture; drag path still attaches window listeners.
    HTMLElement.prototype.setPointerCapture = vi.fn();
    HTMLElement.prototype.releasePointerCapture = vi.fn();

    render(
      <AppLayout menuComponent={<MenuComponent />}>
        <div>Content</div>
      </AppLayout>,
    );

    const resizeHandle = await screen.findByRole('separator', {
      name: 'Resize navigation sidebar',
    });
    const layoutRoot = screen.getByTestId('app-content-shell').parentElement;

    fireEvent.pointerDown(resizeHandle, {
      clientX: 280,
      pointerId: 1,
    });
    fireEvent(
      window,
      new PointerEvent('pointermove', { clientX: 320, bubbles: true }),
    );

    await waitFor(() => {
      expect(layoutRoot).toHaveStyle({
        '--desktop-sidebar-width': '320px',
      });
    });

    fireEvent(window, new PointerEvent('pointerup', { bubbles: true }));

    await waitFor(() => {
      expect(resizeHandle).toHaveAttribute('aria-valuenow', '320');
    });
  });

  it('keeps default topbar chrome styling', () => {
    render(
      <AppLayout topbarComponent={TopbarMock}>
        <div>Content</div>
      </AppLayout>,
    );

    expect(screen.getByTestId('app-topbar-shell')).toHaveClass(
      'bg-background',
      'border-b',
      'border-border',
    );
  });

  it('gives the permanent topbar sole ownership of visible page identity', () => {
    render(
      <AppLayout topbarComponent={TopbarMock}>
        <Container label="API Keys">
          <div>Page controls</div>
        </Container>
      </AppLayout>,
    );

    expect(
      screen.getByRole('heading', { level: 1, name: 'API Keys' }),
    ).toHaveClass('sr-only');
    expect(screen.getByText('Page controls')).toBeInTheDocument();
  });
});

describe('AppLayout top bar leading controls', () => {
  type DesktopGlobal = typeof globalThis & {
    __GENFEED_RUNTIME_CONFIG__?: { clientSurface?: 'desktop' | 'web' };
  };
  const desktopGlobal = globalThis as DesktopGlobal;

  function renderChromeShell() {
    return render(
      <AppLayout
        menuComponent={<MenuComponent />}
        railComponent={<RailComponent />}
        topbarComponent={MenuToggleTopbar}
      >
        <div>Content</div>
      </AppLayout>,
    );
  }

  afterEach(() => {
    delete desktopGlobal.__GENFEED_RUNTIME_CONFIG__;
    vi.unstubAllGlobals();
  });

  it('starts the browser top bar with the menu toggle and Search, and no New Task', () => {
    renderChromeShell();

    const leading = screen.getByTestId('topbar-leading-controls');
    const collapse = within(leading).getByRole('button', {
      name: 'Collapse sidebar',
    });
    const search = within(leading).getByRole('button', { name: 'Search' });
    expect(
      collapse.compareDocumentPosition(search) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    expect(
      screen.queryByRole('button', { name: 'Back' }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: /new task/i }),
    ).not.toBeInTheDocument();
    expect(leading).toHaveStyle({
      paddingLeft: 'max(0.5rem, var(--desktop-traffic-lights-inset))',
    });
  });

  it('puts back and forward after the toggle in the macOS app, past the traffic lights', () => {
    desktopGlobal.__GENFEED_RUNTIME_CONFIG__ = { clientSurface: 'desktop' };
    vi.stubGlobal('navigator', {
      platform: 'MacIntel',
      userAgentData: { platform: 'macOS' },
    });

    renderChromeShell();

    const layoutRoot = screen.getByTestId('app-content-shell').parentElement;
    expect(layoutRoot).toHaveAttribute('data-desktop-titlebar', 'topbar');
    expect(layoutRoot).toHaveStyle({
      '--desktop-titlebar-height': '0px',
      '--desktop-traffic-lights-inset': '76px',
    });

    const leading = screen.getByTestId('topbar-leading-controls');
    const buttons = within(leading).getAllByRole('button');
    expect(buttons).toHaveLength(4);
    expect(buttons[0]).toHaveAccessibleName('Collapse sidebar');
    expect(buttons[1]).toHaveAccessibleName('Back');
    expect(buttons[2]).toHaveAccessibleName('Forward');
    expect(buttons[3]).toHaveAccessibleName('Search');

    fireEvent.click(screen.getByRole('button', { name: 'Back' }));
    fireEvent.click(screen.getByRole('button', { name: 'Forward' }));
    expect(routerMock.back).toHaveBeenCalledTimes(1);
    expect(routerMock.forward).toHaveBeenCalledTimes(1);
  });

  it('keeps back and forward without a traffic-lights inset on a native window frame', () => {
    desktopGlobal.__GENFEED_RUNTIME_CONFIG__ = { clientSurface: 'desktop' };
    vi.stubGlobal('navigator', {
      platform: 'Win32',
      userAgentData: { platform: 'Windows' },
    });

    renderChromeShell();

    const layoutRoot = screen.getByTestId('app-content-shell').parentElement;
    expect(layoutRoot).not.toHaveAttribute('data-desktop-titlebar');
    expect(layoutRoot).toHaveStyle({
      '--desktop-titlebar-height': '0px',
      '--desktop-traffic-lights-inset': '0px',
    });
    expect(
      within(screen.getByTestId('topbar-leading-controls')).getByRole(
        'button',
        { name: 'Back' },
      ),
    ).toBeInTheDocument();
  });
});
