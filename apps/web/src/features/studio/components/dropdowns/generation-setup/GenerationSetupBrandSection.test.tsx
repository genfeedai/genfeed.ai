import '@testing-library/jest-dom/vitest';
import { RouterPriority } from '@genfeedai/contracts';
import type {
  GenerationSetup,
  GenerationSetupValues,
} from '@genfeedai/contracts/interfaces/studio/generation-setup.interface';
import type { StudioPlaygroundCapabilities } from '@genfeedai/contracts/interfaces/studio/studio-playground.interface';
import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import GenerationSetupBrandSection from '@/features/studio/components/dropdowns/generation-setup/GenerationSetupBrandSection';

vi.mock('next-intl', async () => {
  const { translateFromCatalog } = await import('@ui/tests/next-intl.stub');
  return { useTranslations: translateFromCatalog };
});

const CAPABILITIES: StudioPlaygroundCapabilities = {
  hasAspectRatio: true,
  hasBrandEnrichment: true,
  hasDuration: false,
  hasIdentity: false,
  hasInstrumentalToggle: false,
  hasLook: true,
  hasLyrics: false,
  hasModelSelection: true,
  hasOutputs: true,
  hasReferences: true,
  hasSpeech: false,
  hasStyle: false,
};

function buildSetup(
  brandingMode: GenerationSetupValues['brandingMode'],
  sources: GenerationSetup['sources'] = {},
  values: Partial<GenerationSetupValues> = {},
): GenerationSetup {
  return {
    sources,
    values: {
      aspectRatio: '1:1',
      brandingMode,
      duration: 5,
      instrumental: false,
      isPromptEnhanceEnabled: true,
      lyrics: '',
      modelKey: 'model',
      outputs: 1,
      prioritize: RouterPriority.BALANCED,
      style: '',
      type: 'image',
      ...values,
    },
  };
}

function renderSection(setup: GenerationSetup) {
  const onResetField = vi.fn();
  const onSetField = vi.fn();
  render(
    <GenerationSetupBrandSection
      capabilities={CAPABILITIES}
      onResetField={onResetField}
      onSetField={onSetField}
      reasons={{}}
      setup={setup}
    />,
  );
  return {
    brandVoice: screen.getByRole('switch', { name: 'Brand voice' }),
    onResetField,
    onSetField,
  };
}

describe('GenerationSetupBrandSection', () => {
  it('shows brand voice as one switch with no heading or enhancement defaults', () => {
    const { brandVoice } = renderSection(buildSetup('brand'));

    expect(brandVoice).toBeChecked();
    expect(screen.queryByRole('button', { name: 'Inherit' })).toBeNull();
    expect(screen.queryByRole('heading')).toBeNull();
    expect(screen.queryByText(/prompt enhancement/i)).toBeNull();
  });

  it('turns brand voice off and on explicitly', () => {
    const { brandVoice, onSetField } = renderSection(
      buildSetup('off', { brandingMode: 'user' }),
    );

    expect(brandVoice).not.toBeChecked();
    fireEvent.click(brandVoice);
    expect(onSetField).toHaveBeenCalledWith('brandingMode', 'brand');
  });

  it('adds the logo and sets the headline for an image, both off by default', () => {
    const { onSetField } = renderSection(buildSetup('brand'));
    const logo = screen.getByRole('switch', { name: 'Add logo' });
    const headline = screen.getByRole('textbox', { name: 'Headline' });

    expect(logo).not.toBeChecked();
    expect(headline).toHaveValue('');
    expect(headline).toHaveAttribute('maxlength', '120');

    fireEvent.click(logo);
    expect(onSetField).toHaveBeenCalledWith('brandLayerLogo', true);
    fireEvent.change(headline, { target: { value: 'Back to work' } });
    expect(onSetField).toHaveBeenCalledWith(
      'brandLayerHeadline',
      'Back to work',
    );
  });

  it('shows the stored headline with its length', () => {
    renderSection(
      buildSetup('brand', {}, { brandLayerHeadline: 'Back to work' }),
    );

    expect(screen.getByRole('textbox', { name: 'Headline' })).toHaveValue(
      'Back to work',
    );
    expect(screen.getByText('12/120')).toBeInTheDocument();
  });

  it.each([
    { label: 'a video', values: { type: 'video' } },
    { label: 'an image edit', values: { type: 'image-edit' } },
    { label: 'a Crun model', values: { modelKey: 'crun/flux' } },
  ] as const)('offers no logo or headline for $label', ({ values }) => {
    renderSection(buildSetup('brand', {}, values));

    expect(screen.queryByRole('switch', { name: 'Add logo' })).toBeNull();
    expect(screen.queryByRole('textbox', { name: 'Headline' })).toBeNull();
  });

  it('renders nothing when the output type has no brand enrichment', () => {
    const { container } = render(
      <GenerationSetupBrandSection
        capabilities={{ ...CAPABILITIES, hasBrandEnrichment: false }}
        onResetField={vi.fn()}
        onSetField={vi.fn()}
        reasons={{}}
        setup={buildSetup('brand')}
      />,
    );

    expect(container).toBeEmptyDOMElement();
  });
});
