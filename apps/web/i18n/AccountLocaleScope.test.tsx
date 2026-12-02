import { act, render, screen } from '@testing-library/react';
import { useTranslations } from 'next-intl';
import { afterEach, describe, expect, it, vi } from 'vitest';
import AccountLocaleScope from './AccountLocaleScope';
import AppIntlProvider from './AppIntlProvider';
import { useAppLocale } from './app-locale';
import { resetLocaleStore } from './locale-store';

const account = vi.hoisted(() => ({ locale: undefined as string | undefined }));

vi.mock('@genfeedai/contexts/user/user-context/user-context', () => ({
  useCurrentUser: () => ({
    currentUser: { settings: { locale: account.locale } },
  }),
}));

function LanguageLabel() {
  const translate = useTranslations('common.settings.profile.language');

  return <span>{translate('label')}</span>;
}

function Picker() {
  const { setLocale } = useAppLocale();

  return (
    <button onClick={() => setLocale('es')} type="button">
      Pick Spanish
    </button>
  );
}

function renderScope() {
  return render(
    <AppIntlProvider locale="en">
      <AccountLocaleScope>
        <LanguageLabel />
        <Picker />
      </AccountLocaleScope>
    </AppIntlProvider>,
  );
}

describe('AccountLocaleScope', () => {
  afterEach(() => {
    resetLocaleStore();
    window.localStorage.clear();
    account.locale = undefined;
    document.documentElement.lang = '';
    document.body.innerHTML = '';
  });

  it('shows the language saved on the account', async () => {
    account.locale = 'fr';

    renderScope();

    expect(await screen.findByText('Langue')).toBeTruthy();
    expect(document.documentElement.lang).toBe('fr');
  });

  it('stays in English when the account has no language', () => {
    renderScope();

    expect(screen.getByText('Language')).toBeTruthy();
  });

  it('ignores a saved value that is not a language we ship', () => {
    account.locale = 'it';

    renderScope();

    expect(screen.getByText('Language')).toBeTruthy();
  });

  it('puts the account language over the one this browser remembered', async () => {
    window.localStorage.setItem('locale', 'de');
    account.locale = 'fr';

    renderScope();

    expect(await screen.findByText('Langue')).toBeTruthy();
    expect(screen.queryByText('Sprache')).toBeNull();
  });

  it('keeps a language picked on screen over the saved one', async () => {
    account.locale = 'fr';
    renderScope();
    expect(await screen.findByText('Langue')).toBeTruthy();

    await act(async () =>
      screen.getByRole('button', { name: 'Pick Spanish' }).click(),
    );

    expect(await screen.findByText('Idioma')).toBeTruthy();
    expect(document.documentElement.lang).toBe('es');
  });
});
