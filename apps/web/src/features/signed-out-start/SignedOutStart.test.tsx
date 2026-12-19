import '@testing-library/jest-dom/vitest';
import { readSignedOutMessage } from '@genfeedai/agent/stores/signed-out-message.store';
import { fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DESKTOP_DOWNLOAD_URL } from '@/lib/navigation/desktop-links';
import SignedOutStart from './SignedOutStart';

vi.mock('next-intl', async () => {
  const { translateFromCatalog } = await import('@app-tests/next-intl.stub');
  return { useTranslations: translateFromCatalog };
});

const desktopClientMock = vi.hoisted(() => ({ current: false }));

vi.mock('@genfeedai/config/deployment', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@genfeedai/config/deployment')>()),
  isDesktopClient: () => desktopClientMock.current,
}));

const getComposer = () => screen.getByRole('textbox', { name: 'Message' });

function send(message: string) {
  fireEvent.change(getComposer(), { target: { value: message } });
  fireEvent.keyDown(getComposer(), { key: 'Enter' });
}

describe('SignedOutStart', () => {
  const fetchSpy = vi.fn();

  beforeEach(() => {
    localStorage.clear();
    desktopClientMock.current = false;
    fetchSpy.mockReset();
    vi.stubGlobal('fetch', fetchSpy);
    // jsdom has no layout, so it does not implement scrolling.
    Element.prototype.scrollIntoView = vi.fn();
  });

  afterEach(() => {
    expect(fetchSpy).not.toHaveBeenCalled();
    vi.unstubAllGlobals();
  });

  it('offers sign-in, an account and the Mac app before anything is typed', () => {
    render(<SignedOutStart />);

    expect(screen.getByRole('link', { name: 'Sign in' })).toHaveAttribute(
      'href',
      '/login',
    );
    expect(
      screen.getByRole('link', { name: 'Create account' }),
    ).toHaveAttribute('href', '/sign-up');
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

    for (const name of [
      'Sign in and buy credits',
      'Sign in',
      'Create account',
    ]) {
      const href = screen.getByRole('link', { name }).getAttribute('href');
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
      expect(screen.getByRole('link', { name: 'Sign in' })).toBeVisible();
    };
    expectOnlySignIn();

    send('Make a reel');

    expectOnlySignIn();
    for (const name of ['Sign in and buy credits', 'Sign in']) {
      const href = screen.getByRole('link', { name }).getAttribute('href');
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

  it.each(['Library', 'Calendar', 'Analytics'])(
    'labels what %s shows as a sample',
    (name) => {
      render(<SignedOutStart />);
      fireEvent.click(screen.getByRole('button', { name }));

      const main = within(screen.getByRole('main'));
      expect(main.getByRole('heading', { level: 1, name })).toBeVisible();
      expect(
        main.getByText('Sample content. Sign in to see yours.'),
      ).toBeVisible();
      expect(screen.getByRole('button', { name })).toHaveAttribute(
        'aria-current',
        'page',
      );
    },
  );

  it('returns to the sent message after looking around', () => {
    render(<SignedOutStart />);
    send('Make a reel');
    fireEvent.click(screen.getByRole('button', { name: 'Library' }));
    fireEvent.click(screen.getByRole('button', { name: 'New thread' }));

    expect(screen.getByText('Make a reel')).toBeVisible();
  });
});
