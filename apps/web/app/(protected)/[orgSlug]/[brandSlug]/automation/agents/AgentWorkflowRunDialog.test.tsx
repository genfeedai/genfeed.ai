import '@testing-library/jest-dom/vitest';
import {
  createTestQueryClient,
  queryClientWrapper,
} from '@app-tests/query-client.harness';
import type { AgentStrategy } from '@services/automation/agent-strategies.service';
import { act, fireEvent, render, screen } from '@testing-library/react';

import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { AgentWorkflowRunDialogProps } from '@/features/automation/props/agent-workflow-run-dialog.props';
import AgentWorkflowRunDialog from './AgentWorkflowRunDialog';

const mocks = vi.hoisted(() => ({
  findAll: vi.fn(),
  onSubmit: vi.fn(),
}));

vi.mock('@hooks/auth/use-authed-service/use-authed-service', () => ({
  useAuthedService: () => async () => ({
    findAll: mocks.findAll,
    findAllPage: async (params: unknown) => ({
      items: await mocks.findAll(params),
      totalPages: 2,
    }),
  }),
}));

vi.mock('@hooks/auth/use-auth-identity/use-auth-identity', async () => ({
  useAuthIdentity: (await import('@app-tests/query-client.harness'))
    .useTestViewer,
}));

vi.mock('next-intl', async () => {
  const { translateFromCatalog } = await import('@app-tests/next-intl.stub');

  return { useTranslations: translateFromCatalog };
});

function strategyFor(brandId: string): AgentStrategy {
  return {
    brandId,
    id: 'agent-1',
    label: 'Weekly agent',
    topics: ['Launch week'],
  } as AgentStrategy;
}

function renderDialog(
  client = createTestQueryClient(),
  strategy = strategyFor('brand-1'),
  binding: AgentWorkflowRunDialogProps['binding'] = null,
) {
  return render(
    <AgentWorkflowRunDialog
      binding={binding}
      isLoadingBinding={false}
      isOpen
      isSubmitting={false}
      onOpenChange={vi.fn()}
      onSubmit={mocks.onSubmit}
      strategy={strategy}
    />,
    { wrapper: queryClientWrapper(client) },
  );
}

describe('AgentWorkflowRunDialog', () => {
  beforeEach(() => {
    mocks.findAll.mockResolvedValue([
      { id: 'image-1', label: 'Hero shot', url: 'https://cdn.test/hero.png' },
    ]);
  });

  it('labels every control and lists the bound slots as term and value', () => {
    renderDialog(createTestQueryClient(), strategyFor('brand-1'), {
      inputs: [
        {
          description: 'Where the clip runs',
          key: 'channel',
          label: 'Channel',
          required: true,
        },
      ],
    } as AgentWorkflowRunDialogProps['binding']);

    expect(screen.getByLabelText('Topic')).toHaveValue('Launch week');
    expect(screen.getByLabelText('Prompt / script / angle')).toBeVisible();
    expect(screen.getByLabelText('CTA (optional)')).toBeVisible();
    expect(
      screen.getByRole('textbox', { name: /^Channel/ }),
    ).toHaveAccessibleDescription('Where the clip runs');
    expect(screen.getByRole('term')).toHaveTextContent('Channel *');
    expect(screen.getByRole('definition')).toHaveTextContent('—');
  });

  it('browses older images within the agent brand, restores the URL on clear and retains the selected image on submit', async () => {
    mocks.findAll.mockImplementation(async ({ page, brandId }) =>
      brandId === 'brand-1' && page === 2
        ? [{ id: 'secret-img-42', url: 'https://cdn.test/older.png' }]
        : [],
    );
    renderDialog();
    const url = screen.getByRole('textbox', { name: /Reference image URL/ });
    fireEvent.change(url, { target: { value: 'https://cdn.test/typed.png' } });
    fireEvent.click(await screen.findByRole('button', { name: 'Next' }));
    const pick = await screen.findByRole('button', { name: 'Untitled asset' });
    expect(screen.queryByText(/secret-img/)).toBeNull();
    fireEvent.click(pick);
    expect(url).toBeDisabled();
    fireEvent.click(screen.getByRole('button', { name: 'None (use URL)' }));
    expect(url).toBeEnabled();
    expect(url).toHaveValue('https://cdn.test/typed.png');
    fireEvent.click(screen.getByRole('button', { name: 'Untitled asset' }));
    fireEvent.click(screen.getByRole('button', { name: /Run workflow/i }));
    expect(mocks.onSubmit).toHaveBeenCalledWith(
      expect.objectContaining({
        referenceImage: 'https://cdn.test/older.png',
        inputs: expect.objectContaining({
          ingredientId: 'secret-img-42',
          referenceImageId: 'secret-img-42',
        }),
      }),
    );
  });
  it('lists the brand library images once they load', async () => {
    renderDialog();

    expect(
      await screen.findByRole('button', { name: 'Hero shot' }),
    ).toBeInTheDocument();
  });

  it('lists the cached library images at once when the dialog is reopened', async () => {
    const client = createTestQueryClient();
    const firstOpen = renderDialog(client);
    await screen.findByRole('button', { name: 'Hero shot' });
    firstOpen.unmount();

    mocks.findAll.mockReturnValue(new Promise(() => {}));
    renderDialog(client);

    expect(screen.getByRole('button', { name: 'Hero shot' })).toBeVisible();
    expect(screen.queryByText('Loading library…')).not.toBeInTheDocument();
  });

  it('never lists one brand library images for another brand', async () => {
    const client = createTestQueryClient();
    const firstOpen = renderDialog(client);
    await screen.findByRole('button', { name: 'Hero shot' });
    firstOpen.unmount();

    mocks.findAll.mockReturnValue(new Promise(() => {}));
    renderDialog(client, strategyFor('brand-2'));

    expect(screen.getByText('Loading library…')).toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: 'Hero shot' }),
    ).not.toBeInTheDocument();
  });

  it('keeps the picked library image when a refresh no longer lists it', async () => {
    const client = createTestQueryClient();
    renderDialog(client);
    fireEvent.click(await screen.findByRole('button', { name: 'Hero shot' }));

    mocks.findAll.mockResolvedValue([]);
    await act(async () => {
      await client.refetchQueries();
      // React Query notifies observers on the next tick.
      await new Promise((resolve) => setImmediate(resolve));
    });
    expect(mocks.findAll).toHaveBeenCalledTimes(2);

    expect(screen.getByRole('button', { name: 'Hero shot' })).toBeVisible();
  });
});
