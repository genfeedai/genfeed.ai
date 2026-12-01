import '@agent-tests/media-preview-mocks';
import { IngredientAlternativesCard } from '@genfeedai/agent/components/IngredientAlternativesCard';
import type { AgentUiActionOf } from '@genfeedai/agent/models/agent-chat.model';
import type { AgentApiService } from '@genfeedai/agent/services/agent-api.service';
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

const { openPromptModal } = vi.hoisted(() => ({
  openPromptModal: vi.fn(),
}));

vi.mock(
  '@genfeedai/contexts/providers/global-modals/global-modals.hooks',
  () => ({
    usePromptModal: () => ({ openPromptModal }),
  }),
);

vi.mock('@hooks/navigation/use-org-url', () => ({
  useOrgUrl: () => ({
    href: (path: string) => `/default/default${path}`,
  }),
}));

interface ApiOverrides {
  createPrompt?: ReturnType<typeof vi.fn>;
  generateIngredient?: ReturnType<typeof vi.fn>;
}

function makeApiService(overrides: ApiOverrides = {}): AgentApiService {
  return {
    baseUrl: 'http://api.test',
    createPrompt: vi.fn().mockResolvedValue({ id: 'prompt-1' }),
    generateIngredient: vi.fn().mockResolvedValue({
      id: 'gen-1',
      status: 'completed',
      url: 'https://cdn.test/gen-1.png',
    }),
    ...overrides,
  } as unknown as AgentApiService;
}

function makeAction(
  overrides: Partial<AgentUiActionOf<'ingredient_alternatives_card'>> = {},
): AgentUiActionOf<'ingredient_alternatives_card'> {
  return {
    alternatives: [
      {
        generationType: 'image',
        label: 'Bold colors',
        prompt: 'A bold colorful poster',
      },
      {
        generationType: 'video',
        label: 'Motion teaser',
        prompt: 'A short teaser video',
      },
    ],
    id: 'alts-1',
    title: 'Try an alternative',
    type: 'ingredient_alternatives_card',
    ...overrides,
  } as AgentUiActionOf<'ingredient_alternatives_card'>;
}

describe('IngredientAlternativesCard', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('renders the alternatives with labels and prompts', () => {
    render(
      <IngredientAlternativesCard
        action={makeAction()}
        apiService={makeApiService()}
      />,
    );

    expect(screen.getByText('Try an alternative')).toBeInTheDocument();
    expect(screen.getByText('Bold colors')).toBeInTheDocument();
    expect(screen.getByText('A short teaser video')).toBeInTheDocument();
  });

  it('generates an image for the selected alternative', async () => {
    const createPrompt = vi.fn().mockResolvedValue({ id: 'prompt-1' });
    const generateIngredient = vi.fn().mockResolvedValue({
      id: 'gen-1',
      status: 'completed',
      url: 'https://cdn.test/gen-1.png',
    });
    render(
      <IngredientAlternativesCard
        action={makeAction()}
        apiService={makeApiService({
          createPrompt,
          generateIngredient,
        })}
      />,
    );

    await act(async () => {
      fireEvent.click(screen.getByText('Bold colors'));
    });

    expect(createPrompt).toHaveBeenCalledWith(
      expect.objectContaining({
        isSkipEnhancement: true,
        original: 'A bold colorful poster',
      }),
      expect.any(AbortSignal),
    );
    expect(generateIngredient).toHaveBeenCalledWith(
      'image',
      expect.any(Object),
      expect.any(AbortSignal),
    );

    await waitFor(() =>
      expect(screen.getByTestId('masonry-image')).toHaveAttribute(
        'data-url',
        'https://cdn.test/gen-1.png',
      ),
    );
    expect(screen.getByText('Open in Library')).toHaveAttribute(
      'href',
      '/default/default/library/assets?type=image&asset=gen-1',
    );
  });

  it('shows a retryable error when the result has no renderable URL', async () => {
    const generateIngredient = vi
      .fn()
      .mockResolvedValue({ id: 'gen-2', status: 'completed', url: '' });
    render(
      <IngredientAlternativesCard
        action={makeAction()}
        apiService={makeApiService({ generateIngredient })}
      />,
    );

    await act(async () => {
      fireEvent.click(screen.getByText('Motion teaser'));
    });

    expect(screen.getByRole('alert')).toHaveTextContent(
      'Generation completed without a renderable asset preview.',
    );
    expect(screen.getByRole('button', { name: 'Try Again' })).toBeEnabled();
    expect(screen.queryByLabelText('Generated result')).not.toBeInTheDocument();
    expect(screen.queryByText('Open in Library')).not.toBeInTheDocument();
  });

  it('opens the shared prompt modal without starting generation', () => {
    const createPrompt = vi.fn();
    render(
      <IngredientAlternativesCard
        action={makeAction()}
        apiService={makeApiService({ createPrompt })}
      />,
    );

    fireEvent.click(
      screen.getByRole('button', {
        name: 'View full prompt for Bold colors',
      }),
    );

    expect(openPromptModal).toHaveBeenCalledWith({
      originalPrompt: 'A bold colorful poster',
      onConfirm: expect.any(Function),
    });
    expect(createPrompt).not.toHaveBeenCalled();
  });

  it('retries the selected generation after an error', async () => {
    const generateIngredient = vi
      .fn()
      .mockRejectedValueOnce(new Error('generation blew up'))
      .mockResolvedValueOnce({
        id: 'gen-retried',
        status: 'completed',
        url: 'https://cdn.test/gen-retried.png',
      });
    render(
      <IngredientAlternativesCard
        action={makeAction()}
        apiService={makeApiService({ generateIngredient })}
      />,
    );

    await act(async () => {
      fireEvent.click(screen.getByText('Bold colors'));
    });

    await waitFor(() =>
      expect(screen.getByText(/generation blew up/i)).toBeInTheDocument(),
    );

    fireEvent.click(screen.getByRole('button', { name: /try again/i }));
    await waitFor(() =>
      expect(screen.getByTestId('masonry-image')).toHaveAttribute(
        'data-url',
        'https://cdn.test/gen-retried.png',
      ),
    );
    expect(generateIngredient).toHaveBeenCalledTimes(2);
  });

  it('Try Another resets back to the idle grid', async () => {
    render(
      <IngredientAlternativesCard
        action={makeAction()}
        apiService={makeApiService()}
      />,
    );

    await act(async () => {
      fireEvent.click(screen.getByText('Bold colors'));
    });
    await waitFor(() =>
      expect(screen.getByText('Open in Library')).toBeInTheDocument(),
    );

    fireEvent.click(screen.getByRole('button', { name: /try another/i }));
    expect(screen.queryByText('Open in Library')).not.toBeInTheDocument();
  });

  it('renders nothing extra with an empty alternatives list', () => {
    render(
      <IngredientAlternativesCard
        action={makeAction({ alternatives: [] })}
        apiService={makeApiService()}
      />,
    );

    expect(screen.getByText('Try an alternative')).toBeInTheDocument();
    expect(screen.queryByText('Open in Library')).not.toBeInTheDocument();
  });
});
