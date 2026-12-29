import { queryClientWrapper } from '@app-tests/query-client.harness';
import {
  fireEvent,
  render as renderView,
  screen,
  waitFor,
} from '@testing-library/react';
import '@testing-library/jest-dom/vitest';
import type { ReactElement, ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import ContentRunDetailPage from '@/features/content-runs/detail/content-run-detail';

vi.mock('next-intl', async () => {
  const { translateFromCatalog } = await import('./next-intl.stub');

  return { useTranslations: translateFromCatalog };
});

/** The run reads through React Query; each render gets a fresh cache. */
function render(ui: ReactElement) {
  return renderView(ui, { wrapper: queryClientWrapper() });
}

const findOne = vi.fn();
const createRemixPack = vi.fn();

vi.mock('@hooks/auth/use-authed-service/use-authed-service', () => ({
  useAuthedService: () => async () => ({
    createRemixPack,
    findOne,
  }),
}));

vi.mock('@hooks/auth/use-auth-identity/use-auth-identity', async () => ({
  useAuthIdentity: (await import('@app-tests/query-client.harness'))
    .useTestViewer,
}));

vi.mock('@hooks/navigation/use-org-url', () => ({
  useOrgUrl: () => ({
    href: (path: string) => `/acme/main${path}`,
  }),
}));

vi.mock('@services/content/content-runs.service', () => ({
  ContentRunsService: {
    getInstance: vi.fn(),
  },
}));

vi.mock('@ui/layout/container/Container', () => ({
  default: ({
    children,
    label,
  }: {
    children: ReactNode;
    label?: ReactNode;
  }) => (
    <section>
      <h1>{label}</h1>
      {children}
    </section>
  ),
}));

describe('ContentRunDetailPage', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    findOne.mockResolvedValue({
      _id: 'run-1',
      analyticsSummary: {
        engagementRate: 4.25,
        engagements: 425,
        impressions: 10_000,
        metadata: {},
        summary: 'Variant A is outperforming replies.',
        topSignals: ['Hook retained attention'],
        winningVariantId: 'variant-a',
      },
      brief: {
        angle: 'AI workflow proof',
        audience: 'Founders',
        channelFit: 'Strong fit for X',
        confidence: 0.82,
        evidence: ['Source: https://example.com/post/1'],
        hypothesis: 'Turn the trend into a proof thread.',
      },
      createdAt: '2026-05-01T09:00:00.000Z',
      creditsUsed: 3,
      publish: {
        metadata: {},
        platform: 'twitter',
        postIds: ['post-1'],
        publishedAt: '2026-05-01T11:00:00.000Z',
        variantId: 'variant-a',
      },
      recommendations: [
        {
          action: 'Promote the winning hook',
          confidence: 0.9,
          metadata: {},
          rationale: 'Engagement is above baseline.',
          type: 'repeat',
        },
      ],
      skillSlug: 'trend-remix',
      status: 'completed',
      variants: [
        {
          angle: 'Founder proof thread',
          content: 'Here is the working loop.',
          format: 'post-thread',
          id: 'variant-a',
          metadata: {},
          platform: 'twitter',
          status: 'ready',
          type: 'text',
        },
      ],
    });
  });

  it('renders the full content run lifecycle and subview navigation', async () => {
    render(<ContentRunDetailPage runId="run-1" />);

    await waitFor(() => {
      expect(findOne).toHaveBeenCalledWith('run-1', expect.any(AbortSignal));
    });

    expect(
      screen.getByRole('heading', { name: 'AI workflow proof' }),
    ).toBeInTheDocument();
    expect(screen.getByText('Source Brief')).toBeInTheDocument();
    expect(screen.getByText('Remix Variants')).toBeInTheDocument();
    expect(screen.getByText('Publish Events')).toBeInTheDocument();
    expect(screen.getByText('Analytics Summary')).toBeInTheDocument();
    expect(screen.getByText('Recommended Next Actions')).toBeInTheDocument();
    expect(
      screen.getByText('Variant A is outperforming replies.'),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole('link', { name: /Remix/i }),
    ).not.toBeInTheDocument();
    expect(
      screen.getByRole('button', {
        name: 'Create remix pack from this content run',
      }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole('link', { name: /All Content Runs/i }),
    ).toHaveAttribute('href', '/acme/main/automation/content-runs');
    expect(screen.getByRole('link', { name: /Publish/i })).toHaveAttribute(
      'href',
      '/acme/main/publishing/overview',
    );
    expect(screen.getByRole('link', { name: /Analytics/i })).toHaveAttribute(
      'href',
      '/acme/main/analytics/posts',
    );
  });

  it('creates a remix pack from the exact authorized content run', async () => {
    const updatedRun = {
      _id: 'run-1',
      brief: { angle: 'AI workflow proof' },
      status: 'completed',
      variants: [],
    };
    createRemixPack.mockResolvedValue(updatedRun);

    render(<ContentRunDetailPage runId="run-1" />);

    await screen.findByRole('heading', { name: 'AI workflow proof' });
    fireEvent.click(
      screen.getByRole('button', {
        name: 'Create remix pack from this content run',
      }),
    );

    await waitFor(() => {
      expect(createRemixPack).toHaveBeenCalledWith('run-1');
    });
  });
});
