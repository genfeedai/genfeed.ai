import {
  createTestQueryClient,
  queryClientWrapper,
} from '@app-tests/query-client.harness';
import type { StoryboardARollChunk } from '@genfeedai/contracts/api-types/contracts/storyboard-a-roll.contract';
import type { StoryboardSegment } from '@genfeedai/contracts/api-types/contracts/storyboard-plan.contract';
import type { StoryboardRun } from '@genfeedai/contracts/api-types/contracts/storyboard-run.contract';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Toaster, toast } from '@ui/primitives/toaster';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type {
  StoryboardLongFormActions,
  StoryboardLongFormBoardProps,
} from '@/features/studio/props/storyboard.props';
import StoryboardLongFormBoard from './StoryboardLongFormBoard';

const wallet = vi.hoisted(() => ({ genfeedBalance: 1000 }));
vi.mock('@/hooks/data/billing/use-topbar-balances/use-topbar-balances', () => ({
  useTopbarBalances: () => wallet,
}));
vi.mock('next-intl', async () => {
  const { translateFromCatalog } = await import('@app-tests/next-intl.stub');
  return { useLocale: () => 'en', useTranslations: translateFromCatalog };
});
interface Confirmation {
  message: string;
  onConfirm: () => void;
}
/** The page around the board: the open question and the address bar. */
const page = vi.hoisted(() => ({
  confirmation: undefined as Confirmation | undefined,
  visited: [] as string[],
}));
vi.mock(
  '@genfeedai/contexts/providers/global-modals/global-modals.hooks',
  () => ({
    useConfirmModal: () => ({
      openConfirm: (confirmation: Confirmation) => {
        page.confirmation = confirmation;
      },
    }),
  }),
);
vi.mock('@hooks/auth/use-auth-identity/use-auth-identity', async () => ({
  useAuthIdentity: (await import('@app-tests/query-client.harness'))
    .useTestViewer,
}));
vi.mock('next/navigation', () => ({
  useRouter: () => ({
    push: (href: string) => page.visited.push(href),
  }),
}));
vi.mock('@hooks/navigation/use-org-url', () => ({
  useOrgUrl: () => ({ href: (path: string) => `/org/brand${path}` }),
}));

const HASH = 'a'.repeat(64);
const segments: StoryboardSegment[] = [
  {
    id: 'segment-1',
    ordinal: 1,
    sectionLabel: 'Hook',
    narration: 'Most creators quit too early. Here is why.',
    estimatedSeconds: 4,
    cutaways: [
      {
        id: 'cut-1',
        kind: 'still',
        brief: 'A calendar with crossed-out days',
        startSeconds: 1,
        durationSeconds: 2,
      },
    ],
  },
];

function chunk(state: StoryboardARollChunk['state']): StoryboardARollChunk {
  return {
    id: '0b8f4f7e-8d7a-4c1e-9a55-1f0f3c2f9e01',
    ordinal: 1,
    pieces: [{ segmentId: 'segment-1', start: 0, end: 42 }],
    text: segments[0]?.narration ?? '',
    fingerprint: HASH,
    estimatedSeconds: 4,
    state,
    actorUserId: 'user-1',
    credits: 12,
    billingMode: 'platform',
    ...(state === 'ready' ? { assetId: 'video-1', durationSeconds: 4.2 } : {}),
    createdAt: '2026-10-26T10:00:00.000Z',
    updatedAt: '2026-10-26T10:00:00.000Z',
  };
}

function runWith(config: Partial<StoryboardRun['config']> = {}) {
  return {
    id: 'run-1',
    brandId: 'brand-1',
    organizationId: 'org-1',
    config: { revision: 3, ...config },
  } as unknown as StoryboardRun;
}

const presenterQuote = {
  revision: 3,
  modelKey: 'heygen/avatar-iv',
  billingMode: 'platform' as const,
  inputHash: HASH,
  items: [{ ordinal: 1, characters: 42, estimatedSeconds: 65, credits: 30 }],
  readyChunkIds: [],
  total: 30,
};
const stillQuote = {
  revision: 3,
  modelKey: 'image-model',
  billingMode: 'platform' as const,
  inputHash: HASH,
  items: [{ shotId: 'cut-1', credits: 2 }],
  total: 2,
};

/** A server that prices each step and keeps the work it was told to do. */
function createServer(overrides: Partial<StoryboardLongFormActions> = {}) {
  const started: unknown[] = [];
  const actions: StoryboardLongFormActions = {
    isDrawingCutaways: false,
    quoteCutaways: async (revision) => ({ ...stillQuote, revision }),
    generateCutaways: async (quote) => {
      started.push({ stills: quote });
      return runWith();
    },
    quotePresenter: async () => presenterQuote,
    renderPresenter: async (track, quote) => {
      started.push({ quote, track });
      return runWith();
    },
    estimateLongForm: async (revision) => ({
      revision,
      billingMode: 'platform' as const,
      cutaways: { parts: 1, credits: 2 },
      animatic: { parts: 1, credits: 1, seconds: 65 },
      presenter: {
        parts: 0,
        credits: 0,
        problem: 'Approve the storyboard before rendering the presenter.',
      },
      totalCredits: 3,
    }),
    translateLongForm: async (revision, language) => ({
      ...runWith({ revision }),
      id: `run-${language}`,
    }),
    assembleLongForm: async (track) => ({
      editorProjectId: `project-${track}`,
      skippedCutawayIds: [],
    }),
    ...overrides,
  };
  return { actions, started };
}

