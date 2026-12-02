import '@testing-library/jest-dom/vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { createContext, type ReactNode, useContext } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { PublishingConfig } from '@/features/settings/props/publishing-content.props';
import BrandSettingsPublishingPage from './content';

interface BrandDetailMock {
  brand: { agentConfig?: PublishingConfig } | null;
  brandId: string;
  handleRefreshBrand: () => unknown;
  hasBrandId: boolean;
  isLoading: boolean;
}

const mocks = vi.hoisted(() => ({
  brandDetail: {} as BrandDetailMock,
  error: vi.fn(),
  loggerError: vi.fn(),
  success: vi.fn(),
  updateAgentConfig: vi.fn(),
}));

vi.mock('next-intl', async () => {
  const { translateFromCatalog } = await import('@app-tests/next-intl.stub');
  return { useTranslations: translateFromCatalog };
});

vi.mock('@/hooks/pages/use-brand-detail/use-brand-detail', () => ({
  useBrandDetail: () => mocks.brandDetail,
}));

vi.mock('@hooks/auth/use-authed-service/use-authed-service', () => ({
  useAuthedService: () => async () => ({
    updateAgentConfig: mocks.updateAgentConfig,
  }),
}));

vi.mock('@services/social/brands.service', () => ({
  BrandsService: { getInstance: () => ({}) },
}));

vi.mock('@services/core/logger.service', () => ({
  logger: { error: mocks.loggerError },
}));

vi.mock('@services/core/notifications.service', () => ({
  NotificationsService: {
    getInstance: () => ({ error: mocks.error, success: mocks.success }),
  },
}));

vi.mock('@ui/loading/default/Loading', () => ({
  default: () => <div>Loading publishing settings</div>,
}));

vi.mock('@ui/primitives/alert', () => ({
  Alert: ({ children }: { children: ReactNode }) => (
    <div role="alert">{children}</div>
  ),
  AlertDescription: ({ children }: { children: ReactNode }) => (
    <p>{children}</p>
  ),
  AlertTitle: ({ children }: { children: ReactNode }) => (
    <strong>{children}</strong>
  ),
}));

const SelectContext = createContext<(value: string) => void>(() => undefined);

vi.mock('@ui/primitives/select', () => ({
  Select: ({
    children,
    disabled,
    onValueChange,
    value,
  }: {
    children?: ReactNode;
    disabled?: boolean;
    onValueChange: (value: string) => void;
    value?: string;
  }) => (
    <SelectContext.Provider value={onValueChange}>
      <div data-disabled={disabled} data-value={value}>
        {children}
      </div>
    </SelectContext.Provider>
  ),
  SelectContent: ({ children }: { children?: ReactNode }) => (
    <div>{children}</div>
  ),
  SelectItem: function SelectItemMock({
    children,
    value,
  }: {
    children?: ReactNode;
    value: string;
  }) {
    const onValueChange = useContext(SelectContext);
    return (
      <button type="button" onClick={() => onValueChange(value)}>
        {children}
      </button>
    );
  },
  SelectTrigger: ({ children, id }: { children?: ReactNode; id?: string }) => (
    <div id={id}>{children}</div>
  ),
  SelectValue: ({ placeholder }: { placeholder?: string }) => (
    <span>{placeholder}</span>
  ),
}));

vi.mock('@ui/primitives/switch', () => ({
  Switch: ({
    'aria-label': ariaLabel,
    isChecked,
    isDisabled,
    onChange,
  }: {
    'aria-label'?: string;
    isChecked?: boolean;
    isDisabled?: boolean;
    onChange?: (event: React.ChangeEvent<HTMLInputElement>) => void;
  }) => (
    <input
      aria-label={ariaLabel}
      checked={Boolean(isChecked)}
      disabled={isDisabled}
      type="checkbox"
      onChange={onChange}
    />
  ),
}));

const STORED_CONFIG: PublishingConfig = {
  autoPublish: { confidenceThreshold: 0.92, enabled: true },
  schedule: {
    cronExpression: '0 9 * * 1-5',
    enabled: true,
    timezone: 'Europe/Malta',
  },
};

function setBrand(agentConfig?: PublishingConfig) {
  mocks.brandDetail = {
    ...mocks.brandDetail,
    brand: { agentConfig },
  };
}

