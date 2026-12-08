import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('@web-hooks/ui/use-marketing-entrance', () => ({
  useMarketingEntrance: () => ({ current: null }),
}));

vi.mock('@services/core/environment.service', () => ({
  EnvironmentService: {
    apiEndpoint: 'https://api.genfeed.test/v1',
    apps: {
      app: 'https://app.genfeed.test',
      website: 'https://genfeed.test',
    },
  },
}));

vi.mock('@web-components/buttons/tracked/ButtonTracked', () => ({
  default: ({ children }: { children: ReactNode }) => <>{children}</>,
}));

vi.mock('@web-components/PageLayout', () => ({
  default: ({
    children,
    description,
    heroVisual,
    title,
  }: {
    children: ReactNode;
    description: ReactNode;
    heroVisual: ReactNode;
    title: ReactNode;
  }) => (
    <main>
      <h1>{title}</h1>
      <p>{description}</p>
      {heroVisual}
      {children}
    </main>
  ),
}));

const { default: BenchmarkContent } = await import('./benchmark-content');
const { getBenchmarkData } = await import('./benchmark-loader');

const SEASON = {
  announcedAt: '2026-09-10T00:00:00.000Z',
  closedAt: null,
  contestantIds: ['genfeed-compiled.model', 'raw.model'],
  id: 's1-image',
  ladder: [],
  matchCount: 0,
  medium: 'image',
  openedAt: null,
  state: 'announced',
  taskIds: ['text-in-image'],
  title: 'Season One — Image',
  updatedAt: '2026-09-10T00:00:00.000Z',
};

const CONTESTANTS = [
  {
    addedAt: '2026-09-10T00:00:00.000Z',
    id: 'genfeed-compiled.model',
    isCompiled: true,
    label: 'Genfeed compile → Model',
    mediums: ['image'],
    modelId: 'provider/model',
    provider: 'genfeed',
    retiredAt: null,
  },
  {
    addedAt: '2026-09-10T00:00:00.000Z',
    id: 'raw.model',
    isCompiled: false,
    label: 'Model',
    mediums: ['image'],
    modelId: 'provider/model',
    provider: 'provider',
    retiredAt: null,
  },
];

const TASKS = [
  {
    id: 'text-in-image',
    isDraft: false,
    medium: 'image',
    outputSpec: { aspectRatio: '4:5', count: 1 },
    prompt: 'A sandwich board that reads CLOSED MONDAYS',
    rationale: 'Legible text is the most commercially decisive capability.',
    referenceRoles: ['none'],
    rubric: ['Is every character correct?'],
    title: 'Legible text',
    version: 1,
  },
  {
    id: 'motion-coherence',
    isDraft: true,
    medium: 'video',
    outputSpec: { aspectRatio: '16:9', count: 1, durationSeconds: 5 },
    prompt: 'A courier carries four boxes across a pavement.',
    rationale: 'Whether a subject survives its own movement.',
    referenceRoles: ['none'],
    rubric: ['Do the boxes stay the same four boxes?'],
    title: 'Motion coherence',
    version: 1,
  },
];

function mockFetchOnce(responses: Record<string, unknown>, status = 200): void {
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string) => {
      const key = Object.keys(responses).find((one) => url.includes(one));
      const payload = key ? responses[key] : null;

      return {
        json: async () => payload,
        ok: status === 200 && key !== undefined,
        status: key === undefined ? 404 : status,
        text: async () => (typeof payload === 'string' ? payload : ''),
      };
    }),
  );
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('benchmark loader', () => {
  it('reads the season, contestants and tasks from the public bench', async () => {
    mockFetchOnce({
      'data/contestants.json': CONTESTANTS,
      'data/seasons/s1-image.json': SEASON,
      'data/tasks.json': TASKS,
    });

    const data = await getBenchmarkData('s1-image');

    expect(data?.season.id).toBe('s1-image');
    expect(data?.contestants).toHaveLength(2);
    expect(data?.tasks).toHaveLength(2);
  });

  it('returns null rather than a stale ladder when the bench is unreachable', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => {
        throw new Error('network down');
      }),
    );

    // A benchmark that invents numbers when its source is unreachable is worse
    // than one that admits it cannot read them.
    await expect(getBenchmarkData('s1-unreachable')).resolves.toBeNull();
  });

  it('drops a malformed season instead of throwing inside a render', async () => {
    mockFetchOnce({
      'data/contestants.json': CONTESTANTS,
      'data/seasons/s1-broken.json': { id: 's1-broken', state: 'nonsense' },
      'data/tasks.json': TASKS,
    });

    await expect(getBenchmarkData('s1-broken')).resolves.toBeNull();
  });
});

