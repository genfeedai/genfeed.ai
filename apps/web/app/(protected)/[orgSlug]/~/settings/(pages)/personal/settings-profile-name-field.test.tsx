import '@testing-library/jest-dom/vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import SettingsProfileNameField from './settings-profile-name-field';

const mocks = vi.hoisted(() => ({
  error: vi.fn(),
  success: vi.fn(),
  updateUser: vi.fn(),
}));

vi.mock('next-intl', async () => {
  const { translateFromCatalog } = await import('@app-tests/next-intl.stub');
  return { useTranslations: translateFromCatalog };
});
vi.mock('@genfeedai/auth-client', () => ({
  authClient: { updateUser: mocks.updateUser },
}));
vi.mock('@services/core/notifications.service', () => ({
  NotificationsService: {
    getInstance: () => ({ error: mocks.error, success: mocks.success }),
  },
}));

const field = () => screen.getByRole('textbox');

describe('SettingsProfileNameField', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.updateUser.mockResolvedValue({ data: { status: true }, error: null });
  });

  it('keeps the new name after it is saved on blur', async () => {
    render(<SettingsProfileNameField id="name" name="Vincent" />);
    await userEvent.clear(field());
    await userEvent.type(field(), 'Vincent D');
    await userEvent.tab();

    await waitFor(() =>
      expect(mocks.success).toHaveBeenCalledWith('Name saved.'),
    );
    expect(mocks.updateUser).toHaveBeenCalledWith({ name: 'Vincent D' });
    expect(field()).toHaveValue('Vincent D');
  });

  it('puts the saved name back when the name is cleared', async () => {
    render(<SettingsProfileNameField id="name" name="Vincent" />);
    await userEvent.clear(field());
    await userEvent.tab();

    expect(mocks.error).toHaveBeenCalledWith('Enter a name.');
    expect(mocks.updateUser).not.toHaveBeenCalled();
    expect(field()).toHaveValue('Vincent');
  });

  it('puts the saved name back when the save is rejected', async () => {
    mocks.updateUser.mockResolvedValue({
      data: null,
      error: { message: 'nope' },
    });
    render(<SettingsProfileNameField id="name" name="Vincent" />);
    await userEvent.type(field(), 'x');
    await userEvent.tab();

    await waitFor(() =>
      expect(mocks.error).toHaveBeenCalledWith('Could not save your name.'),
    );
    expect(field()).toHaveValue('Vincent');
  });
});
