import '@testing-library/jest-dom/vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ScheduledConversationDialog } from './ScheduledConversationDialog';

interface SavedPayload {
  agentType?: string;
  brandId?: string;
  isEnabled?: boolean;
  label?: string;
  prompt?: string;
  schedule?: string;
  timezone?: string;
}

const backend = vi.hoisted(() => ({
  created: [] as SavedPayload[],
  failWith: null as Error | null,
  updated: {} as Record<string, SavedPayload>,
}));

vi.mock('next-intl', async () => {
  const { translateFromCatalog } = await import('@app-tests/next-intl.stub');

  return { useTranslations: translateFromCatalog };
});

vi.mock('@services/automation/scheduled-conversations.service', () => ({
  ScheduledConversationsService: {
    getInstance: () => ({
      create: async (payload: SavedPayload) => {
        if (backend.failWith) throw backend.failWith;
        backend.created.push(payload);
      },
      update: async (id: string, payload: SavedPayload) => {
        if (backend.failWith) throw backend.failWith;
        backend.updated[id] = payload;
      },
    }),
  },
}));

vi.mock('@hooks/auth/use-authed-service/use-authed-service', () => ({
  useAuthedService: (factory: (token: string) => unknown) => async () =>
    factory('test-token'),
}));

vi.mock('@services/core/logger.service', () => ({
  logger: { error: vi.fn() },
}));

vi.mock('@ui/primitives/dialog', () => ({
  Dialog: ({ children }: { children: ReactNode }) => <div>{children}</div>,
  DialogBody: ({ children }: { children: ReactNode }) => <div>{children}</div>,
  DialogContent: ({ children }: { children: ReactNode }) => (
    <div>{children}</div>
  ),
  DialogDescription: ({ children }: { children: ReactNode }) => (
    <p>{children}</p>
  ),
  DialogFooter: ({ children }: { children: ReactNode }) => (
    <div>{children}</div>
  ),
  DialogHeader: ({ children }: { children: ReactNode }) => (
    <div>{children}</div>
  ),
  DialogTitle: ({ children }: { children: ReactNode }) => <h2>{children}</h2>,
}));

// Radix Select does not open in jsdom; the trigger is all these tests read.
vi.mock('@ui/primitives/select', () => ({
  Select: ({ children }: { children: ReactNode }) => <div>{children}</div>,
  SelectContent: () => null,
  SelectItem: () => null,
  SelectTrigger: ({ children }: { children: ReactNode }) => (
    <div>{children}</div>
  ),
  SelectValue: ({ placeholder }: { placeholder?: string }) => (
    <span>{placeholder}</span>
  ),
}));

const STORED = {
  agentType: 'general',
  brandId: 'brand-1',
  id: 'conv-1',
  isEnabled: false,
  label: 'Weekly content plan',
  prompt: "Plan this week's content",
  schedule: '0 18 * * 0',
  timezone: 'Europe/Paris',
};

function renderDialog(
  props: Partial<Parameters<typeof ScheduledConversationDialog>[0]> = {},
) {
  const saved = { count: 0 };
  const closed = { count: 0 };
  render(
    <ScheduledConversationDialog
      brandId="brand-1"
      onOpenChange={(isOpen) => {
        if (!isOpen) closed.count += 1;
      }}
      onSaved={() => {
        saved.count += 1;
      }}
      {...props}
    />,
  );
  return { closed, saved };
}

describe('ScheduledConversationDialog', () => {
  beforeEach(() => {
    backend.created = [];
    backend.failWith = null;
    backend.updated = {};
  });

  it('creates a conversation on Sundays at 6:00 PM by default', async () => {
    const { closed, saved } = renderDialog();

    fireEvent.change(screen.getByLabelText('Name'), {
      target: { value: '  Weekly content plan  ' },
    });
    fireEvent.change(screen.getByLabelText('Message'), {
      target: { value: "Plan this week's content" },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));

    await waitFor(() => expect(saved.count).toBe(1));
    expect(backend.created).toEqual([
      {
        agentType: 'general',
        brandId: 'brand-1',
        isEnabled: true,
        label: 'Weekly content plan',
        prompt: "Plan this week's content",
        schedule: '0 18 * * 0',
        timezone: expect.any(String),
      },
    ]);
    expect(closed.count).toBe(1);
  });

  it('ties the message help text to the message field', () => {
    renderDialog();

    expect(screen.getByLabelText('Message')).toHaveAccessibleDescription(
      'Sent to the agent on every run.',
    );
  });

  it('asks for a name and a message before saving anything', async () => {
    renderDialog();

    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    expect(
      await screen.findByText('Give the conversation a name.'),
    ).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText('Name'), {
      target: { value: 'Plan' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    expect(
      await screen.findByText('Write the message the agent should receive.'),
    ).toBeInTheDocument();
    expect(backend.created).toEqual([]);
  });

  it('edits the stored row and keeps it paused when it was paused', async () => {
    const { saved } = renderDialog({
      conversation: STORED as Parameters<
        typeof ScheduledConversationDialog
      >[0]['conversation'],
    });

    expect(screen.getByLabelText('Name')).toHaveValue('Weekly content plan');
    fireEvent.change(screen.getByLabelText('Message'), {
      target: { value: 'Plan next week instead' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));

    await waitFor(() => expect(saved.count).toBe(1));
    expect(backend.updated).toEqual({
      'conv-1': {
        agentType: 'general',
        isEnabled: false,
        label: 'Weekly content plan',
        prompt: 'Plan next week instead',
        schedule: '0 18 * * 0',
        timezone: 'Europe/Paris',
      },
    });
    expect(backend.created).toEqual([]);
  });

  it('shows the message the API sends when the cadence is rejected', async () => {
    backend.failWith = new Error('Invalid cron expression');
    const { closed, saved } = renderDialog();

    fireEvent.change(screen.getByLabelText('Name'), {
      target: { value: 'Plan' },
    });
    fireEvent.change(screen.getByLabelText('Message'), {
      target: { value: 'Plan the week' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));

    expect(
      await screen.findByText('Invalid cron expression'),
    ).toBeInTheDocument();
    expect(saved.count).toBe(0);
    expect(closed.count).toBe(0);
  });
});
