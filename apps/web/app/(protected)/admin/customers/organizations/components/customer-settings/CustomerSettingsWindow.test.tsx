// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Dialog, DialogContent, DialogTitle } from '@ui/primitives/dialog';
import { useState } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import CustomerSettingsWindow from './CustomerSettingsWindow';

const modal = vi.hoisted(() => ({
  close: vi.fn(),
  open: vi.fn(),
  pageId: 'customer/features' as string | null,
  select: vi.fn(),
}));
const api = vi.hoisted(() => ({
  getSettings: vi.fn(),
  notifyError: vi.fn(),
  patchSettings: vi.fn(),
}));

vi.mock('next-intl', async () => {
  const { translateFromCatalog } = await import('@app-tests/next-intl.stub');
  return { useTranslations: translateFromCatalog };
});
vi.mock('@/features/settings/modal/use-settings-modal', () => ({
  useSettingsModal: () => modal,
}));
vi.mock('@/lib/platform-flags/use-platform-flags', () => ({
  usePlatformFlags: () => ({ flags: {}, isReady: true, isUnavailable: false }),
}));
vi.mock('@hooks/auth/use-authed-service/use-authed-service', () => ({
  useAuthedService: <TService,>(factory: (token: string) => TService) => {
    return async () => factory('test-token');
  },
}));
vi.mock('@services/organization/organizations.service', () => ({
  OrganizationsService: { getInstance: () => api },
}));
vi.mock('@services/core/notifications.service', () => ({
  NotificationsService: { getInstance: () => ({ error: api.notifyError }) },
}));
vi.mock('./CustomerModelsPage', () => ({
  default: ({ organizationId }: { organizationId: string }) => (
    <>
      <p>Models of {organizationId}</p>
      <ModelLimitsDialog />
    </>
  ),
}));

function ModelLimitsDialog() {
  const [isOpen, setIsOpen] = useState(false);
  return (
    <>
      <button onClick={() => setIsOpen(true)} type="button">
        Edit model
      </button>
      <Dialog onOpenChange={setIsOpen} open={isOpen}>
        <DialogContent>
          <DialogTitle>Model limits</DialogTitle>
        </DialogContent>
      </Dialog>
    </>
  );
}

let stored: Record<string, unknown>;

function renderWindow(pageId: string) {
  modal.pageId = pageId;
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return render(
    <QueryClientProvider client={queryClient}>
      <CustomerSettingsWindow
        organizationId="customer-1"
        organizationName="Acme Studio"
      />
    </QueryClientProvider>,
  );
}