function renderBoard(overrides: Partial<StoryboardLongFormBoardProps> = {}) {
  const props: StoryboardLongFormBoardProps = {
    run: runWith(),
    segments,
    isApproved: false,
    isDisabled: false,
    cutawayStills: {},
    onPatchSegment: () => undefined,
    onPatchCutaway: () => undefined,
    onPerform: (action) => {
      void action(3);
    },
    actions: createServer().actions,
    ...overrides,
  };
  render(
    <>
      <StoryboardLongFormBoard {...props} />
      <Toaster />
    </>,
    { wrapper: queryClientWrapper(createTestQueryClient()) },
  );
}

const press = (name: string) =>
  userEvent.click(screen.getByRole('button', { name }));

/** A run whose presenter track has one part in this state. */
const presenterRun = (state: StoryboardARollChunk['state']) =>
  runWith({
    aRoll: {
      presenterId: 'presenter-1',
      modelKey: 'heygen/avatar-iv',
      chunks: [chunk(state)],
    },
  });

describe('StoryboardLongFormBoard', () => {
  beforeEach(() => {
    wallet.genfeedBalance = 1000;
    page.confirmation = undefined;
    page.visited = [];
  });
  afterEach(() => {
    toast.dismiss();
  });

  it('shows the script and holds the presenter render until approval', () => {
    renderBoard();
    expect(screen.getByDisplayValue(segments[0]?.narration ?? '')).toBeTruthy();
    expect(
      screen.getByDisplayValue('A calendar with crossed-out days'),
    ).toBeTruthy();
    expect(screen.getByText('0 of 1 cutaways have footage')).toBeTruthy();
    expect(
      screen.getByRole('button', { name: 'Render presenter' }),
    ).toHaveProperty('disabled', true);
    expect(
      screen.getByText('Approve the storyboard to render the presenter.'),
    ).toBeTruthy();
  });

  it('says how many B-roll stills are drawn, then draws them at that price', async () => {
    const { actions, started } = createServer();
    renderBoard({ actions });
    await press('Draw missing stills');
    expect(await screen.findByText('Drawing 1 still.')).toBeTruthy();
    await waitFor(() => expect(started).toEqual([{ stills: stillQuote }]));
  });

  it('asks before the paid presenter render and renders the accepted quote', async () => {
    const { actions, started } = createServer();
    renderBoard({ actions, isApproved: true });
    await press('Render presenter');
    await waitFor(() =>
      expect(page.confirmation?.message).toBe(
        '1 part, about 01:05 of video. Parts already rendered are not charged again.',
      ),
    );
    expect(started).toEqual([]);
    page.confirmation?.onConfirm();
    await waitFor(() =>
      expect(started).toEqual([{ quote: presenterQuote, track: 'aRoll' }]),
    );
  });

  it('opens the finished edit in the Editor once every part is ready', async () => {
    renderBoard({ isApproved: true, run: presenterRun('ready') });
    expect(screen.getByText('1 of 1 parts ready')).toBeTruthy();
    await press('Open the edit');
    await waitFor(() =>
      expect(page.visited).toEqual(['/org/brand/editor/project-aRoll']),
    );
    expect(screen.queryByText(/stayed out of the edit/)).toBeNull();
  });

  it('says which cutaways stayed out of the edit', async () => {
    const { actions } = createServer({
      assembleLongForm: async () => ({
        editorProjectId: 'project-9',
        skippedCutawayIds: ['cutaway-1', 'cutaway-2'],
      }),
    });
    renderBoard({ actions, isApproved: true, run: presenterRun('ready') });
    await press('Open the edit');
    expect(
      await screen.findByText(
        '2 cutaways have no finished footage and stayed out of the edit. The presenter shows there.',
      ),
    ).toBeTruthy();
    expect(page.visited).toEqual(['/org/brand/editor/project-9']);
  });

  it('says every step asks first, without a credit total', async () => {
    renderBoard();
    expect(
      await screen.findByText(
        'Each step asks before it charges. Approve the storyboard before rendering the presenter.',
      ),
    ).toBeTruthy();
  });

  it('shows no cost text when the estimate cannot be read', async () => {
    let isRefused = false;
    const { actions } = createServer({
      estimateLongForm: async () => {
        isRefused = true;
        throw new Error('estimate failed');
      },
    });
    renderBoard({ actions });
    await waitFor(() => expect(isRefused).toBe(true));
    expect(screen.queryByText(/Each step asks before it charges/)).toBeNull();
  });

  it('warns when the rest of the video takes a large share of the remaining usage', async () => {
    wallet.genfeedBalance = 10;
    renderBoard();
    expect(
      await screen.findByText(/Uses about 30% of your remaining usage\./),
    ).toBeTruthy();
  });

  it('makes a copy in the chosen language and opens it', async () => {
    renderBoard();
    await press('Make a copy in this language');
    expect(
      await screen.findByText('The Spanish copy is ready to review.'),
    ).toBeTruthy();
    expect(page.visited).toEqual(['/org/brand/storyboard/run-es']);
  });

  it('keeps the animatic closed while its parts are still speaking', () => {
    renderBoard({
      run: runWith({
        animatic: {
          presenterId: 'presenter-1',
          modelKey: 'elevenlabs/flash',
          chunks: [chunk('submitted')],
        },
      }),
    });
    expect(screen.getByText('Speaking the script')).toBeTruthy();
    expect(
      screen.getByRole('button', { name: 'Open animatic' }),
    ).toHaveProperty('disabled', true);
    expect(
      screen.getByRole('button', { name: 'Draft animatic' }),
    ).toHaveProperty('disabled', true);
  });
});
