import '@testing-library/jest-dom/vitest';
import type {
  IContentPreview,
  IWarmupAccount,
} from '@genfeedai/contracts/interfaces';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import ConciergePrivateLinks from './concierge-private-links';

const mocks = vi.hoisted(() => {
  const service = {
    createPrivateLink: vi.fn(),
    extendPrivateLink: vi.fn(),
    getWarmupAccount: vi.fn(),
    revokePrivateLink: vi.fn(),
  };
  return { ...service, getService: async () => service };
});

vi.mock('next-intl', async () => {
  const { translateFromCatalog } = await import('@app-tests/next-intl.stub');
  const translators = new Map<
    string,
    ReturnType<typeof translateFromCatalog>
  >();
  return {
    useTranslations: (namespace: string) => {
      if (!translators.has(namespace)) {
        translators.set(namespace, translateFromCatalog(namespace));
      }
      return translators.get(namespace);
    },
  };
});

// Stable identity, like the real hook: a new function each render would reload the account.
vi.mock('@hooks/auth/use-authed-service/use-authed-service', () => ({
  useAuthedService: () => mocks.getService,
}));

vi.mock('@services/admin/warmup-accounts.service', () => ({
  AdminWarmupAccountsService: { getInstance: vi.fn() },
}));

vi.mock('@services/core/logger.service', () => ({
  logger: { error: vi.fn(), info: vi.fn() },
}));

const account: IWarmupAccount = {
  auditEvents: [],
  brandId: 'brand_1',
  brandName: 'Northwind Studio',
  createdAt: '2026-06-29T10:00:00.000Z',
  diagnostics: {
    preparation: { contextReviewedAt: '2026-06-29T10:00:00.000Z' },
    steps: [],
  },
  id: 'warmup_1',
  leadEmail: 'lead@example.com',
  operatorUserId: 'operator_1',
  organizationId: 'org_1',
  organizationName: 'Northwind Studio',
  readiness: { availableCredits: 500, blockers: [], ready: true },
  status: 'PROVISIONED',
  updatedAt: '2026-06-29T10:00:00.000Z',
};

const preview: IContentPreview = {
  createdAt: '2026-06-29T10:00:00.000Z',
  ctaClickCount: 1,
  expiresAt: '2099-07-13T10:00:00.000Z',
  id: 'preview_1',
  items: [{ id: 'post_1', kind: 'POST' }],
  updatedAt: '2026-06-29T10:00:00.000Z',
  viewCount: 3,
  warmupAccountId: 'warmup_1',
};

const detail: IWarmupAccount = {
  ...account,
  draftPosts: [
    { id: 'post_1', platform: 'instagram', text: 'Spring opening hours' },
  ],
  previews: [preview],
};

function renderLinks(value: IWarmupAccount = account) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return render(
    <QueryClientProvider client={client}>
      <ConciergePrivateLinks account={value} />
    </QueryClientProvider>,
  );
}

async function open() {
  fireEvent.click(screen.getByRole('button', { name: 'Private link' }));
  await screen.findByText(/3 views/);
}

describe('ConciergePrivateLinks', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.getWarmupAccount.mockResolvedValue(detail);
  });

  it('creates a link from the ticked drafts and shows its address once', async () => {
    const url = 'https://genfeed.ai/@northwind/invite/token';
    mocks.createPrivateLink.mockResolvedValue({ ...preview, url });
    renderLinks();
    await open();
    const create = screen.getByRole('button', { name: 'Create link' });
    expect(create).toBeDisabled();

    fireEvent.click(
      screen.getByRole('checkbox', { name: 'Spring opening hours' }),
    );
    fireEvent.click(create);

    expect(await screen.findByText(url)).toBeVisible();
    expect(screen.getByRole('button', { name: 'Copy link' })).toBeVisible();
    expect(mocks.createPrivateLink).toHaveBeenCalledWith('warmup_1', {
      expiresInDays: 14,
      postIds: ['post_1'],
    });
  });

  it('shows views and claim clicks, and revokes or extends a link', async () => {
    mocks.revokePrivateLink.mockResolvedValue(preview);
    mocks.extendPrivateLink.mockResolvedValue(preview);
    renderLinks();
    await open();
    expect(screen.getByText(/1 claim click/)).toBeVisible();
    expect(screen.getByText('Active')).toBeVisible();

    fireEvent.click(screen.getByRole('button', { name: 'Extend 14 days' }));
    await waitFor(() =>
      expect(mocks.extendPrivateLink).toHaveBeenCalledWith(
        'warmup_1',
        'preview_1',
        { extendByDays: 14 },
      ),
    );

    mocks.getWarmupAccount.mockResolvedValue({
      ...detail,
      previews: [{ ...preview, revokedAt: '2026-06-30T10:00:00.000Z' }],
    });
    await waitFor(() =>
      expect(screen.getByRole('button', { name: 'Revoke' })).toBeEnabled(),
    );
    fireEvent.click(screen.getByRole('button', { name: 'Revoke' }));

    expect(await screen.findByText('Revoked')).toBeVisible();
    expect(
      screen.queryByRole('button', { name: 'Extend 14 days' }),
    ).not.toBeInTheDocument();
  });

  it('keeps the counts of a claimed workspace and offers no new link', async () => {
    renderLinks({ ...account, status: 'CLAIMED' });
    await open();

    expect(screen.getByText('Closed')).toBeVisible();
    expect(
      screen.queryByRole('button', { name: 'Create link' }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: 'Revoke' }),
    ).not.toBeInTheDocument();
  });
});
