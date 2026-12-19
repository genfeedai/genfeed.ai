import '@testing-library/jest-dom/vitest';
import { WorkflowLifecycle } from '@genfeedai/contracts';
import { fireEvent, render, screen, within } from '@testing-library/react';
import type { ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { WorkflowSummary } from '@/features/workflows/services/workflow-api';
import WorkflowLibraryPage from './WorkflowLibraryPage';

const mocks = vi.hoisted(() => ({
  clearSelection: vi.fn(),
  cloudSync: true as unknown,
  handleDelete: vi.fn(),
  handleDisableSelected: vi.fn(),
  handleDuplicate: vi.fn(),
  handleToggleSchedule: vi.fn(),
  toggleFavorite: vi.fn(),
  favoriteIds: [] as string[],
  favorites: [] as Array<{ id: string }>,
  mostUsed: [] as Array<{ id: string; executionCount: number }>,
  favoriteError: false,
  isDesktopShell: false,
  isLoading: false as boolean,
  isSystemWorkflow: false,
  loadWorkflows: vi.fn(),
  reloadHighlights: vi.fn(),
  selectedIds: new Set<string>(),
  toggleSelected: vi.fn(),
  workflows: [] as WorkflowSummary[],
}));

vi.mock('@genfeedai/config/deployment', async (importOriginal) => {
  const actual =
    await importOriginal<typeof import('@genfeedai/config/deployment')>();
  return {
    ...actual,
    isDesktopClient: () => mocks.isDesktopShell,
  };
});

vi.mock('next-intl', async () => {
  const { translateFromCatalog } = await import('@app-tests/next-intl.stub');
  return { useTranslations: translateFromCatalog };
});

vi.mock('@ui/collection/CollectionItemActions', () => ({
  default: ({
    primary,
    overflow,
  }: {
    primary?: ReactNode;
    overflow: Array<{
      id: string;
      label: string;
      onSelect?: () => void;
      isDisabled?: boolean;
    }>;
  }) => (
    <div>
      {primary}
      {overflow.map((action) => (
        <button
          type="button"
          key={action.id}
          disabled={action.isDisabled}
          onClick={action.onSelect}
        >
          {action.label}
        </button>
      ))}
    </div>
  ),
}));

vi.mock('./useWorkflowLibraryHighlights', () => ({
  useWorkflowLibraryHighlights: () => ({
    favorites: {
      items: mocks.favorites,
      isLoading: false,
      hasError: mocks.favoriteError,
    },
    mostUsed: { items: mocks.mostUsed, isLoading: false, hasError: false },
    favoriteIds: mocks.favoriteIds,
    isSavingFavorite: false,
    toggleFavorite: mocks.toggleFavorite,
    updateWorkflow: vi.fn(),
    removeWorkflow: vi.fn(),
    reload: mocks.reloadHighlights,
  }),
}));

// Spread the real module: a bare object drops every other enum, so any new
// import in the render tree (CredentialPlatform, etc.) fails module resolution.
vi.mock('@genfeedai/contracts', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@genfeedai/contracts')>();

  return {
    ...actual,
    ButtonVariant: {
      DEFAULT: 'default',
      OUTLINE: 'outline',
      SECONDARY: 'secondary',
      UNSTYLED: 'unstyled',
    },
  };
});

