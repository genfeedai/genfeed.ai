import '@testing-library/jest-dom/vitest';
import { ModalEnum } from '@genfeedai/contracts';
import type { PromptCatalogPrompt } from '@genfeedai/contracts/constants/prompt-catalog.constant';
import {
  closeModal,
  openModal,
} from '@genfeedai/helpers/ui/modal/modal.helper';
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import PromptGalleryModal from '@/features/studio/prompt-gallery/PromptGalleryModal';

vi.mock('next-intl', async () => {
  const { createTranslateFromCatalog } = await import(
    '@ui/tests/next-intl.stub'
  );
  const { default: studioPlayground } = await import(
    '../../../../messages/en/pages/studioPlayground.json'
  );
  return {
    useTranslations: createTranslateFromCatalog({
      pages: { studioPlayground },
    }),
  };
});

const copyToClipboard = vi.hoisted(() => vi.fn(async () => true));
vi.mock('@genfeedai/services/core/clipboard.service', () => ({
  ClipboardService: { getInstance: () => ({ copyToClipboard }) },
}));

const prompts: PromptCatalogPrompt[] = [
  {
    cover: 'https://cdn.genfeed.ai/assets/cards/presets/studio-banner.webp',
    description: 'A wide composition with space for your headline.',
    examples: [
      {
        alt: 'A banner for a coffee roaster',
        aspectRatio: '1:1',
        mediaType: 'image',
        url: 'https://cdn.genfeed.ai/assets/articles/banner-1.jpg',
      },
      {
        alt: 'A banner for a running club',
        aspectRatio: '1:1',
        mediaType: 'image',
        url: 'https://cdn.genfeed.ai/assets/articles/banner-2.jpg',
      },
    ],
    key: 'studio-banner',
    label: 'Banner prompt',
    mediaType: 'image',
    text: 'Create a wide banner for your topic or brand.',
  },
  {
    cover: 'https://cdn.genfeed.ai/assets/cards/presets/ad-talking-head.webp',
    description: 'A direct-to-camera presentation.',
    key: 'ad-talking-head',
    label: 'Talking head prompt',
    mediaType: 'video',
    text: 'Create a {{aspectRatio}} video lasting {{duration}} seconds.\n\nSay "{{dialogue}}".',
  },
];

beforeEach(() => {
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  );
  act(() => openModal(ModalEnum.PROMPT_GALLERY));
});

afterEach(() => {
  act(() => closeModal(ModalEnum.PROMPT_GALLERY));
  vi.clearAllMocks();
});

describe('PromptGalleryModal', () => {
  it('shows every prompt as a tile and narrows them by search', async () => {
    render(<PromptGalleryModal onUse={vi.fn()} prompts={prompts} />);

    expect(screen.getAllByTestId('prompt-gallery-tile')).toHaveLength(2);

    fireEvent.change(screen.getByPlaceholderText('Search'), {
      target: { value: 'banner' },
    });
    await waitFor(() =>
      expect(screen.getAllByTestId('prompt-gallery-tile')).toHaveLength(1),
    );
    expect(screen.getByTestId('prompt-gallery-tile')).toHaveTextContent(
      'Banner',
    );
  });

  it('says when nothing matches and clears the search from there', async () => {
    render(<PromptGalleryModal onUse={vi.fn()} prompts={prompts} />);

    fireEvent.change(screen.getByPlaceholderText('Search'), {
      target: { value: 'nothing like this' },
    });
    const empty = await screen.findByTestId('empty-state');
    expect(screen.queryByTestId('prompt-gallery-tile')).not.toBeInTheDocument();

    fireEvent.click(within(empty).getByRole('button'));
    await waitFor(() =>
      expect(screen.getAllByTestId('prompt-gallery-tile')).toHaveLength(2),
    );
  });

  it('opens a prompt in full: its text to copy, and a way back', () => {
    render(<PromptGalleryModal onUse={vi.fn()} prompts={prompts} />);

    fireEvent.click(screen.getAllByTestId('prompt-gallery-tile')[0]);

    const detail = screen.getByTestId('prompt-gallery-detail');
    expect(
      within(detail).getByRole('heading', { name: 'Banner' }),
    ).toBeVisible();
    expect(screen.getByTestId('prompt-gallery-text')).toHaveTextContent(
      'Create a wide banner for your topic or brand.',
    );
    // The outputs are the prompt's real runs, one to pick from each.
    expect(
      within(detail).getByRole('button', {
        name: 'A banner for a running club',
      }),
    ).toBeVisible();

    fireEvent.click(screen.getByRole('button', { name: 'All prompts' }));
    expect(screen.getAllByTestId('prompt-gallery-tile')).toHaveLength(2);
  });

  it('copies the prompt text as written, markers included', async () => {
    render(<PromptGalleryModal onUse={vi.fn()} prompts={prompts} />);

    fireEvent.click(screen.getAllByTestId('prompt-gallery-tile')[1]);
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Copy prompt' }));
    });

    expect(copyToClipboard).toHaveBeenCalledWith(prompts[1].text);
  });

  it('puts the prompt in the prompt bar from the detail and closes the gallery', () => {
    const onUse = vi.fn();
    render(<PromptGalleryModal onUse={onUse} prompts={prompts} />);

    fireEvent.click(screen.getAllByTestId('prompt-gallery-tile')[0]);
    fireEvent.click(screen.getByRole('button', { name: 'Use in prompt bar' }));

    expect(onUse).toHaveBeenCalledWith(prompts[0]);
    expect(screen.queryByTestId('prompt-gallery-detail')).toBeNull();
  });

  it('uses a prompt straight from its tile, with no form in between', () => {
    const onUse = vi.fn();
    render(<PromptGalleryModal onUse={onUse} prompts={prompts} />);

    const tile = screen.getAllByTestId('prompt-gallery-tile')[1];
    fireEvent.click(within(tile).getByRole('button', { name: 'Use' }));

    expect(onUse).toHaveBeenCalledWith(prompts[1]);
    expect(screen.queryByRole('textbox', { name: /aspect ratio/i })).toBeNull();
  });
});
