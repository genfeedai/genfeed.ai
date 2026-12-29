import '@testing-library/jest-dom/vitest';
import { translateFromCatalog } from '@app-tests/next-intl.stub';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import AddWorkflowDialog from './AddWorkflowDialog';

const mocks = vi.hoisted(() => ({
  copyFeatured: vi.fn(),
  getService: vi.fn(),
  installSystemCatalog: vi.fn(),
  listFeatured: vi.fn(),
  listSystemCatalog: vi.fn(),
  listTemplates: vi.fn(),
  openAgentConversation: vi.fn(),
  push: vi.fn(),
  replace: vi.fn(),
  searchParams: new URLSearchParams(),
  settings: { hasOrganizationBilling: true, hasPaidModuleSubscription: true },
}));

vi.mock('next-intl', () => ({ useTranslations: translateFromCatalog }));
vi.mock('@/lib/analytics', () => ({
  ANALYTICS_EVENTS: { WORKFLOW_TEMPLATE_OPENED: 'workflow_template_opened' },
  captureAnalyticsEvent: vi.fn(),
}));
vi.mock(
  '@genfeedai/contexts/user/organization-context/organization-context',
  () => {
    const routed = {
      confirmedOrganizationId: 'org-1',
      confirmedOrganizationSlug: 'demo',
      isRouteConfirmed: true,
    };
    return { useRoutedOrganization: () => routed };
  },
);
vi.mock('@hooks/auth/use-auth-identity/use-auth-identity', () => {
  const identity = { isLoaded: true, orgId: 'org-1', userId: 'user-1' };
  return { useAuthIdentity: () => identity };
});
vi.mock('@genfeedai/contexts/user/brand-context/brand-context', () => {
  const brands = [{ id: 'brand-1', slug: 'news' }];
  return {
    useBrand: () => ({
      brands,
      isBrandScopeResolved: true,
      organizationId: 'org-1',
      settings: mocks.settings,
    }),
  };
});
vi.mock('@hooks/navigation/use-org-url', () => {
  const href = (path: string) => `/demo/news${path}`;
  const orgHref = (path: string) => `/demo/~${path}`;
  return {
    useOrgUrl: () => ({ brandSlug: 'news', href, orgHref, orgSlug: 'demo' }),
  };
});
vi.mock('@hooks/navigation/use-collection-scope/use-collection-scope', () => ({
  toBrandListParams: () => ({ brandId: 'brand-1' }),
  useCollectionScope: () => ({
    brandId: 'brand-1',
    isReady: true,
    organizationId: 'org-1',
    pageScope: 'brand',
  }),
}));
vi.mock('@hooks/auth/use-authed-service/use-authed-service', () => ({
  useAuthedService: () => mocks.getService,
}));
vi.mock(
  '@/hooks/agent/use-open-agent-conversation/use-open-agent-conversation',
  () => ({ useOpenAgentConversation: () => mocks.openAgentConversation }),
);
vi.mock('@services/core/logger.service', () => ({
  logger: { error: vi.fn(), info: vi.fn() },
}));
vi.mock('next/link', () => ({
  default: ({ children, href }: { children?: ReactNode; href: string }) => (
    <a href={href}>{children}</a>
  ),
}));
vi.mock('next/navigation', () => {
  const router = { push: mocks.push, replace: mocks.replace };
  return {
    usePathname: () => '/',
    useRouter: () => router,
    useSearchParams: () => mocks.searchParams,
  };
});

function systemEntry(index: number, overrides: Record<string, unknown> = {}) {
  return {
    canonicalId: `system-${index}`,
    description: `Makes thing ${index}.`,
    edges: [],
    family: 'content',
    icon: '',
    installable: true,
    installed: false,
    label: `Workflow ${index}`,
    nodes: [],
    ...overrides,
  };
}

const PINNED = {
  description: 'A pinned founder thread.',
  edges: [],
  featuredRank: 1,
  id: 'wf-pinned',
  inputVariables: [],
  label: 'Founder thread',
  nodes: [],
  thumbnail: null,
};

const onOpenChange = vi.fn();

function renderDialog() {
  render(<AddWorkflowDialog isOpen onOpenChange={onOpenChange} />);
  return screen.getByRole('dialog', { name: 'New workflow' });
}

const cards = () => screen.queryAllByTestId('workflow-marketplace-card');
const rows = () => screen.queryAllByTestId('workflow-marketplace-row');