vi.mock('@ui/card/Card', () => ({
  default: ({
    children,
    headerAction,
    label,
    'data-testid': testId,
  }: {
    'data-testid'?: string;
    children?: ReactNode;
    headerAction?: ReactNode;
    label?: ReactNode;
  }) => (
    <article data-testid={testId}>
      <h2>{label}</h2>
      {headerAction}
      {children}
    </article>
  ),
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

// The real Filters menu is a nested dropdown; this one lays its options out so
// a test can pick a section the way the menu would.
vi.mock('@ui/navigation/filter-menu/FilterMenu', () => ({
  default: ({
    facets,
  }: {
    facets: Array<{
      key: string;
      onChange: (value: string) => void;
      options: Array<{ label: string; value: string }>;
      value: string;
    }>;
  }) => (
    <div data-testid="filter-menu">
      {facets.map((facet) =>
        facet.options.map((option) => (
          <button
            key={`${facet.key}-${option.value}`}
            aria-checked={facet.value === option.value}
            onClick={() => facet.onChange(option.value)}
            role="menuitemradio"
            type="button"
          >
            {option.label}
          </button>
        )),
      )}
    </div>
  ),
}));

vi.mock('@ui/primitives/searchbar', () => ({
  default: ({ placeholder }: { placeholder?: string }) => (
    <input placeholder={placeholder} />
  ),
}));

vi.mock('@ui/primitives/button', () => ({
  Button: ({
    asChild,
    children,
    label,
    ariaLabel,
    icon,
    onClick,
    ...triggerProps
  }: {
    ariaLabel?: string;
    asChild?: boolean;
    children?: ReactNode;
    icon?: ReactNode;
    label?: string;
    onClick?: () => void;
  }) =>
    asChild ? (
      children
    ) : (
      // Props the Radix menu trigger injects (pointer and key handlers, aria
      // state) must reach the DOM node or the View menu never opens.
      <button
        type="button"
        aria-label={ariaLabel}
        onClick={onClick}
        {...triggerProps}
      >
        {icon}
        {label ?? children}
      </button>
    ),
}));

vi.mock('@ui/primitives/input', () => ({
  Input: (props: React.InputHTMLAttributes<HTMLInputElement>) => (
    <input {...props} />
  ),
}));

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn() }),
}));

vi.mock('@ui/primitives/checkbox', () => ({
  Checkbox: ({
    'aria-label': ariaLabel,
    checked,
    onCheckedChange,
  }: {
    'aria-label': string;
    checked?: boolean;
    onCheckedChange?: () => void;
  }) => (
    <button
      aria-checked={checked}
      aria-label={ariaLabel}
      role="checkbox"
      type="button"
      onClick={() => onCheckedChange?.()}
    />
  ),
}));

vi.mock('@ui/primitives/switch', () => ({
  Switch: ({
    'aria-label': ariaLabel,
    checked,
    onCheckedChange,
  }: {
    'aria-label': string;
    checked?: boolean;
    onCheckedChange?: (checked: boolean) => void;
  }) => (
    <button
      aria-checked={checked}
      aria-label={ariaLabel}
      role="switch"
      type="button"
      onClick={() => onCheckedChange?.(!checked)}
    />
  ),
}));

vi.mock('next/link', () => ({
  default: ({
    children,
    href,
    ...props
  }: {
    children?: ReactNode;
    href: string;
  }) => (
    <a href={href} {...props}>
      {children}
    </a>
  ),
}));

vi.mock('@/features/workflows/services/workflow-api', () => ({
  isCanonicalSystemWorkflow: () => mocks.isSystemWorkflow,
}));

vi.mock('@/features/workflows/utils/status-helpers', () => ({
  formatLifecycleLabel: (lifecycle: string) =>
    lifecycle.charAt(0).toUpperCase() + lifecycle.slice(1),
  getLifecycleBadgeVariant: () => 'secondary',
  isNonDefaultWorkflowLifecycle: (lifecycle: string) =>
    lifecycle === 'published' || lifecycle === 'archived',
}));

vi.mock('./AddWorkflowDialog', () => ({
  default: ({ isOpen }: { isOpen: boolean }) =>
    isOpen ? <div role="dialog">Add workflow</div> : null,
}));

vi.mock('./EmptyWorkflowState', () => ({
  default: ({ onCreate }: { onCreate: () => void }) => (
    <div>
      Empty workflows
      <button type="button" onClick={onCreate}>
        Create Workflow
      </button>
    </div>
  ),
}));

vi.mock('./useWorkflowLibraryPage', () => ({
  useWorkflowLibraryPage: () => ({
    error: null,
    handleDelete: mocks.handleDelete,
    handleDisableSelected: mocks.handleDisableSelected,
    handleDuplicate: mocks.handleDuplicate,
    handleToggleSchedule: mocks.handleToggleSchedule,
    href: (path: string) => `/acme/brand${path}`,
    selectedIds: mocks.selectedIds,
    toggleSelected: mocks.toggleSelected,
    clearSelection: mocks.clearSelection,
    pagination: { limit: 15, page: 1, pages: 1, total: 1 },
    setPage: vi.fn(),
    isCapable: true,
    isConnected: true,
    isLoading: mocks.isLoading,
    loadWorkflows: mocks.loadWorkflows,
    searchInput: '',
    setSearchInput: vi.fn(),
    workflows: mocks.workflows.map((workflow) => ({
      cloudSync: mocks.cloudSync,
      ...workflow,
    })),
  }),
}));

