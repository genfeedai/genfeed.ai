// @vitest-environment jsdom

import { ApiKey } from '@genfeedai/models/auth/api-key.model';
import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import ApiKeyCleanupDialog from './api-key-cleanup-dialog';

vi.mock('next-intl', async () => {
  const { translateFromCatalog } = await import('@app-tests/next-intl.stub');

  return { useTranslations: translateFromCatalog };
});

describe('ApiKeyCleanupDialog', () => {
  it('shows an empty state when no key is stale', () => {
    render(
      <ApiKeyCleanupDialog
        apiKeys={[]}
        isRevoking={false}
        onClose={vi.fn()}
        onRevoke={vi.fn()}
      />,
    );

    expect(screen.getByTestId('empty-state')).toBeVisible();
  });

  it('names each stale key on its own checkbox and revokes only the picked ones', () => {
    const onRevoke = vi.fn();
    render(
      <ApiKeyCleanupDialog
        apiKeys={[
          new ApiKey({
            expiresAt: '2020-01-01',
            id: 'key-1',
            label: 'OLD CLI',
          }),
          new ApiKey({
            expiresAt: '2020-01-01',
            id: 'key-2',
            label: 'OLD BOT',
          }),
        ]}
        isRevoking={false}
        onClose={vi.fn()}
        onRevoke={onRevoke}
      />,
    );

    fireEvent.click(screen.getByRole('checkbox', { name: /OLD BOT/ }));
    fireEvent.click(screen.getByRole('button', { name: /Revoke/ }));

    expect(onRevoke).toHaveBeenCalledWith(['key-1']);
  });
});
