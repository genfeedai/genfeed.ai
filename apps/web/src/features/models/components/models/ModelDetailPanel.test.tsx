import { SYSTEM_MODEL_PINS_CHECKED_ON } from '@genfeedai/contracts/constants';
import type { IModel } from '@genfeedai/contracts/interfaces';
import { render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import ModelDetailPanel from '@/features/models/components/models/ModelDetailPanel';

vi.mock('next-intl', async () => {
  const { translateFromCatalog } = await import(
    '../../../../../tests/next-intl.stub'
  );
  return { useTranslations: translateFromCatalog };
});

describe('ModelDetailPanel', () => {
  it('lists the model description, capabilities and key', () => {
    render(
      <ModelDetailPanel
        model={
          {
            capabilities: ['text-to-image'],
            category: 'image',
            costTier: 'high',
            description: 'Fast photoreal images',
            id: 'model-1',
            maxDimensions: { height: 1024, width: 2048 },
            key: 'google/imagen-4',
            label: 'Imagen 4',
            provider: 'replicate',
            qualityTier: 'ultra',
          } as IModel
        }
      />,
    );

    expect(screen.getByText('Fast photoreal images')).toBeInTheDocument();
    expect(screen.getByText('text-to-image')).toBeInTheDocument();
    expect(screen.getByText('Best')).toBeInTheDocument();
    expect(screen.getByText('Max: 2048 x 1024px')).toBeInTheDocument();
    expect(screen.getByText('google/imagen-4')).toBeInTheDocument();
  });

  it('shows each operation the system pins to a model in the admin', () => {
    render(
      <ModelDetailPanel
        isSystemUseVisible
        model={
          {
            category: 'image',
            id: 'model-1',
            key: 'google/nano-banana-2.1',
            label: 'Nano Banana 2.1',
            provider: 'replicate',
          } as IModel
        }
      />,
    );

    const section = screen.getByTestId('model-system-use');
    expect(section).toHaveTextContent('System use');
    expect(section).toHaveTextContent('Slideshow slides');
    expect(section).toHaveTextContent('Image skill');
    expect(section).toHaveTextContent('Current');
    expect(section).toHaveTextContent(
      `Checked ${SYSTEM_MODEL_PINS_CHECKED_ON} against:`,
    );
  });

  it('says so when the system pins the model nowhere', () => {
    render(
      <ModelDetailPanel
        isSystemUseVisible
        model={{ id: 'm', key: 'not/pinned', provider: 'fal' } as IModel}
      />,
    );

    expect(screen.getByTestId('model-system-use')).toHaveTextContent(
      'The system pins this model nowhere.',
    );
  });

  it('flags a pinned model that is missing from the catalog', () => {
    render(
      <ModelDetailPanel
        isSystemUseVisible
        model={{ id: 'unregistered:kling-v2', key: 'kling-v2' } as IModel}
      />,
    );

    expect(screen.getByTestId('model-system-use')).toHaveTextContent(
      'Not in the model catalog yet.',
    );
  });

  it('keeps the system use section out of the organization view', () => {
    render(
      <ModelDetailPanel
        model={{ id: 'm', key: 'google/imagen-4', provider: 'fal' } as IModel}
      />,
    );

    expect(screen.queryByTestId('model-system-use')).not.toBeInTheDocument();
  });
});
