import '@testing-library/jest-dom/vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import SettingsProfileNameField from './settings-profile-name-field';

interface UpdateResult {
  error: { message: string } | null;
}

const account = vi.hoisted(() => ({
  saved: 'Vincent',
  shouldReject: false,
}));
const toasts = vi.hoisted(() => ({
  errors: [] as string[],
  successes: [] as string[],
}));

vi.mock('next-intl', async () => {
  const { translateFromCatalog } = await import('@app-tests/next-intl.stub');
  return { useTranslations: translateFromCatalog };
});
vi.mock('@genfeedai/auth-client', () => ({
  authClient: {
    updateUser: async ({ name }: { name: string }): Promise<UpdateResult> => {
      if (account.shouldReject) {
        return { error: { message: 'rejected' } };
      }
      account.saved = name;
      return { error: null };
    },
  },
}));
vi.mock('@services/core/notifications.service', () => ({
  NotificationsService: {
    getInstance: () => ({
      error: (message: string) => toasts.errors.push(message),
      success: (message: string) => toasts.successes.push(message),
    }),
  },
}));

const field = () => screen.getByRole('textbox');

describe('SettingsProfileNameField', () => {
  beforeEach(() => {
    account.saved = 'Vincent';
    account.shouldReject = false;
    toasts.errors = [];
    toasts.successes = [];
  });

  it('saves the new name on blur and keeps it in the field', async () => {
    render(<SettingsProfileNameField id="name" name="Vincent" />);
    await userEvent.clear(field());
    await userEvent.type(field(), 'Vincent D');
    await userEvent.tab();

    await waitFor(() => expect(toasts.successes).toEqual(['Name saved.']));
    expect(account.saved).toBe('Vincent D');
    expect(field()).toHaveValue('Vincent D');
  });

  it('puts the saved name back when the name is cleared', async () => {
    render(<SettingsProfileNameField id="name" name="Vincent" />);
    await userEvent.clear(field());
    await userEvent.tab();

    expect(toasts.errors).toEqual(['Enter a name.']);
    expect(account.saved).toBe('Vincent');
    expect(field()).toHaveValue('Vincent');
  });

  it('puts the saved name back when the save is rejected', async () => {
    account.shouldReject = true;
    render(<SettingsProfileNameField id="name" name="Vincent" />);
    await userEvent.type(field(), 'x');
    await userEvent.tab();

    await waitFor(() =>
      expect(toasts.errors).toEqual(['Could not save your name.']),
    );
    expect(account.saved).toBe('Vincent');
    expect(field()).toHaveValue('Vincent');
  });
});
