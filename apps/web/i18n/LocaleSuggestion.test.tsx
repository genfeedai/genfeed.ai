import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react';
import { Toaster } from '@ui/primitives/toaster';
import { useTranslations } from 'next-intl';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import AppIntlProvider from './AppIntlProvider';
import LocaleSuggestion from './LocaleSuggestion';
import { pickLocale, resetLocaleStore } from './locale-store';

const mocks = vi.hoisted(() => ({
  account: { locale: undefined as string | undefined },
  error: vi.fn(),
  mutateUser: vi.fn(),
  patchMeSettings: vi.fn(),
  success: vi.fn(),
}));

vi.mock('@contexts/user/user-context/user-context', () => ({
  useCurrentUser: () => ({
    currentUser: { settings: { locale: mocks.account.locale } },
    mutateUser: mocks.mutateUser,
  }),
}));

vi.mock('@hooks/auth/use-authed-service/use-authed-service', () => ({
  useAuthedService: () => async () => ({
    patchMeSettings: mocks.patchMeSettings,
  }),
}));

vi.mock('@services/core/notifications.service', () => ({
  NotificationsService: {
    getInstance: () => ({ error: mocks.error, success: mocks.success }),
  },
}));

vi.mock('@services/organization/users.service', () => ({
  UsersService: { getInstance: () => ({}) },
}));

vi.mock('@models/auth/user.model', () => ({
  User: class {
    constructor(value: object) {
      Object.assign(this, value);
    }
  },
}));

function LanguageLabel() {
  const translate = useTranslations('common.settings.profile.language');

  return <span>{translate('label')}</span>;
}

function renderApp() {
  return render(
    <AppIntlProvider locale="en">
      <Toaster />
      <LocaleSuggestion />
      <LanguageLabel />
    </AppIntlProvider>,
  );
}

function setBrowserLanguages(languages: string[]) {
  vi.spyOn(window.navigator, 'languages', 'get').mockReturnValue(languages);
}

describe('LocaleSuggestion', () => {
  beforeEach(() => {
    mocks.patchMeSettings.mockResolvedValue(undefined);
    setBrowserLanguages(['fr-FR', 'en']);
  });

  afterEach(() => {
    vi.restoreAllMocks();
    resetLocaleStore();
    window.localStorage.clear();
    mocks.account.locale = undefined;
    mocks.error.mockReset();
    mocks.success.mockReset();
    mocks.mutateUser.mockReset();
    mocks.patchMeSettings.mockReset();
    document.body.innerHTML = '';
  });

  it('offers French, in French, to an English viewer whose browser asks for it', async () => {
    renderApp();

    expect(
      await screen.findByText('Genfeed est disponible en français'),
    ).toBeTruthy();
    expect(screen.getByText('Language')).toBeTruthy();
  });

  it('switches the language and saves it on the account when the viewer agrees', async () => {
    renderApp();

    fireEvent.click(
      await screen.findByRole('button', { name: 'Passer en français' }),
    );

    expect(await screen.findByText('Langue')).toBeTruthy();
    expect(mocks.patchMeSettings).toHaveBeenCalledWith({ locale: 'fr' });
    expect(mocks.success).toHaveBeenCalledWith('Langue enregistrée.');
    await waitFor(() => {
      expect(
        screen.queryByText('Genfeed est disponible en français'),
      ).toBeNull();
    });
  });

  it('goes back to English and says so when the language cannot be saved', async () => {
    mocks.patchMeSettings.mockRejectedValue(new Error('offline'));
    renderApp();

    fireEvent.click(
      await screen.findByRole('button', { name: 'Passer en français' }),
    );

    await act(async () => {
      await Promise.resolve();
    });

    expect(mocks.error).toHaveBeenCalledWith(
      'Impossible d’enregistrer votre langue.',
    );
    expect(await screen.findByText('Language')).toBeTruthy();
  });

  it('never returns once the viewer says not now', async () => {
    const first = renderApp();

    fireEvent.click(
      await screen.findByRole('button', { name: 'Pas maintenant' }),
    );

    await waitFor(() => {
      expect(
        screen.queryByText('Genfeed est disponible en français'),
      ).toBeNull();
    });
    expect(mocks.patchMeSettings).not.toHaveBeenCalled();

    first.unmount();
    renderApp();

    await act(async () => {
      await Promise.resolve();
    });

    expect(screen.queryByText('Genfeed est disponible en français')).toBeNull();
  });

  it.each([
    ['English comes first in the browser', ['en-US', 'fr'], undefined],
    ['the browser asks for a language we do not ship', ['it-IT'], undefined],
    ['the account already has a language', ['fr-FR'], 'de'],
  ])('stays quiet when %s', async (_name, languages, accountLocale) => {
    setBrowserLanguages(languages);
    mocks.account.locale = accountLocale;

    renderApp();

    await act(async () => {
      await Promise.resolve();
    });

    expect(screen.queryByRole('status')).toBeNull();
  });

  it('stays quiet when the viewer already picked a language on this device', async () => {
    pickLocale('en');

    renderApp();

    await act(async () => {
      await Promise.resolve();
    });

    expect(screen.queryByRole('status')).toBeNull();
  });
});
