import '@testing-library/jest-dom/vitest';
import type { IOrganizationSetting } from '@genfeedai/contracts/interfaces';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { OrganizationSettingsTable } from './organization-settings-table';

const updateSettings = vi.hoisted(() => vi.fn());

vi.mock('next-intl', () => ({
  useTranslations:
    () => (key: string, values?: Record<string, string | number>) =>
      values?.label ? `${key} ${values.label}` : key,
}));

vi.mock(
  '@protected/customers/organizations/hooks/use-organization-settings',
  () => ({ useOrganizationSettings: () => ({ updateSettings }) }),
);

vi.mock('@components/modals/modal/Modal', () => ({
  default: ({ children }: { children: ReactNode }) => (
    <div role="dialog">{children}</div>
  ),
}));

const secretLabel = 'settingsTable.settings.webhookSecret';

function renderTable(hasWebhookSecret: boolean) {
  render(
    <OrganizationSettingsTable
      isLoading={false}
      onUpdate={vi.fn()}
      organizationId="organization-1"
      settings={{ hasWebhookSecret } as IOrganizationSetting}
    />,
  );

  return screen.getByRole('row', { name: new RegExp(secretLabel) });
}

describe('OrganizationSettingsTable webhook secret', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    updateSettings.mockResolvedValue(undefined);
  });

  it('says a stored secret is set', () => {
    const row = renderTable(true);

    expect(
      within(row).getByText('settingsTable.secretSet'),
    ).toBeInTheDocument();
  });

  it('says a missing secret is not set', () => {
    const row = renderTable(false);

    expect(within(row).getByText('settingsTable.notSet')).toBeInTheDocument();
  });

  it('replaces the secret from an empty password field', async () => {
    const row = renderTable(true);

    await userEvent.click(
      within(row).getByRole('button', {
        name: `settingsTable.editSetting ${secretLabel}`,
      }),
    );

    const input = screen.getByLabelText(secretLabel, { selector: 'input' });
    const save = screen.getByRole('button', { name: 'save' });
    expect(input).toHaveAttribute('type', 'password');
    expect(input).toHaveValue('');
    expect(save).toBeDisabled();

    await userEvent.type(input, 'replacement-secret');
    await userEvent.click(save);

    expect(updateSettings).toHaveBeenCalledWith({
      webhookSecret: 'replacement-secret',
    });
  });
});
