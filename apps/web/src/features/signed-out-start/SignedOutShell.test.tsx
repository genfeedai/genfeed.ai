import '@testing-library/jest-dom/vitest';
import { queryClientWrapper } from '@app-tests/query-client.harness';
import { readSignedOutMessage } from '@genfeedai/agent/stores/signed-out-message.store';
import { WORKFLOW_CATALOG_DATA } from '@genfeedai/contracts/constants/workflow-catalog.generated';
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { TooltipProvider } from '@ui/primitives/tooltip';
import { use } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useConsentSlotStore } from '@/components/consent/consent-slot.store';
import { pickCatalogTechniques } from '@/features/agents/start-screen/pick-techniques.util';
import { DESKTOP_DOWNLOAD_URL } from '@/lib/navigation/desktop-links';
import SignedOutShell from './SignedOutShell';
import SignedOutThread from './SignedOutThread';

vi.mock('next-intl', async () => {
  const { translateFromCatalog } = await import('@app-tests/next-intl.stub');
  return { useTranslations: translateFromCatalog };
});

const navigationMock = vi.hoisted(() => ({
  pathname: '/login/start',
  router: {
    back: vi.fn(),
    forward: vi.fn(),
    prefetch: vi.fn(),
    push: vi.fn(),
    replace: vi.fn(),
  },
}));

vi.mock('next/navigation', async (importOriginal) => ({
  ...(await importOriginal<typeof import('next/navigation')>()),
  useParams: () => ({}),
  usePathname: () => navigationMock.pathname,
  useRouter: () => navigationMock.router,
  useSearchParams: () => new URLSearchParams(),
}));

const desktopClientMock = vi.hoisted(() => ({ current: false }));

vi.mock('@genfeedai/config/deployment', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@genfeedai/config/deployment')>()),
  isDesktopClient: () => desktopClientMock.current,
}));

/** Every place that asked who is signed in, and whether it was told "nobody". */
const identityReads = vi.hoisted(() => ({ inSignedOutScope: [] as boolean[] }));

vi.mock('@genfeedai/auth-client', async (importOriginal) => {
  const actual =
    await importOriginal<typeof import('@genfeedai/auth-client')>();
  return {
    ...actual,
    useBetterAuthIdentity: () => {
      identityReads.inSignedOutScope.push(use(actual.SignedOutScopeContext));
      return actual.useBetterAuthIdentity();
    },
  };
});

const TECHNIQUES = pickCatalogTechniques(WORKFLOW_CATALOG_DATA);

/** jsdom has no `matchMedia`: `isWide` picks the desktop or the phone layout. */
function renderStart({ isWide = true } = {}) {
  vi.stubGlobal('matchMedia', () =>
    Object.assign(new EventTarget(), { matches: isWide }),
  );
  return render(
    <TooltipProvider>
      <SignedOutShell>
        <SignedOutThread techniques={TECHNIQUES} />
      </SignedOutShell>
    </TooltipProvider>,
    { wrapper: queryClientWrapper() },
  );
}

/** The editor, once it has taken the place of the field shown before it. */
const getComposer = () =>
  waitFor(() => {
    const composer = screen.getByRole('textbox', {
      name: 'Conversation prompt',
    });
    expect(composer).toHaveAttribute('contenteditable', 'true');
    return composer;
  });
const getSidebar = () => within(screen.getByTestId('app-sidebar'));
const getTopbar = () =>
  within(screen.getByTestId('app-protected-topbar-trailing'));
const getStartScreen = () => within(screen.getByTestId('agent-start-screen'));

async function type(text: string) {
  await userEvent.type(await getComposer(), text);
}

const send = (text: string) => type(`${text}{Enter}`);

/** Where the last button or link took the visitor. */
function getOpenedHref(): string {
  expect(navigationMock.router.push).toHaveBeenCalledTimes(1);
  return navigationMock.router.push.mock.calls[0][0];
}

function openAccountMenu() {
  fireEvent.pointerDown(
    screen.getByRole('button', { name: 'Account, Open account menu' }),
  );
  return within(screen.getByRole('menu'));
}

