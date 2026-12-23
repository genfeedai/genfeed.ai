import '@testing-library/jest-dom/vitest';
import { readSignedOutMessage } from '@genfeedai/agent/stores/signed-out-message.store';
import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useConsentSlotStore } from '@/components/consent/consent-slot.store';
import { DESKTOP_DOWNLOAD_URL } from '@/lib/navigation/desktop-links';
import SignedOutStart from './SignedOutStart';

vi.mock('next-intl', async () => {
  const { translateFromCatalog } = await import('@app-tests/next-intl.stub');
  return { useTranslations: translateFromCatalog };
});

const navigationMock = vi.hoisted(() => ({
  router: { prefetch: vi.fn() },
  search: '',
}));

vi.mock('next/navigation', async (importOriginal) => ({
  ...(await importOriginal<typeof import('next/navigation')>()),
  useRouter: () => navigationMock.router,
  useSearchParams: () => new URLSearchParams(navigationMock.search),
}));

const desktopClientMock = vi.hoisted(() => ({ current: false }));

vi.mock('@genfeedai/config/deployment', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@genfeedai/config/deployment')>()),
  isDesktopClient: () => desktopClientMock.current,
}));

// CSS hides one of the two on each screen width; jsdom applies no CSS.
const getSidebar = () => within(screen.getByRole('complementary'));
const getPhoneBar = () => within(screen.getByRole('banner'));

const getComposer = () => screen.getByRole('textbox', { name: 'Message' });

function send(message: string) {
  fireEvent.change(getComposer(), { target: { value: message } });
  fireEvent.keyDown(getComposer(), { key: 'Enter' });
}

/** jsdom has no `matchMedia`: a phone that a test can widen past `md`. */
function stubScreenWidth() {
  const query = Object.assign(new EventTarget(), { matches: false });
  vi.stubGlobal('matchMedia', () => query);
  return (isWide: boolean) =>
    act(() => {
      query.matches = isWide;
      query.dispatchEvent(new Event('change'));
    });
}

