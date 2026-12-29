import '@testing-library/jest-dom/vitest';
import { expectModelLogo } from '@app-tests/model-logo.helpers';
import { ModelCategory, ModelProvider } from '@genfeedai/contracts';
import { resolveWritingChoiceModelKey } from '@genfeedai/contracts/constants';
import type { IModel } from '@genfeedai/contracts/interfaces';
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

vi.mock('@/features/workflows/hooks/useWorkflowModelCatalog', () => ({
  useWorkflowModelCatalog: () => ({
    models: [
      { capabilities: ['brand-ocr'], category: 'text', key: 'vendor/ocr' },
    ],
  }),
}));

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

describe('generation default model logos', () => {
  it.each(TEXT_MODELS)(
    'shows the maker logo of %s in the open list and the closed control',
    async (label, key, iconKey) => {
      const user = userEvent.setup();
      render(
        <OrganizationGenerationDefaultsTextSection
          isReadOnly={false}
          onChange={vi.fn()}
          textModelOptions={TEXT_OPTIONS}
          values={{ ...NO_TEXT_DEFAULTS, defaultModel: key }}
        />,
      );

      const control = screen.getByRole('combobox', {
        name: /agent text model/i,
      });
      expect(control).toHaveTextContent(label);
      expectModelLogo(control, iconKey);

      await user.click(control);
      expectModelLogo(
        await screen.findByRole('option', { name: label }),
        iconKey,
      );
    },
  );

  it('shows the logo of the model a saved result runs', async () => {
    const draftModelKey = resolveWritingChoiceModelKey('draft') ?? '';
    const user = userEvent.setup();
    render(
      <OrganizationGenerationDefaultsTextSection
        isReadOnly={false}
        onChange={vi.fn()}
        textModelOptions={[{ label: 'Gemini', value: draftModelKey }]}
        values={{
          ...NO_TEXT_DEFAULTS,
          defaultCopywritingModel: 'choice:draft',
        }}
      />,
    );

    const control = screen.getByRole('combobox', { name: /copywriting/i });
    expectModelLogo(control, 'google');

    await user.click(control);
    expectModelLogo(
      await screen.findByRole('option', { name: /^draft/i }),
      'google',
    );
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
        isReadOnly={false}
        onChange={vi.fn()}
        values={{ ...NO_MEDIA_DEFAULTS, defaultVideoModel: kling.key }}
      />,
    );

    expectModelLogo(
      screen.getByRole('combobox', { name: /^default video model/i }),
      'kling',
    );
  });

  it('shows a saved image-reading model as unset', () => {
    render(
      <OrganizationGenerationDefaultsTextSection
        isReadOnly={false}
        onChange={vi.fn()}
        textModelOptions={TEXT_OPTIONS}
        values={{ ...NO_TEXT_DEFAULTS, defaultModel: 'vendor/ocr' }}
      />,
    );

    expect(
      screen.getByRole('combobox', { name: /agent text model/i }),
    ).not.toHaveTextContent('vendor/ocr');
  });

  it('shows no logo for the system default', async () => {
    const user = userEvent.setup();
    render(
      <OrganizationGenerationDefaultsTextSection
        isReadOnly={false}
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
