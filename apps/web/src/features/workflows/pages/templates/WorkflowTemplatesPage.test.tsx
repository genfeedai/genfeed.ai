import {
  ContextSidebarOutlet,
  ContextSidebarProvider,
} from '@contexts/ui/context-sidebar-context';
import '@testing-library/jest-dom/vitest';
import { translateFromCatalog } from '@app-tests/next-intl.stub';
import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { type ReactNode, StrictMode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type {
  FeaturedWorkflow,
  WorkflowTemplate,
} from '@/features/workflows/services/workflow-api';
import WorkflowTemplatesPage from './WorkflowTemplatesPage';
import { cadenceLabel, categoryLabel } from './workflow-template-catalog';

type Translator = (
  key: string,
  values?: Record<string, string | number>,
) => string;

const mocks = vi.hoisted(() => ({
  settings: { hasOrganizationBilling: true, hasPaidModuleSubscription: true },
  capture: vi.fn(),
  routed: {
    isRouteConfirmed: true,
    confirmedOrganizationId: 'org-1',
    confirmedOrganizationSlug: 'demo',
  },
  auth: { isLoaded: true, userId: 'user-1', orgId: 'org-1' },
  brand: {
    organizationId: 'org-1',
    isBrandScopeResolved: true,
    brands: [{ id: 'brand-1', slug: 'FUDNEWS' }],
  },
  route: { orgSlug: 'demo', brandSlug: 'FUDNEWS' },
  copyFeatured: vi.fn(),
  create: vi.fn(),
  getService: vi.fn(),
  href: vi.fn((path: string) => `/demo/FUDNEWS${path}`),
  installSystemCatalog: vi.fn(),
  list: vi.fn(),
  listFeatured: vi.fn(),
  listSystemCatalog: vi.fn(),
  listTemplates: vi.fn(),
  replace: vi.fn(),
  /** Replaces `getService` to model an auth scope change. */
  scopedGetService: null as null | ReturnType<typeof vi.fn>,
  searchParams: new URLSearchParams(),
  useTranslations: vi.fn(),
}));

vi.mock('@/lib/analytics', () => ({
  captureAnalyticsEvent: mocks.capture,
  ANALYTICS_EVENTS: { WORKFLOW_TEMPLATE_OPENED: 'workflow_template_opened' },
}));
vi.mock(
  '@genfeedai/contexts/user/organization-context/organization-context',
  () => ({ useRoutedOrganization: () => mocks.routed }),
);
vi.mock('@hooks/auth/use-auth-identity/use-auth-identity', () => ({
  useAuthIdentity: () => mocks.auth,
}));
vi.mock('@genfeedai/contexts/user/brand-context/brand-context', () => ({
  useBrand: () => ({ ...mocks.brand, settings: mocks.settings }),
}));

vi.mock('next-intl', () => ({
  useTranslations: (namespace: string) => mocks.useTranslations(namespace),
}));

/**
 * Models a locale switch: the real catalog with some messages replaced, and a
 * new translator identity per namespace, as next-intl hands out on a change.
 */
function translateWithOverrides(overrides: Record<string, string>) {
  const translators = new Map<string, Translator>();
  return (namespace: string): Translator => {
    const cached = translators.get(namespace);
    if (cached) {
      return cached;
    }
    const base = translateFromCatalog(namespace);
    const translator: Translator = (key, values) =>
      overrides[`${namespace}.${key}`] ?? base(key, values);
    translators.set(namespace, translator);
    return translator;
  };
}

const POST_HARD_CUT_TEMPLATE = {
  category: 'social',
  changeSummary: 'Uses action-backed workflow nodes.',
  description: 'Post to every social channel at once.',
  edges: [],
  icon: '',
  id: 'tpl-1',
  name: 'Social blast',
  nodes: [
    {
      data: {
        config: { actionId: 'social.publish' },
        label: 'Publish social post',
      },
      id: 'publish-social-post',
      position: { x: 0, y: 0 },
      type: 'genfeedAction',
    },
  ],
  version: 1,
} satisfies WorkflowTemplate;

/** A workflow a superadmin pinned to Featured (#5511). */
const PINNED_WORKFLOW = {
  description: 'A pinned founder thread.',
  edges: [],
  featuredRank: 1,
  id: 'wf-pinned',
  inputVariables: [],
  label: 'Founder thread',
  nodes: POST_HARD_CUT_TEMPLATE.nodes,
  thumbnail: null,
} satisfies FeaturedWorkflow;

vi.mock('@hooks/navigation/use-org-url', () => ({
  useOrgUrl: () => ({
    href: mocks.href,
    orgHref: (path: string) => `/demo/~${path}`,
    ...mocks.route,
  }),
}));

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
  useAuthedService: () => mocks.scopedGetService ?? mocks.getService,
}));

vi.mock('@services/core/logger.service', () => ({
  logger: { error: vi.fn(), info: vi.fn() },
}));

vi.mock('@ui/layout/container/Container', () => ({
  default: ({
    children,
    headerTabs,
    leading,
    refresh,
    right,
  }: {
    children?: ReactNode;
    headerTabs?: { tabs?: Array<{ href?: string; label: string }> };
    leading?: ReactNode;
    refresh?: ReactNode;
    right?: ReactNode;
  }) => (
    <main>
      <header data-testid="section-topbar">
        {headerTabs?.tabs?.map((tab) => (
          <a key={tab.label} href={tab.href}>
            {tab.label}
          </a>
        ))}
        {leading}
        {refresh}
        {right}
      </header>
      {children}
    </main>
  ),
}));

vi.mock('@ui/layout/section-topbar/SectionTopbar', () => ({
  default: ({
    actions,
    leading,
  }: {
    actions?: ReactNode;
    leading?: ReactNode;
  }) => (
    <header data-testid="section-topbar">
      {leading}
      {actions}
    </header>
  ),
}));

vi.mock('@ui/primitives/searchbar', () => ({
  default: ({ placeholder }: { placeholder?: string }) => (
    <input placeholder={placeholder} />
  ),
}));

vi.mock('@ui/primitives/select', () => ({
  Select: ({ children }: { children?: ReactNode }) => <div>{children}</div>,
  SelectContent: ({ children }: { children?: ReactNode }) => (
    <div>{children}</div>
  ),
  SelectItem: ({ children }: { children?: ReactNode }) => <div>{children}</div>,
  SelectTrigger: ({
    children,
    'aria-label': ariaLabel,
  }: {
    children?: ReactNode;
    'aria-label'?: string;
  }) => (
    <button type="button" aria-label={ariaLabel}>
      {children}
    </button>
  ),
  SelectValue: () => null,
}));

vi.mock('next/link', () => ({
  default: ({
    children,
    href,
  }: {
    children?: React.ReactNode;
    href: string;
  }) => <a href={href}>{children}</a>,
}));

vi.mock('next/navigation', () => ({
  usePathname: () => '/',
  useRouter: () => ({ replace: mocks.replace }),
  useSearchParams: () => mocks.searchParams,
}));

const DAILY_DIGEST_ENTRY = {
  canonicalId: 'system-1',
  nodes: POST_HARD_CUT_TEMPLATE.nodes,
  edges: POST_HARD_CUT_TEMPLATE.edges,
  description: 'App-owned automation.',
  family: 'content',
  icon: '',
  installable: true,
  installed: false,
  label: 'Daily digest',
};