describe('WorkflowLibraryPage card semantics', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.favoriteIds = [];
    mocks.favorites = [];
    mocks.mostUsed = [];
    mocks.favoriteError = false;
    mocks.isSystemWorkflow = false;
    mocks.isDesktopShell = false;
    mocks.cloudSync = true;
    mocks.selectedIds = new Set();
    mocks.isLoading = false;
    mocks.workflows = [
      {
        id: 'workflow-1',
        createdAt: '2026-07-01T00:00:00.000Z',
        isScheduleEnabled: true,
        lifecycle: WorkflowLifecycle.PUBLISHED,
        nodeCount: 0,
        label: 'Scheduled workflow',
        schedule: '0 9 * * 1',
        updatedAt: '2026-07-02T00:00:00.000Z',
      },
    ];
  });

  it('shows the source template picture until a saved workflow has a thumbnail of its own', () => {
    const workflow = mocks.workflows[0];
    workflow.metadata = { sourceTemplateId: 'fashion-camera-loop' };
    const view = render(<WorkflowLibraryPage />);
    expect(
      screen.getByRole('img', { name: 'Preview of Scheduled workflow' }),
    ).toHaveAttribute(
      'src',
      expect.stringContaining('fashion-camera-loop.webp'),
    );
    workflow.thumbnail = 'https://cdn.example.com/chosen.webp';
    view.rerender(<WorkflowLibraryPage />);
    expect(
      screen.getByRole('img', { name: 'Scheduled workflow thumbnail' }),
    ).toHaveAttribute('src', expect.stringContaining('chosen.webp'));
  });

  it('recognizes an older template draft without source metadata', () => {
    mocks.workflows[0].label = 'Camera Motion Test';
    render(<WorkflowLibraryPage />);
    expect(
      screen.getByRole('img', { name: 'Preview of Camera Motion Test' }),
    ).toHaveAttribute(
      'src',
      expect.stringContaining('camera-motion-test.webp'),
    );
  });

  it('keeps one toolbar with search on the left and new workflow after it', () => {
    render(<WorkflowLibraryPage />);

    expect(screen.getAllByTestId('section-topbar')).toHaveLength(1);
    const toolbar = screen.getByTestId('section-topbar');
    const search = screen.getByPlaceholderText('Search workflows');
    const newWorkflow = screen.getAllByRole('button', {
      name: 'New Workflow',
    })[0];

    expect(toolbar).toContainElement(search);
    expect(toolbar).toContainElement(newWorkflow);
    expect(screen.getByRole('link', { name: 'Library' })).toHaveAttribute(
      'href',
      '/acme/brand/automation/workflows',
    );
    expect(screen.getByRole('link', { name: 'Templates' })).toHaveAttribute(
      'href',
      '/acme/brand/automation/workflows/templates',
    );
    expect(
      search.compareDocumentPosition(newWorkflow) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
  });

  it('reloads the workflows and highlights from the Refresh button', () => {
    render(<WorkflowLibraryPage />);

    fireEvent.click(screen.getByRole('button', { name: 'Refresh' }));

    expect(mocks.loadWorkflows).toHaveBeenCalledTimes(1);
    expect(mocks.reloadHighlights).toHaveBeenCalledTimes(1);
  });

  it('opens the workflow from the cover, with selection and scheduling outside the link', () => {
    mocks.workflows[0].nodes = [
      {
        id: 'one',
        position: { x: 0, y: 0 },
        type: 'workflowInput',
        data: { label: 'Start' },
      },
    ];
    render(<WorkflowLibraryPage />);
    const tile = screen.getByRole('article', { name: 'Scheduled workflow' });
    const cover = within(tile).getByRole('link', {
      name: 'Open Scheduled workflow',
    });
    expect(within(cover).getByRole('img')).toBeVisible();
    expect(within(cover).queryByRole('switch')).toBeNull();
    expect(within(cover).queryByRole('checkbox')).toBeNull();
    expect(within(tile).getByRole('heading')).toHaveTextContent(
      'Scheduled workflow',
    );
  });

  it('keeps navigation, selection and schedule commands separate', () => {
    render(<WorkflowLibraryPage />);
    const link = screen.getByRole('link', {
      name: 'Open Scheduled workflow',
    });
    const scheduleSwitch = screen.getByRole('switch', {
      name: 'Disable schedule for Scheduled workflow',
    });
    expect(link).toHaveAttribute(
      'href',
      '/acme/brand/automation/workflows/workflow-1',
    );
    expect(scheduleSwitch.closest('a')).toBeNull();
    fireEvent.click(scheduleSwitch);
    expect(mocks.handleToggleSchedule).toHaveBeenCalledWith(
      'workflow-1',
      false,
    );
    fireEvent.click(
      screen.getByRole('checkbox', { name: 'Select Scheduled workflow' }),
    );
    expect(mocks.toggleSelected).toHaveBeenCalledWith('workflow-1');
    fireEvent.click(screen.getByRole('button', { name: 'Duplicate' }));
    expect(mocks.handleDuplicate).toHaveBeenCalledWith('workflow-1');
    fireEvent.click(screen.getByRole('button', { name: 'Add to favorites' }));
    expect(mocks.toggleFavorite).toHaveBeenCalledWith(
      expect.objectContaining({ id: 'workflow-1' }),
    );
  });

  it('shows every workflow once and switches between gallery filters', () => {
    const workflow = mocks.workflows[0];
    mocks.workflows = Array.from({ length: 7 }, (_, index) => ({
      ...workflow,
      id: `workflow-${index + 1}`,
      label: `Workflow ${index + 1}`,
      updatedAt: `2026-07-0${index + 1}T00:00:00.000Z`,
    }));
    mocks.favorites = [mocks.workflows[6]];
    mocks.favoriteIds = ['workflow-7'];
    mocks.mostUsed = [{ ...mocks.workflows[0], executionCount: 23 }];
    render(<WorkflowLibraryPage />);
    expect(screen.getAllByRole('article')).toHaveLength(7);
    // Sections are a facet of the header's Filters menu, not a body switch.
    expect(screen.queryByRole('radiogroup')).toBeNull();
    expect(
      within(screen.getByTestId('section-topbar')).getByTestId('filter-menu'),
    ).toBeInTheDocument();
    fireEvent.click(screen.getByRole('menuitemradio', { name: 'Recent' }));
    expect(
      within(screen.getByTestId('workflow-section-recent')).queryByText(
        'Workflow 7',
      ),
    ).toBeNull();
    fireEvent.click(
      screen.getByRole('menuitemradio', { name: 'Most used by your team' }),
    );
    expect(
      within(screen.getByTestId('workflow-section-most-used')).getByText(
        '23 runs',
      ),
    ).toBeInTheDocument();
    expect(
      within(screen.getByTestId('workflow-section-most-used')).queryByRole(
        'switch',
      ),
    ).toBeNull();
    fireEvent.click(screen.getByRole('menuitemradio', { name: 'Favorites' }));
    expect(
      within(screen.getByTestId('workflow-section-favorites')).getByRole(
        'button',
        { name: 'Remove from favorites' },
      ),
    ).toBeInTheDocument();
  });

  it('only permits removing existing favorites from read-only team rows', () => {
    mocks.mostUsed = [{ ...mocks.workflows[0], executionCount: 23 }];
    const { rerender } = render(<WorkflowLibraryPage />);
    fireEvent.click(
      screen.getByRole('menuitemradio', { name: 'Most used by your team' }),
    );
    const team = within(screen.getByTestId('workflow-section-most-used'));
    expect(team.queryByRole('button', { name: 'Add to favorites' })).toBeNull();
    mocks.favoriteIds = ['workflow-1'];
    rerender(<WorkflowLibraryPage />);
    fireEvent.click(
      team.getByRole('button', { name: 'Remove from favorites' }),
    );
    expect(mocks.toggleFavorite).toHaveBeenCalledWith(
      expect.objectContaining({ id: 'workflow-1' }),
    );
    expect(team.queryByRole('button', { name: 'Duplicate' })).toBeNull();
  });

  it('keeps the library usable when Favorites fails', () => {
    mocks.favoriteError = true;
    render(<WorkflowLibraryPage />);
    fireEvent.click(screen.getByRole('menuitemradio', { name: 'Favorites' }));
    expect(
      within(screen.getByTestId('workflow-section-favorites')).getByRole(
        'alert',
      ),
    ).toBeInTheDocument();
    fireEvent.click(
      screen.getByRole('menuitemradio', { name: 'All workflows' }),
    );
    expect(
      within(screen.getByTestId('workflow-section-all')).getByRole('link', {
        name: 'Open Scheduled workflow',
      }),
    ).toBeInTheDocument();
  });

  it('shows bulk commands for selected rows', () => {
    mocks.selectedIds = new Set(['workflow-1']);
    render(<WorkflowLibraryPage />);
    expect(screen.getByRole('checkbox')).toHaveAttribute(
      'aria-checked',
      'true',
    );
    fireEvent.click(screen.getByRole('button', { name: 'Disable schedules' }));
    expect(mocks.handleDisableSelected).toHaveBeenCalledOnce();
    fireEvent.click(screen.getByRole('button', { name: 'Clear' }));
    expect(mocks.clearSelection).toHaveBeenCalledOnce();
  });

  it('does not label hosted SaaS workflows as local or synced', () => {
    mocks.cloudSync = null;
    render(<WorkflowLibraryPage />);

    expect(screen.queryByText('local')).not.toBeInTheDocument();
    expect(screen.queryByText('synced')).not.toBeInTheDocument();
  });

  it('uses semantic status tokens for cloud and system workflow badges', () => {
    mocks.isDesktopShell = true;
    const { unmount } = render(<WorkflowLibraryPage />);

    expect(screen.getByText('synced')).toHaveClass(
      'bg-success/10',
      'text-success',
    );

    unmount();
    mocks.isSystemWorkflow = true;
    render(<WorkflowLibraryPage />);

    expect(screen.getByText('System')).toHaveClass('bg-info/10', 'text-info');
  });

  it('labels unsynced desktop workflows as local', () => {
    mocks.isDesktopShell = true;
    mocks.cloudSync = null;
    render(<WorkflowLibraryPage />);

    expect(screen.getByText('local')).toHaveClass(
      'bg-tertiary',
      'text-muted-foreground',
    );
  });

  it('labels published lifecycle and keeps the pause switch off the cramped header', () => {
    render(<WorkflowLibraryPage />);

    expect(screen.getByText('Published')).toHaveClass('bg-tertiary');
    expect(screen.queryByText('published')).not.toBeInTheDocument();
    expect(
      screen.getByRole('switch', {
        name: 'Disable schedule for Scheduled workflow',
      }),
    ).toBeVisible();
  });

  it('lets operators pause system workflow schedules', () => {
    mocks.isSystemWorkflow = true;
    render(<WorkflowLibraryPage />);

    expect(
      screen.getByRole('switch', {
        name: 'Disable schedule for Scheduled workflow',
      }),
    ).toBeVisible();
    expect(screen.queryByText('Platform-managed')).not.toBeInTheDocument();
  });

  it('keeps search and creation in the sub-navbar while the initial load is pending', () => {
    mocks.isLoading = true;
    mocks.workflows = [];
    render(<WorkflowLibraryPage />);

    const topbar = screen.getByTestId('section-topbar');
    const search = screen.getByPlaceholderText('Search workflows');
    const createButtons = screen.getAllByRole('button', {
      name: 'New Workflow',
    });

    expect(topbar).toContainElement(search);
    expect(createButtons.some((button) => topbar.contains(button))).toBe(true);
    expect(topbar).toContainElement(
      screen.getByRole('link', { name: 'Templates' }),
    );
    expect(screen.queryByText('Autopilot')).toBeNull();
    expect(screen.getByTestId('library-skeleton')).toBeInTheDocument();
    expect(screen.queryByTestId('library-content')).not.toBeInTheDocument();
  });

  it('keeps create on the empty state instead of duplicating it in the toolbar', () => {
    mocks.isLoading = false;
    mocks.workflows = [];
    render(<WorkflowLibraryPage />);

    expect(screen.getByPlaceholderText('Search workflows')).toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: 'New Workflow' }),
    ).not.toBeInTheDocument();
    expect(screen.getByText('Empty workflows')).toBeInTheDocument();
  });

  it('opens the Add workflow dialog from the toolbar and the empty state', () => {
    const { unmount } = render(<WorkflowLibraryPage />);
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    fireEvent.click(screen.getAllByRole('button', { name: 'New Workflow' })[0]);
    expect(screen.getByRole('dialog')).toBeInTheDocument();
    unmount();

    mocks.isLoading = false;
    mocks.workflows = [];
    render(<WorkflowLibraryPage />);
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Create Workflow' }));
    expect(screen.getByRole('dialog')).toBeInTheDocument();
  });
});
