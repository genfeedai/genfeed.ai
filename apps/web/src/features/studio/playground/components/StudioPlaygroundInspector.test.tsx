import {
  createTestQueryClient,
  queryClientWrapper,
} from '@app-tests/query-client.harness';
import {
  ContextSidebarHeaderOutlet,
  ContextSidebarProvider,
} from '@genfeedai/contexts/ui/context-sidebar-context';
import {
  IngredientCategory,
  IngredientOrigin,
  IngredientStatus,
} from '@genfeedai/contracts';
import type { IIngredient, IPost } from '@genfeedai/contracts/interfaces';
import { Metadata } from '@genfeedai/models/content/metadata.model';
import { Image } from '@genfeedai/models/ingredients/image.model';
import {
  fireEvent,
  render as rtlRender,
  screen,
  waitFor,
  within,
} from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { ReactElement } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { StudioPlaygroundJob } from '@/features/studio/playground/types';
import StudioPlaygroundInspector from './StudioPlaygroundInspector';

function render(ui: ReactElement, client = createTestQueryClient()) {
  return rtlRender(ui, { wrapper: queryClientWrapper(client) });
}

const mocks = vi.hoisted(() => {
  const findChildren = vi.fn();
  const getPosts = vi.fn();
  const findOne = vi.fn();
  const ingredientsFindOne = vi.fn();
  const findGenerationCost = vi.fn();
  const ingredientsService = {
    findChildren,
    findGenerationCost,
    findOne: ingredientsFindOne,
    getPosts,
  };
  const categoryService = { findOne };
  const resolvers = new Map<unknown, () => Promise<unknown>>();

  return {
    agentDock: null as null | { attachContent: ReturnType<typeof vi.fn> },
    identity: { orgId: 'org-1', sessionId: 'session-1', userId: 'user-1' },
    attachContentToNewConversationDraft: vi.fn(),
    categoryService,
    download: vi.fn(async () => undefined),
    findChildren,
    findGenerationCost,
    findOne,
    getPosts,
    href: vi.fn((path: string) => `/acme/northstar${path}`),
    ingredientsFindOne,
    ingredientsService,
    push: vi.fn(),
    resolvers,
  };
});

vi.mock('next-intl', async () => {
  const { translateFromCatalog } = await import(
    '../../../../../tests/next-intl.stub'
  );

  return { useTranslations: translateFromCatalog };
});

// `useAuthedService` hands back a `useCallback`-stable resolver. Minting a new
// async function per render invalidates every consumer callback built on it,
// which re-fires their effects on each commit and spins the component forever.
vi.mock('@hooks/auth/use-authed-service/use-authed-service', () => ({
  useAuthedService: (factory: (token: string) => unknown) => {
    const key = factory.toString();
    const existing = mocks.resolvers.get(key);
    if (existing) return existing;
    const resolver = async () => factory('token');
    mocks.resolvers.set(key, resolver);
    return resolver;
  },
}));

vi.mock('@hooks/navigation/use-org-url', () => ({
  useOrgUrl: () => ({ href: mocks.href, orgSlug: 'acme' }),
}));

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: mocks.push }),
}));

vi.mock('@contexts/ui/agent-dock-context', () => ({
  useAgentDock: () => mocks.agentDock,
}));

vi.mock('@contexts/user/brand-context/brand-context', () => ({
  useBrand: () => ({ brandId: 'brand-1' }),
}));

vi.mock('@hooks/auth/use-auth-identity/use-auth-identity', () => ({
  useAuthIdentity: () => mocks.identity,
}));

vi.mock('@genfeedai/agent/stores/conversation-composer-draft.store', () => ({
  attachContentToNewConversationDraft:
    mocks.attachContentToNewConversationDraft,
}));

vi.mock('next/image', () => ({
  default: ({
    alt,
    src,
    onError,
    onLoad,
  }: {
    alt: string;
    src: string;
    onError?: () => void;
    onLoad?: () => void;
  }) => <img alt={alt} src={src} onError={onError} onLoad={onLoad} />,
}));

vi.mock('@ui/masonry/shared/useMasonryHover', () => ({
  useIngredientDownloadHandler: () => mocks.download,
}));

vi.mock('@services/content/ingredients.service', () => ({
  IngredientsService: { getInstance: () => mocks.ingredientsService },
}));

vi.mock('@services/ingredients/images.service', () => ({
  ImagesService: { getInstance: () => mocks.categoryService },
}));

vi.mock('@services/ingredients/musics.service', () => ({
  MusicsService: { getInstance: () => mocks.categoryService },
}));

vi.mock('@services/ingredients/videos.service', () => ({
  VideosService: { getInstance: () => mocks.categoryService },
}));

vi.mock('@services/ingredients/voices.service', () => ({
  VoicesService: { getInstance: () => mocks.categoryService },
}));

vi.mock('@services/core/logger.service', () => ({
  logger: { error: vi.fn() },
}));

const recipeJob = {
  createdAt: 1,
  id: 'job-1',
  ingredientId: 'ing-1',
  modelKey: 'flux-dev',
  prompt: 'Raw box contents',
  recipe: {
    blacklist: [],
    brandingMode: 'brand' as const,
    isAudioEnabled: false,
    mood: 'confident',
    outputs: 4,
    promptTemplate: 'product-photo',
    references: [],
    style: 'editorial',
    tags: [],
    text: 'A founder at a desk',
    type: 'image' as const,
  },
  runId: 'run-1',
  status: IngredientStatus.GENERATED,
  type: 'image' as const,
};