/** Every `category` the API's workflow templates ship. */
const CATALOG_CATEGORIES = [
  'ads',
  'agents',
  'analytics',
  'automation',
  'batch',
  'campaigns',
  'content',
  'editing',
  'entertainment',
  'generation',
  'integration',
  'launch',
  'real-estate',
  'routines',
  'social',
  'trends',
  'video',
];

function allSection(name = 'All templates') {
  return screen.getByRole('region', { name });
}

function featuredSection() {
  return screen.getByRole('region', { name: 'Featured' });
}

function categoryColumn() {
  return screen.getByRole('navigation', { name: 'Browse by type' });
}

/** The category rows' labels, without their counts. */
function categoryLabels() {
  return within(categoryColumn())
    .getAllByRole('button')
    .map((row) => row.getAttribute('aria-label'));
}

function activeCategory() {
  return within(categoryColumn())
    .getAllByRole('button', { current: 'page' })
    .map((row) => row.getAttribute('aria-label'));
}

function digestRow() {
  const row = within(allSection())
    .getAllByTestId('workflow-template-card')
    .find((candidate) => within(candidate).queryByText('Daily digest'));
  if (!row) {
    throw new Error('Daily digest row not rendered');
  }
  return row;
}

/** Visible links and buttons, named the way assistive tech announces them. */
function visibleActions(container: HTMLElement) {
  return [
    ...within(container).queryAllByRole('link'),
    ...within(container).queryAllByRole('button'),
  ].map((element) => element.getAttribute('aria-label') ?? element.textContent);
}

async function renderLoadedPage() {
  const view = render(<WorkflowTemplatesPage />);
  await waitFor(() => {
    expect(within(allSection()).getByText('Social blast')).toBeInTheDocument();
    expect(within(allSection()).getByText('Daily digest')).toBeInTheDocument();
  });
  return view;
}

function renderWithSidebar() {
  return render(
    <ContextSidebarProvider>
      <WorkflowTemplatesPage />
      <ContextSidebarOutlet />
    </ContextSidebarProvider>,
  );
}

async function openOverflow(container: HTMLElement) {
  const user = userEvent.setup();
  const trigger = within(container).getByRole('button', {
    name: 'More actions',
  });
  trigger.focus();
  await user.keyboard('{Enter}');
  return { menu: await screen.findByRole('menu'), trigger, user };
}

