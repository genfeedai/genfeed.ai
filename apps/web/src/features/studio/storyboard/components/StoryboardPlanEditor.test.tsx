import {
  BreadcrumbLeafProvider,
  useBreadcrumbLeaf,
} from '@genfeedai/contexts/ui/breadcrumb-leaf-context';
import {
  ContextSidebarOutlet,
  ContextSidebarProvider,
  useContextSidebar,
} from '@genfeedai/contexts/ui/context-sidebar-context';
import { IngredientCategory } from '@genfeedai/contracts';
import type { StoryboardRun } from '@genfeedai/contracts/api-types/contracts/storyboard-run.contract';
import type { StoryboardRunCapabilities } from '@genfeedai/contracts/api-types/contracts/storyboard-run-capabilities.contract';
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { preloadButtonTooltip } from '@ui/primitives/button-tooltip';
import { metaLineText } from '@ui/typography/meta-line.testing';
import type { ReactNode } from 'react';
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type {
  StoryboardEditablePlan,
  StoryboardPlanEditorProps,
  StoryboardSelectProps,
} from '@/features/studio/props/storyboard.props';
import StoryboardPlanEditor from './StoryboardPlanEditor';

const wallet = vi.hoisted(() => ({ genfeedBalance: 1000 }));
vi.mock('@/hooks/data/billing/use-topbar-balances/use-topbar-balances', () => ({
  useTopbarBalances: () => wallet,
}));
vi.mock('next-intl', async () => {
  const { translateFromCatalog } = await import('@app-tests/next-intl.stub');
  return { useTranslations: translateFromCatalog };
});

const modelChoice = vi.hoisted(() => ({ isChoosing: false }));
vi.mock(
  '@genfeedai/contexts/user/use-is-choosing-models/use-is-choosing-models',
  () => ({ useIsChoosingModels: () => modelChoice.isChoosing }),
);