describe('BrandSettingsPublishingPage', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.updateAgentConfig.mockResolvedValue(undefined);
    mocks.brandDetail = {
      brand: { agentConfig: STORED_CONFIG },
      brandId: 'brand-1',
      handleRefreshBrand: vi.fn(),
      hasBrandId: true,
      isLoading: false,
    };
  });

  it('shows the stored defaults as plain rows with no Save button', () => {
    render(<BrandSettingsPublishingPage />);

    expect(
      screen.getByRole('heading', { level: 1, name: 'Publishing defaults' }),
    ).toBeVisible();
    expect(screen.getByLabelText('Recurring schedule')).toBeChecked();
    expect(screen.getByLabelText('Auto-publish')).toBeChecked();
    expect(screen.getByLabelText('Confidence threshold')).toHaveValue('0.92');
    expect(screen.queryByRole('button', { name: /save/i })).toBeNull();
    expect(screen.queryByText('Posting sets')).toBeNull();
    expect(screen.queryByText('RSS sources')).toBeNull();
  });

  it('saves a switch as soon as it is flipped', async () => {
    render(<BrandSettingsPublishingPage />);

    fireEvent.click(screen.getByLabelText('Recurring schedule'));

    await waitFor(() => {
      expect(mocks.updateAgentConfig).toHaveBeenCalledWith('brand-1', {
        autoPublish: {
          confidenceThreshold: 0.92,
          enabled: true,
          isApprovalRequired: false,
        },
        schedule: {
          cronExpression: '0 9 * * 1-5',
          enabled: false,
          timezone: 'Europe/Malta',
        },
      });
    });
    expect(mocks.brandDetail.handleRefreshBrand).toHaveBeenCalled();
    expect(mocks.success).toHaveBeenCalledWith(
      'Brand publishing defaults saved',
    );
  });

  it('saves a chosen cadence', async () => {
    render(<BrandSettingsPublishingPage />);

    fireEvent.click(screen.getByRole('button', { name: 'Every day at noon' }));

    await waitFor(() => {
      expect(mocks.updateAgentConfig).toHaveBeenCalledWith(
        'brand-1',
        expect.objectContaining({
          schedule: expect.objectContaining({ cronExpression: '0 12 * * *' }),
        }),
      );
    });
  });

  it('saves the timezone when one is chosen', async () => {
    render(<BrandSettingsPublishingPage />);

    const options = screen.getAllByRole('button');
    const utc = options.find((option) => option.textContent?.includes('UTC'));
    expect(utc).toBeDefined();
    fireEvent.click(utc as HTMLElement);

    await waitFor(() => {
      expect(mocks.updateAgentConfig).toHaveBeenCalledWith(
        'brand-1',
        expect.objectContaining({
          schedule: expect.objectContaining({ timezone: 'UTC' }),
        }),
      );
    });
  });

  it('saves a custom schedule when the field loses focus, not while typing', async () => {
    setBrand({
      schedule: {
        cronExpression: '15 7 * * *',
        enabled: true,
        timezone: 'UTC',
      },
    });
    render(<BrandSettingsPublishingPage />);

    const field = screen.getByLabelText('Custom schedule');
    fireEvent.change(field, { target: { value: '30 7 * * *' } });
    expect(mocks.updateAgentConfig).not.toHaveBeenCalled();

    fireEvent.blur(field);

    await waitFor(() => {
      expect(mocks.updateAgentConfig).toHaveBeenCalledWith(
        'brand-1',
        expect.objectContaining({
          schedule: expect.objectContaining({ cronExpression: '30 7 * * *' }),
        }),
      );
    });
  });

  it('saves the confidence threshold on blur and sends a number', async () => {
    render(<BrandSettingsPublishingPage />);

    const field = screen.getByLabelText('Confidence threshold');
    fireEvent.change(field, { target: { value: '0.5' } });
    expect(mocks.updateAgentConfig).not.toHaveBeenCalled();
    fireEvent.blur(field);

    await waitFor(() => {
      expect(mocks.updateAgentConfig).toHaveBeenCalledWith(
        'brand-1',
        expect.objectContaining({
          autoPublish: expect.objectContaining({ confidenceThreshold: 0.5 }),
        }),
      );
    });
  });

  it('refuses a threshold outside 0 to 1 and puts the stored value back', () => {
    render(<BrandSettingsPublishingPage />);

    const field = screen.getByLabelText('Confidence threshold');
    fireEvent.change(field, { target: { value: '7' } });
    fireEvent.blur(field);

    expect(mocks.updateAgentConfig).not.toHaveBeenCalled();
    expect(mocks.error).toHaveBeenCalledWith('Enter a number between 0 and 1.');
    expect(field).toHaveValue('0.92');
  });

  it('keeps text typed into a field while the brand refreshes in the background', () => {
    const { rerender } = render(<BrandSettingsPublishingPage />);

    fireEvent.change(screen.getByLabelText('Confidence threshold'), {
      target: { value: '0.4' },
    });
    setBrand({ ...STORED_CONFIG });
    rerender(<BrandSettingsPublishingPage />);

    expect(screen.getByLabelText('Confidence threshold')).toHaveValue('0.4');
  });

  it('sends isApprovalRequired false when auto-publish is turned on, and drops the gate note', async () => {
    setBrand({
      autoPublish: { enabled: false, isApprovalRequired: true },
      schedule: { cronExpression: '', enabled: false, timezone: 'UTC' },
    });
    render(<BrandSettingsPublishingPage />);

    expect(screen.getByRole('alert')).toHaveTextContent(
      'You have the final say',
    );

    fireEvent.click(screen.getByLabelText('Auto-publish'));
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();

    await waitFor(() => {
      expect(mocks.updateAgentConfig).toHaveBeenCalledWith(
        'brand-1',
        expect.objectContaining({
          autoPublish: expect.objectContaining({
            enabled: true,
            isApprovalRequired: false,
          }),
        }),
      );
    });
  });

  it('hides the approval gate note while auto-publish is on', () => {
    setBrand({ autoPublish: { enabled: true, isApprovalRequired: true } });
    render(<BrandSettingsPublishingPage />);

    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  it('reports a failed save and shows the stored value again', async () => {
    mocks.updateAgentConfig.mockRejectedValueOnce(new Error('save failed'));
    render(<BrandSettingsPublishingPage />);

    fireEvent.click(screen.getByLabelText('Recurring schedule'));

    await waitFor(() => {
      expect(mocks.error).toHaveBeenCalledWith(
        'Failed to save brand publishing defaults',
      );
    });
    expect(mocks.loggerError).toHaveBeenCalledWith(
      'Failed to save brand publishing defaults',
      expect.any(Error),
    );
    expect(screen.getByLabelText('Recurring schedule')).toBeChecked();
  });

  it('shows loading and not-found states', () => {
    mocks.brandDetail = { ...mocks.brandDetail, isLoading: true };
    const { rerender } = render(<BrandSettingsPublishingPage />);
    expect(screen.getByText('Loading publishing settings')).toBeVisible();

    mocks.brandDetail = { ...mocks.brandDetail, brand: null, isLoading: false };
    rerender(<BrandSettingsPublishingPage />);
    expect(screen.getByText('Brand not found.')).toBeVisible();
  });
});