describe('WorkflowTemplatesPage', () => {
  beforeEach(() => {
    vi.stubGlobal(
      'ResizeObserver',
      class {
        disconnect() {}
        observe() {}
        unobserve() {}
      },
    );
    vi.clearAllMocks();
    mocks.settings.hasPaidModuleSubscription = true;
    window.sessionStorage.clear();
    mocks.routed = {
      isRouteConfirmed: true,
      confirmedOrganizationId: 'org-1',
      confirmedOrganizationSlug: 'demo',
    };
    mocks.auth = { isLoaded: true, userId: 'user-1', orgId: 'org-1' };
    mocks.brand = {
      organizationId: 'org-1',
      isBrandScopeResolved: true,
      brands: [{ id: 'brand-1', slug: 'FUDNEWS' }],
    };
    mocks.route = { orgSlug: 'demo', brandSlug: 'FUDNEWS' };
    mocks.scopedGetService = null;
    mocks.searchParams = new URLSearchParams();
    mocks.useTranslations.mockImplementation(translateFromCatalog);
    mocks.listTemplates.mockResolvedValue([POST_HARD_CUT_TEMPLATE]);
    mocks.listFeatured.mockResolvedValue([PINNED_WORKFLOW]);
    mocks.copyFeatured.mockResolvedValue({ id: 'wf-copy' });
    mocks.list.mockResolvedValue([]);
    mocks.listSystemCatalog.mockResolvedValue([DAILY_DIGEST_ENTRY]);
    mocks.installSystemCatalog.mockResolvedValue({ id: 'wf-installed' });
    mocks.create.mockResolvedValue({ id: 'wf-created' });
    mocks.getService.mockResolvedValue({
      copyFeatured: mocks.copyFeatured,
      create: mocks.create,
      installSystemCatalog: mocks.installSystemCatalog,
      list: mocks.list,
      listFeatured: mocks.listFeatured,
      listSystemCatalog: mocks.listSystemCatalog,
      listTemplates: mocks.listTemplates,
    });
  });

  it('keeps search and filters mounted while templates are still loading', async () => {
    let resolveTemplates: (value: unknown[]) => void = () => {};
    mocks.listTemplates.mockReturnValue(
      new Promise((resolve) => {
        resolveTemplates = resolve;
      }),
    );

    render(<WorkflowTemplatesPage />);

    expect(screen.getByPlaceholderText('Search templates')).toBeInTheDocument();
    expect(
      screen.getByRole('button', { name: /^Filters/ }),
    ).toBeInTheDocument();
    expect(screen.queryByRole('combobox')).not.toBeInTheDocument();
    expect(screen.getByTestId('templates-content')).toBeInTheDocument();
    expect(
      screen.queryByRole('region', { name: 'Featured' }),
    ).not.toBeInTheDocument();

    resolveTemplates([]);
    await waitFor(() => {
      expect(screen.getByTestId('templates-content')).toBeInTheDocument();
    });
  });

  it('keeps pins and the gallery with compact category filters', async () => {
    await renderLoadedPage();

    expect(
      screen.getAllByRole('heading', { level: 2 }).map((h) => h.textContent),
    ).toEqual(['Featured', 'All templates']);
  });

  it('reloads every template source from the Refresh button', async () => {
    await renderLoadedPage();
    mocks.listTemplates.mockClear();
    mocks.listFeatured.mockClear();
    mocks.listSystemCatalog.mockClear();

    await userEvent.click(screen.getByRole('button', { name: 'Refresh' }));

    await waitFor(() => {
      expect(mocks.listTemplates).toHaveBeenCalledTimes(1);
    });
    expect(mocks.listFeatured).toHaveBeenCalledTimes(1);
    expect(mocks.listSystemCatalog).toHaveBeenCalledTimes(1);
  });

  it('features the admin-pinned workflows, never catalog entries (#5511)', async () => {
    await renderLoadedPage();
    const featured = featuredSection();
    expect(within(featured).getByText('Founder thread')).toBeInTheDocument();
    expect(
      within(featured).queryByText('Social blast'),
    ).not.toBeInTheDocument();
    expect(
      within(featured).queryByText('Daily digest'),
    ).not.toBeInTheDocument();
    expect(
      within(featured).getByRole('img', {
        name: 'Founder thread workflow diagram',
      }),
    ).toBeInTheDocument();
    expect(
      within(allSection()).queryByText('Founder thread'),
    ).not.toBeInTheDocument();
  });

  it('previews a pinned workflow by its thumbnail, else by its graph (#5498)', async () => {
    mocks.listFeatured.mockResolvedValue([
      {
        ...PINNED_WORKFLOW,
        thumbnail: 'https://cdn.example.com/examples/founder-thread.png',
      },
      {
        ...PINNED_WORKFLOW,
        featuredRank: 2,
        id: 'wf-graph-only',
        label: 'Graph only',
      },
    ]);
    await renderLoadedPage();

    await waitFor(() => {
      expect(
        within(featuredSection()).getAllByTestId('workflow-template-card'),
      ).toHaveLength(2);
    });
    const [exampleCard, graphCard] = within(featuredSection()).getAllByTestId(
      'workflow-template-card',
    );
    expect(
      within(exampleCard as HTMLElement).getByRole('img', {
        name: 'Example output from Founder thread',
      }),
    ).toHaveAttribute(
      'src',
      'https://cdn.example.com/examples/founder-thread.png',
    );
    expect(
      within(graphCard as HTMLElement).getByRole('img', {
        name: 'Graph only workflow diagram',
      }),
    ).toBeInTheDocument();
  });

  it('shows Featured in pin order', async () => {
    mocks.listFeatured.mockResolvedValue([
      { ...PINNED_WORKFLOW, id: 'wf-first', label: 'First pin' },
      { ...PINNED_WORKFLOW, featuredRank: 2, id: 'wf-second', label: null },
    ]);
    await renderLoadedPage();
    await waitFor(() => {
      expect(
        within(featuredSection())
          .getAllByTestId('workflow-template-card')
          .map((card) => within(card).getByRole('heading').textContent),
      ).toEqual(['First pin', 'Untitled workflow']);
    });
  });

  it('hides Featured when nothing is pinned and no template is showcased', async () => {
    mocks.listFeatured.mockResolvedValue([]);
    await renderLoadedPage();
    expect(
      screen.queryByRole('region', { name: 'Featured' }),
    ).not.toBeInTheDocument();
    expect(
      screen.getAllByRole('heading', { level: 2 }).map((h) => h.textContent),
    ).toEqual(['All templates']);
  });

  it('shows the code showcase in rank order when nothing is pinned', async () => {
    mocks.listFeatured.mockResolvedValue([]);
    mocks.listTemplates.mockResolvedValue([
      { ...POST_HARD_CUT_TEMPLATE, id: 'plain', name: 'Plain template' },
      {
        ...POST_HARD_CUT_TEMPLATE,
        featuredRank: 2,
        id: 'second',
        name: 'Second showcase',
      },
      {
        ...POST_HARD_CUT_TEMPLATE,
        featuredRank: 1,
        id: 'first',
        name: 'First showcase',
      },
      {
        ...POST_HARD_CUT_TEMPLATE,
        id: 'system-1',
        name: 'Digest template duplicate',
      },
    ]);
    render(<WorkflowTemplatesPage />);

    const all = await screen.findByRole('region', { name: 'All templates' });
    expect(await within(all).findByText('First showcase')).toBeVisible();
    expect(screen.getAllByText('First showcase')).toHaveLength(1);
    expect(
      within(all).getAllByRole('link', { name: 'Use template' })[0],
    ).toHaveAttribute(
      'href',
      '/demo/FUDNEWS/automation/workflows/templates?template=first',
    );
    expect(mocks.copyFeatured).not.toHaveBeenCalled();

    expect(
      within(allSection())
        .getAllByTestId('workflow-template-card')
        .map((row) => within(row).getByRole('heading').textContent),
    ).toEqual([
      'First showcase',
      'Second showcase',
      'Plain template',
      'Daily digest',
    ]);
    expect(
      within(allSection()).queryByText('Digest template duplicate'),
    ).not.toBeInTheDocument();
  });

  it('keeps admin pins ahead of the code showcase', async () => {
    mocks.listTemplates.mockResolvedValue([
      {
        ...POST_HARD_CUT_TEMPLATE,
        featuredRank: 1,
        name: 'Code showcase',
      },
    ]);
    render(<WorkflowTemplatesPage />);

    await waitFor(() => {
      expect(
        within(featuredSection()).getByText('Founder thread'),
      ).toBeInTheDocument();
    });
    expect(
      within(featuredSection()).queryByText('Code showcase'),
    ).not.toBeInTheDocument();
    expect(within(allSection()).getByText('Code showcase')).toBeInTheDocument();
  });

  it('copies a Featured workflow into the organization and opens the copy', async () => {
    const user = userEvent.setup();
    await renderLoadedPage();

    await user.click(
      within(featuredSection()).getByRole('button', { name: 'Use template' }),
    );

    await waitFor(() => {
      expect(mocks.replace).toHaveBeenCalledWith(
        '/demo/FUDNEWS/automation/workflows/wf-copy',
      );
    });
    expect(mocks.copyFeatured).toHaveBeenCalledWith('wf-pinned');
    expect(mocks.create).not.toHaveBeenCalled();
    expect(mocks.installSystemCatalog).not.toHaveBeenCalled();
  });

  it('keeps the viewer on the page when copying a Featured workflow fails', async () => {
    const user = userEvent.setup();
    mocks.copyFeatured.mockRejectedValueOnce(new Error('Copy refused'));
    await renderLoadedPage();

    await user.click(
      within(featuredSection()).getByRole('button', { name: 'Use template' }),
    );

    expect(await screen.findByText('Copy refused')).toBeInTheDocument();
    expect(mocks.replace).not.toHaveBeenCalled();
    expect(
      within(featuredSection()).getByRole('button', { name: 'Use template' }),
    ).toBeEnabled();
  });

  it('scopes a Featured load failure to Featured, with its own retry', async () => {
    const user = userEvent.setup();
    mocks.listFeatured.mockRejectedValueOnce(new Error('featured down'));
    await renderLoadedPage();

    const alert = within(featuredSection()).getByRole('alert');
    expect(alert).toHaveTextContent('Featured workflows could not be loaded.');
    expect(within(allSection()).queryByRole('alert')).toBeNull();

    await user.click(within(alert).getByRole('button', { name: 'Retry' }));

    await waitFor(() => {
      expect(
        within(featuredSection()).getByText('Founder thread'),
      ).toBeInTheDocument();
    });
    expect(mocks.listFeatured).toHaveBeenCalledTimes(2);
    expect(mocks.listTemplates).toHaveBeenCalledTimes(1);
    expect(mocks.listSystemCatalog).toHaveBeenCalledTimes(1);
  });

  it('hides the category column when the catalog has a single type', async () => {
    mocks.listSystemCatalog.mockResolvedValue([]);
    render(<WorkflowTemplatesPage />);
    await waitFor(() => {
      expect(
        within(allSection()).getByText('Social blast'),
      ).toBeInTheDocument();
    });

    expect(
      screen.queryByRole('navigation', { name: 'Browse by type' }),
    ).not.toBeInTheDocument();
  });

  it('renders no sections and one empty state for an empty catalog', async () => {
    mocks.listTemplates.mockResolvedValue([]);
    mocks.listSystemCatalog.mockResolvedValue([]);
    mocks.listFeatured.mockResolvedValue([]);
    render(<WorkflowTemplatesPage />);

    expect(
      await screen.findByText('No workflow templates are available yet.'),
    ).toBeInTheDocument();
    // The empty state's own title is the only level-2 heading: no sections.
    expect(
      screen.getAllByRole('heading', { level: 2 }).map((h) => h.textContent),
    ).toEqual(['No workflow templates are available yet.']);
  });

  it('renders catalog and templates without mixing in the saved library', async () => {
    await renderLoadedPage();

    const all = allSection();
    expect(within(all).getByText('Daily digest')).toBeInTheDocument();
    expect(screen.queryByText('My pipeline')).not.toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Library' })).toHaveAttribute(
      'href',
      '/demo/FUDNEWS/automation/workflows',
    );
    expect(screen.getByRole('link', { name: 'Templates' })).toHaveAttribute(
      'href',
      '/demo/FUDNEWS/automation/workflows/templates',
    );
    expect(
      within(all).getByRole('link', { name: 'Use template' }),
    ).toHaveAttribute(
      'href',
      '/demo/FUDNEWS/automation/workflows/templates?template=tpl-1',
    );
    expect(screen.queryByText('1 steps')).not.toBeInTheDocument();
    expect(screen.getAllByTestId('section-topbar')).toHaveLength(1);
  });

  it('shows each template as a masonry picture that opens its details', async () => {
    const user = userEvent.setup();
    renderWithSidebar();
    await waitFor(() => expect(digestRow()).toBeInTheDocument());

    const tiles = within(allSection()).getAllByTestId('workflow-template-card');
    expect(tiles).toHaveLength(2);
    for (const tile of tiles) {
      expect(tile.closest('.masonry-item')).not.toBeNull();
    }

    await user.click(within(digestRow()).getByRole('heading'));
    const panel = await screen.findByTestId('workflow-template-details-panel');
    expect(within(panel).getByText('App-owned automation.')).toBeVisible();
    expect(screen.queryByRole('button', { name: /^(List|Grid)$/ })).toBeNull();
  });

  it('filters All from the category column and clears from its All row', async () => {
    const user = userEvent.setup();
    await renderLoadedPage();

    expect(categoryLabels()).toEqual([
      'All categories',
      'Content',
      'Social Media',
    ]);
    expect(activeCategory()).toEqual(['All categories']);

    await user.click(
      within(categoryColumn()).getByRole('button', { name: 'Social Media' }),
    );

    expect(screen.queryByText('Founder thread')).toBeNull();
    expect(
      screen.getByTestId('workflow-template-result-count'),
    ).toHaveTextContent('1 template');
    const social = allSection('Social Media');
    expect(within(social).getByText('Social blast')).toBeInTheDocument();
    expect(within(social).queryByText('Daily digest')).not.toBeInTheDocument();
    expect(
      screen.queryByRole('region', { name: 'All templates' }),
    ).not.toBeInTheDocument();
    expect(activeCategory()).toEqual(['Social Media']);

    await user.click(
      within(categoryColumn()).getByRole('button', { name: 'All categories' }),
    );
    expect(
      screen.getByTestId('workflow-template-result-count'),
    ).toHaveTextContent('3 templates');
    expect(within(allSection()).getByText('Daily digest')).toBeInTheDocument();
    expect(activeCategory()).toEqual(['All categories']);
  });

  it('offers categories only in the column, not in the Filters menu', async () => {
    const user = userEvent.setup();
    await renderLoadedPage();

    await user.click(screen.getByRole('button', { name: /Filters/ }));

    expect(await screen.findByText('Source')).toBeInTheDocument();
    expect(screen.queryByText('Category')).not.toBeInTheDocument();
  });

  it('filters by category from the keyboard', async () => {
    const user = userEvent.setup();
    await renderLoadedPage();

    within(categoryColumn()).getByRole('button', { name: 'Content' }).focus();
    await user.keyboard('{Enter}');

    expect(activeCategory()).toEqual(['Content']);
    const content = allSection('Content');
    expect(within(content).getByText('Daily digest')).toBeInTheDocument();
    expect(within(content).queryByText('Social blast')).not.toBeInTheDocument();
  });

  it('keeps preview separate from the primary install action', async () => {
    const user = userEvent.setup();
    await renderLoadedPage();

    // Only a template that can be installed without opening it has a menu.
    expect(visibleActions(digestRow())).toEqual([
      'Preview Daily digest',
      'Use template',
      'More actions',
    ]);
    const featuredCards = within(featuredSection()).getAllByTestId(
      'workflow-template-card',
    );
    expect(featuredCards.map(visibleActions)).toEqual([
      ['Preview Founder thread', 'Use template'],
    ]);

    expect(
      screen.queryByRole('button', { name: 'Install' }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: 'View details' }),
    ).not.toBeInTheDocument();
  });

  it('keeps the description off the tile', async () => {
    await renderLoadedPage();

    expect(
      screen.queryByText(PINNED_WORKFLOW.description),
    ).not.toBeInTheDocument();
    expect(screen.queryByText('App-owned automation.')).not.toBeInTheDocument();
  });

  it('keeps the overflow closed until the keyboard opens it', async () => {
    await renderLoadedPage();

    expect(screen.queryByRole('menu')).not.toBeInTheDocument();

    const { menu, trigger, user } = await openOverflow(digestRow());

    expect(
      within(menu)
        .getAllByRole('menuitem')
        .map((item) => item.textContent),
    ).toEqual(['Install']);

    await user.keyboard('{Escape}');
    await waitFor(() =>
      expect(screen.queryByRole('menu')).not.toBeInTheDocument(),
    );
    expect(trigger).toHaveFocus();
  });

  it('opens a catalog template from Use template', async () => {
    const user = userEvent.setup();
    await renderLoadedPage();

    await user.click(
      within(digestRow()).getByRole('button', { name: 'Use template' }),
    );

    await waitFor(() => {
      expect(mocks.replace).toHaveBeenCalledWith(
        '/demo/FUDNEWS/automation/workflows/wf-installed',
      );
    });
    expect(mocks.installSystemCatalog).toHaveBeenCalledWith('system-1');
  });

  it('installs from the overflow without leaving the page', async () => {
    await renderLoadedPage();

    const row = digestRow();
    const { menu, user } = await openOverflow(row);
    await user.click(within(menu).getByRole('menuitem', { name: 'Install' }));

    await waitFor(() => {
      expect(mocks.installSystemCatalog).toHaveBeenCalledWith('system-1');
    });
    expect(mocks.replace).not.toHaveBeenCalled();
    await waitFor(() => {
      expect(
        within(row).getByRole('link', { name: 'Use template' }),
      ).toHaveAttribute(
        'href',
        '/demo/FUDNEWS/automation/workflows/wf-installed',
      );
    });
  });

  it('keeps Install inert in the overflow while that template installs', async () => {
    let resolveInstall: (value: { id: string }) => void = () => {};
    mocks.installSystemCatalog.mockReturnValue(
      new Promise((resolve) => {
        resolveInstall = resolve;
      }),
    );
    const user = userEvent.setup();
    await renderLoadedPage();

    await user.click(
      within(digestRow()).getByRole('button', { name: 'Use template' }),
    );
    expect(
      within(digestRow()).getByRole('button', { name: 'Installing…' }),
    ).toBeDisabled();

    const { menu } = await openOverflow(digestRow());
    const installItem = within(menu).getByRole('menuitem', { name: 'Install' });
    expect(installItem).toHaveAttribute('aria-disabled', 'true');

    installItem.click();
    expect(mocks.installSystemCatalog).toHaveBeenCalledTimes(1);

    resolveInstall({ id: 'wf-installed' });
    await waitFor(() => {
      expect(mocks.replace).toHaveBeenCalledWith(
        '/demo/FUDNEWS/automation/workflows/wf-installed',
      );
    });
  });

  it('opens template details in the right sidebar from the keyboard', async () => {
    const user = userEvent.setup();
    renderWithSidebar();
    await waitFor(() => expect(digestRow()).toBeInTheDocument());

    within(digestRow())
      .getByRole('button', { name: 'Preview Daily digest' })
      .focus();
    await user.keyboard('{Enter}');

    const panel = await screen.findByTestId('workflow-template-details-panel');
    expect(within(panel).getByText('App-owned automation.')).toBeVisible();
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('keeps the official catalog when templates fail, with a scoped retry', async () => {
    const user = userEvent.setup();
    mocks.listTemplates.mockRejectedValueOnce(new Error('templates down'));
    render(<WorkflowTemplatesPage />);

    await waitFor(() => {
      expect(
        within(allSection()).getByText('Daily digest'),
      ).toBeInTheDocument();
    });
    // Featured reads admin pins, not starter templates (#5511).
    expect(within(featuredSection()).queryByRole('alert')).toBeNull();

    const alert = within(allSection()).getByRole('alert');
    expect(alert).toHaveTextContent('Starter templates could not be loaded.');
    expect(
      screen.queryByText('No workflow templates are available yet.'),
    ).not.toBeInTheDocument();

    await user.click(within(alert).getByRole('button', { name: 'Retry' }));

    await waitFor(() => {
      expect(
        within(allSection()).getByText('Social blast'),
      ).toBeInTheDocument();
    });
    expect(within(allSection()).queryByRole('alert')).toBeNull();
    expect(mocks.listTemplates).toHaveBeenCalledTimes(2);
    expect(mocks.listSystemCatalog).toHaveBeenCalledTimes(1);
  });

  it('keeps Featured available when the official catalog fails', async () => {
    const user = userEvent.setup();
    mocks.listSystemCatalog.mockRejectedValueOnce(new Error('catalog down'));
    render(<WorkflowTemplatesPage />);

    await waitFor(() => {
      expect(
        within(allSection()).getByText('Social blast'),
      ).toBeInTheDocument();
    });

    expect(
      within(featuredSection()).getByText('Founder thread'),
    ).toBeInTheDocument();
    expect(within(featuredSection()).queryByRole('alert')).toBeNull();
    const catalogAlert = within(allSection()).getByRole('alert');
    expect(catalogAlert).toHaveTextContent(
      'Official workflows could not be loaded.',
    );
    await user.click(
      within(catalogAlert).getByRole('button', { name: 'Retry' }),
    );
    await waitFor(() => {
      expect(
        within(allSection()).getByText('Daily digest'),
      ).toBeInTheDocument();
    });
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    expect(within(allSection()).getByText('Social blast')).toBeInTheDocument();
    expect(mocks.listSystemCatalog).toHaveBeenCalledTimes(2);
    expect(mocks.listTemplates).toHaveBeenCalledTimes(1);
  });

  it('shows section errors instead of an empty catalog when every request fails', async () => {
    const user = userEvent.setup();
    mocks.listTemplates.mockRejectedValueOnce(new Error('templates down'));
    mocks.listSystemCatalog.mockRejectedValueOnce(new Error('catalog down'));
    mocks.listFeatured.mockRejectedValueOnce(new Error('featured down'));
    render(<WorkflowTemplatesPage />);

    const allAlert = await within(allSection()).findByRole('alert');
    expect(allAlert).toHaveTextContent('Templates could not be loaded.');
    expect(within(featuredSection()).getByRole('alert')).toHaveTextContent(
      'Featured workflows could not be loaded.',
    );
    expect(
      screen.queryByText('No workflow templates are available yet.'),
    ).not.toBeInTheDocument();

    await user.click(within(allAlert).getByRole('button', { name: 'Retry' }));

    await waitFor(() => {
      expect(
        within(allSection()).getByText('Social blast'),
      ).toBeInTheDocument();
      expect(
        within(allSection()).getByText('Daily digest'),
      ).toBeInTheDocument();
    });
    expect(within(allSection()).queryByRole('alert')).toBeNull();
    // The catalog retry leaves Featured to its own retry.
    expect(mocks.listFeatured).toHaveBeenCalledTimes(1);
  });

  it('localizes category and cadence labels and follows translation changes', async () => {
    const user = userEvent.setup();
    mocks.listTemplates.mockResolvedValue([
      { ...POST_HARD_CUT_TEMPLATE, schedule: '0 9 * * 1-5' },
    ]);
    const { rerender } = renderWithSidebar();
    await waitFor(() => expect(digestRow()).toBeInTheDocument());
    await user.click(within(allSection()).getByText('Social blast'));

    const panel = await screen.findByTestId('workflow-template-details-panel');
    expect(within(panel).getByText('Social Media')).toBeInTheDocument();
    expect(within(panel).getByText('Weekdays at 9:00 AM')).toBeInTheDocument();

    mocks.useTranslations.mockImplementation(
      translateWithOverrides({
        'pages.workflows.templates.cadences.weekdaysMorning':
          'En semaine à 9 h',
        'pages.workflows.templates.categories.content': 'Contenu',
        'pages.workflows.templates.categories.social': 'Réseaux sociaux',
      }),
    );
    rerender(
      <ContextSidebarProvider>
        <WorkflowTemplatesPage />
        <ContextSidebarOutlet />
      </ContextSidebarProvider>,
    );

    expect(categoryLabels()).toEqual([
      'All categories',
      'Contenu',
      'Réseaux sociaux',
    ]);
    expect(
      within(allSection()).getByText('Réseaux sociaux'),
    ).toBeInTheDocument();
    const localized = screen.getByTestId('workflow-template-details-panel');
    expect(within(localized).getByText('Réseaux sociaux')).toBeInTheDocument();
    expect(within(localized).getByText('En semaine à 9 h')).toBeInTheDocument();

    await user.click(
      within(categoryColumn()).getByRole('button', { name: 'Réseaux sociaux' }),
    );
    expect(activeCategory()).toEqual(['Réseaux sociaux']);
  });

  it('resolves category and cadence labels through the catalog', () => {
    const translate = translateFromCatalog('pages.workflows.templates');

    expect(categoryLabel('social', translate)).toBe('Social Media');
    expect(categoryLabel('ad-automation', translate)).toBe('Ads');
    expect(categoryLabel('real-estate', translate)).toBe('Real Estate');
    expect(categoryLabel('all', translate)).toBe('All categories');
    expect(categoryLabel('ads', translate)).toBe('Ads');
    expect(categoryLabel('agents', translate)).toBe('Agents');
    expect(categoryLabel('analytics', translate)).toBe('Analytics');
    expect(categoryLabel('campaigns', translate)).toBe('Campaigns');

    expect(cadenceLabel('0 9 * * 1-5', translate)).toBe('Weekdays at 9:00 AM');
    expect(cadenceLabel(' 0 12 * * * ', translate)).toBe('Every day at noon');
    expect(cadenceLabel('*/15 * * * *', translate)).toBe('Scheduled');
    expect(cadenceLabel(undefined, translate)).toBeNull();
    expect(cadenceLabel('  ', translate)).toBeNull();
  });

  it('maps every catalog category to its own message', () => {
    const keyOnly: Translator = (key) => key;

    for (const category of CATALOG_CATEGORIES) {
      expect(categoryLabel(category, keyOnly)).toMatch(/^categories\.\w+$/);
    }
    expect(categoryLabel('real-estate', keyOnly)).toBe('categories.realEstate');
    expect(categoryLabel('podcast', keyOnly)).toBe('Podcast');
  });

  it('translates the ads, agents, analytics and campaigns categories', async () => {
    mocks.listSystemCatalog.mockResolvedValue([]);
    mocks.listTemplates.mockResolvedValue(
      ['ads', 'agents', 'analytics', 'campaigns'].map((category) => ({
        ...POST_HARD_CUT_TEMPLATE,
        category,
        id: `tpl-${category}`,
        name: `Template ${category}`,
      })),
    );
    mocks.useTranslations.mockImplementation(
      translateWithOverrides({
        'pages.workflows.templates.categories.ads': 'Publicités',
        'pages.workflows.templates.categories.agents': 'Agents IA',
        'pages.workflows.templates.categories.analytics': 'Analytique',
        'pages.workflows.templates.categories.campaigns': 'Opérations',
      }),
    );
    render(<WorkflowTemplatesPage />);

    await waitFor(() => {
      expect(categoryLabels()).toEqual([
        'All categories',
        'Agents IA',
        'Analytique',
        'Opérations',
        'Publicités',
      ]);
    });
  });

  it('ignores a late Retry response once the auth scope has changed', async () => {
    const user = userEvent.setup();
    mocks.listTemplates.mockRejectedValueOnce(new Error('templates down'));
    const { rerender } = render(<WorkflowTemplatesPage />);

    const allAlert = await within(allSection()).findByRole('alert');
    let resolveStaleRetry: (value: WorkflowTemplate[]) => void = () => {};
    mocks.listTemplates.mockReturnValueOnce(
      new Promise<WorkflowTemplate[]>((resolve) => {
        resolveStaleRetry = resolve;
      }),
    );
    await user.click(within(allAlert).getByRole('button', { name: 'Retry' }));
    expect(mocks.listTemplates).toHaveBeenCalledTimes(2);

    const nextScopeTemplates = vi
      .fn()
      .mockResolvedValue([
        { ...POST_HARD_CUT_TEMPLATE, id: 'tpl-next', name: 'Next scope blast' },
      ]);
    mocks.scopedGetService = vi.fn().mockResolvedValue({
      create: mocks.create,
      installSystemCatalog: mocks.installSystemCatalog,
      list: mocks.list,
      listSystemCatalog: vi.fn().mockResolvedValue([DAILY_DIGEST_ENTRY]),
      listTemplates: nextScopeTemplates,
    });
    rerender(<WorkflowTemplatesPage />);

    await waitFor(() => {
      expect(
        within(allSection()).getByText('Next scope blast'),
      ).toBeInTheDocument();
    });

    await act(async () => {
      resolveStaleRetry([
        {
          ...POST_HARD_CUT_TEMPLATE,
          id: 'tpl-stale',
          name: 'Stale scope blast',
        },
      ]);
    });

    expect(screen.queryByText('Stale scope blast')).not.toBeInTheDocument();
    expect(
      within(allSection()).getByText('Next scope blast'),
    ).toBeInTheDocument();
    expect(nextScopeTemplates).toHaveBeenCalledTimes(1);
  });

  describe('with a ?template= query', () => {
    beforeEach(() => {
      mocks.searchParams = new URLSearchParams('template=tpl-1');
    });

    it('explains a subscription denial returned as a JSON API document without a futile retry', async () => {
      mocks.create.mockRejectedValueOnce({
        errors: [
          {
            status: '403',
            code: 'ORGANIZATION_MODULE_SUBSCRIPTION_REQUIRED',
            title: 'Active subscription required',
            detail: 'Automation requires an active paid subscription.',
          },
        ],
      });
      await renderLoadedPage();
      expect(
        await screen.findByRole('link', { name: 'Manage subscription' }),
      ).toHaveAttribute(
        'href',
        expect.stringContaining('settings=organization%2Fsubscription'),
      );
      expect(
        screen.queryByRole('button', { name: /try again/i }),
      ).not.toBeInTheDocument();
      expect(mocks.replace).not.toHaveBeenCalled();
    });

    it('retains the workspace subscription denial when refreshing a camera handoff', async () => {
      mocks.searchParams = new URLSearchParams('template=fashion-camera-loop');
      const camera = {
        ...POST_HARD_CUT_TEMPLATE,
        id: 'fashion-camera-loop',
        name: 'Fashion Camera Loop',
      };
      mocks.listTemplates.mockResolvedValue([camera]);
      mocks.create.mockRejectedValueOnce({
        errors: [
          { status: '403', code: 'ORGANIZATION_MODULE_SUBSCRIPTION_REQUIRED' },
        ],
      });
      const { rerender } = render(<WorkflowTemplatesPage />);
      expect(
        await screen.findByRole('link', { name: 'Manage subscription' }),
      ).toBeVisible();
      mocks.listTemplates.mockResolvedValue([
        { ...camera, name: 'Updated camera loop' },
      ]);
      await userEvent.click(screen.getByRole('button', { name: 'Refresh' }));
      expect(await screen.findByText('Updated camera loop')).toBeVisible();
      expect(
        screen.getByRole('link', { name: 'Manage subscription' }),
      ).toBeVisible();
      expect(screen.queryByRole('link', { name: 'Use template' })).toBeNull();
      mocks.searchParams = new URLSearchParams('template=tpl-2');
      rerender(<WorkflowTemplatesPage />);
      expect(
        screen.getByRole('link', { name: 'Manage subscription' }),
      ).toBeVisible();
      expect(mocks.create).toHaveBeenCalledTimes(1);
      mocks.searchParams = new URLSearchParams();
      mocks.routed.confirmedOrganizationId = 'org-2';
      mocks.brand.organizationId = 'org-2';
      rerender(<WorkflowTemplatesPage />);
      await waitFor(() =>
        expect(
          screen.queryByRole('link', { name: 'Manage subscription' }),
        ).toBeNull(),
      );
      expect(
        screen.getAllByRole('link', { name: 'Use template' }).length,
      ).toBeGreaterThan(0);
      expect(mocks.create).toHaveBeenCalledTimes(1);
    });

    it('opens the selected camera loop without a paid subscription under credit-pack access', async () => {
      mocks.settings.hasPaidModuleSubscription = false;
      mocks.searchParams = new URLSearchParams('template=fashion-camera-loop');
      mocks.listTemplates.mockResolvedValue([
        {
          ...POST_HARD_CUT_TEMPLATE,
          id: 'fashion-camera-loop',
          name: 'Fashion Camera Loop',
        },
      ]);
      render(<WorkflowTemplatesPage />);
      await waitFor(() =>
        expect(mocks.replace).toHaveBeenCalledWith(
          '/demo/FUDNEWS/automation/workflows/wf-created',
        ),
      );
      expect(mocks.create).toHaveBeenCalledWith(
        expect.objectContaining({
          templateId: 'fashion-camera-loop',
          brandId: 'brand-1',
          label: 'Fashion Camera Loop',
        }),
      );
      expect(
        screen.queryByRole('link', { name: 'Manage subscription' }),
      ).not.toBeInTheDocument();
    });

    it('names the new workflow after its template', async () => {
      mocks.searchParams = new URLSearchParams('template=story-film');
      mocks.listTemplates.mockResolvedValue([
        { ...POST_HARD_CUT_TEMPLATE, id: 'story-film', name: 'Story Film' },
      ]);
      render(<WorkflowTemplatesPage />);
      await waitFor(() =>
        expect(mocks.create).toHaveBeenCalledWith(
          expect.objectContaining({
            label: 'Story Film',
            templateId: 'story-film',
          }),
        ),
      );
    });

    it('shows the plain message for a transient failure and keeps retry available', async () => {
      mocks.create.mockRejectedValueOnce({
        errors: [{ status: '503', detail: 'Please try later.' }],
      });
      await renderLoadedPage();
      expect(
        await screen.findByText('Failed to install workflow template'),
      ).toBeVisible();
      expect(screen.queryByText('Please try later.')).not.toBeInTheDocument();
      expect(screen.getByRole('button', { name: /try again/i })).toBeVisible();
    });

    it('opens the selected camera template only in the confirmed brand and tracks the successful handoff', async () => {
      mocks.searchParams = new URLSearchParams(
        'template=fashion-camera-loop&utm_source=vincentshipsit&brandId=other',
      );
      mocks.listTemplates.mockResolvedValue([
        {
          ...POST_HARD_CUT_TEMPLATE,
          id: 'fashion-camera-loop',
          name: 'Fashion Camera Loop',
        },
      ]);
      render(<WorkflowTemplatesPage />);
      await waitFor(() =>
        expect(mocks.replace).toHaveBeenCalledWith(
          '/demo/FUDNEWS/automation/workflows/wf-created',
        ),
      );
      expect(mocks.create).toHaveBeenCalledWith(
        expect.objectContaining({
          templateId: 'fashion-camera-loop',
          brandId: 'brand-1',
          label: 'Fashion Camera Loop',
        }),
      );
      expect(mocks.capture).toHaveBeenCalledWith('workflow_template_opened', {
        campaign: 'fashion-camera-loop',
        source: 'vincentshipsit',
        template: 'fashion-camera-loop',
      });
    });
    it('waits for route organization confirmation before catalog or POST', async () => {
      mocks.routed.isRouteConfirmed = false;
      const { rerender } = render(<WorkflowTemplatesPage />);
      expect(mocks.getService).not.toHaveBeenCalled();
      mocks.routed.isRouteConfirmed = true;
      mocks.routed.confirmedOrganizationSlug = 'previous-org';
      rerender(<WorkflowTemplatesPage />);
      expect(mocks.getService).not.toHaveBeenCalled();
      mocks.routed.confirmedOrganizationSlug = 'demo';
      rerender(<WorkflowTemplatesPage />);
      await waitFor(() => expect(mocks.create).toHaveBeenCalledTimes(1));
    });

    it('rejects a stale catalog while route scope changes', async () => {
      let resolveCatalog: (value: unknown[]) => void = () => {};
      mocks.listSystemCatalog.mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            resolveCatalog = resolve;
          }),
      );
      const { rerender } = render(<WorkflowTemplatesPage />);
      await waitFor(() =>
        expect(mocks.listSystemCatalog).toHaveBeenCalledTimes(1),
      );
      mocks.route.brandSlug = 'other';
      mocks.brand.brands.push({ id: 'brand-2', slug: 'other' });
      mocks.listSystemCatalog.mockRejectedValueOnce(
        new Error('new catalog unavailable'),
      );
      rerender(<WorkflowTemplatesPage />);
      await waitFor(() =>
        expect(mocks.listSystemCatalog).toHaveBeenCalledTimes(2),
      );
      await act(async () => resolveCatalog([]));
      expect(mocks.create).not.toHaveBeenCalled();
    });

    it('uses the latest template when the catalog resolves', async () => {
      let resolveCatalog: (value: unknown[]) => void = () => {};
      mocks.listSystemCatalog.mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            resolveCatalog = resolve;
          }),
      );
      const { rerender } = render(<WorkflowTemplatesPage />);
      await waitFor(() =>
        expect(mocks.listSystemCatalog).toHaveBeenCalledTimes(1),
      );
      mocks.searchParams = new URLSearchParams('template=tpl-2');
      rerender(<WorkflowTemplatesPage />);
      await act(async () => resolveCatalog([]));
      await waitFor(() => expect(mocks.create).toHaveBeenCalledTimes(1));
      expect(mocks.create.mock.calls[0][0].templateId).toBe('tpl-2');
    });

    it('reuses the same key after remount and a lost response', async () => {
      mocks.create.mockRejectedValueOnce(new Error('Response lost'));
      const first = render(<WorkflowTemplatesPage />);
      await screen.findByText('Response lost');
      const key = mocks.create.mock.calls[0][0].idempotencyKey;
      expect(key).toMatch(/^[a-f0-9]{64}$/);
      first.unmount();
      render(<WorkflowTemplatesPage />);
      await waitFor(() => expect(mocks.replace).toHaveBeenCalledTimes(1));
      expect(mocks.create.mock.calls[1][0].idempotencyKey).toBe(key);
      expect(mocks.create.mock.calls[1][0].brandId).toBe('brand-1');
    });

    it('reuses A after A-B-A while distinct templates have distinct attempts', async () => {
      const { rerender } = render(<WorkflowTemplatesPage />);
      await waitFor(() => expect(mocks.create).toHaveBeenCalledTimes(1));
      const firstKey = mocks.create.mock.calls[0][0].idempotencyKey;
      mocks.searchParams = new URLSearchParams('template=tpl-2');
      rerender(<WorkflowTemplatesPage />);
      await waitFor(() => expect(mocks.create).toHaveBeenCalledTimes(2));
      expect(mocks.create.mock.calls[1][0].idempotencyKey).not.toBe(firstKey);
      mocks.searchParams = new URLSearchParams('template=tpl-1');
      rerender(<WorkflowTemplatesPage />);
      await waitFor(() => expect(mocks.create).toHaveBeenCalledTimes(3));
      expect(mocks.create.mock.calls[2][0].idempotencyKey).toBe(firstKey);
    });

    it('waits for loaded identity and route brand and changes attempts for route scopes', async () => {
      mocks.auth.isLoaded = false;
      const { rerender } = render(<WorkflowTemplatesPage />);
      expect(mocks.getService).not.toHaveBeenCalled();
      mocks.auth.isLoaded = true;
      mocks.route.brandSlug = 'other';
      rerender(<WorkflowTemplatesPage />);
      expect(mocks.create).not.toHaveBeenCalled();
      mocks.brand.brands.push({ id: 'brand-2', slug: 'other' });
      rerender(<WorkflowTemplatesPage />);
      await waitFor(() => expect(mocks.create).toHaveBeenCalledTimes(1));
      expect(mocks.create.mock.calls[0][0].brandId).toBe('brand-2');
      const key = mocks.create.mock.calls[0][0].idempotencyKey;
      mocks.route.brandSlug = '~';
      rerender(<WorkflowTemplatesPage />);
      await waitFor(() => expect(mocks.create).toHaveBeenCalledTimes(2));
      expect(mocks.create.mock.calls[1][0]).not.toHaveProperty('brandId');
      expect(mocks.create.mock.calls[1][0].idempotencyKey).not.toBe(key);
    });

    it('cancels a late POST result and reopens the same committed attempt', async () => {
      let resolveCreate: (value: { id: string }) => void = () => {};
      mocks.create.mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            resolveCreate = resolve;
          }),
      );
      const { rerender } = render(<WorkflowTemplatesPage />);
      await waitFor(() => expect(mocks.create).toHaveBeenCalledTimes(1));
      const key = mocks.create.mock.calls[0][0].idempotencyKey;
      mocks.searchParams = new URLSearchParams();
      rerender(<WorkflowTemplatesPage />);
      await act(async () => resolveCreate({ id: 'committed' }));
      expect(mocks.replace).not.toHaveBeenCalled();
      mocks.searchParams = new URLSearchParams('template=tpl-1');
      rerender(<WorkflowTemplatesPage />);
      await waitFor(() => expect(mocks.create).toHaveBeenCalledTimes(2));
      expect(mocks.create.mock.calls[1][0].idempotencyKey).toBe(key);
    });

    it('creates the starter template once and opens it', async () => {
      render(<WorkflowTemplatesPage />);

      await waitFor(() => {
        expect(mocks.replace).toHaveBeenCalledWith(
          '/demo/FUDNEWS/automation/workflows/wf-created',
        );
      });
      expect(mocks.create).toHaveBeenCalledTimes(1);
      expect(mocks.create).toHaveBeenCalledWith(
        expect.objectContaining({ templateId: 'tpl-1' }),
      );
      expect(mocks.installSystemCatalog).not.toHaveBeenCalled();
      expect(mocks.replace).toHaveBeenCalledTimes(1);
    });

    it('creates only once under Strict Mode', async () => {
      render(
        <StrictMode>
          <WorkflowTemplatesPage />
        </StrictMode>,
      );
      await waitFor(() => expect(mocks.replace).toHaveBeenCalledTimes(1));
      expect(mocks.create).toHaveBeenCalledTimes(1);
    });

    it('cancels creation before a deferred service resolves', async () => {
      let resolveService: (service: object) => void = () => {};
      const service = {
        create: mocks.create,
        installSystemCatalog: mocks.installSystemCatalog,
        listSystemCatalog: mocks.listSystemCatalog,
        listTemplates: mocks.listTemplates,
      };
      mocks.getService.mockResolvedValueOnce(service).mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            resolveService = resolve;
          }),
      );
      const { rerender } = render(<WorkflowTemplatesPage />);
      await waitFor(() => expect(mocks.getService).toHaveBeenCalledTimes(2));
      mocks.searchParams = new URLSearchParams();
      rerender(<WorkflowTemplatesPage />);
      await act(async () => resolveService(service));
      expect(mocks.create).not.toHaveBeenCalled();
      expect(mocks.replace).not.toHaveBeenCalled();
    });

    it('ignores the previous template while a new scope catalog is loading', async () => {
      let resolveCreation: (workflow: { id: string }) => void = () => {};
      let resolveCatalog: (catalog: (typeof DAILY_DIGEST_ENTRY)[]) => void =
        () => {};
      mocks.create.mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            resolveCreation = resolve;
          }),
      );
      const { rerender } = render(<WorkflowTemplatesPage />);
      await waitFor(() => expect(mocks.create).toHaveBeenCalledTimes(1));
      const nextCreate = vi.fn().mockResolvedValue({ id: 'next-workflow' });
      const nextCatalog = vi.fn().mockImplementation(
        () =>
          new Promise((resolve) => {
            resolveCatalog = resolve;
          }),
      );
      mocks.scopedGetService = vi.fn().mockResolvedValue({
        create: nextCreate,
        listTemplates: mocks.listTemplates,
        listSystemCatalog: nextCatalog,
      });
      rerender(<WorkflowTemplatesPage />);
      await waitFor(() => expect(nextCatalog).toHaveBeenCalledTimes(1));
      expect(nextCreate).not.toHaveBeenCalled();
      mocks.searchParams = new URLSearchParams('template=tpl-2');
      rerender(<WorkflowTemplatesPage />);
      await act(async () => resolveCreation({ id: 'stale-workflow' }));
      expect(mocks.replace).not.toHaveBeenCalled();
      expect(nextCreate).not.toHaveBeenCalled();
      await act(async () => resolveCatalog([]));
      await waitFor(() =>
        expect(nextCreate).toHaveBeenCalledWith(
          expect.objectContaining({ templateId: 'tpl-2' }),
        ),
      );
      expect(nextCreate).toHaveBeenCalledTimes(1);
      expect(mocks.replace).toHaveBeenCalledWith(
        '/demo/FUDNEWS/automation/workflows/next-workflow',
      );
    });

    it('never repeats a failed creation on a data retry; Try again runs it once more', async () => {
      const user = userEvent.setup();
      mocks.listTemplates.mockRejectedValueOnce(new Error('templates down'));
      mocks.create.mockRejectedValueOnce(new Error('Workflow create failed'));
      render(<WorkflowTemplatesPage />);

      expect(
        await screen.findByText('Workflow create failed'),
      ).toBeInTheDocument();
      expect(mocks.create).toHaveBeenCalledTimes(1);

      const allAlert = await within(allSection()).findByRole('alert');
      await user.click(within(allAlert).getByRole('button', { name: 'Retry' }));

      await waitFor(() => {
        expect(mocks.create).toHaveBeenCalledTimes(1);
        expect(
          within(allSection()).getByText('Social blast'),
        ).toBeInTheDocument();
      });
      expect(mocks.listTemplates).toHaveBeenCalledTimes(2);
      expect(mocks.create).toHaveBeenCalledTimes(1);
      expect(mocks.replace).not.toHaveBeenCalled();

      await user.click(screen.getByRole('button', { name: 'Try again' }));

      await waitFor(() => {
        expect(mocks.replace).toHaveBeenCalledWith(
          '/demo/FUDNEWS/automation/workflows/wf-created',
        );
      });
      expect(mocks.create).toHaveBeenCalledTimes(2);
      expect(mocks.create.mock.calls[1][0].idempotencyKey).not.toBe(
        mocks.create.mock.calls[0][0].idempotencyKey,
      );
    });

    it('waits for the official catalog, and a catalog retry creates only once', async () => {
      const user = userEvent.setup();
      mocks.listSystemCatalog.mockRejectedValueOnce(new Error('catalog down'));
      mocks.create.mockRejectedValueOnce(new Error('Workflow create failed'));
      const { rerender } = render(<WorkflowTemplatesPage />);

      const featuredAlert = await waitFor(() =>
        within(allSection()).getByRole('alert'),
      );
      expect(mocks.create).not.toHaveBeenCalled();

      await user.click(
        within(featuredAlert).getByRole('button', { name: 'Retry' }),
      );

      expect(
        await screen.findByText('Workflow create failed'),
      ).toBeInTheDocument();
      expect(mocks.listSystemCatalog).toHaveBeenCalledTimes(2);
      expect(mocks.create).toHaveBeenCalledTimes(1);

      rerender(<WorkflowTemplatesPage />);
      expect(mocks.create).toHaveBeenCalledTimes(1);
      expect(
        screen.getByRole('button', { name: 'Try again' }),
      ).toBeInTheDocument();
    });
  });
});