describe('SignedOutShell', () => {
  const fetchSpy = vi.fn();

  beforeEach(() => {
    localStorage.clear();
    desktopClientMock.current = false;
    navigationMock.pathname = '/login/start';
    navigationMock.router.push.mockReset();
    fetchSpy.mockReset();
    vi.stubGlobal('fetch', fetchSpy);
    // jsdom has no layout, so it does not implement scrolling.
    Element.prototype.scrollIntoView = vi.fn();
    Document.prototype.elementFromPoint = () => null;
    Range.prototype.getClientRects = () =>
      document.createElement('div').getClientRects();
    Range.prototype.getBoundingClientRect = () => new DOMRect();
  });

  afterEach(() => {
    // Nothing on this page may ask the API for anything.
    expect(fetchSpy).not.toHaveBeenCalled();
    // Outside the scope this read subscribes to the session and requests it.
    expect(identityReads.inSignedOutScope.length).toBeGreaterThan(0);
    expect(identityReads.inSignedOutScope).not.toContain(false);
    identityReads.inSignedOutScope.length = 0;
    vi.unstubAllGlobals();
  });

  it('shows the example cards and techniques of the new-thread screen', async () => {
    renderStart();
    await getComposer();

    expect(
      screen.getByRole('heading', {
        level: 1,
        name: 'What do you want to make?',
      }),
    ).toBeVisible();
    expect(
      screen.getByRole('navigation', { name: 'Breadcrumb' }),
    ).toHaveTextContent('Agent/New Conversation');
    expect(
      getSidebar().getByRole('link', { name: 'New thread' }),
    ).toHaveAttribute('aria-current', 'page');
    const startHere = within(
      getStartScreen().getByRole('region', { name: 'Start here' }),
    );
    expect(startHere.getAllByRole('button')).toHaveLength(6);
    expect(
      within(
        getStartScreen().getByRole('region', { name: 'Techniques' }),
      ).getAllByRole('button'),
    ).toHaveLength(8);
  });

  it('sends a picked card and answers with sign-in', async () => {
    renderStart();
    const card = getStartScreen().getAllByRole('button')[0];
    await userEvent.click(card);

    const kept = readSignedOutMessage();
    expect(kept).toBeTruthy();
    expect(screen.queryByTestId('agent-start-screen')).toBeNull();
    expect(screen.getByRole('status')).toHaveTextContent(
      "you're not signed in and have no credits",
    );
    const href = screen
      .getByRole('link', { name: 'Sign in and buy credits' })
      .getAttribute('href');
    expect(decodeURIComponent(href ?? '')).toContain('/agent/new?kept=');
  });

  it('shows a sent message, keeps it and leaves the words out of every link', async () => {
    renderStart();
    await send('Make a secret reel');

    const message = await screen.findByText('Make a secret reel');
    expect(message.closest('.ph-no-capture.ph-mask')).not.toBeNull();
    expect(readSignedOutMessage()).toBe('Make a secret reel');
    expect(await getComposer()).toHaveTextContent('');

    const links = [
      screen.getByRole('link', { name: 'Sign in and buy credits' }),
      getTopbar().getByRole('link', { name: 'Sign in' }),
      getTopbar().getByRole('link', { name: 'Create account' }),
    ];
    for (const link of links) {
      const href = link.getAttribute('href');
      expect(decodeURIComponent(href ?? '')).toContain('/agent/new?kept=');
      expect(href).not.toContain('secret');
    }
  });

  it('keeps every message that was sent, also after a new thread', async () => {
    renderStart();
    await send('Make a reel');
    await send('Make it short');
    expect(readSignedOutMessage()).toBe('Make a reel\n\nMake it short');

    fireEvent.click(getSidebar().getByRole('link', { name: 'New thread' }));
    expect(screen.queryByText('Make a reel')).toBeNull();
    expect(screen.getByTestId('agent-start-screen')).toBeVisible();

    await send('And a cover');
    expect(readSignedOutMessage()).toBe(
      'Make a reel\n\nMake it short\n\nAnd a cover',
    );
  });

  it('does not send blank text', async () => {
    renderStart();
    await send('   ');

    expect(readSignedOutMessage()).toBeNull();
    expect(screen.getByTestId('agent-start-screen')).toBeVisible();
  });

  it('hides what is typed from session recordings', async () => {
    renderStart();

    expect(
      (await getComposer()).closest('.ph-no-capture.ph-mask'),
    ).not.toBeNull();
  });

  it.each([
    ['Search', () => screen.getByRole('button', { name: 'Search' })],
    ['Settings', () => screen.getByRole('button', { name: 'Settings' })],
    ['Quick create', () => screen.getByRole('link', { name: 'Quick create' })],
    ['Sign in', () => getTopbar().getByRole('link', { name: 'Sign in' })],
  ])('%s leads to sign-in and keeps an unsent draft', async (_name, find) => {
    renderStart();
    await type('Half a thought');
    await userEvent.click(find());

    await waitFor(() =>
      expect(navigationMock.router.push).toHaveBeenCalledOnce(),
    );
    const href = getOpenedHref();
    expect(href).toMatch(/^\/login\?/);
    expect(decodeURIComponent(href)).toContain('/agent/new?kept=');
    expect(href).not.toContain('thought');
    expect(readSignedOutMessage()).toBe('Half a thought');
  });

  it.each([
    ['Library', '/login/start/examples/library'],
    ['Calendar', '/login/start/examples/calendar'],
    ['Analytics', '/login/start/examples/analytics'],
  ])('%s opens its examples and is marked as the open page', (name, href) => {
    navigationMock.pathname = href;
    renderStart();

    const link = getSidebar().getByRole('link', { name });
    expect(link).toHaveAttribute('href', href);
    expect(link).toHaveAttribute('aria-current', 'page');
    expect(
      getSidebar().getByRole('link', { name: 'New thread' }),
    ).not.toHaveAttribute('aria-current', 'page');
  });

  it('keeps an unsent draft when an example page takes the place of the thread', async () => {
    const { rerender } = renderStart();
    await type('Half a thought');
    navigationMock.pathname = '/login/start/examples/library';
    rerender(
      <TooltipProvider>
        <SignedOutShell>
          <p>Examples</p>
        </SignedOutShell>
      </TooltipProvider>,
    );
    await userEvent.click(getTopbar().getByRole('link', { name: 'Sign in' }));

    expect(getOpenedHref()).toMatch(/^\/login\?/);
    expect(readSignedOutMessage()).toBe('Half a thought');
  });

  it('leads the search shortcut to sign-in and keeps an unsent draft', async () => {
    renderStart();
    await type('Half a thought');
    await userEvent.keyboard('{Meta>}k{/Meta}');

    expect(getOpenedHref()).toMatch(/^\/login\?/);
    expect(readSignedOutMessage()).toBe('Half a thought');
  });

  it.each(['Attach files', 'Library'])(
    'asks for sign-in when %s is picked in the prompt bar',
    async (name) => {
      const openFilePicker = vi.spyOn(HTMLInputElement.prototype, 'click');
      renderStart();
      await getComposer();
      const shell = within(screen.getByTestId('agent-chat-input-shell'));
      await userEvent.click(
        shell.getByRole('button', { name: /add|attach|reference/i }),
      );
      await userEvent.click(
        await screen.findByRole('menuitem', { name: new RegExp(name, 'i') }),
      );

      expect(getOpenedHref()).toBe('/login');
      expect(openFilePicker).not.toHaveBeenCalled();
      openFilePicker.mockRestore();
    },
  );

  it('asks for sign-in when a file is pasted', async () => {
    renderStart();
    await getComposer();
    const image = new File(['x'], 'shot.png', { type: 'image/png' });
    fireEvent.paste(screen.getByTestId('agent-chat-input-shell'), {
      clipboardData: {
        files: [image],
        getData: () => '',
        items: [{ getAsFile: () => image, kind: 'file', type: 'image/png' }],
      },
    });

    expect(getOpenedHref()).toBe('/login');
  });

  it('lists the rest of the app under More, behind sign in', () => {
    renderStart();
    fireEvent.click(getSidebar().getByRole('button', { name: 'More' }));

    const menu = within(screen.getByTestId('app-sidebar-more-menu'));
    expect(
      menu.getByRole('link', { name: 'Messages: sign in to open' }),
    ).toHaveAttribute('href', '/login');
    // Library has its own row, and nothing can be pinned without an account.
    expect(menu.queryByRole('link', { name: /^Library/ })).toBeNull();
    expect(menu.queryByRole('button')).toBeNull();
  });

  it('puts sign-in, an account and the Mac app in the account menu', () => {
    renderStart();
    const menu = openAccountMenu();

    expect(menu.getByRole('menuitem', { name: 'Sign in' })).toHaveAttribute(
      'href',
      '/login',
    );
    expect(
      menu.getByRole('menuitem', { name: 'Create account' }),
    ).toHaveAttribute('href', '/sign-up');
    expect(
      menu.getByRole('menuitem', { name: 'Get the Mac app' }),
    ).toHaveAttribute('href', DESKTOP_DOWNLOAD_URL);
    expect(menu.getAllByRole('menuitem')).toHaveLength(3);
  });

  it('signs in through the desktop app without offering the app itself', async () => {
    desktopClientMock.current = true;
    renderStart();
    await send('Make a reel');

    for (const name of ['Get the Mac app', 'Create account']) {
      expect(screen.queryByRole('link', { name })).toBeNull();
    }
    expect(getTopbar().getByRole('link', { name: 'Sign in' })).toBeVisible();
    expect(
      openAccountMenu()
        .getAllByRole('menuitem')
        .map((item) => item.textContent),
    ).toEqual(['Sign in']);
  });

  it('keeps a place for the privacy choice above the message box', async () => {
    renderStart();

    const { slot } = useConsentSlotStore.getState();
    expect(screen.getByRole('main')).toContainElement(slot);
    const composer = await getComposer();
    expect(
      (slot as HTMLElement).compareDocumentPosition(composer) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
  });

  it('opens the same menu in the phone drawer and closes it on a new thread', async () => {
    localStorage.setItem(
      'genfeed:sidebar:thread-row-size',
      JSON.stringify('compact'),
    );
    renderStart({ isWide: false });
    await act(async () => {});
    await userEvent.click(
      screen.getByRole('button', { name: 'Open navigation menu' }),
    );

    const drawer = within(
      await screen.findByRole('dialog', { name: 'Navigation' }),
    );
    expect(drawer.getByRole('link', { name: 'Assistant' })).toBeVisible();
    expect(drawer.getByText('No active threads')).toBeVisible();
    expect(drawer.queryByText('Runs all your threads')).toBeNull();
    expect(drawer.getByRole('link', { name: 'Library' })).toHaveAttribute(
      'href',
      '/login/start/examples/library',
    );
    await userEvent.click(drawer.getByRole('link', { name: 'New thread' }));

    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  });
});