describe('SignedOutStart', () => {
  let setIsWide: ReturnType<typeof stubScreenWidth>;
  const fetchSpy = vi.fn();

  beforeEach(() => {
    localStorage.clear();
    desktopClientMock.current = false;
    navigationMock.search = '';
    fetchSpy.mockReset();
    vi.stubGlobal('fetch', fetchSpy);
    setIsWide = stubScreenWidth();
    // jsdom has no layout, so it does not implement scrolling.
    Element.prototype.scrollIntoView = vi.fn();
  });

  afterEach(() => {
    expect(fetchSpy).not.toHaveBeenCalled();
    vi.unstubAllGlobals();
  });

  it('keeps a place for the privacy choice above the message box', () => {
    render(<SignedOutStart />);

    const { slot } = useConsentSlotStore.getState();
    expect(screen.getByRole('main')).toContainElement(slot);
    expect(slot?.nextElementSibling).toContainElement(getComposer());
  });

  it('offers sign-in, an account and the Mac app before anything is typed', () => {
    render(<SignedOutStart />);

    for (const area of [getSidebar(), getPhoneBar()]) {
      expect(area.getByRole('link', { name: 'Sign in' })).toHaveAttribute(
        'href',
        '/login',
      );
      expect(
        area.getByRole('link', { name: 'Create account' }),
      ).toHaveAttribute('href', '/sign-up');
    }
    expect(
      getSidebar().getByRole('link', { name: 'Get the Mac app' }),
    ).toHaveAttribute('href', DESKTOP_DOWNLOAD_URL);
    expect(screen.getByRole('link', { name: 'Download' })).toHaveAttribute(
      'href',
      DESKTOP_DOWNLOAD_URL,
    );
  });

  it('answers a message with sign-in and keeps the words out of the link', () => {
    render(<SignedOutStart />);
    send('Make a secret reel');

    expect(screen.getByText('Make a secret reel')).toBeVisible();
    expect(screen.getByRole('status')).toHaveTextContent(
      "you're not signed in and have no credits",
    );
    expect(getComposer()).toHaveValue('');
    expect(readSignedOutMessage()).toBe('Make a secret reel');

    const links = [
      screen.getByRole('link', { name: 'Sign in and buy credits' }),
      ...screen.getAllByRole('link', { name: 'Sign in' }),
      ...screen.getAllByRole('link', { name: 'Create account' }),
    ];
    expect(links).toHaveLength(5);
    for (const link of links) {
      const href = link.getAttribute('href');
      expect(decodeURIComponent(href ?? '')).toContain('/agent/new?kept=');
      expect(href).not.toContain('secret');
    }
  });

  it('signs in through the desktop app without offering the app itself', () => {
    desktopClientMock.current = true;
    render(<SignedOutStart />);

    const expectOnlySignIn = () => {
      for (const name of ['Download', 'Get the Mac app', 'Create account']) {
        expect(screen.queryByRole('link', { name })).toBeNull();
      }
      for (const area of [getSidebar(), getPhoneBar()]) {
        expect(area.getByRole('link', { name: 'Sign in' })).toBeVisible();
      }
    };
    expectOnlySignIn();

    send('Make a reel');

    expectOnlySignIn();
    for (const link of [
      screen.getByRole('link', { name: 'Sign in and buy credits' }),
      ...screen.getAllByRole('link', { name: 'Sign in' }),
    ]) {
      const href = link.getAttribute('href');
      expect(href).toMatch(/^\/login\?/);
      expect(decodeURIComponent(href ?? '')).toContain('/agent/new?kept=');
    }
  });

  it('keeps every message that was sent', () => {
    render(<SignedOutStart />);
    send('Make a reel');
    send('Make it short');

    expect(readSignedOutMessage()).toBe('Make a reel\n\nMake it short');
  });

  it('does not send blank text, a new line or unfinished input', () => {
    render(<SignedOutStart />);
    send('   ');
    fireEvent.change(getComposer(), { target: { value: 'Hello' } });
    fireEvent.keyDown(getComposer(), { key: 'Enter', shiftKey: true });
    fireEvent.keyDown(getComposer(), { isComposing: true, key: 'Enter' });

    expect(readSignedOutMessage()).toBeNull();
    expect(getComposer()).toHaveValue('Hello');
  });

  it('fills the composer from a suggestion without sending it', () => {
    render(<SignedOutStart />);
    fireEvent.click(
      screen.getByRole('button', { name: 'Cut my podcast into shorts' }),
    );

    expect(getComposer()).toHaveValue('Cut my podcast into shorts');
    expect(getComposer()).toHaveFocus();
    expect(readSignedOutMessage()).toBeNull();
  });

  it.each([
    ['Library', 'library'],
    ['Calendar', 'calendar'],
    ['Analytics', 'analytics'],
  ])('labels what %s shows as a sample', (name, section) => {
    const { rerender } = render(<SignedOutStart />);
    const href = getSidebar().getByRole('link', { name }).getAttribute('href');
    expect(href).toBe(`/login/start?section=${section}`);

    navigationMock.search = href?.split('?')[1] ?? '';
    rerender(<SignedOutStart />);

    const main = within(screen.getByRole('main'));
    expect(main.getByRole('heading', { level: 1, name })).toBeVisible();
    expect(
      main.getByText('Sample content. Sign in to see yours.'),
    ).toBeVisible();
    expect(getSidebar().getByRole('link', { name })).toHaveAttribute(
      'aria-current',
      'page',
    );
    expect(
      getSidebar().getByRole('link', { name: 'New thread' }),
    ).not.toHaveAttribute('aria-current');
  });

  it('opens a new thread for a section it does not have', () => {
    navigationMock.search = 'section=billing';
    render(<SignedOutStart />);

    expect(getComposer()).toBeVisible();
    expect(
      getSidebar().getByRole('link', { name: 'New thread' }),
    ).toHaveAttribute('aria-current', 'page');
  });

  it('returns to the sent message after looking around', () => {
    const { rerender } = render(<SignedOutStart />);
    send('Make a reel');
    navigationMock.search = 'section=library';
    rerender(<SignedOutStart />);
    expect(screen.queryByText('Make a reel')).toBeNull();

    navigationMock.search = '';
    rerender(<SignedOutStart />);

    expect(screen.getByText('Make a reel')).toBeVisible();
  });

  it('keeps an unsent draft while looking around', () => {
    const { rerender } = render(<SignedOutStart />);
    fireEvent.change(getComposer(), { target: { value: 'Half a thought' } });
    navigationMock.search = 'section=library';
    rerender(<SignedOutStart />);
    navigationMock.search = '';
    rerender(<SignedOutStart />);

    expect(getComposer()).toHaveValue('Half a thought');
  });

  it('lists the rest of the app under More, behind sign in', () => {
    render(<SignedOutStart />);
    fireEvent.click(getSidebar().getByRole('button', { name: 'More' }));

    const menu = within(screen.getByTestId('app-sidebar-more-menu'));
    expect(
      menu.getByRole('link', { name: 'Messages: sign in to open' }),
    ).toHaveAttribute('href', expect.stringMatching(/^\/login/));
    // Library has its own row, and nothing can be pinned without an account.
    expect(menu.queryByRole('link', { name: /^Library/ })).toBeNull();
    expect(menu.queryByRole('button')).toBeNull();
  });

  it('starts a new thread from the Threads header, not from the pages', () => {
    navigationMock.search = 'section=library';
    render(<SignedOutStart />);
    fireEvent.click(screen.getByRole('button', { name: 'Menu' }));

    const menu = within(screen.getByRole('dialog', { name: 'Menu' }));
    const pages = within(menu.getByTestId('app-sidebar-pages'));
    expect(pages.queryByRole('link', { name: 'New thread' })).toBeNull();
    const link = within(menu.getByTestId('app-sidebar-body')).getByRole(
      'link',
      { name: 'New thread' },
    );
    expect(link).toHaveAttribute('href', '/login/start');
    fireEvent.click(link);

    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('closes the phone menu once a page is picked', () => {
    render(<SignedOutStart />);
    fireEvent.click(screen.getByRole('button', { name: 'Menu' }));

    const menu = screen.getByRole('dialog', { name: 'Menu' });
    expect(within(menu).getByText('Your threads show up here.')).toBeVisible();
    fireEvent.click(within(menu).getByRole('link', { name: 'Library' }));

    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('closes the phone menu when the screen grows to show the sidebar', () => {
    render(<SignedOutStart />);
    fireEvent.click(screen.getByRole('button', { name: 'Menu' }));
    expect(screen.getByRole('dialog', { name: 'Menu' })).toBeVisible();

    setIsWide(true);

    expect(screen.queryByRole('dialog')).toBeNull();
  });
});