describe('benchmark page', () => {
  it('says the ladder is empty on purpose when no match is recorded', () => {
    render(
      <BenchmarkContent
        data={{
          contestants: CONTESTANTS,
          season: SEASON,
          tasks: TASKS,
        }}
      />,
    );

    expect(
      screen.getByText('The ladder is empty on purpose'),
    ).toBeInTheDocument();
    expect(screen.getByText(/no match recorded/)).toBeInTheDocument();
  });

  it('ranks contestants once matches exist', () => {
    render(
      <BenchmarkContent
        data={{
          contestants: CONTESTANTS,
          season: {
            ...SEASON,
            ladder: [
              {
                contestantId: 'raw.model',
                losses: 0,
                matches: 1,
                rank: 1,
                rating: 1512,
                voids: 0,
                wins: 1,
              },
              {
                contestantId: 'genfeed-compiled.model',
                losses: 1,
                matches: 1,
                rank: 2,
                rating: 1488,
                voids: 0,
                wins: 0,
              },
            ],
            matchCount: 1,
          },
          tasks: TASKS,
        }}
      />,
    );

    expect(screen.getByText('1512')).toBeInTheDocument();
    // The compiled route ranking below the raw model it wraps is the result
    // the bench exists to be able to publish.
    expect(screen.getByText('1488')).toBeInTheDocument();
    expect(
      screen.queryByText('The ladder is empty on purpose'),
    ).not.toBeInTheDocument();
  });

  it('publishes the full prompt for every runnable task', () => {
    render(
      <BenchmarkContent
        data={{ contestants: CONTESTANTS, season: SEASON, tasks: TASKS }}
      />,
    );

    expect(
      screen.getByText('A sandwich board that reads CLOSED MONDAYS'),
    ).toBeInTheDocument();
  });

  it('marks video tasks as Season Two drafts rather than listing them as live', () => {
    render(
      <BenchmarkContent
        data={{ contestants: CONTESTANTS, season: SEASON, tasks: TASKS }}
      />,
    );

    expect(screen.getByText('Season Two draft')).toBeInTheDocument();
    expect(screen.getByText('Motion coherence')).toBeInTheDocument();
  });

  it('hides retired contestants and labels image drafts without calling them video', () => {
    render(
      <BenchmarkContent
        data={{
          contestants: [
            ...CONTESTANTS,
            {
              addedAt: '2026-09-10T00:00:00.000Z',
              id: 'retired.model',
              isCompiled: false,
              label: 'Retired Model',
              mediums: ['image'],
              modelId: 'provider/retired',
              provider: 'provider',
              retiredAt: '2026-11-06T00:00:00.000Z',
            },
          ],
          season: SEASON,
          tasks: [
            ...TASKS,
            {
              id: 'youtube-thumbnail-presenter',
              isDraft: true,
              medium: 'image',
              outputSpec: { aspectRatio: '16:9', count: 1 },
              prompt: 'A creator holds a vintage lens.',
              rationale: 'Tests presenter likeness with title text.',
              referenceRoles: ['character-sheet'],
              rubric: ['Is the face consistent?'],
              title: 'YouTube thumbnail presenter',
              version: 2,
            },
          ],
        }}
      />,
    );

    expect(screen.queryByText('Retired Model')).not.toBeInTheDocument();
    expect(screen.getByText('Drafts, not yet running')).toBeInTheDocument();
    expect(screen.getByText('Draft')).toBeInTheDocument();
  });

  it('refuses to render a ladder when the bench cannot be read', () => {
    render(<BenchmarkContent data={null} />);

    expect(
      screen.getByText('The bench could not be read.'),
    ).toBeInTheDocument();
  });

  it('switches between Automated Bench and Human Arena tabs and updates Human Elo after a blind vote', async () => {
    const match = {
      a: {
        artifactUrl: 'https://cdn.genfeed.ai/benchmark/s1-image/a.png',
        contestantId: 'genfeed-compiled.model',
        seed: 7,
      },
      b: {
        artifactUrl: 'https://cdn.genfeed.ai/benchmark/s1-image/b.png',
        contestantId: 'raw.model',
        seed: 7,
      },
      id: 's1-image:text-in-image:genfeed-compiled.model~raw.model',
      recordedAt: '2026-12-08T10:00:00.000Z',
      seasonId: 's1-image',
      state: 'recorded' as const,
      taskId: 'text-in-image',
      taskVersion: 1,
      verdict: 'a' as const,
      votes: [
        {
          choice: 'a' as const,
          judgeModelId: 'anthropic/claude-sonnet-4.6',
          rationale: 'Crisp lettering and accurate layout.',
        },
      ],
    };

    const fetchMock = vi.fn(async () => ({
      json: async () => ({
        data: {
          accepted: true,
          duplicate: false,
          ladder: [
            {
              contestantId: 'genfeed-compiled.model',
              losses: 0,
              rank: 1,
              rating: 1512,
              ties: 0,
              votes: 1,
              wins: 1,
            },
            {
              contestantId: 'raw.model',
              losses: 1,
              rank: 2,
              rating: 1488,
              ties: 0,
              votes: 1,
              wins: 0,
            },
          ],
          matchCount: 1,
          matchId: match.id,
          matchTallies: { [match.id]: { a: 1, b: 0, tie: 0, total: 1 } },
          matchTally: { a: 1, b: 0, tie: 0, total: 1 },
          seasonId: 's1-image',
          totalVotes: 1,
        },
      }),
      ok: true,
      status: 200,
    }));
    vi.stubGlobal('fetch', fetchMock);

    render(
      <BenchmarkContent
        data={{
          contestants: CONTESTANTS,
          matches: [match],
          season: { ...SEASON, matchCount: 1 },
          tasks: TASKS,
        }}
        initialArena={null}
      />,
    );

    // Blind before voting: Output A and Output B buttons exist; judge rationales are hidden.
    expect(screen.getByText(/Pick Output A/)).toBeInTheDocument();
    expect(screen.getByText(/Pick Output B/)).toBeInTheDocument();
    expect(
      screen.queryByText('Crisp lettering and accurate layout.'),
    ).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /Pick Output A/ }));

    await waitFor(() => {
      expect(
        screen.getByText('Crisp lettering and accurate layout.'),
      ).toBeInTheDocument();
    });

    expect(fetchMock).toHaveBeenCalledWith(
      'https://api.genfeed.test/v1/public/benchmark/votes',
      expect.objectContaining({ method: 'POST' }),
    );
    expect(screen.getByText('Human crowd split')).toBeInTheDocument();

    // Switch to the Human Arena tab and verify the live Elo rating rendered.
    fireEvent.click(screen.getByRole('radio', { name: /Human Arena/ }));
    expect(screen.getByText('1512')).toBeInTheDocument();
    expect(screen.getByText('1488')).toBeInTheDocument();
  });
});
