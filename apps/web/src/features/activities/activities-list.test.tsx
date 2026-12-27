import { translateFromPseudoCatalog } from '@app-tests/next-intl.stub';
import {
  ContextSidebarHeaderOutlet,
  ContextSidebarOutlet,
  ContextSidebarProvider,
} from '@contexts/ui/context-sidebar-context';
import {
  ActivityKey,
  ChargeOutputState,
  IngredientCategory,
  PageScope,
} from '@genfeedai/contracts';
import type {
  IActivity,
  IActivityPopulated,
  IIngredient,
} from '@genfeedai/contracts/interfaces';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { metaLineText } from '@ui/typography/meta-line.testing';
import type { AnchorHTMLAttributes, ImgHTMLAttributes } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import ActivitiesList from '@/features/activities/activities-list';
import type { ActivitiesListProps } from '@/features/activities/props/activities.props';

vi.mock('next/image', () => ({
  default: (props: ImgHTMLAttributes<HTMLImageElement>) => (
    <img {...props} alt={props.alt || ''} />
  ),
}));

const mockRefresh = vi.fn(() => Promise.resolve());
const mockMarkActivitiesAsRead = vi.fn(() => Promise.resolve());
const mockToggleActivityRead = vi.fn(() => Promise.resolve());
const mockOpenIngredientSidebar = vi.fn();
const mockRouterPush = vi.fn();

let mockActivities: IActivity[] = [];
let isLoading = false;

const locale = vi.hoisted(() => ({ isPseudo: false }));

vi.mock('next-intl', async () => {
  const { translateFromCatalog, translateFromPseudoCatalog } = await import(
    '@app-tests/next-intl.stub'
  );
  return {
    useTranslations: (namespace: string) =>
      locale.isPseudo
        ? translateFromPseudoCatalog(namespace)
        : translateFromCatalog(namespace),
  };
});

vi.mock('@/hooks/data/activities/use-activities/use-activities', () => ({
  useActivities: () => ({
    activities: mockActivities,
    pageTotals: { totalDocs: 61, totalPages: 5 },
    activityStats: { statusCounts: {}, todayCount: 0, total: 0 },
    clearCompletedActivities: vi.fn(() => Promise.resolve()),
    error: null,
    filter: '',
    filteredActivities: mockActivities,
    isError: false,
    isLoading,
    isRefreshing: false,
    markActivitiesAsRead: mockMarkActivitiesAsRead,
    refresh: mockRefresh,
    setFilter: vi.fn(),
    toggleActivityRead: mockToggleActivityRead,
  }),
}));

vi.mock(
  '@/hooks/ui/ingredient/use-ingredient-sidebar/use-ingredient-sidebar',
  () => ({
    useIngredientSidebar: () => ({
      closeIngredientSidebar: vi.fn(),
      openIngredientSidebar: mockOpenIngredientSidebar,
    }),
  }),
);

vi.mock('@ui/navigation/pagination/auto-pagination/AutoPagination', () => ({
  default: ({
    totalLabel,
    totals,
  }: {
    totalLabel?: string;
    totals?: { totalDocs: number; totalPages: number };
  }) => (
    <nav
      aria-label="pagination"
      data-total-docs={totals?.totalDocs}
      data-total-pages={totals?.totalPages}
    >
      {totalLabel}
    </nav>
  ),
}));

vi.mock('@/components/shell/use-available-rail-apps', () => ({
  useIsHrefAvailable: () => () => true,
}));

vi.mock('next/navigation', () => ({
  usePathname: () => '/activities',
  useRouter: () => ({
    push: mockRouterPush,
    replace: vi.fn(),
  }),
  useSearchParams: () => new URLSearchParams(''),
}));

vi.mock('@hooks/navigation/use-org-url', () => ({
  useOrgUrl: () => ({
    activeHref: (path: string) => `/acme/news${path}`,
    href: (path: string) => `/acme/news${path}`,
    orgHref: (path: string) => `/acme/~${path}`,
  }),
}));

vi.mock('next/link', () => ({
  default: ({
    children,
    href,
    ...props
  }: AnchorHTMLAttributes<HTMLAnchorElement> & { href: string }) => (
    <a href={href} {...props}>
      {children}
    </a>
  ),
}));

/** Body rows only: skips the header row and the day-group heading rows. */
function getActivityRows(): HTMLElement[] {
  return screen
    .getAllByRole('row')
    .filter(
      (row) =>
        row.querySelector('td') !== null && !row.querySelector('td[colspan]'),
    );
}

/** The ingredient the API populates on an activity, with its signed URL. */
function signedIngredient(id: string, ingredientUrl: string): IIngredient {
  return { id, ingredientUrl } as unknown as IIngredient;
}