describe('StudioPlaygroundInspector', () => {
  beforeEach(() => {
    vi.stubGlobal(
      'ResizeObserver',
      class {
        observe() {}
        unobserve() {}
        disconnect() {}
      },
    );
    vi.clearAllMocks();
    mocks.identity.sessionId = 'session-1';
    mocks.findOne.mockResolvedValue({ id: 'ing-1', brandId: 'brand-1' });
    mocks.getPosts.mockResolvedValue([]);
    mocks.findChildren.mockResolvedValue([]);
    mocks.findGenerationCost.mockResolvedValue(null);
  });
  afterEach(() => vi.unstubAllGlobals());

  it.each(['image', 'image-edit'] as const)(
    'prepares each %s continuation from the selected source without generating',
    async (type) => {
      const user = userEvent.setup();
      const ingredient = {
        id: 'image-source',
        brandId: 'brand-1',
        organizationId: 'org-1',
        category: IngredientCategory.IMAGE,
        status: IngredientStatus.GENERATED,
        cdnUrl: 'https://cdn.example/source.png',
      } as IIngredient;
      const job = {
        ...recipeJob,
        id: 'image-job',
        ingredientId: ingredient.id,
        ingredient,
        type,
      };
      const onAnimate = vi.fn();
      const onEdit = vi.fn();
      const onRemix = vi.fn();
      const onVary = vi.fn();
      const onUpscale = vi.fn();
      const transformActions = {
        getAvailability: vi.fn(() => ({ isAvailable: true })),
        isExtending: false,
        isUpscaling: false,
        onExtend: vi.fn(),
        onUpscale,
      };
      render(
        <StudioPlaygroundInspector
          job={job}
          onAnimate={onAnimate}
          onEdit={onEdit}
          onRemix={onRemix}
          onVary={onVary}
          onUseInPost={vi.fn()}
          onSelect={vi.fn()}
          transformActions={transformActions}
          runJobs={[job]}
        />,
      );
      await user.click(screen.getByRole('button', { name: 'Edit image' }));
      await user.click(
        screen.getByRole('button', { name: 'Create variation' }),
      );
      await user.click(screen.getByRole('button', { name: 'Animate' }));
      await user.click(screen.getByRole('button', { name: 'Upscale' }));
      expect(onEdit).toHaveBeenCalledWith(job);
      expect(onRemix).toHaveBeenCalledWith(job);
      expect(onAnimate).toHaveBeenCalledWith(ingredient);
      expect(onUpscale).toHaveBeenCalledWith(ingredient);
      expect(onVary).not.toHaveBeenCalled();
      expect(
        screen.getByRole('button', { name: 'Generate again' }),
      ).toBeVisible();
    },
  );

  it('routes video extension, upscale and Editor through the existing source-bound actions', async () => {
    const user = userEvent.setup();
    const ingredient = {
      id: 'video-source',
      brandId: 'brand-1',
      organizationId: 'org-1',
      category: IngredientCategory.VIDEO,
      status: IngredientStatus.GENERATED,
      cdnUrl: 'https://cdn.example/source.mp4',
    } as IIngredient;
    const job = {
      ...recipeJob,
      id: 'video-job',
      ingredientId: ingredient.id,
      ingredient,
      type: 'video' as const,
    };
    const onExtend = vi.fn();
    const onUpscale = vi.fn();
    const onOpenInEditor = vi.fn();
    const transformActions = {
      getAvailability: vi.fn(() => ({ isAvailable: true })),
      isExtending: false,
      isUpscaling: false,
      onExtend,
      onUpscale,
    };
    render(
      <StudioPlaygroundInspector
        job={job}
        onRemix={vi.fn()}
        onVary={vi.fn()}
        onUseInPost={vi.fn()}
        onSelect={vi.fn()}
        onOpenInEditor={onOpenInEditor}
        transformActions={transformActions}
        runJobs={[job]}
      />,
    );
    await user.click(screen.getByRole('button', { name: 'Extend video' }));
    await user.click(screen.getByRole('button', { name: 'Upscale' }));
    await user.click(screen.getByRole('button', { name: 'Open Editor' }));
    expect(onExtend).toHaveBeenCalledWith(ingredient);
    expect(onUpscale).toHaveBeenCalledWith(ingredient);
    expect(onOpenInEditor).toHaveBeenCalledWith(ingredient);
    expect(
      screen.queryByRole('button', { name: 'Animate' }),
    ).not.toBeInTheDocument();
  });

  it('offers to finish an avatar video', async () => {
    const user = userEvent.setup();
    const ingredient = {
      category: IngredientCategory.AVATAR,
      id: 'avatar-1',
      brandId: 'brand-1',
      organizationId: 'org-1',
      metadataExtension: 'mp4',
      status: IngredientStatus.GENERATED,
    } as IIngredient;
    const job = {
      ...recipeJob,
      id: 'avatar-job',
      status: IngredientStatus.GENERATED,
      ingredient,
      ingredientId: ingredient.id,
      type: 'avatar' as const,
    };
    const onOpenInEditor = vi.fn();
    render(
      <StudioPlaygroundInspector
        job={job}
        onOpenInEditor={onOpenInEditor}
        onRemix={vi.fn()}
        onSelect={vi.fn()}
        onUseInPost={vi.fn()}
        onVary={vi.fn()}
        runJobs={[job]}
      />,
    );

    await user.click(screen.getByRole('button', { name: 'Finish this video' }));
    expect(onOpenInEditor).toHaveBeenCalledWith(ingredient);
  });

  it('explains an unavailable transform quote without allowing preparation', () => {
    const ingredient = {
      id: 'image-source',
      brandId: 'brand-1',
      organizationId: 'org-1',
      category: IngredientCategory.IMAGE,
      status: IngredientStatus.GENERATED,
      cdnUrl: 'https://cdn.example/source.png',
    } as IIngredient;
    const job = { ...recipeJob, ingredientId: ingredient.id, ingredient };
    const onUpscale = vi.fn();
    const transformActions = {
      getAvailability: vi.fn(() => ({
        isAvailable: false,
        reason: 'priceUnavailable' as const,
      })),
      isExtending: false,
      isUpscaling: false,
      onExtend: vi.fn(),
      onUpscale,
    };
    render(
      <StudioPlaygroundInspector
        job={job}
        onRemix={vi.fn()}
        onVary={vi.fn()}
        onUseInPost={vi.fn()}
        onSelect={vi.fn()}
        transformActions={transformActions}
        runJobs={[job]}
      />,
    );
    expect(screen.getByRole('button', { name: 'Upscale' })).toBeDisabled();
    expect(
      screen.getByRole('button', { name: 'Upscale' }),
    ).toHaveAccessibleDescription(
      'A current price is unavailable. Refresh models before continuing.',
    );
    expect(onUpscale).not.toHaveBeenCalled();
  });

  it('opens the selected asset in the focused viewer through the shared preview control', async () => {
    const onOpenPreview = vi.fn();
    render(
      <StudioPlaygroundInspector
        job={recipeJob}
        onOpenPreview={onOpenPreview}
        onRemix={vi.fn()}
        onVary={vi.fn()}
        onUseInPost={vi.fn()}
        onSelect={vi.fn()}
        runJobs={[recipeJob]}
      />,
    );
    await userEvent.click(screen.getByRole('button', { name: 'Open preview' }));
    expect(onOpenPreview).toHaveBeenCalledTimes(1);
  });

  it('uses the existing recipe and actions for the large focused preview without nesting another opener', () => {
    const job = {
      ...recipeJob,
      ingredient: {
        id: 'ing-1',
        brandId: 'brand-1',
        category: IngredientCategory.IMAGE,
        cdnUrl: 'https://cdn.example/saved.png',
      } as IIngredient,
    };
    render(
      <StudioPlaygroundInspector
        isFocused
        job={job}
        onOpenPreview={vi.fn()}
        onRemix={vi.fn()}
        onVary={vi.fn()}
        onUseInPost={vi.fn()}
        onSelect={vi.fn()}
        runJobs={[recipeJob]}
      />,
    );
    expect(screen.getAllByTestId('studio-playground-inspector')).toHaveLength(
      1,
    );
    expect(
      screen.queryByRole('button', { name: 'Open preview' }),
    ).not.toBeInTheDocument();
    expect(screen.getByRole('radio', { name: 'Recipe' })).toBeVisible();
    expect(screen.getByRole('button', { name: 'Use in post' })).toBeVisible();
  });

  it('retries a failed saved preview with only a category read, preserving action source and recipe', async () => {
    const ingredient = {
      id: 'ing-1',
      brandId: 'brand-1',
      category: IngredientCategory.IMAGE,
      cdnUrl: 'https://cdn.example/saved.png',
    } as IIngredient;
    const job = { ...recipeJob, ingredient };
    const onRemix = vi.fn();
    const onVary = vi.fn();
    mocks.findOne.mockResolvedValue(ingredient);
    render(
      <StudioPlaygroundInspector
        job={job}
        onRemix={onRemix}
        onUseInPost={vi.fn()}
        onSelect={vi.fn()}
        onVary={onVary}
        runJobs={[job]}
      />,
    );
    await waitFor(() => expect(mocks.findOne).toHaveBeenCalledTimes(1));
    fireEvent.error(screen.getByRole('img', { name: 'Image preview' }));
    expect(
      screen.getByText('This saved asset’s preview could not be loaded.'),
    ).toBeVisible();
    expect(screen.getByText(/A founder at a desk/)).toBeVisible();
    mocks.findOne.mockResolvedValueOnce({
      ...ingredient,
      cdnUrl: 'https://cdn.example/refreshed.png',
    });
    fireEvent.click(screen.getByRole('button', { name: 'Retry preview' }));
    fireEvent.click(screen.getByRole('button', { name: 'Retry preview' }));
    await waitFor(() =>
      expect(
        screen.getByRole('img', { name: 'Image preview' }),
      ).toHaveAttribute('src', 'https://cdn.example/refreshed.png'),
    );
    expect(mocks.findOne).toHaveBeenCalledTimes(2);
    expect(onRemix).not.toHaveBeenCalled();
    expect(onVary).not.toHaveBeenCalled();
    expect(mocks.download).not.toHaveBeenCalled();
  });

  it('reports a retried preview to the gallery only once it actually loads', async () => {
    const ingredient = {
      id: 'ing-1',
      brandId: 'brand-1',
      category: IngredientCategory.IMAGE,
      cdnUrl: 'https://cdn.example/saved.png',
    } as IIngredient;
    const job = { ...recipeJob, ingredient };
    const onPreviewRecovered = vi.fn();
    mocks.findOne.mockResolvedValue(ingredient);
    render(
      <StudioPlaygroundInspector
        job={job}
        onPreviewRecovered={onPreviewRecovered}
        onRemix={vi.fn()}
        onUseInPost={vi.fn()}
        onSelect={vi.fn()}
        onVary={vi.fn()}
        runJobs={[job]}
      />,
    );
    await waitFor(() => expect(mocks.findOne).toHaveBeenCalledTimes(1));
    // A first, ordinary load is not a recovery.
    fireEvent.load(screen.getByRole('img', { name: 'Image preview' }));
    fireEvent.error(screen.getByRole('img', { name: 'Image preview' }));
    mocks.findOne.mockResolvedValueOnce({
      ...ingredient,
      cdnUrl: 'https://cdn.example/refreshed.png',
    });
    fireEvent.click(screen.getByRole('button', { name: 'Retry preview' }));
    await waitFor(() =>
      expect(
        screen.getByRole('img', { name: 'Image preview' }),
      ).toHaveAttribute('src', 'https://cdn.example/refreshed.png'),
    );
    expect(onPreviewRecovered).not.toHaveBeenCalled();

    fireEvent.load(screen.getByRole('img', { name: 'Image preview' }));
    fireEvent.load(screen.getByRole('img', { name: 'Image preview' }));

    expect(onPreviewRecovered).toHaveBeenCalledExactlyOnceWith(
      job,
      'https://cdn.example/refreshed.png',
    );
  });

  it('keeps a retry failure distinct from generation failure and does not resurrect a foreign asset', async () => {
    const ingredient = {
      id: 'ing-1',
      brandId: 'brand-1',
      category: IngredientCategory.IMAGE,
      cdnUrl: 'https://cdn.example/saved.png',
    } as IIngredient;
    const job = { ...recipeJob, ingredient };
    const onPreviewRecovered = vi.fn();
    mocks.findOne.mockResolvedValue(ingredient);
    render(
      <StudioPlaygroundInspector
        job={job}
        onPreviewRecovered={onPreviewRecovered}
        onRemix={vi.fn()}
        onUseInPost={vi.fn()}
        onSelect={vi.fn()}
        onVary={vi.fn()}
        runJobs={[job]}
      />,
    );
    await waitFor(() => expect(mocks.findOne).toHaveBeenCalledTimes(1));
    fireEvent.error(screen.getByRole('img', { name: 'Image preview' }));
    mocks.findOne.mockResolvedValueOnce({
      ...ingredient,
      brandId: 'foreign-brand',
      cdnUrl: 'https://cdn.example/foreign.png',
    });
    fireEvent.click(screen.getByRole('button', { name: 'Retry preview' }));
    await waitFor(() =>
      expect(
        screen.getByRole('button', { name: 'Retry preview' }),
      ).toBeEnabled(),
    );
    expect(screen.queryByRole('img', { name: 'Image preview' })).toBeNull();
    expect(
      screen.getByRole('button', { name: 'Generate again' }),
    ).toBeEnabled();
    expect(onPreviewRecovered).not.toHaveBeenCalled();
  });

  it('aborts a preview retry after selection changes and ignores its late image', async () => {
    const ingredient = {
      id: 'ing-1',
      brandId: 'brand-1',
      category: IngredientCategory.IMAGE,
      cdnUrl: 'https://cdn.example/saved.png',
    } as IIngredient;
    const job = { ...recipeJob, ingredient };
    const props = {
      onRemix: vi.fn(),
      onUseInPost: vi.fn(),
      onSelect: vi.fn(),
      onVary: vi.fn(),
      runJobs: [],
    };
    mocks.findOne.mockResolvedValueOnce(ingredient);
    const { rerender } = render(
      <StudioPlaygroundInspector job={job} {...props} />,
    );
    await waitFor(() => expect(mocks.findOne).toHaveBeenCalledTimes(1));
    fireEvent.error(screen.getByRole('img', { name: 'Image preview' }));
    let resolve: (asset: IIngredient) => void = () => {};
    mocks.findOne.mockImplementationOnce(
      () =>
        new Promise<IIngredient>((accept) => {
          resolve = accept;
        }),
    );
    fireEvent.click(screen.getByRole('button', { name: 'Retry preview' }));
    await waitFor(() => expect(mocks.findOne).toHaveBeenCalledTimes(2));
    const oldSignal = mocks.findOne.mock.calls[1][2] as AbortSignal;
    const nextIngredient = {
      ...ingredient,
      id: 'ing-2',
      cdnUrl: 'https://cdn.example/next.png',
    };
    mocks.findOne.mockResolvedValueOnce(nextIngredient);
    rerender(
      <StudioPlaygroundInspector
        job={{
          ...job,
          id: 'job-2',
          ingredientId: 'ing-2',
          ingredient: nextIngredient,
        }}
        {...props}
      />,
    );
    expect(oldSignal.aborted).toBe(true);
    resolve({ ...ingredient, cdnUrl: 'https://cdn.example/late.png' });
    await waitFor(() =>
      expect(
        screen.getByRole('img', { name: 'Image preview' }),
      ).toHaveAttribute('src', nextIngredient.cdnUrl),
    );
  });

  it('recovers a native video loading error without invoking continuation actions', async () => {
    const ingredient = {
      id: 'ing-1',
      brandId: 'brand-1',
      category: IngredientCategory.VIDEO,
      cdnUrl: 'https://cdn.example/saved.mp4',
    } as IIngredient;
    const onRemix = vi.fn();
    const onVary = vi.fn();
    mocks.findOne.mockResolvedValue(ingredient);
    const { container } = render(
      <StudioPlaygroundInspector
        job={{ ...recipeJob, ingredient, type: 'video' }}
        onRemix={onRemix}
        onUseInPost={vi.fn()}
        onSelect={vi.fn()}
        onVary={onVary}
        runJobs={[]}
      />,
    );
    await waitFor(() => expect(mocks.findOne).toHaveBeenCalledTimes(1));
    const video = container.querySelector('video');
    expect(video).not.toBeNull();
    fireEvent.error(video as HTMLVideoElement);
    expect(screen.getByRole('button', { name: 'Retry preview' })).toBeEnabled();
    fireEvent.click(screen.getByRole('button', { name: 'Retry preview' }));
    await waitFor(() =>
      expect(container.querySelector('video')).not.toBeNull(),
    );
    expect(mocks.findOne).toHaveBeenCalledTimes(2);
    expect(onVary).not.toHaveBeenCalled();
    expect(onRemix).not.toHaveBeenCalled();
  });

  it.each([{ brandId: 'foreign-brand' }, { isDeleted: true }])(
    'hides unavailable source previews and their actions (%j)',
    async (invalid) => {
      const ingredient = {
        id: 'ing-1',
        brandId: 'brand-1',
        category: IngredientCategory.IMAGE,
        cdnUrl: 'https://cdn.example/saved.png',
        ...invalid,
      } as IIngredient;
      render(
        <StudioPlaygroundInspector
          job={{ ...recipeJob, ingredient }}
          onRemix={vi.fn()}
          onUseInPost={vi.fn()}
          onSelect={vi.fn()}
          onVary={vi.fn()}
          runJobs={[]}
        />,
      );
      expect(screen.getByRole('status')).toHaveTextContent(
        'This asset is unavailable',
      );
      expect(screen.queryByRole('img')).toBeNull();
      expect(screen.queryByRole('group', { name: 'Asset actions' })).toBeNull();
      await waitFor(() => expect(mocks.findOne).not.toHaveBeenCalled());
    },
  );

  it('shows the stored submitted prompt receipt instead of inferring enhancement from the recipe', async () => {
    mocks.findOne.mockResolvedValue({
      id: 'ing-1',
      brandId: 'brand-1',
      generationHarness: {
        originalPrompt: 'A founder',
        enhancedPrompt: 'A founder beside a window.',
        status: 'applied',
        source: 'brand',
        brandId: 'brand-1',
        appliedPacks: [],
      },
    });
    render(
      <StudioPlaygroundInspector
        job={recipeJob}
        onRemix={vi.fn()}
        onUseInPost={vi.fn()}
        onSelect={vi.fn()}
        onVary={vi.fn()}
        runJobs={[recipeJob]}
      />,
    );
    expect(
      await screen.findByText('A founder beside a window.'),
    ).toBeInTheDocument();
    expect(screen.getByText('Prompt enhanced')).toBeInTheDocument();
    // The receipt is read through the image route, never a generic
    // single-ingredient read the API does not serve.
    expect(mocks.findOne).toHaveBeenCalledWith(
      'ing-1',
      undefined,
      expect.any(AbortSignal),
    );
    expect(mocks.ingredientsFindOne).not.toHaveBeenCalled();
  });

  it('shows the stored slots and the text the model was sent, and reopens them to edit', async () => {
    const user = userEvent.setup();
    const onVary = vi.fn();
    mocks.findOne.mockResolvedValue({
      id: 'ing-1',
      brandId: 'brand-1',
      prompt: {
        lighting: 'soft window light',
        original: 'A founder',
        renderedPrompt: 'A founder beside a window in soft window light.',
        renderTarget: 'prose',
        sounds: ['rain'],
        speech: 'Welcome back',
        subject: 'a founder',
      },
    });
    render(
      <StudioPlaygroundInspector
        job={recipeJob}
        onRemix={vi.fn()}
        onUseInPost={vi.fn()}
        onSelect={vi.fn()}
        onVary={onVary}
        runJobs={[recipeJob]}
      />,
    );

    const slots = await screen.findByTestId('studio-inspector-prompt-slots');
    expect(within(slots).getByText('Subject')).toBeInTheDocument();
    expect(within(slots).getByText('a founder')).toBeInTheDocument();
    expect(within(slots).getByText('soft window light')).toBeInTheDocument();
    // An image has no audio, so sounds and speech are not offered.
    expect(within(slots).queryByText('Sounds')).not.toBeInTheDocument();
    expect(within(slots).queryByText('Speech')).not.toBeInTheDocument();

    const sent = screen.getByTestId('studio-inspector-sent-text');
    expect(
      within(sent).getByText('A founder beside a window in soft window light.'),
    ).toBeInTheDocument();
    expect(within(sent).getByText('Written as prose')).toBeInTheDocument();

    await user.click(
      within(slots).getByRole('button', { name: 'Edit slots and run again' }),
    );
    expect(onVary).toHaveBeenCalledWith(
      expect.objectContaining({
        ingredient: expect.objectContaining({
          prompt: expect.objectContaining({ subject: 'a founder' }),
        }),
      }),
    );
  });

  it('hides sounds and speech on a video until audio is turned on', async () => {
    mocks.findOne.mockResolvedValue({
      id: 'ing-1',
      brandId: 'brand-1',
      prompt: {
        original: 'A founder',
        sounds: ['rain'],
        speech: 'Welcome back',
        subject: 'a founder',
      },
    });
    const silent = { ...recipeJob, type: 'video' as const };
    const view = render(
      <StudioPlaygroundInspector
        job={silent}
        onRemix={vi.fn()}
        onUseInPost={vi.fn()}
        onSelect={vi.fn()}
        onVary={vi.fn()}
        runJobs={[silent]}
      />,
    );

    const slots = await screen.findByTestId('studio-inspector-prompt-slots');
    expect(within(slots).queryByText('Sounds')).not.toBeInTheDocument();
    expect(within(slots).queryByText('Speech')).not.toBeInTheDocument();
    view.unmount();

    const withAudio = {
      ...silent,
      recipe: { ...silent.recipe, isAudioEnabled: true },
    };
    render(
      <StudioPlaygroundInspector
        job={withAudio}
        onRemix={vi.fn()}
        onUseInPost={vi.fn()}
        onSelect={vi.fn()}
        onVary={vi.fn()}
        runJobs={[withAudio]}
      />,
    );

    const audioSlots = await screen.findByTestId(
      'studio-inspector-prompt-slots',
    );
    expect(within(audioSlots).getByText('rain')).toBeInTheDocument();
    expect(within(audioSlots).getByText('Welcome back')).toBeInTheDocument();
  });

  it('prices a job that only has an ingredient id from the loaded receipt asset', async () => {
    mocks.findOne.mockResolvedValue({
      brandId: 'brand-1',
      id: 'ing-1',
      origin: IngredientOrigin.GENERATED,
    });
    mocks.findGenerationCost.mockResolvedValue({
      credits: 12,
      id: 'ing-1',
      status: 'settled',
    });

    render(
      <StudioPlaygroundInspector
        job={recipeJob}
        onRemix={vi.fn()}
        onUseInPost={vi.fn()}
        onSelect={vi.fn()}
        onVary={vi.fn()}
        runJobs={[recipeJob]}
      />,
    );

    await waitFor(() =>
      expect(
        screen.getByTestId('studio-playground-inspector'),
      ).toHaveTextContent('Credits12'),
    );
    expect(mocks.findGenerationCost).toHaveBeenCalledWith(
      'ing-1',
      expect.any(AbortSignal),
    );
  });

  it('lists the aspect the loaded image measured when no size was stored', () => {
    const ingredient = {
      brandId: 'brand-1',
      category: IngredientCategory.IMAGE,
      cdnUrl: 'https://cdn.example/ing-1.png',
      id: 'ing-1',
    } as IIngredient;
    const job = {
      ...recipeJob,
      ingredient,
      recipe: { ...recipeJob.recipe, aspectRatio: '16:9' },
    };
    render(
      <StudioPlaygroundInspector
        job={job}
        onRemix={vi.fn()}
        onUseInPost={vi.fn()}
        onSelect={vi.fn()}
        onVary={vi.fn()}
        runJobs={[job]}
      />,
    );
    const facts = screen.getByTestId('studio-playground-inspector');
    expect(facts).toHaveTextContent('Aspect16:9');

    const preview = screen.getByRole('img', { name: 'Image preview' });
    Object.defineProperty(preview, 'naturalWidth', { value: 768 });
    Object.defineProperty(preview, 'naturalHeight', { value: 768 });
    fireEvent.load(preview);

    expect(facts).toHaveTextContent('Aspect1:1');
  });

  it('shows the Knowledge versions folded into the submitted prompt', async () => {
    mocks.findOne.mockResolvedValue({
      id: 'ing-1',
      brandId: 'brand-1',
      generationHarness: {
        originalPrompt: 'Mascot poster',
        enhancedPrompt: 'Mascot poster with a teal heron.',
        status: 'applied',
        source: 'request',
        brandId: 'brand-1',
        appliedPacks: [],
        knowledgeReceipts: [
          {
            excerpt: 'Our mascot Pim is a teal heron.',
            kind: 'TEXT',
            purpose: 'INSPIRATION',
            relevance: 0.58,
            sourceId: 'source-1',
            title: 'Mascot visual guide',
            version: 1,
            versionId: 'version-1',
          },
        ],
      },
    });
    render(
      <StudioPlaygroundInspector
        job={recipeJob}
        onRemix={vi.fn()}
        onUseInPost={vi.fn()}
        onSelect={vi.fn()}
        onVary={vi.fn()}
        runJobs={[recipeJob]}
      />,
    );

    const receipts = await screen.findByRole('region', {
      name: 'Knowledge sources',
    });
    expect(receipts).toHaveTextContent('Mascot visual guide');
    expect(receipts).toHaveTextContent('Version 1');
  });

  it('picks Recipe, Used in and History from a menu, not tabs', async () => {
    render(
      <StudioPlaygroundInspector
        job={recipeJob}
        onRemix={vi.fn()}
        onUseInPost={vi.fn()}
        onSelect={vi.fn()}
        onVary={vi.fn()}
        runJobs={[recipeJob]}
      />,
    );

    expect(screen.queryByRole('radio')).toBeNull();
    await userEvent.click(screen.getByRole('button', { name: 'View: Recipe' }));
    expect(
      screen.getAllByRole('menuitemradio').map((item) => item.textContent),
    ).toEqual(['Recipe', 'Used in', 'History']);
    // The sidebar header owns the title and close; the panel has neither.
    expect(screen.queryByRole('button', { name: /close/i })).toBeNull();
  });

  describe('in the context sidebar header', () => {
    function renderInSidebar(
      job: typeof recipeJob,
      onRemove?: (job: StudioPlaygroundJob) => void,
    ) {
      return render(
        <ContextSidebarProvider>
          <ContextSidebarHeaderOutlet testId="header-actions" />
          <StudioPlaygroundInspector
            job={job}
            onOpenPreview={vi.fn()}
            onRemove={onRemove}
            onRemix={vi.fn()}
            onSelect={vi.fn()}
            onUseInPost={vi.fn()}
            onVary={vi.fn()}
            runJobs={[job]}
          />
        </ContextSidebarProvider>,
      );
    }

    it('puts the section menu and the preview button in the header, not the body', () => {
      renderInSidebar(recipeJob);

      const actions = within(screen.getByTestId('header-actions'));
      expect(
        actions.getByRole('button', { name: 'View: Recipe' }),
      ).toBeVisible();
      expect(
        actions.getByRole('button', { name: 'Open preview' }),
      ).toBeVisible();
      expect(screen.queryByRole('radio')).toBeNull();
    });

    it('offers Remove and no preview for a failed generation', async () => {
      const onRemove = vi.fn();
      const failedJob = { ...recipeJob, status: IngredientStatus.FAILED };
      renderInSidebar(failedJob, onRemove);

      const actions = within(screen.getByTestId('header-actions'));
      expect(
        actions.queryByRole('button', { name: 'Open preview' }),
      ).toBeNull();
      await userEvent.click(actions.getByRole('button', { name: /^Remove/ }));
      expect(onRemove).toHaveBeenCalledWith(failedJob);
    });

    it('does not offer Remove for a finished generation', () => {
      renderInSidebar(recipeJob, vi.fn());

      expect(
        within(screen.getByTestId('header-actions')).queryByRole('button', {
          name: /^Remove/,
        }),
      ).toBeNull();
    });
  });

  it('lists the asset facts it knows and omits credits when no hold paid for the asset', async () => {
    const ingredient = {
      brand: { label: 'Northstar' },
      brandId: 'brand-1',
      category: IngredientCategory.VIDEO,
      createdAt: '2026-08-20T10:00:00.000Z',
      id: 'ing-7',
      metadata: {
        duration: 8.4,
        height: 1080,
        modelLabel: 'Veo 3',
        width: 1920,
      },
    } as IIngredient;

    render(
      <StudioPlaygroundInspector
        job={{
          createdAt: 1,
          id: 'ing-7',
          ingredient,
          ingredientId: 'ing-7',
          prompt: 'Drone over the coast',
          status: IngredientStatus.GENERATED,
          type: 'video',
        }}
        onRemix={vi.fn()}
        onUseInPost={vi.fn()}
        onSelect={vi.fn()}
        onVary={vi.fn()}
        runJobs={[]}
      />,
    );

    const facts = screen.getByTestId('studio-playground-inspector');
    expect(facts).toHaveTextContent('TypeVideo');
    expect(facts).toHaveTextContent('ModelVeo 3');
    expect(facts).toHaveTextContent('Aspect16:9');
    expect(facts).toHaveTextContent('Duration8s');
    expect(facts).toHaveTextContent('BrandNorthstar');
    expect(facts).toHaveTextContent('Created');
    // Video references do not survive the Auto model, so videos get no Remix.
    expect(
      screen.queryByRole('button', { name: 'Create variation' }),
    ).toBeNull();
    await waitFor(() => expect(mocks.findGenerationCost).toHaveBeenCalled());
    expect(facts.textContent ?? '').not.toMatch(/credit/i);
  });

  it.each([
    ['settled', 'Credits64'],
    ['reserved', 'Credits64 (running)'],
  ] as const)(
    'shows what a %s generation cost beside the other facts',
    async (status, expected) => {
      mocks.findGenerationCost.mockResolvedValue({
        credits: 64,
        id: 'ing-8',
        status,
      });
      const ingredient = {
        brandId: 'brand-1',
        category: IngredientCategory.VIDEO,
        id: 'ing-8',
        origin: IngredientOrigin.GENERATED,
      } as IIngredient;

      render(
        <StudioPlaygroundInspector
          job={{
            createdAt: 1,
            id: 'ing-8',
            ingredient,
            ingredientId: 'ing-8',
            prompt: 'Drone over the coast',
            status: IngredientStatus.GENERATED,
            type: 'video',
          }}
          onRemix={vi.fn()}
          onUseInPost={vi.fn()}
          onSelect={vi.fn()}
          onVary={vi.fn()}
          runJobs={[]}
        />,
      );

      await waitFor(() =>
        expect(
          screen.getByTestId('studio-playground-inspector'),
        ).toHaveTextContent(expected),
      );
      expect(mocks.findGenerationCost).toHaveBeenCalledWith(
        'ing-8',
        expect.any(AbortSignal),
      );
    },
  );

  it('does not read a cost for an uploaded reference', () => {
    const ingredient = {
      brandId: 'brand-1',
      category: IngredientCategory.IMAGE,
      id: 'ing-9',
      origin: IngredientOrigin.UPLOADED,
    } as IIngredient;

    render(
      <StudioPlaygroundInspector
        job={{
          createdAt: 1,
          id: 'ing-9',
          ingredient,
          ingredientId: 'ing-9',
          prompt: 'Uploaded product shot',
          status: IngredientStatus.UPLOADED,
          type: 'image',
        }}
        onRemix={vi.fn()}
        onUseInPost={vi.fn()}
        onSelect={vi.fn()}
        onVary={vi.fn()}
        runJobs={[]}
      />,
    );

    expect(mocks.findGenerationCost).not.toHaveBeenCalled();
  });

  it('pins download, use in post, remix and Ask Agent for a finished asset', async () => {
    const ingredient = {
      brandId: 'brand-1',
      category: IngredientCategory.IMAGE,
      id: 'ing-1',
      thumbnailUrl: 'https://cdn.example/ing-1.png',
    } as IIngredient;
    const job = { ...recipeJob, ingredient };
    const onRemix = vi.fn();
    const onUseInPost = vi.fn();

    render(
      <StudioPlaygroundInspector
        job={job}
        onRemix={onRemix}
        onUseInPost={onUseInPost}
        onSelect={vi.fn()}
        onVary={vi.fn()}
        runJobs={[job]}
      />,
    );

    expect(screen.getByRole('img', { name: 'Image preview' })).toBeVisible();

    const actions = screen.getByRole('group', { name: 'Asset actions' });
    fireEvent.click(within(actions).getByRole('button', { name: 'Download' }));
    expect(mocks.download).toHaveBeenCalledWith(ingredient);

    fireEvent.click(
      within(actions).getByRole('button', { name: 'Use in post' }),
    );
    expect(onUseInPost).toHaveBeenCalledWith(ingredient);

    fireEvent.click(
      within(actions).getByRole('button', { name: 'Create variation' }),
    );
    expect(onRemix).toHaveBeenCalledWith(job);

    fireEvent.click(
      within(actions).getByRole('button', { name: 'Ask Agent about this' }),
    );
    expect(mocks.attachContentToNewConversationDraft).toHaveBeenCalledWith(
      'acme',
      {
        brandId: 'brand-1',
        contentTitle: 'Raw box contents',
        contentType: 'image',
        id: 'ing-1',
        kind: 'ingredient',
        thumbnailUrl: 'https://cdn.example/ing-1.png',
      },
    );
    expect(mocks.push).toHaveBeenCalledWith('/acme/northstar/agent/new');
  });

  it('hands the asset to the agent dock instead of leaving the page', () => {
    const attachContent = vi.fn(() => true);
    mocks.agentDock = { attachContent };
    const ingredient = {
      brandId: 'brand-1',
      category: IngredientCategory.IMAGE,
      id: 'ing-1',
      thumbnailUrl: 'https://cdn.example/ing-1.png',
    } as IIngredient;
    const job = { ...recipeJob, ingredient };

    try {
      render(
        <StudioPlaygroundInspector
          job={job}
          onRemix={vi.fn()}
          onUseInPost={vi.fn()}
          onSelect={vi.fn()}
          onVary={vi.fn()}
          runJobs={[job]}
        />,
      );

      fireEvent.click(
        within(screen.getByRole('group', { name: 'Asset actions' })).getByRole(
          'button',
          { name: 'Ask Agent about this' },
        ),
      );

      expect(attachContent).toHaveBeenCalledWith(
        expect.objectContaining({ id: 'ing-1', kind: 'ingredient' }),
      );
      expect(mocks.attachContentToNewConversationDraft).not.toHaveBeenCalled();
      expect(mocks.push).not.toHaveBeenCalled();
    } finally {
      mocks.agentDock = null;
    }
  });

  it('offers only Generate again while the asset has no persisted ingredient', () => {
    render(
      <StudioPlaygroundInspector
        job={recipeJob}
        onRemix={vi.fn()}
        onUseInPost={vi.fn()}
        onSelect={vi.fn()}
        onVary={vi.fn()}
        runJobs={[recipeJob]}
      />,
    );

    const actions = screen.getByRole('group', { name: 'Asset actions' });
    expect(
      within(actions)
        .getAllByRole('button')
        .map((button) => button.textContent),
    ).toEqual(['Generate again']);
  });

  it('carries use as reference, make clips and source for a finished video', () => {
    const ingredient = {
      brandId: 'brand-1',
      category: IngredientCategory.VIDEO,
      id: 'vid-1',
    } as IIngredient;
    const parentJob = {
      ...recipeJob,
      id: 'source-job',
      ingredientId: 'source-1',
      type: 'video' as const,
    };
    const job = {
      ...recipeJob,
      ingredient,
      ingredientId: 'vid-1',
      parentId: 'source-1',
      type: 'video' as const,
    };
    const onSelect = vi.fn();
    const onUseAsReference = vi.fn();

    render(
      <StudioPlaygroundInspector
        job={job}
        onRemix={vi.fn()}
        onSelect={onSelect}
        onUseAsReference={onUseAsReference}
        onUseInPost={vi.fn()}
        onVary={vi.fn()}
        parentJob={parentJob}
        runJobs={[job]}
      />,
    );

    const actions = screen.getByRole('group', { name: 'Asset actions' });
    fireEvent.click(
      within(actions).getByRole('button', {
        name: /Use this video as a reference/,
      }),
    );
    expect(onUseAsReference).toHaveBeenCalledWith(job);

    expect(
      within(actions).getByRole('link', { name: 'Make clips' }),
    ).toHaveAttribute('href', '/acme/northstar/clipper?video=vid-1');

    fireEvent.click(
      within(actions).getByRole('button', {
        name: 'Show the source of this video',
      }),
    );
    expect(onSelect).toHaveBeenCalledWith(parentJob);
  });

  it('hides use as reference when the composer cannot accept the asset', () => {
    const ingredient = {
      brandId: 'brand-1',
      category: IngredientCategory.IMAGE,
      id: 'ing-1',
    } as IIngredient;
    const job = { ...recipeJob, ingredient };

    render(
      <StudioPlaygroundInspector
        isUseAsReferenceEnabled={false}
        job={job}
        onRemix={vi.fn()}
        onSelect={vi.fn()}
        onUseAsReference={vi.fn()}
        onUseInPost={vi.fn()}
        onVary={vi.fn()}
        runJobs={[job]}
      />,
    );

    const actions = screen.getByRole('group', { name: 'Asset actions' });
    expect(
      within(actions).queryByRole('button', { name: /as a reference/ }),
    ).toBeNull();
    expect(
      within(actions).queryByRole('link', { name: 'Make clips' }),
    ).toBeNull();
  });

  it('shows the enriched recipe instead of the raw composer text', () => {
    render(
      <StudioPlaygroundInspector
        job={recipeJob}
        onRemix={vi.fn()}
        onUseInPost={vi.fn()}
        onSelect={vi.fn()}
        onVary={vi.fn()}
        runJobs={[recipeJob]}
      />,
    );

    expect(screen.getByText(/A founder at a desk/)).toBeVisible();
    expect(screen.getByText(/Brand enrichment: on/)).toBeVisible();
    expect(screen.getByText(/Template: product-photo/)).toBeVisible();
    expect(screen.getByText(/Mood: confident/)).toBeVisible();
    expect(screen.queryByText('Raw box contents')).toBeNull();
  });

  it('lists posts that use the selected asset', async () => {
    mocks.getPosts.mockResolvedValueOnce([
      { id: 'post-1', label: 'Launch carousel' } as IPost,
    ]);

    render(
      <StudioPlaygroundInspector
        job={recipeJob}
        onRemix={vi.fn()}
        onUseInPost={vi.fn()}
        onSelect={vi.fn()}
        onVary={vi.fn()}
        runJobs={[recipeJob]}
      />,
    );

    await userEvent.click(screen.getByRole('button', { name: 'View: Recipe' }));
    await userEvent.click(
      screen.getByRole('menuitemradio', { name: 'Used in' }),
    );

    await waitFor(() =>
      expect(
        screen.getByRole('link', { name: 'Launch carousel' }),
      ).toHaveAttribute('href', '/acme/northstar/publishing/posts/post-1'),
    );
  });

  it('lists other outputs in the same run as history', async () => {
    const sibling = {
      ...recipeJob,
      id: 'job-2',
      prompt: 'Sibling output',
      recipe: { ...recipeJob.recipe, originalText: 'Sibling output' },
    };

    render(
      <StudioPlaygroundInspector
        job={recipeJob}
        onRemix={vi.fn()}
        onUseInPost={vi.fn()}
        onSelect={vi.fn()}
        onVary={vi.fn()}
        runJobs={[recipeJob, sibling]}
      />,
    );

    await userEvent.click(screen.getByRole('button', { name: 'View: Recipe' }));
    await userEvent.click(
      screen.getByRole('menuitemradio', { name: 'History' }),
    );

    expect(
      screen.getByRole('button', { name: 'Sibling output' }),
    ).toBeVisible();
  });

  it.each([
    IngredientStatus.DRAFT,
    IngredientStatus.PROCESSING,
    IngredientStatus.FAILED,
  ])('hides previews and ready actions for %s even with a URL', (status) => {
    render(
      <StudioPlaygroundInspector
        job={{
          ...recipeJob,
          status,
          url: 'https://cdn.example.com/pending.png',
        }}
        onRemix={vi.fn()}
        onUseInPost={vi.fn()}
        onSelect={vi.fn()}
        onVary={vi.fn()}
        runJobs={[]}
      />,
    );
    expect(
      screen.queryByRole('button', { name: 'Generate again' }),
    ).not.toBeInTheDocument();
    expect(screen.queryByRole('img')).not.toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: 'Download' }),
    ).not.toBeInTheDocument();
  });

  it('varies from the selected recipe', () => {
    const onVary = vi.fn();

    render(
      <StudioPlaygroundInspector
        job={recipeJob}
        onRemix={vi.fn()}
        onUseInPost={vi.fn()}
        onSelect={vi.fn()}
        onVary={onVary}
        runJobs={[recipeJob]}
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: 'Generate again' }));
    expect(onVary).toHaveBeenCalledWith(recipeJob);
  });

  it('does not fetch relations for a synthetic failed card', () => {
    render(
      <StudioPlaygroundInspector
        job={{
          ...recipeJob,
          ingredientId: undefined,
          status: IngredientStatus.FAILED,
        }}
        onRemix={vi.fn()}
        onUseInPost={vi.fn()}
        onSelect={vi.fn()}
        onVary={vi.fn()}
        runJobs={[recipeJob]}
      />,
    );

    expect(mocks.getPosts).not.toHaveBeenCalled();
    expect(mocks.findChildren).not.toHaveBeenCalled();
  });

  it('still offers recipe when the gallery row only has ingredient metadata', () => {
    const metadata = {
      ...new Metadata({ style: 'cinematic' }),
      mood: 'serene',
    };
    const ingredient = new Image({
      brandId: 'brand-1',
      id: 'ing-9',
      metadata,
      prompt: 'Stored prompt',
    });

    render(
      <StudioPlaygroundInspector
        job={{
          createdAt: 1,
          id: 'ing-9',
          ingredient,
          ingredientId: 'ing-9',
          prompt: 'Stored prompt',
          status: IngredientStatus.GENERATED,
          type: 'image',
        }}
        onRemix={vi.fn()}
        onUseInPost={vi.fn()}
        onSelect={vi.fn()}
        onVary={vi.fn()}
        runJobs={[]}
      />,
    );

    expect(screen.getByText(/Stored prompt/)).toBeVisible();
    expect(screen.getByText(/Style: cinematic/)).toBeVisible();
    expect(screen.getByText(/Mood: serene/)).toBeVisible();
  });

  it('shows the complete stored prompt when no structured recipe exists', () => {
    const prompt =
      'A long, detailed generation prompt with lighting, composition, texture, subject placement, and background instructions.';

    render(
      <StudioPlaygroundInspector
        job={{
          createdAt: 1,
          id: 'job-without-recipe',
          prompt,
          status: IngredientStatus.GENERATED,
          type: 'image',
        }}
        onRemix={vi.fn()}
        onUseInPost={vi.fn()}
        onSelect={vi.fn()}
        onVary={vi.fn()}
        runJobs={[]}
      />,
    );

    // A prompt-only job gets the synthesized fallback recipe, so the panel
    // appends its enrichment summary. Assert the stored prompt is rendered
    // whole rather than pinning the exact text node.
    expect(screen.getByTestId('studio-playground-inspector')).toHaveTextContent(
      prompt,
    );
  });
  describe('return visits', () => {
    const harnessReceipt = {
      id: 'ing-1',
      brandId: 'brand-1',
      generationHarness: {
        originalPrompt: 'A founder',
        enhancedPrompt: 'A founder beside a window.',
        status: 'applied',
        source: 'brand',
        brandId: 'brand-1',
        appliedPacks: [],
      },
    };

    function renderInspector(
      job: StudioPlaygroundJob,
      client: ReturnType<typeof createTestQueryClient>,
    ) {
      return render(
        <StudioPlaygroundInspector
          job={job}
          onRemix={vi.fn()}
          onUseInPost={vi.fn()}
          onSelect={vi.fn()}
          onVary={vi.fn()}
          runJobs={[job]}
        />,
        client,
      );
    }

    async function openUsedIn() {
      await userEvent.click(
        screen.getByRole('button', { name: 'View: Recipe' }),
      );
      await userEvent.click(
        screen.getByRole('menuitemradio', { name: 'Used in' }),
      );
    }

    it('paints the cached receipt and posts at once when the asset is reopened', async () => {
      const client = createTestQueryClient();
      mocks.findOne.mockResolvedValue(harnessReceipt);
      mocks.getPosts.mockResolvedValue([
        { id: 'post-1', label: 'Launch carousel' } as IPost,
      ]);
      const first = renderInspector(recipeJob, client);
      expect(
        await screen.findByText('A founder beside a window.'),
      ).toBeVisible();
      await openUsedIn();
      expect(
        await screen.findByRole('link', { name: 'Launch carousel' }),
      ).toBeVisible();
      first.unmount();

      const pending = new Promise<never>(() => {});
      mocks.findOne.mockReturnValue(pending);
      mocks.getPosts.mockReturnValue(pending);
      mocks.findChildren.mockReturnValue(pending);
      renderInspector(recipeJob, client);

      expect(screen.getByText('A founder beside a window.')).toBeVisible();
      expect(
        screen.queryByText(
          'Could not load the submitted prompt. Reopen this asset to retry.',
        ),
      ).toBeNull();
      await openUsedIn();
      expect(
        screen.getByRole('link', { name: 'Launch carousel' }),
      ).toBeVisible();
      expect(screen.queryByText('Loading…')).toBeNull();
    });

    it('never paints one asset’s cached receipt or posts for another asset', async () => {
      const client = createTestQueryClient();
      mocks.findOne.mockResolvedValue(harnessReceipt);
      mocks.getPosts.mockResolvedValue([
        { id: 'post-1', label: 'Launch carousel' } as IPost,
      ]);
      const first = renderInspector(recipeJob, client);
      expect(
        await screen.findByText('A founder beside a window.'),
      ).toBeVisible();
      first.unmount();

      const pending = new Promise<never>(() => {});
      mocks.findOne.mockReturnValue(pending);
      mocks.getPosts.mockReturnValue(pending);
      mocks.findChildren.mockReturnValue(pending);
      renderInspector(
        { ...recipeJob, id: 'job-2', ingredientId: 'ing-2' },
        client,
      );

      expect(screen.queryByText('A founder beside a window.')).toBeNull();
      await openUsedIn();
      expect(screen.getByText('Loading…')).toBeVisible();
      expect(
        screen.queryByRole('link', { name: 'Launch carousel' }),
      ).toBeNull();
    });

    it('keeps the cached receipt when its background refresh fails', async () => {
      const client = createTestQueryClient();
      mocks.findOne.mockResolvedValue(harnessReceipt);
      const first = renderInspector(recipeJob, client);
      expect(
        await screen.findByText('A founder beside a window.'),
      ).toBeVisible();
      first.unmount();

      mocks.findOne.mockRejectedValue(new Error('offline'));
      renderInspector(recipeJob, client);

      await waitFor(() =>
        expect(
          client.getQueryCache().find({
            exact: false,
            queryKey: ['studio-inspector-receipt', 'image', 'ing-1'],
          })?.state.status,
        ).toBe('error'),
      );
      expect(screen.getByText('A founder beside a window.')).toBeVisible();
      expect(
        screen.queryByText(
          'Could not load the submitted prompt. Reopen this asset to retry.',
        ),
      ).toBeNull();
    });
  });

  describe('structured prompt receipt and diff', () => {
    it('renders structured prompt blocks, compares against parentJob, and triggers onVary from Edit slots', async () => {
      const user = userEvent.setup();
      const onVary = vi.fn();
      mocks.findOne.mockResolvedValue({
        brandId: 'brand-1',
        generationHarness: {
          appliedPacks: [],
          brandId: 'brand-1',
          brandMode: 'approved_brand',
          enhancedPrompt:
            'Founder at oak desk. Golden hour side sunlight. Close-up.',
          originalPrompt: 'A founder at a desk',
          slotProvenance: {
            camera: 'user',
            lighting: 'enhanced',
            subject: 'enhanced',
          },
          source: 'brand',
          status: 'applied',
          structuredPrompt: {
            assetType: 'image',
            camera: 'Close-up',
            intent: 'Founder launch portrait',
            lighting: 'Golden hour side sunlight',
            subject: 'Founder at oak desk',
          },
        },
        id: 'ing-1',
      });

      const parentJob: StudioPlaygroundJob = {
        ...recipeJob,
        id: 'job-parent',
        ingredient: {
          brandId: 'brand-1',
          generationHarness: {
            appliedPacks: [],
            brandId: 'brand-1',
            enhancedPrompt: 'Founder at oak desk. Overcast studio lighting.',
            originalPrompt: 'A founder at a desk',
            source: 'brand',
            status: 'applied',
            structuredPrompt: {
              assetType: 'image',
              lighting: 'Overcast studio lighting',
              subject: 'Founder at oak desk',
            },
          },
          id: 'ing-parent',
        } as unknown as IIngredient,
        ingredientId: 'ing-parent',
      };

      render(
        <StudioPlaygroundInspector
          job={recipeJob}
          onRemix={vi.fn()}
          onSelect={vi.fn()}
          onUseInPost={vi.fn()}
          onVary={onVary}
          parentJob={parentJob}
          runJobs={[recipeJob]}
        />,
      );

      expect(await screen.findByText('Structured prompt')).toBeVisible();
      const blocks = screen.getByTestId('structured-prompt-blocks');
      expect(within(blocks).getByText('Founder launch portrait')).toBeVisible();
      const diff = screen.getByTestId('structured-prompt-diff');
      expect(within(diff).getByText('Changes from previous run')).toBeVisible();
      expect(within(diff).getByText('Overcast studio lighting')).toBeVisible();

      await user.click(
        within(blocks).getByRole('button', { name: 'Edit slots' }),
      );
      expect(onVary).toHaveBeenCalledTimes(1);
    });

    it('loads structured prompt receipts for music generations', async () => {
      mocks.findOne.mockResolvedValue({
        brandId: 'brand-1',
        generationHarness: {
          appliedPacks: [],
          brandId: 'brand-1',
          enhancedPrompt: 'Warm indie electronic, 118 BPM, instrumental only.',
          originalPrompt: 'Upbeat product demo track',
          source: 'brand',
          status: 'applied',
          structuredPrompt: {
            assetType: 'music',
            genre: 'Warm indie electronic',
            tempo: '118 BPM',
            vocals: 'Instrumental only',
          },
        },
        id: 'music-1',
      });

      const musicJob: StudioPlaygroundJob = {
        ...recipeJob,
        id: 'job-music-1',
        ingredientId: 'music-1',
        recipe: undefined,
        type: 'music',
      };

      render(
        <StudioPlaygroundInspector
          job={musicJob}
          onRemix={vi.fn()}
          onSelect={vi.fn()}
          onUseInPost={vi.fn()}
          onVary={vi.fn()}
          runJobs={[musicJob]}
        />,
      );

      expect(await screen.findByText('Warm indie electronic')).toBeVisible();
      expect(screen.getByText('118 BPM')).toBeVisible();
    });
  });
});
