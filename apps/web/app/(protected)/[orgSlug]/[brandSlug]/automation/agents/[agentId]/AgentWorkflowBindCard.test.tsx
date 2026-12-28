import '@testing-library/jest-dom/vitest';
import {
  createTestQueryClient,
  queryClientWrapper,
} from '@app-tests/query-client.harness';
import type { AgentStrategy } from '@services/automation/agent-strategies.service';
import { fireEvent, render, screen } from '@testing-library/react';
import type { ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import AgentWorkflowBindCard from './AgentWorkflowBindCard';

const mocks = vi.hoisted(() => ({
  findAll: vi.fn(),
  update: vi.fn(),
}));

vi.mock('@hooks/auth/use-authed-service/use-authed-service', () => ({
  useAuthedService: () => async () => ({
    findAll: mocks.findAll,
    listPage: async (params: unknown) => ({
      items: await mocks.findAll(params),
      pagination: { pages: 2 },
    }),
    update: mocks.update,
  }),
}));

vi.mock('@hooks/auth/use-auth-identity/use-auth-identity', async () => ({
  useAuthIdentity: (await import('@app-tests/query-client.harness'))
    .useTestViewer,
}));

vi.mock('@services/core/logger.service', () => ({
  logger: { error: vi.fn() },
}));

vi.mock('sonner', () => ({
  toast: { error: vi.fn(), success: vi.fn() },
}));

vi.mock('next-intl', async () => {
  const { translateFromCatalog } = await import('@app-tests/next-intl.stub');

  return { useTranslations: translateFromCatalog };
});

// Radix Select does not open in jsdom; every choice renders as an option.
vi.mock('@ui/primitives/select', () => ({
  Select: ({ children }: { children: ReactNode }) => <div>{children}</div>,
  SelectContent: ({ children }: { children: ReactNode }) => (
    <div role="listbox">{children}</div>
  ),
  SelectItem: ({ children }: { children: ReactNode }) => (
    <span aria-selected={false} role="option" tabIndex={0}>
      {children}
    </span>
  ),
  SelectTrigger: ({ children }: { children: ReactNode }) => (
    <div>{children}</div>
  ),
  SelectValue: ({ placeholder }: { placeholder: string }) => (
    <span>{placeholder}</span>
  ),
}));

const strategy = {
  brandId: 'brand-1',
  id: 'agent-1',
  preferredWorkflowId: 'workflow-1',
} as AgentStrategy;

function renderCard(client = createTestQueryClient()) {
  return render(
    <AgentWorkflowBindCard
      agentId="agent-1"
      onBound={vi.fn()}
      strategy={strategy}
    />,
    { wrapper: queryClientWrapper(client) },
  );
}

describe('AgentWorkflowBindCard', () => {
  beforeEach(() => {
    mocks.findAll.mockResolvedValue([
      { id: 'workflow-1', brandId: 'brand-1', label: 'Weekly digest' },
    ]);
  });

  it('shows the loading placeholder while the first read is in flight', () => {
    mocks.findAll.mockReturnValue(new Promise(() => {}));

    renderCard();

    expect(screen.getByText('Loading workflows…')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Save binding' })).toBeDisabled();
  });

  it('paints the cached workflow choices at once when coming back', async () => {
    const client = createTestQueryClient();
    const firstVisit = renderCard(client);
    expect(
      await screen.findByRole('option', { name: 'Weekly digest' }),
    ).toBeInTheDocument();
    firstVisit.unmount();

    mocks.findAll.mockReturnValue(new Promise(() => {}));
    renderCard(client);

    expect(
      screen.getByRole('option', { name: 'Weekly digest' }),
    ).toBeInTheDocument();
    expect(screen.queryByText('Loading workflows…')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Save binding' })).toBeEnabled();
  });

  it('keeps the authorized organization collection for an agent without a brand', async () => {
    mocks.findAll.mockImplementation(async ({ brandId }) =>
      brandId ? [] : [{ id: 'one', label: 'Shared digest' }],
    );
    render(
      <AgentWorkflowBindCard
        agentId="agent-1"
        onBound={vi.fn()}
        strategy={{ ...strategy, brandId: undefined }}
      />,
      { wrapper: queryClientWrapper() },
    );
    expect(
      await screen.findByRole('option', { name: 'Shared digest' }),
    ).toBeVisible();
  });
  it('keeps the selected workflow when browsing another authorized page without showing opaque IDs', async () => {
    mocks.findAll.mockImplementation(async ({ page, brandId }) =>
      page === 2
        ? [
            { id: 'secret-node-42', label: '', brandId },
            { id: 'other', label: 'Hidden', brandId: 'other-brand' },
          ]
        : Array.from({ length: 12 }, (_, i) => ({
            id: `workflow-${i}`,
            brandId: 'brand-1',
            label: `Digest ${i}`,
          })),
    );
    renderCard();
    await screen.findByRole('option', { name: 'Digest 1' });
    fireEvent.click(screen.getByRole('button', { name: 'Next workflow page' }));
    expect(
      await screen.findByRole('option', { name: /Untitled workflow/ }),
    ).toBeVisible();
    expect(screen.queryByText('Hidden')).toBeNull();
    expect(screen.queryByText(/secret-node/)).toBeNull();
    expect(screen.getByRole('option', { name: 'Digest 1' })).toBeVisible();
  });
  it('keeps the override being typed when the agent is read again', () => {
    const client = createTestQueryClient();
    const wrapper = queryClientWrapper(client);
    const onBound = vi.fn();
    const { rerender } = render(
      <AgentWorkflowBindCard
        agentId="agent-1"
        onBound={onBound}
        strategy={strategy}
      />,
      { wrapper },
    );

    fireEvent.change(screen.getByLabelText('Override key 1'), {
      target: { value: 'topic typed' },
    });
    rerender(
      <AgentWorkflowBindCard
        agentId="agent-1"
        onBound={onBound}
        strategy={{ ...strategy, preferredWorkflowId: 'workflow-2' }}
      />,
    );

    expect(screen.getByLabelText('Override key 1')).toHaveValue('topic typed');
  });
});