describe('AddWorkflowDialog', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.getService.mockResolvedValue({
      copyFeatured: mocks.copyFeatured,
      installSystemCatalog: mocks.installSystemCatalog,
      listFeatured: mocks.listFeatured,
      listSystemCatalog: mocks.listSystemCatalog,
      listTemplates: mocks.listTemplates,
    });
    mocks.listTemplates.mockResolvedValue([]);
    mocks.listFeatured.mockResolvedValue([PINNED]);
    mocks.listSystemCatalog.mockResolvedValue(
      [1, 2, 3, 4, 5, 6].map((index) => systemEntry(index)),
    );
  });

  it('leads with the pinned workflows and lists the rest once each', async () => {
    renderDialog();

    await waitFor(() => expect(cards()).toHaveLength(1));
    expect(within(cards()[0]).getByText('Founder thread')).toBeInTheDocument();
    expect(rows()).toHaveLength(6);
    expect(
      screen.getByRole('link', { name: 'Browse all templates' }),
    ).toHaveAttribute('href', '/demo/news/automation/workflows/templates');
  });

  it('features the top of the catalog when nothing is pinned', async () => {
    mocks.listFeatured.mockResolvedValue([]);
    renderDialog();

    await waitFor(() => expect(cards()).toHaveLength(4));
    expect(rows()).toHaveLength(2);
    const featured = cards().map((card) => card.textContent);
    for (const row of rows()) {
      expect(featured).not.toContain(row.textContent);
    }
  });

  it('installs a workflow and keeps the Library in history', async () => {
    mocks.installSystemCatalog.mockResolvedValue({ id: 'wf-new' });
    renderDialog();
    await waitFor(() => expect(rows()).toHaveLength(6));

    await userEvent.click(within(rows()[0]).getByRole('button'));

    await waitFor(() =>
      expect(mocks.push).toHaveBeenCalledWith(
        expect.stringContaining('/automation/workflows/wf-new'),
      ),
    );
    expect(mocks.replace).not.toHaveBeenCalled();
  });

  it('searches every workflow in one list and recovers from no match', async () => {
    renderDialog();
    await waitFor(() => expect(rows()).toHaveLength(6));
    const search = screen.getByPlaceholderText('Search templates');

    await userEvent.type(search, 'founder');
    await waitFor(() => expect(rows()).toHaveLength(1));
    expect(cards()).toHaveLength(0);
    expect(within(rows()[0]).getByText('Founder thread')).toBeInTheDocument();

    await userEvent.type(search, 'zzz');
    await waitFor(() => expect(rows()).toHaveLength(0));
    await userEvent.click(
      screen.getByRole('button', { name: 'Clear filters' }),
    );
    await waitFor(() => expect(rows()).toHaveLength(6));
  });

  it('explains a refused install and stops offering what the plan excludes', async () => {
    mocks.installSystemCatalog.mockRejectedValueOnce({
      errors: [
        {
          code: 'ORGANIZATION_MODULE_SUBSCRIPTION_REQUIRED',
          detail: 'Automation requires an active paid subscription.',
          status: '403',
          title: 'Active subscription required',
        },
      ],
    });
    renderDialog();
    await waitFor(() => expect(rows()).toHaveLength(6));
    await userEvent.click(within(rows()[0]).getByRole('button'));

    expect(
      await screen.findByRole('link', { name: 'Manage subscription' }),
    ).toBeInTheDocument();
    for (const item of [...cards(), ...rows()]) {
      expect(within(item).queryByRole('button')).not.toBeInTheDocument();
    }
    expect(mocks.push).not.toHaveBeenCalled();
  });

  it('keeps what loaded, names what failed and retries it', async () => {
    mocks.listFeatured.mockRejectedValueOnce(new Error('down'));
    renderDialog();

    const alert = await screen.findByRole('alert');
    expect(cards().length + rows().length).toBe(6);

    await userEvent.click(within(alert).getByRole('button'));
    await waitFor(() =>
      expect(within(cards()[0]).getByText('Founder thread')).toBeVisible(),
    );
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  it('starts from scratch in the blank editor or in the conversation', async () => {
    const dialog = renderDialog();

    expect(
      within(dialog).getByRole('link', { name: 'Start from scratch' }),
    ).toHaveAttribute('href', '/demo/news/automation/workflows/new');

    await userEvent.click(
      within(dialog).getByRole('button', { name: 'Describe in chat' }),
    );
    expect(onOpenChange).toHaveBeenCalledWith(false);
    expect(mocks.openAgentConversation).toHaveBeenCalledWith(
      expect.stringContaining('brand-1'),
    );
  });
});