const modal = vi.hoisted(() => ({
  info: vi.fn(),
  openConfirm: vi.fn(),
  openGallery: vi.fn(),
}));
vi.mock('@services/core/notifications.service', () => ({
  NotificationsService: { getInstance: () => ({ info: modal.info }) },
}));
// jsdom has no ResizeObserver; the Radix Slider in each shot card measures its thumb.
class MockResizeObserver {
  disconnect = vi.fn();
  observe = vi.fn();
  unobserve = vi.fn();
}
vi.mock(
  '@genfeedai/contexts/providers/global-modals/global-modals.hooks',
  () => ({
    useConfirmModal: () => ({ openConfirm: modal.openConfirm }),
    useGalleryModal: () => ({ openGallery: modal.openGallery }),
  }),
);
vi.mock('next/navigation', () => ({
  usePathname: () => '/',
  useRouter: () => ({ prefetch: vi.fn(), push: vi.fn() }),
  useSearchParams: () => new URLSearchParams(),
}));
// The shell's sub-topbar: the editor's slots, without the shell providers.
vi.mock('@ui/layout/container/Container', () => ({
  default: ({
    children,
    overflow,
    leading,
    right,
  }: {
    children: ReactNode;
    overflow?: ReactNode;
    leading?: ReactNode;
    right?: ReactNode;
  }) => (
    <div>
      <div data-testid="topbar-leading">{leading}</div>
      <div data-testid="topbar-actions">
        {overflow}
        {right}
      </div>
      {children}
    </div>
  ),
}));
const getCharacterService = vi.hoisted(() => {
  const service = {
    replaceStoryboardCharacter: vi.fn(),
    listStoryboardCharacterReplacements: vi.fn(async () => ({
      operations: [],
    })),
    getStoryboardCharacterReplacementStatus: vi.fn(),
  };
  return vi.fn(async () => service);
});
vi.mock('@hooks/auth/use-authed-service/use-authed-service', () => ({
  useAuthedService: () => getCharacterService,
}));
vi.mock('@/features/studio/storyboard/hooks/use-storyboard-voices', () => ({
  useStoryboardVoices: () => ({ voices: [], status: 'loaded', retry: vi.fn() }),
}));
vi.mock('@hooks/navigation/use-org-url', () => ({
  useOrgUrl: () => ({ href: (path: string) => `/org/brand${path}` }),
}));
vi.mock('@/features/studio/storyboard/hooks/use-storyboard-assets', () => ({
  useStoryboardAssets: () => ({}),
}));
vi.mock('@/features/studio/storyboard/components/StoryboardAnimatic', () => ({
  default: () => <div data-testid="animatic" />,
}));
vi.mock('@/features/studio/storyboard/components/StoryboardSelect', () => ({
  default: ({
    ariaLabel,
    value,
    options,
    onChange,
    isDisabled,
  }: StoryboardSelectProps) => (
    <select
      aria-label={ariaLabel}
      value={value ?? '__none'}
      disabled={isDisabled}
      onChange={(event) =>
        onChange(
          event.target.value === '__none' ? undefined : event.target.value,
        )
      }
    >
      <option value="__none">Clear selection</option>
      {options.map((option) => (
        <option
          key={option.value}
          value={option.value}
          disabled={option.isDisabled}
        >
          {option.label}
        </option>
      ))}
    </select>
  ),
}));
const run = {
  id: 'run',
  organizationId: 'org',
  brandId: 'brand',
  createdAt: '2026-09-30T00:00:00Z',
  updatedAt: '2026-09-30T00:00:00Z',
  config: {
    origin: 'native' as const,
    contract: 'storyboard-run' as const,
    version: 1 as const,
    revision: 1,
    clientRequestId: 'f86c1871-d577-4dca-b79d-6d9f295a58cc',
    createdByUserId: 'user',
    submittedInputHash: 'a'.repeat(64),
    state: 'storyboard' as const,
    sourceSnapshot: {
      selector: { kind: 'brief', brief: 'Idea' },
      capturedAt: '2026-09-30T00:00:00Z',
    },
    plan: {
      title: 'Plan',
      logline: 'A scene',
      format: '9:16',
      videoModelKey: null,
      runtimeBudgetSeconds: 10,
      styleReferenceAssetIds: [],
      cast: [],
      shots: [1, 2].map((ordinal) => ({
        id: `shot-${ordinal}`,
        ordinal,
        action: 'Look up',
        durationSeconds: 5,
        onScreenSpeaker: false,
        stillFreshness: 'fresh',
        stillAssetId: `image-${ordinal}`,
        transition: 'cut',
      })),
    },
  },
} satisfies StoryboardRun;
const emptyRun = {
  ...run,
  config: {
    ...run.config,
    plan: { ...run.config.plan, shots: [] },
  },
} satisfies StoryboardRun;
function capabilities(durations: number[]): StoryboardRunCapabilities {
  const model = {
    key: 'model',
    label: 'Fixture video model',
    provider: 'fixture',
    supportedDurationsSeconds: durations,
    defaultDurationSeconds: null,
    hasInterpolation: false,
    supportedFormats: ['9:16' as const],
    capabilitySource: 'catalog' as const,
  };
  return {
    version: 1,
    runId: run.id,
    runRevision: 1,
    capabilityVersion: 'a'.repeat(64),
    status: 'available',
    requestedModelKey: null,
    effectiveModel: model,
    eligibleModels: [model],
    reasonCode: null,
  };
}
const update: StoryboardPlanEditorProps['savePlan'] = async (revision, plan) =>
  ({
    ...run,
    config: { ...run.config, revision: revision + 1, plan },
  }) as StoryboardRun;

function SidebarProbe() {
  const sidebar = useContextSidebar();
  return (
    <p data-testid="sidebar-selection">
      {sidebar?.selection
        ? `${sidebar.selection.kind}:${sidebar.selection.id}|${sidebar.selection.title}|${sidebar.selection.subtitle}`
        : 'none'}
    </p>
  );
}
function LeafProbe() {
  const leaf = useBreadcrumbLeaf();
  return (
    <p data-testid="breadcrumb-leaf">
      {leaf ? `${leaf.key}:${leaf.label}` : 'none'}
    </p>
  );
}
function renderEditor(props: Partial<StoryboardPlanEditorProps> = {}) {
  return render(
    <BreadcrumbLeafProvider>
      <ContextSidebarProvider>
        <StoryboardPlanEditor
          run={run}
          savePlan={vi.fn(update)}
          resetPlan={vi.fn()}
          approvePlan={vi.fn()}
          capabilities={capabilities([5])}
          {...props}
        />
        <ContextSidebarOutlet testId="inspector" />
        <SidebarProbe />
        <LeafProbe />
      </ContextSidebarProvider>
    </BreadcrumbLeafProvider>,
  );
}
async function openTab(name: RegExp) {
  await userEvent.click(
    within(screen.getByTestId('inspector')).getByRole('radio', { name }),
  );
}