function buildActivity(overrides: Partial<IActivityPopulated> = {}): IActivity {
  return {
    createdAt: '2026-01-01T00:00:00.000Z',
    id: 'activity-1',
    isDeleted: false,
    isRead: false,
    key: ActivityKey.POST_PUBLISHED,
    source: 'system',
    updatedAt: '2026-01-01T00:00:00.000Z',
    value: 'Published to instagram',
    ...overrides,
  } as unknown as IActivity;
}

function renderWithSidebar(scope: ActivitiesListProps['scope']) {
  return render(
    <ContextSidebarProvider>
      <ActivitiesList
        scope={scope}
        isStatsEnabled={false}
        isFiltersEnabled={false}
      />
      <ContextSidebarHeaderOutlet testId="rail-header" />
      <ContextSidebarOutlet testId="rail" />
    </ContextSidebarProvider>,
  );
}

describe('ActivitiesList', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  beforeEach(() => {
    vi.clearAllMocks();
    locale.isPseudo = false;
    isLoading = false;
    mockActivities = [
      buildActivity({ id: 'activity-1', isRead: false }),
      buildActivity({
        id: 'activity-2',
        isRead: true,
        value: 'A plain detail line',
      }),
    ];
  });

  it('shows what a credit paid for with a singular cost', () => {
    mockActivities = [
      buildActivity({
        key: ActivityKey.CREDITS_REMOVE,
        value: JSON.stringify({
          description: 'Onboarding preview image',
          value: 1,
        }),
      }),
    ];
    render(
      <ActivitiesList
        scope={PageScope.ORGANIZATION}
        isStatsEnabled={false}
        isFiltersEnabled={false}
      />,
    );
    expect(screen.getByText('Onboarding preview image')).toBeInTheDocument();
    expect(
      screen.getByRole('navigation', { name: 'pagination' }),
    ).toHaveAttribute('data-total-docs', '61');
    expect(
      screen.getByRole('navigation', { name: 'pagination' }),
    ).toHaveAttribute('data-total-pages', '5');
    expect(screen.getByText('−1')).toBeInTheDocument();
    expect(screen.queryByText('−1 credit')).not.toBeInTheDocument();
  });

  it('shows the settled cost on a generation row', () => {
    mockActivities = [
      buildActivity({
        key: ActivityKey.IMAGE_GENERATED,
        value: JSON.stringify({ credits: 4, resultId: 'img-1' }),
      }),
    ];
    render(
      <ActivitiesList
        scope={PageScope.ORGANIZATION}
        isStatsEnabled={false}
        isFiltersEnabled={false}
      />,
    );
    expect(screen.getByText('−4')).toBeInTheDocument();
  });

  it('shows a dash when a generation has no recorded charge', () => {
    mockActivities = [
      buildActivity({
        key: ActivityKey.IMAGE_GENERATED,
        value: JSON.stringify({ resultId: 'img-1' }),
      }),
    ];
    render(
      <ActivitiesList
        scope={PageScope.ORGANIZATION}
        isStatsEnabled={false}
        isFiltersEnabled={false}
      />,
    );
    expect(screen.getByText('—')).toBeInTheDocument();
  });

  it('leads with a UTC clock and groups rows under a day heading', () => {
    mockActivities = [
      buildActivity({
        createdAt: '2026-01-02T09:30:15.000Z',
        id: 'newer',
        value: JSON.stringify({
          completedAt: '2026-01-02T09:31:57.000Z',
          startedAt: '2026-01-02T09:30:15.000Z',
        }),
      }),
      buildActivity({ createdAt: '2026-01-01T00:00:00.000Z', id: 'older' }),
    ];
    render(
      <ActivitiesList
        scope={PageScope.ORGANIZATION}
        isStatsEnabled={false}
        isFiltersEnabled={false}
      />,
    );

    expect(screen.getByText('Fri, Jan 2 · UTC')).toBeInTheDocument();
    expect(screen.getByText('Thu, Jan 1 · UTC')).toBeInTheDocument();
    expect(screen.getByText('09:30')).toBeInTheDocument();
    expect(screen.getByText('ran 1m 42s')).toBeInTheDocument();
    expect(screen.queryByText(/ago$/)).not.toBeInTheDocument();
    expect(screen.getByText('00:00')).toBeInTheDocument();
  });

  it('offers no sort controls on any column header', () => {
    render(
      <ActivitiesList
        scope={PageScope.ORGANIZATION}
        isStatsEnabled={false}
        isFiltersEnabled={false}
      />,
    );

    for (const header of screen.getAllByRole('columnheader')) {
      expect(within(header).queryByRole('button')).not.toBeInTheDocument();
    }
  });

  it('reads a post transition in words and shows the state it moved to', () => {
    mockActivities = [
      buildActivity({
        key: ActivityKey.POST_LIFECYCLE_TRANSITION,
        value: JSON.stringify({ from: 'scheduled', to: 'publishing' }),
      }),
    ];
    render(
      <ActivitiesList
        scope={PageScope.ORGANIZATION}
        isStatsEnabled={false}
        isFiltersEnabled={false}
      />,
    );

    expect(
      screen.getByText('Post moved from Scheduled to Publishing'),
    ).toBeInTheDocument();
  });

  it('shows a dash instead of a status for rows that record none', () => {
    mockActivities = [
      buildActivity({
        key: ActivityKey.POST_LIFECYCLE_TRANSITION,
        value: 'not json',
      }),
    ];
    render(
      <ActivitiesList
        scope={PageScope.ORGANIZATION}
        isStatsEnabled={false}
        isFiltersEnabled={false}
      />,
    );

    expect(
      within(getActivityRows()[0]).getAllByText('—').length,
    ).toBeGreaterThan(0);
    expect(within(getActivityRows()[0]).queryByText(/pending/i)).toBeNull();
  });

  it('renders no thumbnail column or media without a real preview', () => {
    render(
      <ActivitiesList
        scope={PageScope.ORGANIZATION}
        isStatsEnabled={false}
        isFiltersEnabled={false}
      />,
    );

    expect(
      screen.queryByRole('columnheader', { name: 'Organization' }),
    ).not.toBeInTheDocument();
    expect(
      screen
        .getAllByRole('columnheader')
        .map((header) => header.textContent)
        .filter(Boolean),
    ).toEqual(['When', 'Description', 'Status', 'Credits']);
    expect(getActivityRows()[0].querySelector('img, video')).toBeNull();
  });

  it('renders the activities container', () => {
    const { container } = render(
      <ActivitiesList
        scope={PageScope.ORGANIZATION}
        isStatsEnabled={false}
        isFiltersEnabled={false}
      />,
    );

    expect(container.firstChild).toBeInTheDocument();
  });

  it('renders a row for every activity returned by the hook', () => {
    render(
      <ActivitiesList
        scope={PageScope.ORGANIZATION}
        isStatsEnabled={false}
        isFiltersEnabled={false}
      />,
    );

    expect(screen.getByText('A plain detail line')).toBeInTheDocument();
  });

  it('dims rows that have already been read', () => {
    render(
      <ActivitiesList
        scope={PageScope.ORGANIZATION}
        isStatsEnabled={false}
        isFiltersEnabled={false}
      />,
    );

    const readRow = screen.getByText('A plain detail line').closest('tr');
    expect(readRow).toHaveClass('opacity-50');
  });

  it('offers a bulk mark-all-read action while unread activities exist', async () => {
    const user = userEvent.setup();
    render(
      <ActivitiesList
        scope={PageScope.ORGANIZATION}
        isStatsEnabled={false}
        isFiltersEnabled={false}
      />,
    );

    const bulkButton = screen.getByRole('button', { name: /mark all read/i });
    expect(bulkButton).toBeEnabled();

    await user.click(bulkButton);

    await waitFor(() => {
      expect(mockMarkActivitiesAsRead).toHaveBeenCalledWith();
    });
  });

  it('names how many activities the bulk action marks as read', async () => {
    const user = userEvent.setup();
    render(
      <ActivitiesList
        scope={PageScope.ORGANIZATION}
        isStatsEnabled={false}
        isFiltersEnabled={false}
      />,
    );

    await user.click(screen.getAllByRole('checkbox')[1]);

    expect(
      screen.getByRole('button', { name: 'Mark 1 as read' }),
    ).toBeEnabled();
  });

  it('translates the bulk action and the pagination total', async () => {
    locale.isPseudo = true;
    const translate = translateFromPseudoCatalog('pages.activities');
    const user = userEvent.setup();
    render(
      <ActivitiesList
        scope={PageScope.ORGANIZATION}
        isStatsEnabled={false}
        isFiltersEnabled={false}
      />,
    );

    expect(
      screen.getByRole('button', { name: translate('markAllRead') }),
    ).toBeEnabled();
    expect(
      screen.getByRole('navigation', { name: 'pagination' }),
    ).toHaveTextContent(translate('totalLabel'));

    await user.click(screen.getAllByRole('checkbox')[1]);

    expect(
      screen.getByRole('button', {
        name: translate('markSelectedRead', { count: 1 }),
      }),
    ).toBeEnabled();
  });

  it('disables the bulk action when every activity is already read', () => {
    mockActivities = [buildActivity({ id: 'activity-2', isRead: true })];

    render(
      <ActivitiesList
        scope={PageScope.ORGANIZATION}
        isStatsEnabled={false}
        isFiltersEnabled={false}
      />,
    );

    expect(
      screen.getByRole('button', { name: /mark all read/i }),
    ).toBeDisabled();
  });

  it('shows the generated asset from the signed URL on its ingredient', () => {
    mockActivities = [
      buildActivity({
        entityId: 'ing-42',
        entityModel: 'Ingredient',
        id: 'generating-image',
        ingredient: signedIngredient(
          'ing-42',
          'https://cdn.example/signed-image?sig=1',
        ),
        key: ActivityKey.IMAGE_PROCESSING,
        value: JSON.stringify({ ingredientId: 'ing-42', type: 'generation' }),
      }),
    ];

    render(
      <ActivitiesList
        scope={PageScope.ORGANIZATION}
        isStatsEnabled={false}
        isFiltersEnabled={false}
      />,
    );

    expect(
      screen.getByRole('img', { name: /activity asset/i }),
    ).toHaveAttribute('src', 'https://cdn.example/signed-image?sig=1');
  });

  it('shows no asset for a row without a populated ingredient, never one built from the id', () => {
    mockActivities = [
      buildActivity({
        entityId: 'ing-42',
        entityModel: 'Ingredient',
        id: 'unpopulated-image',
        key: ActivityKey.IMAGE_PROCESSING,
        value: JSON.stringify({ ingredientId: 'ing-42', type: 'generation' }),
      }),
    ];

    render(
      <ActivitiesList
        scope={PageScope.ORGANIZATION}
        isStatsEnabled={false}
        isFiltersEnabled={false}
      />,
    );

    expect(
      screen.queryByRole('img', { name: /activity asset/i }),
    ).not.toBeInTheDocument();
  });

  it('shows a post once, with its image, account and the states it went through', () => {
    mockActivities = [
      buildActivity({
        entityId: 'post-1',
        entityModel: 'post',
        id: 'post-row',
        ingredient: {
          category: 'IMAGE',
          id: 'media-1',
          ingredientUrl: 'https://cdn.example/media-1.png',
        },
        key: ActivityKey.POST_LIFECYCLE_TRANSITION,
        postGroup: {
          eventIds: ['post-row', 'older-1', 'older-2'],
          postId: 'post-1',
          status: 'published',
          steps: [
            { at: '2026-01-01T08:45:03Z', from: 'scheduled', to: 'publishing' },
            { at: '2026-01-01T08:45:33Z', from: 'publishing', to: 'published' },
          ],
        },
        preview: {
          authorHandle: 'northwind.coffee',
          kind: 'post',
          platform: 'instagram',
          text: 'Cold brew season is here.',
          url: 'https://instagram.com/p/1',
        },
        value: JSON.stringify({ from: 'publishing', to: 'published' }),
      } as Partial<IActivity>),
    ];

    render(
      <ActivitiesList
        scope={PageScope.ORGANIZATION}
        isStatsEnabled={false}
        isFiltersEnabled={false}
      />,
    );

    expect(screen.getByText('Cold brew season is here.')).toBeInTheDocument();
    expect(
      screen.getByText(
        metaLineText(
          'Instagram @northwind.coffee · Scheduled → Publishing → Published',
        ),
      ),
    ).toBeInTheDocument();
    expect(
      screen.getByRole('img', { name: /activity asset/i }),
    ).toHaveAttribute('src', 'https://cdn.example/media-1.png');
    expect(screen.queryByText(/Post moved from/)).not.toBeInTheDocument();
  });

  it('opens a failed generation from the row and the explicit link', () => {
    mockActivities = [
      buildActivity({
        entityId: 'ing-9',
        entityModel: 'Ingredient',
        id: 'failed-image',
        key: ActivityKey.IMAGE_FAILED,
        value: JSON.stringify({
          error:
            'Provider timed out: {"ingredientId":"private-id","secret":"fixture-secret"}',
        }),
      }),
    ];

    render(
      <ActivitiesList
        scope={PageScope.ORGANIZATION}
        isStatsEnabled={false}
        isFiltersEnabled={false}
      />,
    );

    expect(
      screen.getByText(/The provider timed out\. Try again\./),
    ).toBeInTheDocument();
    expect(
      screen.queryByText(/fixture-secret|private-id/),
    ).not.toBeInTheDocument();
    expect(
      screen.getByRole('link', { name: /open failed to generate/i }),
    ).toHaveAttribute(
      'href',
      '/acme/news/library/assets?type=image&asset=ing-9',
    );
  });

  it('opens a disconnected social account on the brand Socials', () => {
    mockActivities = [
      buildActivity({
        id: 'social-disconnected',
        key: ActivityKey.SOCIAL_INTEGRATION_DISCONNECTED,
        value: 'Twitter credential requires reconnection',
      }),
    ];

    render(
      <ActivitiesList
        scope={PageScope.ORGANIZATION}
        isStatsEnabled={false}
        isFiltersEnabled={false}
      />,
    );

    expect(screen.getAllByRole('link')[0]).toHaveAttribute(
      'href',
      '/acme/news/agent?settings=brand%2Faccounts',
    );
  });

  it('shows the empty state when there is no activity', () => {
    mockActivities = [];

    render(
      <ActivitiesList
        scope={PageScope.ORGANIZATION}
        isStatsEnabled={false}
        isFiltersEnabled={false}
      />,
    );

    expect(screen.getByText('No activity yet')).toBeInTheDocument();
  });

  describe('row sidebar', () => {
    it('opens the sidebar from a row and keeps the name as the link', async () => {
      const user = userEvent.setup();
      mockActivities = [
        buildActivity({
          entityId: 'ing-9',
          entityModel: 'Ingredient',
          id: 'failed-image',
          key: ActivityKey.IMAGE_FAILED,
          value: JSON.stringify({ error: 'Provider timed out' }),
        }),
      ];
      renderWithSidebar(PageScope.ORGANIZATION);

      await user.click(
        screen.getByText(/The provider timed out\. Try again\./),
      );

      const rail = screen.getByTestId('rail');
      const panel = await within(rail).findByTestId('activity-detail-panel');
      expect(within(panel).getByRole('link', { name: 'Open' })).toHaveAttribute(
        'href',
        '/acme/news/library/assets?type=image&asset=ing-9',
      );
      expect(
        screen.getAllByRole('link', { name: /failed to generate/i })[0],
      ).toHaveAttribute('href', expect.stringContaining('asset=ing-9'));
    });

    it('moves read state into the rail header and leads the details with status', async () => {
      const user = userEvent.setup();
      mockActivities = [
        buildActivity({
          id: 'unread-published',
          organizationId: 'org-123',
          organizationLabel: 'Acme Studio',
          value: JSON.stringify({
            platform: 'instagram',
            url: 'https://instagram.com/p/abc',
          }),
        }),
      ];
      renderWithSidebar(PageScope.ORGANIZATION);

      await user.click(getActivityRows()[0]);

      const panel = await screen.findByTestId('activity-detail-panel');
      const header = screen.getByTestId('rail-header');
      const toggle = within(header).getByTestId('activity-toggle-read');
      expect(toggle).toHaveAccessibleName('Mark as read');
      expect(
        within(panel).queryByTestId('activity-toggle-read'),
      ).not.toBeInTheDocument();

      const terms = panel.querySelectorAll('dt');
      expect(terms[0]).toHaveTextContent('Status');
      expect(terms[1]).toHaveTextContent('Organization');

      await user.click(toggle);
      expect(mockToggleActivityRead).toHaveBeenCalledWith('unread-published');
    });

    it('offers Mark as unread for a read activity', async () => {
      const user = userEvent.setup();
      mockActivities = [buildActivity({ id: 'read-one', isRead: true })];
      renderWithSidebar(PageScope.ORGANIZATION);

      await user.click(getActivityRows()[0]);

      await screen.findByTestId('activity-detail-panel');
      expect(
        within(screen.getByTestId('rail-header')).getByTestId(
          'activity-toggle-read',
        ),
      ).toHaveAccessibleName('Mark as unread');
    });

    it('plays a completed video at the top of the details', async () => {
      const user = userEvent.setup();
      mockActivities = [
        buildActivity({
          entityId: 'vid-1',
          entityModel: 'Ingredient',
          id: 'video-done',
          ingredient: signedIngredient(
            'vid-1',
            'https://cdn.example/signed-video?sig=1',
          ),
          key: ActivityKey.VIDEO_GENERATED,
          value: JSON.stringify({ ingredientId: 'vid-1', type: 'generation' }),
        }),
      ];
      renderWithSidebar(PageScope.ORGANIZATION);

      await user.click(getActivityRows()[0]);

      const panel = await screen.findByTestId('activity-detail-panel');
      const video = panel.querySelector('video');
      expect(video).toHaveAttribute(
        'src',
        'https://cdn.example/signed-video?sig=1',
      );
    });

    it('shows the still for a completed image', async () => {
      const user = userEvent.setup();
      mockActivities = [
        buildActivity({
          entityId: 'img-1',
          entityModel: 'Ingredient',
          id: 'image-done',
          ingredient: signedIngredient(
            'img-1',
            'https://cdn.example/signed-still?sig=1',
          ),
          key: ActivityKey.IMAGE_GENERATED,
          value: JSON.stringify({ ingredientId: 'img-1', type: 'generation' }),
        }),
      ];
      renderWithSidebar(PageScope.ORGANIZATION);

      await user.click(getActivityRows()[0]);

      const panel = await screen.findByTestId('activity-detail-panel');
      expect(panel.querySelector('video')).toBeNull();
      expect(within(panel).getByRole('img')).toHaveAttribute(
        'src',
        'https://cdn.example/signed-still?sig=1',
      );
    });

    it('shows no media while a generation is running or after it failed', async () => {
      const user = userEvent.setup();
      mockActivities = [
        buildActivity({
          entityId: 'vid-2',
          entityModel: 'Ingredient',
          id: 'video-running',
          key: ActivityKey.VIDEO_PROCESSING,
          value: JSON.stringify({ ingredientId: 'vid-2', type: 'generation' }),
        }),
        buildActivity({
          entityId: 'img-2',
          entityModel: 'Ingredient',
          id: 'image-failed',
          key: ActivityKey.IMAGE_FAILED,
          value: JSON.stringify({ error: 'Provider timed out' }),
        }),
      ];
      renderWithSidebar(PageScope.ORGANIZATION);

      for (const row of [1, 2]) {
        await user.click(getActivityRows()[row - 1]);
        const panel = await screen.findByTestId('activity-detail-panel');
        expect(panel.querySelector('video')).toBeNull();
        expect(within(panel).queryByRole('img')).not.toBeInTheDocument();
      }
    });

    it('shows credits as the plain signed number', async () => {
      const user = userEvent.setup();
      mockActivities = [
        buildActivity({
          key: ActivityKey.CREDITS_REMOVE,
          value: JSON.stringify({ description: 'Image generation', value: 4 }),
        }),
      ];
      renderWithSidebar(PageScope.ORGANIZATION);

      await user.click(getActivityRows()[0]);

      const panel = await screen.findByTestId('activity-detail-panel');
      const term = within(panel).getByText('Credits');
      expect(term.nextElementSibling).toHaveTextContent(/^−4$/);
    });
  });

  describe('admin scope', () => {
    function renderAdmin() {
      return renderWithSidebar(PageScope.SUPERADMIN);
    }

    it('shows the organization name in its own column', () => {
      mockActivities = [
        buildActivity({
          organizationLabel: 'Acme Studio',
        } as Partial<IActivity>),
        buildActivity({ id: 'no-org' }),
      ];
      renderAdmin();

      expect(
        screen.getByRole('columnheader', { name: 'Organization' }),
      ).toBeInTheDocument();
      expect(screen.getByText('Acme Studio')).toBeInTheDocument();
    });

    it('never links into the activity owner’s account', () => {
      mockActivities = [
        buildActivity({
          entityId: 'ing-9',
          entityModel: 'Ingredient',
          id: 'failed-image',
          key: ActivityKey.IMAGE_FAILED,
          value: JSON.stringify({ error: 'Provider timed out' }),
        }),
      ];
      renderAdmin();

      expect(
        screen.queryByRole('link', { name: /open failed to generate/i }),
      ).not.toBeInTheDocument();
      expect(
        screen.queryByRole('link', { name: /library\/assets/ }),
      ).not.toBeInTheDocument();
    });

    it('offers no Open link in the sidebar', async () => {
      const user = userEvent.setup();
      mockActivities = [
        buildActivity({
          entityId: 'ing-9',
          entityModel: 'Ingredient',
          id: 'failed-image',
          key: ActivityKey.IMAGE_FAILED,
          value: JSON.stringify({ error: 'Provider timed out' }),
        }),
      ];
      renderAdmin();

      await user.click(
        screen.getByText(/The provider timed out\. Try again\./),
      );

      const panel = await screen.findByTestId('activity-detail-panel');
      expect(
        within(panel).queryByRole('link', { name: 'Open' }),
      ).not.toBeInTheDocument();
    });

    it('opens the activity detail when a row is clicked', async () => {
      const user = userEvent.setup();
      mockActivities = [
        buildActivity({
          id: 'failed-image',
          key: ActivityKey.IMAGE_FAILED,
          organizationId: 'org-123',
          organizationLabel: 'Acme Studio',
          userId: 'user-456',
          userLabel: 'Dana Fox',
          value: JSON.stringify({ error: 'Provider timed out' }),
        }),
      ];
      renderAdmin();

      await user.click(
        screen.getByText(/The provider timed out\. Try again\./),
      );

      const dialog = await screen.findByTestId('activity-detail-panel');
      expect(within(dialog).getByText('Acme Studio')).toBeInTheDocument();
      expect(within(dialog).getByText('Dana Fox')).toBeInTheDocument();
      expect(within(dialog).queryByText('org-123')).not.toBeInTheDocument();
      expect(within(dialog).queryByText('user-456')).not.toBeInTheDocument();
      expect(within(dialog).getByRole('alert')).toHaveTextContent(
        'Provider timed out',
      );
    });

    it('keeps the live post link on its network inside the detail', async () => {
      const user = userEvent.setup();
      mockActivities = [
        buildActivity({
          id: 'published',
          value: JSON.stringify({
            platform: 'instagram',
            url: 'https://instagram.com/p/abc',
          }),
        }),
      ];
      renderAdmin();

      await user.click(getActivityRows()[0]);

      const dialog = await screen.findByTestId('activity-detail-panel');
      expect(
        within(dialog).getByRole('link', { name: /view on instagram/i }),
      ).toHaveAttribute('href', 'https://instagram.com/p/abc');
    });
  });
  describe('names and the post behind a breakout', () => {
    const breakoutPreview = {
      authorHandle: 'vincentshipsit',
      authorName: 'Vincent Ships It',
      kind: 'post' as const,
      metrics: { likes: 38, replies: 6, reposts: 4, views: 9400 },
      platform: 'twitter',
      publishedAt: '2026-11-09T11:48:00.000Z',
      ratio: 6.8,
      remixQuery: 'remixPostId=post-1',
      text: 'Is AI not supposed to use all of the water on Earth??',
      url: 'https://x.com/vincentshipsit/status/123',
    };

    function breakoutActivity(overrides: Partial<IActivity> = {}) {
      return buildActivity({
        brandId: 'brand-id-1',
        brandLabel: 'Vincent Ships It',
        entityId: 'response-id-1',
        entityModel: 'BreakoutResponse',
        id: 'breakout',
        key: ActivityKey.BREAKOUT_REMIX_OFFERED,
        organizationId: 'org-id-1',
        organizationLabel: 'Genfeed.Ai',
        origin: 'workflow',
        preview: breakoutPreview,
        source: 'breakout-detection',
        userId: 'user-id-1',
        userLabel: 'Vincent',
        value: '“Is AI not supposed…” is outperforming your usual X posts',
        ...overrides,
      } as Partial<IActivity>);
    }

    it('reads names and plain words in the detail, with the ids behind a toggle', async () => {
      const user = userEvent.setup();
      mockActivities = [breakoutActivity()];
      renderWithSidebar(PageScope.BRAND);

      await user.click(getActivityRows()[0]);

      const panel = await screen.findByTestId('activity-detail-panel');
      const detail = (term: string) =>
        within(panel).getByText(term).nextElementSibling;
      expect(detail('User')).toHaveTextContent('Vincent');
      expect(detail('Organization')).toHaveTextContent('Genfeed.Ai');
      expect(detail('Brand')).toHaveTextContent('Vincent Ships It');
      expect(detail('Activity')).toHaveTextContent('Breakout remix offered');
      expect(detail('Source')).toHaveTextContent('Breakout detection');
      expect(detail('Origin')).toHaveTextContent('Workflow');
      expect(detail('Entity')).toHaveTextContent('Breakout response');
      expect(within(panel).queryByText('org-id-1')).not.toBeInTheDocument();
      expect(
        within(panel).queryByText('response-id-1'),
      ).not.toBeInTheDocument();

      await user.click(within(panel).getByText('Technical details'));
      expect(within(panel).getByText('org-id-1')).toBeInTheDocument();
      expect(within(panel).getByText('response-id-1')).toBeInTheDocument();
    });

    it('shows the post itself with its source and a remix, not only the stored sentence', async () => {
      vi.useFakeTimers({ toFake: ['Date'] });
      vi.setSystemTime(new Date('2026-11-23T12:00:00Z'));
      const user = userEvent.setup();
      mockActivities = [breakoutActivity()];
      renderWithSidebar(PageScope.BRAND);

      await user.click(getActivityRows()[0]);

      const card = await screen.findByTestId('activity-post-preview');
      expect(
        within(card).getByText(
          'Is AI not supposed to use all of the water on Earth??',
        ),
      ).toBeInTheDocument();
      expect(within(card).getByText('@vincentshipsit')).toBeInTheDocument();
      expect(within(card).getByText('Nov 9')).toBeInTheDocument();
      expect(within(card).getByText('6.8× usual')).toBeInTheDocument();
      expect(
        within(card).getByRole('link', { name: 'View on (X) Twitter' }),
      ).toHaveAttribute('href', 'https://x.com/vincentshipsit/status/123');
      expect(
        within(card).getByRole('link', { name: 'Remix this post' }),
      ).toHaveAttribute(
        'href',
        expect.stringMatching(/\/analytics\/posts\?remixPostId=post-1$/),
      );
    });

    it('offers no remix to an operator, who cannot open the account', async () => {
      const user = userEvent.setup();
      mockActivities = [breakoutActivity()];
      renderWithSidebar(PageScope.SUPERADMIN);

      await user.click(getActivityRows()[0]);

      const card = await screen.findByTestId('activity-post-preview');
      expect(
        within(card).queryByRole('link', { name: 'Remix this post' }),
      ).not.toBeInTheDocument();
    });

    it('shows the post in a hover card on the row', async () => {
      const user = userEvent.setup();
      mockActivities = [breakoutActivity()];
      render(
        <ActivitiesList
          scope={PageScope.BRAND}
          isStatsEnabled={false}
          isFiltersEnabled={false}
        />,
      );

      await user.hover(screen.getByText('A post is breaking out. Remix it'));

      expect(
        await screen.findByTestId('activity-post-preview'),
      ).toHaveTextContent('Is AI not supposed to use all of the water');
    });
  });

  describe('a credit charge for generated media', () => {
    const FILE_URL = 'https://cdn.example/signed-file?sig=1';

    function chargeActivity(
      chargeOutputState: ChargeOutputState | undefined,
      output?: Partial<IIngredient>,
    ): IActivity {
      return buildActivity({
        chargeOutputState,
        entityModel: 'CreditTransaction',
        ingredient: output as IIngredient | undefined,
        key: ActivityKey.CREDITS_REMOVE,
        source: 'video-generation',
        value: JSON.stringify({ description: 'Video generation', value: 78 }),
      });
    }

    function output(
      category: IngredientCategory,
      overrides: Partial<IIngredient> = {},
    ): Partial<IIngredient> {
      return {
        category,
        cdnUrl: FILE_URL,
        id: 'asset-1',
        ingredientUrl: FILE_URL,
        ...overrides,
      };
    }

    async function openCharge(activity: IActivity): Promise<HTMLElement> {
      mockActivities = [activity];
      renderWithSidebar(PageScope.BRAND);
      await userEvent.setup().click(getActivityRows()[0]);
      return screen.findByTestId('activity-detail-panel');
    }

    it('plays the video and links straight to it', async () => {
      const panel = await openCharge(
        chargeActivity(
          ChargeOutputState.AVAILABLE,
          output(IngredientCategory.VIDEO),
        ),
      );

      expect(panel.querySelector('video')).toHaveAttribute('src', FILE_URL);
      expect(
        within(panel)
          .getByRole('link', { name: 'Open video' })
          .getAttribute('href'),
      ).toMatch(/^\/acme\/news\/library\/.*asset-1/);
      expect(
        within(panel).queryByTestId('activity-charge-notice'),
      ).not.toBeInTheDocument();
      // The row itself shows the video's first frame.
      expect(
        getActivityRows()[0].querySelector('video')?.getAttribute('src'),
      ).toContain(FILE_URL);
    });

    it('shows the image and links straight to it', async () => {
      const panel = await openCharge(
        chargeActivity(
          ChargeOutputState.AVAILABLE,
          output(IngredientCategory.IMAGE),
        ),
      );

      expect(panel.querySelector('img')).toHaveAttribute('src', FILE_URL);
      expect(
        within(panel).getByRole('link', { name: 'Open image' }),
      ).toBeInTheDocument();
      expect(getActivityRows()[0].querySelector('img')).toHaveAttribute(
        'src',
        FILE_URL,
      );
    });

    it.each([IngredientCategory.MUSIC, IngredientCategory.VOICE])(
      'plays %s and links straight to it',
      async (category) => {
        const panel = await openCharge(
          chargeActivity(ChargeOutputState.AVAILABLE, output(category)),
        );

        expect(
          within(panel).getByRole('button', { name: /^Play preview/ }),
        ).toBeEnabled();
        expect(
          within(panel).getByRole('link', { name: 'Open audio' }),
        ).toBeInTheDocument();
      },
    );

    it.each([
      [ChargeOutputState.DELETED, /deleted/i],
      [ChargeOutputState.MULTIPLE, /more than one|several/i],
      [ChargeOutputState.UNAVAILABLE, /./],
    ])(
      'says why there is nothing to show when it is %s',
      async (state, copy) => {
        const panel = await openCharge(chargeActivity(state));

        expect(
          within(panel).getByTestId('activity-charge-notice'),
        ).toHaveTextContent(copy);
        expect(
          panel.querySelector('video, img, [data-media-player]'),
        ).toBeNull();
        expect(getActivityRows()[0].querySelector('video, img')).toBeNull();
      },
    );

    it('never plays a URL the API did not sign', async () => {
      const panel = await openCharge(
        chargeActivity(
          ChargeOutputState.AVAILABLE,
          output(IngredientCategory.VIDEO, {
            cdnUrl: undefined,
            ingredientUrl: 'https://cdn.example/ingredients/videos/asset-1',
          }),
        ),
      );

      expect(panel.querySelector('video')).toBeNull();
      expect(
        within(panel).getByTestId('activity-charge-notice'),
      ).toBeInTheDocument();
    });

    it('adds no notice to a charge that never had media', async () => {
      const panel = await openCharge(chargeActivity(undefined));

      expect(
        within(panel).queryByTestId('activity-charge-notice'),
      ).not.toBeInTheDocument();
    });
  });
});
