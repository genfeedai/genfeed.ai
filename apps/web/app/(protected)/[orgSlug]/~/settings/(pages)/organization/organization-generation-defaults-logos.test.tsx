import '@testing-library/jest-dom/vitest';
import { ModelCategory, ModelProvider } from '@genfeedai/contracts';
import { resolveWritingChoiceModelKey } from '@genfeedai/contracts/constants';
import type { IModel } from '@genfeedai/contracts/interfaces';
import { getModelBrandIcon } from '@genfeedai/helpers/ui/icons/model-brand-icon';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import type { MediaDefaultField } from '@/features/settings/props/organization-generation-defaults-card.props';
import OrganizationGenerationDefaultsMediaSection from './organization-generation-defaults-media-section';
import OrganizationGenerationDefaultsTextSection from './organization-generation-defaults-text-section';

vi.mock('next-intl', async () => {
  const { translateFromCatalog } = await import('@app-tests/next-intl.stub');
  return { useTranslations: translateFromCatalog };
});

const TEXT_MODELS = [
  ['Claude Haiku 5.5', 'anthropic/claude-haiku-5.5', 'anthropic'],
  ['Claude Opus 5.5', 'anthropic/claude-opus-5.5', 'anthropic'],
  ['Claude Sonnet 5.5', 'anthropic/claude-sonnet-5.5', 'anthropic'],
  ['DeepSeek V4.1 Flash', 'deepseek/deepseek-v4.1-flash-1017', 'deepseek'],
  ['Gemini 3.5 Flash Lite', 'google/gemini-3.5-flash-lite', 'google'],
  ['Gemini 3.8 Flash', 'google/gemini-3.8-flash', 'google'],
  ['GPT-6 Luna', 'openai/gpt-6-luna', 'openai'],
  ['GPT-6.1 Terra', 'openai/gpt-6.1-terra', 'openai'],
  ['GPT-6.3 Astra', 'openai/gpt-6.3-astra', 'openai'],
  ['Grok 4.3', 'x-ai/grok-4.3', 'xai'],
  ['OpenRouter Auto', 'openrouter/auto', 'openrouter'],
] as const;

const TEXT_OPTIONS = TEXT_MODELS.map(([label, value]) => ({ label, value }));

const NO_TEXT_DEFAULTS = {
  defaultCopywritingModel: '',
  defaultModel: '',
  defaultModelReview: '',
  defaultModelUpdate: '',
  defaultRewritingModel: '',
};

const NO_MEDIA_DEFAULTS: Record<MediaDefaultField, string> = {
  defaultImageEditModel: '',
  defaultImageModel: '',
  defaultImageToVideoModel: '',
  defaultMusicModel: '',
  defaultVideoModel: '',
  defaultVoiceModel: '',
};

/** The shapes a mark is drawn with, whatever its size and gradient ids. */
function shapesOf(svg: SVGElement | null): string {
  return [...(svg?.querySelectorAll('path') ?? [])]
    .map((path) => path.getAttribute('d'))
    .join(' ');
}

function artworkOf(iconKey: string): string {
  const Icon = getModelBrandIcon(iconKey);
  if (!Icon) {
    throw new Error(`No icon for ${iconKey}`);
  }
  const { container, unmount } = render(<Icon />);
  const artwork = shapesOf(container.querySelector('svg'));
  unmount();
  return artwork;
}

function drawnArtwork(element: HTMLElement): string[] {
  return [...element.querySelectorAll('svg')].map(shapesOf);
}

describe('generation default model logos', () => {
  it.each(TEXT_MODELS)(
    'shows the maker logo of %s in the open list and the closed control',
    async (label, key, iconKey) => {
      const artwork = artworkOf(iconKey);
      const user = userEvent.setup();
      render(
        <OrganizationGenerationDefaultsTextSection
          onChange={vi.fn()}
          textModelOptions={TEXT_OPTIONS}
          values={{ ...NO_TEXT_DEFAULTS, defaultModel: key }}
        />,
      );

      const control = screen.getByRole('combobox', {
        name: /agent text model/i,
      });
      expect(control).toHaveTextContent(label);
      expect(drawnArtwork(control)).toContain(artwork);

      await user.click(control);
      expect(
        drawnArtwork(await screen.findByRole('option', { name: label })),
      ).toContain(artwork);
    },
  );

  it('shows the logo of the model a saved result runs', async () => {
    const draftModelKey = resolveWritingChoiceModelKey('draft') ?? '';
    const artwork = artworkOf('google');
    const user = userEvent.setup();
    render(
      <OrganizationGenerationDefaultsTextSection
        onChange={vi.fn()}
        textModelOptions={[{ label: 'Gemini', value: draftModelKey }]}
        values={{
          ...NO_TEXT_DEFAULTS,
          defaultCopywritingModel: 'choice:draft',
        }}
      />,
    );

    const control = screen.getByRole('combobox', { name: /copywriting/i });
    expect(drawnArtwork(control)).toContain(artwork);

    await user.click(control);
    expect(
      drawnArtwork(await screen.findByRole('option', { name: /^draft/i })),
    ).toContain(artwork);
  });

  it('shows the maker of a hosted media model, not its host', () => {
    const kling = {
      category: ModelCategory.VIDEO,
      id: 'kling',
      key: 'fal/kling/v4',
      label: 'Kling 4',
      provider: ModelProvider.FAL,
    } as IModel;
    render(
      <OrganizationGenerationDefaultsMediaSection
        models={{
          defaultImageEditModel: [],
          defaultImageModel: [],
          defaultImageToVideoModel: [],
          defaultMusicModel: [],
          defaultVideoModel: [kling],
          defaultVoiceModel: [],
        }}
        onChange={vi.fn()}
        values={{ ...NO_MEDIA_DEFAULTS, defaultVideoModel: kling.key }}
      />,
    );

    expect(
      drawnArtwork(
        screen.getByRole('combobox', { name: /^default video model/i }),
      ),
    ).toContain(artworkOf('kling'));
  });

  it('shows no logo for the system default', async () => {
    const user = userEvent.setup();
    render(
      <OrganizationGenerationDefaultsTextSection
        onChange={vi.fn()}
        textModelOptions={TEXT_OPTIONS}
        values={NO_TEXT_DEFAULTS}
      />,
    );

    const control = screen.getByRole('combobox', { name: /agent text model/i });
    // The chevron alone.
    expect(control.querySelectorAll('svg')).toHaveLength(1);

    await user.click(control);
    expect(
      (
        await screen.findByRole('option', { name: 'Use system default' })
      ).querySelector('[data-shape]'),
    ).toBeNull();
  });
});