const slideshowRun = {
  ...run,
  config: {
    ...run.config,
    plan: {
      ...run.config.plan,
      kind: 'slideshow' as const,
      format: '4:5' as const,
      runtimeBudgetSeconds: null,
      shots: [1, 2].map((ordinal) => ({
        id: `slide-${ordinal}`,
        ordinal,
        sectionLabel: `Habit ${ordinal}`,
        action: `Habit ${ordinal} on a desk`,
        durationSeconds: null,
        onScreenSpeaker: false,
        stillFreshness: 'fresh' as const,
        stillAssetId: `image-${ordinal}`,
        transition: 'cut' as const,
      })),
    },
  },
} satisfies StoryboardRun;

describe('slideshow storyboard editor', () => {
  beforeAll(async () => {
    await preloadButtonTooltip();
  });
  beforeEach(() => {
    wallet.genfeedBalance = 1000;
    vi.stubGlobal('ResizeObserver', MockResizeObserver);
    modal.openConfirm.mockReset();
    modal.openGallery.mockReset();
    modal.info.mockReset();
    modelChoice.isChoosing = false;
    Element.prototype.scrollIntoView = vi.fn();
  });

  it('shows slides with no shot timing, and approves once every slide has a fresh image', async () => {
    const approve = vi.fn().mockResolvedValue(slideshowRun);
    renderEditor({ run: slideshowRun, approvePlan: approve });

    expect(screen.getByRole('list', { name: 'Slides' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Add shot' })).toBeNull();
    expect(screen.queryByTestId('animatic')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Approve storyboard' }));
    await waitFor(() => expect(approve).toHaveBeenCalledWith(1));
  });

  it('blocks approval and says which slide needs an image', () => {
    const missing = {
      ...slideshowRun,
      config: {
        ...slideshowRun.config,
        plan: {
          ...slideshowRun.config.plan,
          shots: slideshowRun.config.plan.shots.map((shot, index) =>
            index === 1
              ? {
                  ...shot,
                  stillAssetId: undefined,
                  stillFreshness: 'missing' as const,
                }
              : shot,
          ),
        },
      },
    } satisfies StoryboardRun;
    renderEditor({ run: missing });

    expect(
      screen.getByRole('button', { name: 'Approve storyboard' }),
    ).toBeDisabled();
    expect(
      screen.getByText('Slide 2: draw a fresh image.'),
    ).toBeInTheDocument();
  });

  it('prices the slide images as slide images, not sketch stills', async () => {
    const quote = {
      billingMode: 'platform' as const,
      inputHash: 'a'.repeat(64),
      items: [{ shotId: 'slide-1' }, { shotId: 'slide-2' }],
      revision: 1,
      total: 8,
    };
    const quoteStills = vi.fn().mockResolvedValue(quote);
    const generateStills = vi.fn().mockResolvedValue(slideshowRun);
    renderEditor({ run: slideshowRun, quoteStills, generateStills });

    fireEvent.click(screen.getAllByRole('button', { name: 'Redraw image' })[0]);

    await waitFor(() => expect(generateStills).toHaveBeenCalledWith(quote));
    expect(modal.info).toHaveBeenCalledWith(
      '2 slide images. You are charged only for images that render.',
    );
  });
});

describe('persisted storyboard plan editor', () => {
  beforeAll(async () => {
    // Tooltip buttons swap their DOM node once the tooltip loads; settle that first.
    await preloadButtonTooltip();
  });
  beforeEach(() => {
    wallet.genfeedBalance = 1000;
    // The app config unstubs globals after every test, so stub per test.
    vi.stubGlobal('ResizeObserver', MockResizeObserver);
    modal.openConfirm.mockReset();
    modal.openGallery.mockReset();
    modal.info.mockReset();
    modelChoice.isChoosing = false;
    Element.prototype.scrollIntoView = vi.fn();
  });

  it('flushes a dirty plan before approving the returned revision', async () => {
    const save = vi.fn(update);
    const approve = vi.fn().mockResolvedValue(run);
    renderEditor({ savePlan: save, approvePlan: approve });
    await openTab(/^Details/);
    fireEvent.change(screen.getByLabelText('Title'), {
      target: { value: 'Changed title' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Approve storyboard' }));
    await waitFor(() => expect(approve).toHaveBeenCalledWith(2));
    expect(save.mock.calls[0][1].title).toBe('Changed title');
  });
  it('keeps an unavailable saved voice visible, blocks invalid resave, and permits explicit clearing', async () => {
    const save = vi.fn(update);
    const approve = vi.fn();
    const selected = {
      ...run,
      config: {
        ...run.config,
        plan: {
          ...run.config.plan,
          cast: [
            {
              id: 'narrator',
              name: 'Narrator',
              voiceId: 'missing-voice',
              referenceAssetIds: [],
            },
          ],
        },
      },
    };
    renderEditor({ run: selected, savePlan: save, approvePlan: approve });
    await openTab(/^Cast/);
    const voice = screen.getByLabelText('Voice for Narrator');
    expect(voice).toHaveValue('missing-voice');
    expect(
      screen.getByRole('option', {
        name: 'Saved voice unavailable — replace or clear',
      }),
    ).toBeDisabled();
    expect(
      screen.getByRole('button', { name: 'Approve storyboard' }),
    ).toBeDisabled();
    await openTab(/^Details/);
    fireEvent.change(screen.getByLabelText('Title'), {
      target: { value: 'Kept while replacing voice' },
    });
    await waitFor(
      () => expect(screen.getByText('Save failed')).toBeInTheDocument(),
      { timeout: 2500 },
    );
    expect(save).not.toHaveBeenCalled();
    await openTab(/^Cast/);
    fireEvent.change(screen.getByLabelText('Voice for Narrator'), {
      target: { value: '__none' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Approve storyboard' }));
    await waitFor(() => expect(save).toHaveBeenCalledOnce());
    expect(save.mock.calls[0][1].cast[0].voiceId).toBeUndefined();
    expect(save.mock.calls[0][1].title).toBe('Kept while replacing voice');
  });
  it('retains the previous duration when a slider change exceeds the runtime budget', async () => {
    renderEditor({ capabilities: capabilities([5, 10]) });
    const [firstSlider] = screen.getAllByRole('slider', {
      name: 'Shot 1 length in seconds',
    });
    await act(async () => {
      fireEvent.keyDown(firstSlider, { key: 'ArrowRight' });
    });
    await act(async () => {
      fireEvent.keyUp(firstSlider, { key: 'ArrowRight' });
    });
    expect(screen.getByTestId('shot-duration-1')).toHaveTextContent('5 s');
    expect(screen.getByRole('alert')).toHaveTextContent('Shorten another shot');
  });
  it('retains dirty text and blocks approval after a failed save', async () => {
    const approve = vi.fn();
    renderEditor({
      savePlan: vi.fn().mockRejectedValue(new Error('Revision conflict')),
      approvePlan: approve,
    });
    await openTab(/^Details/);
    fireEvent.change(screen.getByLabelText('Title'), {
      target: { value: 'Kept title' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Approve storyboard' }));
    await waitFor(() =>
      expect(screen.getByText('Save failed')).toBeInTheDocument(),
    );
    expect(screen.getByLabelText('Title')).toHaveValue('Kept title');
    expect(approve).not.toHaveBeenCalled();
  });

  describe('board and sidebar', () => {
    it('puts the plan settings in the sidebar and only shot cards on the board', () => {
      renderEditor();
      expect(screen.getByTestId('animatic')).toBeInTheDocument();
      expect(
        screen.getAllByRole('region', { name: /^Shot \d+$/ }),
      ).toHaveLength(2);
      expect(screen.queryByLabelText('Title')).not.toBeInTheDocument();
      expect(screen.queryByLabelText('Logline')).not.toBeInTheDocument();
      const inspector = within(screen.getByTestId('inspector'));
      expect(
        inspector.getByRole('button', { name: 'Go to shot 2: Shot 2' }),
      ).toBeInTheDocument();
      expect(screen.getByTestId('sidebar-selection')).toHaveTextContent(
        'run:run|Plan|Storyboard · draft',
      );
    });
    it('keeps the settings together under Details, references and cast under their own tabs', async () => {
      renderEditor();
      await openTab(/^Details/);
      const details = within(screen.getByTestId('storyboard-details'));
      expect(details.getByLabelText('Title')).toHaveValue('Plan');
      expect(details.getByLabelText('Logline')).toHaveValue('A scene');
      expect(details.queryByLabelText('Video model')).not.toBeInTheDocument();
      expect(details.getByLabelText('Format')).toBeInTheDocument();
      expect(details.getByLabelText('Runtime budget (seconds)')).toHaveValue(
        10,
      );
      await openTab(/^References/);
      expect(screen.getByTestId('storyboard-references')).toBeInTheDocument();
      await openTab(/^Cast/);
      expect(screen.getByTestId('storyboard-cast')).toBeInTheDocument();
    });
    it('offers the video model under Details to a person who picks models', async () => {
      modelChoice.isChoosing = true;
      renderEditor();
      await openTab(/^Details/);
      expect(
        within(screen.getByTestId('storyboard-details')).getByLabelText(
          'Video model',
        ),
      ).toBeInTheDocument();
    });
    it('scrolls to a shot picked from the sidebar and marks it selected', async () => {
      renderEditor();
      await userEvent.click(
        screen.getByRole('button', { name: 'Go to shot 2: Shot 2' }),
      );
      expect(Element.prototype.scrollIntoView).toHaveBeenCalledWith({
        behavior: 'auto',
        block: 'start',
      });
      expect(screen.getByRole('region', { name: 'Shot 2' })).toHaveAttribute(
        'data-selected',
        'true',
      );
    });
    it('lists the runtime used and the shots in the sub-topbar meter', () => {
      renderEditor();
      const meter = within(screen.getByTestId('topbar-leading'));
      expect(meter.getByText('10s / 10s')).toBeInTheDocument();
      expect(
        meter.getByText(metaLineText('2 shots · 9:16')),
      ).toBeInTheDocument();
    });
    it('names the breadcrumb leaf and the sidebar after the plan title as it is edited', async () => {
      renderEditor();
      expect(screen.getByTestId('breadcrumb-leaf')).toHaveTextContent(
        'run:Plan',
      );
      await openTab(/^Details/);
      fireEvent.change(screen.getByLabelText('Title'), {
        target: { value: 'The Founder Story' },
      });
      expect(screen.getByTestId('breadcrumb-leaf')).toHaveTextContent(
        'run:The Founder Story',
      );
      expect(screen.getByTestId('sidebar-selection')).toHaveTextContent(
        'The Founder Story',
      );
    });
  });

  describe('sub-topbar actions', () => {
    it('keeps Undo and Reset in the "..." menu and Approve last', async () => {
      const user = userEvent.setup();
      renderEditor();
      const actions = screen.getByTestId('topbar-actions');
      const buttons = within(actions)
        .getAllByRole('button')
        .map(
          (button) => button.getAttribute('aria-label') ?? button.textContent,
        );
      expect(buttons).toEqual(['More actions', 'Approve storyboard']);

      await user.click(screen.getByRole('button', { name: 'More actions' }));
      expect(
        (await screen.findAllByRole('menuitem')).map(
          (item) => item.textContent,
        ),
      ).toEqual(['Undo', 'Reset plan']);
    });
    it('renders page actions before the primary action', () => {
      renderEditor({ actions: <a href="/editor">Open Editor</a> });
      const actions = within(screen.getByTestId('topbar-actions'));
      const link = actions.getByRole('link', { name: 'Open Editor' });
      const approve = actions.getByRole('button', {
        name: 'Approve storyboard',
      });
      expect(
        link.compareDocumentPosition(approve) &
          Node.DOCUMENT_POSITION_FOLLOWING,
      ).toBeTruthy();
    });
    it('confirms before resetting the plan to the generated draft', async () => {
      const reset = vi.fn().mockResolvedValue(run);
      renderEditor({
        run: {
          ...run,
          config: { ...run.config, generatedPlan: run.config.plan },
        },
        resetPlan: reset,
      });
      const user = userEvent.setup();
      await user.click(screen.getByRole('button', { name: 'More actions' }));
      await user.click(
        await screen.findByRole('menuitem', { name: 'Reset plan' }),
      );
      expect(modal.openConfirm).toHaveBeenCalledWith(
        expect.objectContaining({ confirmLabel: 'Reset plan' }),
      );
      await act(async () => {
        await modal.openConfirm.mock.calls[0][0].onConfirm();
      });
      expect(reset).toHaveBeenCalledWith(1);
    });
  });

  describe('reverse a reference', () => {
    const pick = (id: string) =>
      act(async () => {
        await modal.openGallery.mock.calls[0][0].onSelect([
          { brandId: run.brandId, id, isDeleted: false },
        ]);
      });
    async function openReverse(name: string, reversePlan: () => unknown) {
      renderEditor({ reversePlan: reversePlan as never });
      const user = userEvent.setup();
      await user.click(screen.getByRole('button', { name: 'More actions' }));
      await user.click(await screen.findByRole('menuitem', { name }));
    }
    it('replaces written shots with a reference video only after confirming', async () => {
      const reverse = vi.fn().mockResolvedValue(run);
      await openReverse('Reverse a video', reverse);
      expect(modal.openGallery.mock.calls[0][0].category).toBe(
        IngredientCategory.VIDEO,
      );
      await pick('video-9');
      expect(reverse).not.toHaveBeenCalled();
      expect(modal.openConfirm.mock.calls[0][0].label).toBe(
        'Rebuild the shots from a video?',
      );
      await act(async () => {
        await modal.openConfirm.mock.calls[0][0].onConfirm();
      });
      expect(reverse).toHaveBeenCalledWith(1, 'video-9');
    });
    it('adds a reference image without asking', async () => {
      const reverse = vi.fn().mockResolvedValue(run);
      await openReverse('Reverse an image', reverse);
      expect(modal.openGallery.mock.calls[0][0].category).toBe(
        IngredientCategory.IMAGE,
      );
      await pick('image-3');
      expect(modal.openConfirm).not.toHaveBeenCalled();
      await waitFor(() => expect(reverse).toHaveBeenCalledWith(1, 'image-3'));
    });
    it('offers nothing without a reverse action', async () => {
      renderEditor();
      await userEvent
        .setup()
        .click(screen.getByRole('button', { name: 'More actions' }));
      expect(
        screen.queryByRole('menuitem', { name: 'Reverse a video' }),
      ).toBeNull();
    });
  });

  describe('shot cards', () => {
    it('inserts a shot between two shots from the seam', async () => {
      const roomy = {
        ...run,
        config: {
          ...run.config,
          plan: { ...run.config.plan, runtimeBudgetSeconds: 20 },
        },
      };
      renderEditor({ run: roomy });
      fireEvent.click(
        screen.getByRole('button', { name: 'Insert shot after shot 1' }),
      );
      const sections = await screen.findAllByRole('region', {
        name: /^Shot \d+$/,
      });
      expect(sections).toHaveLength(3);
      expect(within(sections[1]).getByLabelText('Action')).toHaveValue('');
    });
    it('refuses to insert a shot when the budget has no room', () => {
      renderEditor();
      fireEvent.click(
        screen.getByRole('button', { name: 'Insert shot after shot 1' }),
      );
      expect(screen.getByRole('alert')).toHaveTextContent('No room');
      expect(
        screen.getAllByRole('region', { name: /^Shot \d+$/ }),
      ).toHaveLength(2);
    });
    it('changes the transition at the seam through the shared select', () => {
      const save = vi.fn(update);
      renderEditor({ savePlan: save });
      fireEvent.change(screen.getByLabelText('Shot 1 transition'), {
        target: { value: 'stitch' },
      });
      expect(screen.getByLabelText('Shot 1 transition')).toHaveValue('stitch');
    });
    it('edits the action and dialogue and flags the stale still', () => {
      renderEditor();
      const first = within(screen.getByRole('region', { name: 'Shot 1' }));
      fireEvent.change(first.getByLabelText('Action'), {
        target: { value: 'Turn around' },
      });
      expect(first.getByLabelText('Action')).toHaveValue('Turn around');
      expect(first.getByText('Still: stale')).toBeInTheDocument();
      fireEvent.change(first.getByLabelText('Dialogue'), {
        target: { value: 'Hello' },
      });
      expect(first.getByLabelText('Dialogue')).toHaveValue('Hello');
    });
    it('names a shot inline', async () => {
      renderEditor();
      await userEvent.click(
        screen.getByRole('button', { name: 'Name for shot 1' }),
      );
      const input = screen.getByRole('textbox', { name: 'Name for shot 1' });
      await userEvent.type(input, 'The problem{Enter}');
      await waitFor(() =>
        expect(
          screen.getByRole('button', { name: 'Name for shot 1' }),
        ).toHaveTextContent('The problem'),
      );
      expect(
        within(screen.getByTestId('inspector')).getByRole('button', {
          name: 'Go to shot 1: The problem',
        }),
      ).toBeInTheDocument();
    });
    it('moves and deletes a shot from its actions menu', async () => {
      const user = userEvent.setup();
      renderEditor();
      await user.click(screen.getByRole('button', { name: 'Shot 2 actions' }));
      expect(
        await screen.findByRole('menuitem', { name: 'Move shot 2 down' }),
      ).toHaveAttribute('aria-disabled', 'true');
      await user.click(
        screen.getByRole('menuitem', { name: 'Move shot 2 up' }),
      );
      await user.click(screen.getByRole('button', { name: 'Shot 1 actions' }));
      await user.click(
        await screen.findByRole('menuitem', { name: 'Delete shot' }),
      );
      expect(
        screen.getAllByRole('region', { name: /^Shot \d+$/ }),
      ).toHaveLength(1);
    });
    it('opens the character replacement form from the card footer', async () => {
      renderEditor();
      const first = within(screen.getByRole('region', { name: 'Shot 1' }));
      expect(first.queryByLabelText('Prompt')).not.toBeInTheDocument();
      await userEvent.click(
        first.getByRole('button', { name: 'Replace character' }),
      );
      expect(first.getByLabelText('Prompt')).toBeInTheDocument();
    });
  });

  describe('drafting and the empty board', () => {
    it('shows a skeleton and pauses approval while a plan is being drafted', () => {
      renderEditor({ isDrafting: true });
      expect(screen.getByText('Drafting the storyboard…')).toBeInTheDocument();
      expect(screen.queryByRole('region', { name: /^Shot / })).toBeNull();
      expect(
        screen.getByRole('button', { name: 'Approve storyboard' }),
      ).toBeDisabled();
      expect(screen.getByTestId('sidebar-selection')).toHaveTextContent(
        'Storyboard · drafting',
      );
    });
    it('asks for a brief when there are no shots', () => {
      renderEditor({ run: emptyRun });
      expect(screen.getByText('Start with the story')).toBeInTheDocument();
      expect(screen.queryByTestId('animatic')).not.toBeInTheDocument();
      expect(
        screen.queryByRole('button', { name: 'Draft from the saved brief' }),
      ).not.toBeInTheDocument();
      expect(screen.getByTestId('sidebar-selection')).toHaveTextContent(
        'Storyboard · brief',
      );
    });
    it('still lets the creator add the first shot by hand', async () => {
      renderEditor({ run: emptyRun });
      fireEvent.click(screen.getByRole('button', { name: 'Add shot' }));
      expect(
        await screen.findByRole('region', { name: 'Shot 1' }),
      ).toBeInTheDocument();
    });
    it('disables Add shot until the model resolves a positive duration', () => {
      renderEditor({ run: emptyRun, capabilities: capabilities([]) });
      expect(screen.getByRole('button', { name: 'Add shot' })).toBeDisabled();
    });
    it('disables Add shot on a board whose model has no positive duration', () => {
      renderEditor({ capabilities: capabilities([0]) });
      expect(screen.getByRole('button', { name: 'Add shot' })).toBeDisabled();
      for (const insert of screen.getAllByRole('button', {
        name: /^Insert shot after shot /,
      }))
        expect(insert).toBeDisabled();
    });
    it('offers to draft from a brief that is already saved', () => {
      const draftFromBrief = vi.fn();
      renderEditor({
        run: emptyRun,
        sourceBrief: 'Idea',
        onDraftFromBrief: draftFromBrief,
      });
      fireEvent.click(
        screen.getByRole('button', { name: 'Draft from the saved brief' }),
      );
      expect(draftFromBrief).toHaveBeenCalledOnce();
    });
    it('keeps the brief readable, never editable, under Details', async () => {
      renderEditor({ sourceBrief: 'A founder story' });
      await openTab(/^Details/);
      expect(screen.getByLabelText('Brief')).toHaveValue('A founder story');
      expect(screen.getByLabelText('Brief')).toHaveAttribute('readonly');
    });
    it('renders the composer slot and notices around the board', () => {
      renderEditor({
        composer: <div data-testid="composer-slot" />,
        notices: <p role="status">Heads up</p>,
      });
      expect(screen.getByTestId('composer-slot')).toBeInTheDocument();
      expect(screen.getByText('Heads up')).toBeInTheDocument();
    });
  });

  describe('sketch stills', () => {
    const quote = {
      revision: 1,
      modelKey: 'black-forest-labs/flux-2-klein-4b',
      billingMode: 'platform' as const,
      inputHash: 'b'.repeat(64),
      items: [{ shotId: 'shot-1', credits: 4 }],
      total: 4,
    };
    function boardWith(shots: StoryboardEditablePlan['shots']) {
      return {
        ...run,
        config: { ...run.config, plan: { ...run.config.plan, shots } },
      } as StoryboardRun;
    }

    it('says what starts without a credit number and asks no confirmation', async () => {
      const user = userEvent.setup();
      const quoteStills = vi.fn().mockResolvedValue(quote);
      const generateStills = vi.fn().mockResolvedValue(run);
      renderEditor({ quoteStills, generateStills });
      await user.click(screen.getByRole('button', { name: 'Shot 1 actions' }));
      await user.click(
        await screen.findByRole('menuitem', { name: 'Regenerate still' }),
      );
      await waitFor(() =>
        expect(quoteStills).toHaveBeenCalledWith(1, ['shot-1']),
      );
      await waitFor(() => expect(generateStills).toHaveBeenCalledWith(quote));
      expect(modal.info).toHaveBeenCalledWith(
        '1 black-and-white sketch still. You are charged only for stills that render.',
      );
      expect(modal.openConfirm).not.toHaveBeenCalled();
    });

    it('warns when the stills take a large share of the remaining usage', async () => {
      wallet.genfeedBalance = 10;
      const user = userEvent.setup();
      renderEditor({
        quoteStills: vi.fn().mockResolvedValue(quote),
        generateStills: vi.fn().mockResolvedValue(run),
      });
      await user.click(screen.getByRole('button', { name: 'Shot 1 actions' }));
      await user.click(
        await screen.findByRole('menuitem', { name: 'Regenerate still' }),
      );
      await waitFor(() =>
        expect(modal.info).toHaveBeenCalledWith(
          '1 black-and-white sketch still. You are charged only for stills that render. Uses about 40% of your remaining usage.',
        ),
      );
    });

    it('generates every described shot that needs a still from the Shots tab', async () => {
      const quoteStills = vi.fn().mockResolvedValue({
        ...quote,
        billingMode: 'byok' as const,
        items: [{ shotId: 'shot-1', credits: 0 }],
        total: 0,
      });
      const board = boardWith(
        run.config.plan.shots.map((shot, index) => ({
          ...shot,
          stillAssetId: undefined,
          stillFreshness: 'missing' as const,
          action: index === 0 ? 'Look up' : '',
        })),
      );
      renderEditor({
        run: board,
        quoteStills,
        generateStills: vi.fn(),
      });
      await userEvent.click(
        within(screen.getByTestId('inspector')).getByRole('button', {
          name: 'Generate 1 missing still',
        }),
      );
      await waitFor(() =>
        expect(quoteStills).toHaveBeenCalledWith(1, undefined),
      );
      await waitFor(() =>
        expect(modal.info).toHaveBeenCalledWith(
          '1 black-and-white sketch still with your Replicate key. No credits are charged.',
        ),
      );
    });

    it('shows progress and failure on the card', () => {
      renderEditor({
        run: boardWith([
          {
            ...run.config.plan.shots[0],
            stillAssetId: undefined,
            stillFreshness: 'generating',
          },
          {
            ...run.config.plan.shots[1],
            stillFreshness: 'failed',
          },
        ]),
        quoteStills: vi.fn(),
        generateStills: vi.fn(),
      });
      expect(
        within(screen.getByRole('region', { name: 'Shot 1' })).getByText(
          'Sketching still…',
        ),
      ).toBeInTheDocument();
      expect(
        within(screen.getByRole('region', { name: 'Shot 2' })).getByText(
          'The still could not be generated. You were not charged. Try again from the shot menu.',
        ),
      ).toBeInTheDocument();
      expect(
        within(screen.getByTestId('inspector')).getByLabelText(
          'Still is generating',
        ),
      ).toBeInTheDocument();
    });
  });
});
