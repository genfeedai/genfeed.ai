import { AssetScope, IngredientCategory } from '@genfeedai/contracts';
import { LIBRARY_ASSETS_REFRESH_EVENT } from '@genfeedai/contracts/constants';
import type { IIngredient } from '@genfeedai/contracts/interfaces';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import IngredientAccessControl from './IngredientAccessControl';

const mocks = vi.hoisted(() => ({
  canManage: true,
  notify: vi.fn(),
  patch: vi.fn(),
}));

vi.mock(
  '@genfeedai/hooks/ui/ingredient/use-can-manage-asset/use-can-manage-asset',
  () => ({ useCanManageAsset: () => mocks.canManage }),
);
vi.mock('@genfeedai/hooks/auth/use-authed-service/use-authed-service', () => ({
  useAuthedService: () => async () => ({ patch: mocks.patch }),
}));
vi.mock('@genfeedai/services/core/notifications.service', () => ({
  NotificationsService: { getInstance: () => ({ error: mocks.notify }) },
}));
vi.mock('@genfeedai/services/core/logger.service', () => ({
  logger: { error: vi.fn() },
}));
vi.mock('@ui/primitives/option-select', () => ({
  OptionSelect: ({
    ariaLabel,
    onValueChange,
    options,
    value,
  }: {
    ariaLabel: string;
    onValueChange: (value: string) => void;
    options: { label: string; value: string }[];
    value: string;
  }) => (
    <select
      aria-label={ariaLabel}
      onChange={(event) => onValueChange(event.target.value)}
      value={value}
    >
      {options.map((option) => (
        <option key={option.value} value={option.value}>
          {option.label}
        </option>
      ))}
    </select>
  ),
}));
vi.mock('next-intl', async () => {
  const { translateFromCatalog } = await import('@/../tests/next-intl.stub');
  return { useTranslations: translateFromCatalog };
});

const picture = {
  category: IngredientCategory.IMAGE,
  id: 'asset-1',
  scope: AssetScope.BRAND,
  userId: 'me',
} as IIngredient;

const choice = () => screen.getByRole('combobox', { name: 'Who can see this' });

describe('IngredientAccessControl', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.canManage = true;
    mocks.patch.mockResolvedValue({});
  });

  it('makes a shared picture private and refreshes the Library', async () => {
    const refreshed = vi.fn();
    window.addEventListener(LIBRARY_ASSETS_REFRESH_EVENT, refreshed);
    render(<IngredientAccessControl ingredient={picture} />);
    expect(choice()).toHaveDisplayValue('Everyone on this brand');

    await userEvent.selectOptions(choice(), 'Only me');

    expect(choice()).toHaveDisplayValue('Only me');
    await waitFor(() => expect(refreshed).toHaveBeenCalled());
    expect(mocks.patch.mock.calls).toEqual([
      ['asset-1', { scope: AssetScope.USER }],
    ]);
    window.removeEventListener(LIBRARY_ASSETS_REFRESH_EVENT, refreshed);
  });

  it('goes back to the saved answer and says so when saving fails', async () => {
    mocks.patch.mockRejectedValue(new Error('refused'));
    render(<IngredientAccessControl ingredient={picture} />);

    await userEvent.selectOptions(choice(), 'Only me');

    await waitFor(() =>
      expect(choice()).toHaveDisplayValue('Everyone on this brand'),
    );
    expect(mocks.notify).toHaveBeenCalledTimes(1);
  });

  it('shows a teammate the answer without a choice', () => {
    mocks.canManage = false;
    render(<IngredientAccessControl ingredient={picture} />);

    expect(screen.getByText('Everyone on this brand')).toBeInTheDocument();
    expect(screen.queryByRole('combobox')).not.toBeInTheDocument();
  });

  it('stays away from media that is never shared this way', () => {
    const { container } = render(
      <IngredientAccessControl
        ingredient={{ ...picture, category: IngredientCategory.VOICE }}
      />,
    );
    expect(container).toBeEmptyDOMElement();
  });
});