describe('CustomerSettingsWindow', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    stored = {
      hasWebhookSecret: true,
      isAutoEvaluateEnabled: true,
      isWebhookEnabled: false,
      seatsLimit: 5,
      timezone: 'UTC',
      webhookSecret: 'whsec_never_shown',
    };
    api.getSettings.mockImplementation(async () => ({ ...stored }));
    api.patchSettings.mockImplementation(
      async (_id: string, change: Record<string, unknown>) => {
        stored = { ...stored, ...change };
      },
    );
  });

  it('names the customer and lists its four pages', async () => {
    renderWindow('customer/features');

    expect(screen.getByTestId('modal-context')).toHaveTextContent(
      'Acme StudioCustomer settings',
    );
    for (const name of ['Apps', 'Features', 'Webhooks', 'Models']) {
      expect(screen.getByRole('button', { name })).toBeInTheDocument();
    }
    fireEvent.click(screen.getByRole('button', { name: 'Webhooks' }));
    expect(modal.select).toHaveBeenCalledWith('customer/webhooks');
    expect(await screen.findAllByRole('switch')).toHaveLength(11);
  });

  it('saves a switch in place for that customer', async () => {
    renderWindow('customer/features');

    await userEvent.click(
      await screen.findByRole('switch', { name: 'Watermark' }),
    );

    expect(screen.getByRole('switch', { name: 'Watermark' })).toBeChecked();
    await waitFor(() =>
      expect(api.patchSettings).toHaveBeenCalledWith('customer-1', {
        isWatermarkEnabled: true,
      }),
    );
    await waitFor(() => expect(api.getSettings).toHaveBeenCalledTimes(2));
    expect(screen.getByRole('switch', { name: 'Watermark' })).toBeChecked();
    expect(api.notifyError).not.toHaveBeenCalled();
  });

  it.each([
    ['Video Generation', 'isGenerateVideosEnabled'],
    ['Image Generation', 'isGenerateImagesEnabled'],
    ['Music Generation', 'isGenerateMusicEnabled'],
    ['Email Notifications', 'isNotificationsEmailEnabled'],
    ['Telegram Notifications', 'isNotificationsTelegramEnabled'],
  ])('turns %s off for that customer', async (name, key) => {
    stored = { ...stored, [key]: true };
    renderWindow('customer/features');

    await userEvent.click(await screen.findByRole('switch', { name }));

    await waitFor(() =>
      expect(api.patchSettings).toHaveBeenCalledWith('customer-1', {
        [key]: false,
      }),
    );
  });

  it('shows an error and the stored value when a save fails', async () => {
    // What the API service rejects with: the error document itself.
    api.patchSettings.mockRejectedValue({
      errors: [
        { detail: 'Seats are locked', status: '409', title: 'Conflict' },
      ],
    });
    renderWindow('customer/features');

    await userEvent.click(
      await screen.findByRole('switch', { name: 'Watermark' }),
    );

    await waitFor(() =>
      expect(api.notifyError).toHaveBeenCalledWith('Seats are locked'),
    );
    await waitFor(() =>
      expect(
        screen.getByRole('switch', { name: 'Watermark' }),
      ).not.toBeChecked(),
    );
  });

  it('saves the seats on Enter once and refuses a value that is not a number', async () => {
    renderWindow('customer/features');
    const seats = await screen.findByLabelText('Seats');

    await userEvent.clear(seats);
    await userEvent.type(seats, 'ten{Enter}');
    expect(
      screen.getByText('Enter a whole number, 0 or more.'),
    ).toBeInTheDocument();
    expect(api.patchSettings).not.toHaveBeenCalled();

    await userEvent.clear(seats);
    await userEvent.type(seats, '12{Enter}');
    fireEvent.blur(seats);
    await waitFor(() =>
      expect(api.patchSettings).toHaveBeenCalledWith('customer-1', {
        seatsLimit: 12,
      }),
    );
    expect(api.patchSettings).toHaveBeenCalledTimes(1);
    expect(seats).toHaveValue('12');
  });

  it('shows a plan-following brand limit as 0 and saves a limit for this customer', async () => {
    renderWindow('customer/features');
    const limit = await screen.findByLabelText('Brand Limit');
    expect(limit).toHaveValue('0');

    await userEvent.clear(limit);
    await userEvent.type(limit, '2.5{Enter}');
    expect(api.patchSettings).not.toHaveBeenCalled();

    await userEvent.clear(limit);
    await userEvent.type(limit, '3{Enter}');
    await waitFor(() =>
      expect(api.patchSettings).toHaveBeenCalledWith('customer-1', {
        brandsLimit: 3,
      }),
    );
  });

  it('says whether the webhook secret is set and never shows it', async () => {
    renderWindow('customer/webhooks');

    expect(await screen.findByText('Signing Secret')).toBeInTheDocument();
    expect(screen.getByText('Set')).toBeInTheDocument();
    expect(document.body.innerHTML).not.toContain('whsec_never_shown');
  });

  it('asks for a URL before events can be turned on', async () => {
    renderWindow('customer/webhooks');

    await userEvent.click(
      await screen.findByRole('switch', { name: 'Send Events' }),
    );
    expect(screen.getByText('Add a URL first.')).toBeInTheDocument();
    expect(api.patchSettings).not.toHaveBeenCalled();
  });

  it("opens the customer's own models", () => {
    renderWindow('customer/models');

    expect(screen.getByText('Models of customer-1')).toBeInTheDocument();
  });

  it('shows a dialog of a page in place of the page, with Back', () => {
    renderWindow('customer/models');
    fireEvent.click(screen.getByRole('button', { name: 'Edit model' }));

    const title = screen.getByRole('heading', { name: 'Model limits' });
    expect(screen.getAllByRole('dialog')).toHaveLength(1);
    expect(screen.getByTestId('settings-modal-page')).not.toContainElement(
      title,
    );

    fireEvent.click(screen.getByRole('button', { name: 'Back' }));
    expect(screen.queryByText('Model limits')).not.toBeInTheDocument();
    expect(modal.close).not.toHaveBeenCalled();
  });

  it('offers a retry when the settings cannot be loaded', async () => {
    api.getSettings.mockRejectedValueOnce(new Error('Down'));
    renderWindow('customer/apps');

    await userEvent.click(await screen.findByRole('button', { name: 'Retry' }));
    expect(
      await screen.findByTestId('organization-app-access'),
    ).toBeInTheDocument();
  });
});
