import { AgentModelChoices } from '@genfeedai/agent/components/AgentModelChoices';
import type { AgentApiService } from '@genfeedai/agent/services/agent-api.service';
import {
  CostTier,
  ModelCategory,
  ModelLifecycle,
  QualityTier,
} from '@genfeedai/contracts';
import type {
  GenerationChoiceType,
  ModelChoiceSelection,
  ModelChoices,
} from '@genfeedai/contracts/constants/generation-choices.constant';
import type { IModel } from '@genfeedai/contracts/interfaces';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

const brandState = vi.hoisted(() => ({
  brandId: 'brand-1',
  organizationId: 'org-1',
  selectedBrand: null,
  settings: { enabledModelIds: [] as string[] },
  settingsLoading: false,
}));

vi.mock('@genfeedai/contexts/user/brand-context/brand-context', () => ({
  useBrand: () => brandState,
}));
vi.mock('@ui/dropdowns/model-selector/useModelFavorites', () => ({
  useModelFavorites: () => ({
    favoriteModelKeys: [],
    onFavoriteToggle: vi.fn(),
  }),
}));
vi.mock('next-intl', async () => {
  const { createTranslateFromCatalog } = await import(
    '@ui/tests/next-intl.stub'
  );
  const { default: ui } = await import(
    '../../../../apps/web/messages/en/ui.json'
  );
  return { useTranslations: createTranslateFromCatalog({ ui }) };
});

function createModel(
  overrides: Partial<IModel> & Pick<IModel, 'key' | 'label'>,
): IModel {
  return {
    category: ModelCategory.IMAGE,
    cost: 4,
    costTier: CostTier.LOW,
    createdAt: '2026-01-01',
    id: overrides.key,
    isActive: true,
    isDefault: false,
    isDeleted: false,
    lifecycle: ModelLifecycle.RECOMMENDED,
    qualityTier: QualityTier.STANDARD,
    updatedAt: '2026-01-01',
    ...overrides,
  } as IModel;
}

const draftImage = createModel({ key: 'maker/small', label: 'Small One' });
const hdImage = createModel({
  cost: 12,
  key: 'maker/large',
  label: 'Large One',
  qualityTier: QualityTier.HIGH,
});

interface ConversationProps {
  apiService: AgentApiService;
  initial: ModelChoices;
  onChange: (
    type: GenerationChoiceType,
    selection: ModelChoiceSelection,
  ) => void;
}

function Conversation({ apiService, initial, onChange }: ConversationProps) {
  const [choices, setChoices] = useState(initial);
  return (
    <AgentModelChoices
      apiService={apiService}
      creditsAvailable={100}
      modelChoices={choices}
      onModelChoiceChange={(type, selection) => {
        onChange(type, selection);
        setChoices((current) => ({ ...current, [type]: selection }));
      }}
    />
  );
}

function renderChoices(
  getModels: () => Promise<IModel[]>,
  initial: ModelChoices = {},
) {
  const apiService = { getModels } as unknown as AgentApiService;
  const onChange = vi.fn();
  render(
    <Conversation
      apiService={apiService}
      initial={initial}
      onChange={onChange}
    />,
  );
  return { onChange, user: userEvent.setup() };
}

const trigger = () =>
  screen.getByRole('button', { name: /results for this conversation/i });

describe('AgentModelChoices', () => {
  beforeAll(() => {
    Element.prototype.scrollIntoView = vi.fn();
    Element.prototype.hasPointerCapture = vi.fn(() => false);
  });

  beforeEach(() => {
    brandState.settings = { enabledModelIds: [draftImage.key, hdImage.key] };
  });

  it('lists every type on Auto without reading any model', async () => {
    const getModels = vi.fn().mockResolvedValue([]);
    const { user } = renderChoices(getModels);

    expect(trigger().textContent).toBe('Auto');
    await user.click(trigger());

    const rows = await screen.findAllByRole('menuitem');
    expect(rows.map((row) => row.textContent)).toEqual([
      'ImageAuto',
      'VideoAuto',
      'Talking videosAuto',
      'ArticlesAuto',
      'PostsAuto',
      'ConversationAuto',
      'VoiceAuto',
      'Change choices…',
    ]);
    expect(getModels).not.toHaveBeenCalled();
  });

  it('opens the modal on the clicked type and keeps the picked result', async () => {
    const getModels = vi.fn().mockResolvedValue([draftImage, hdImage]);
    const { onChange, user } = renderChoices(getModels);

    await user.click(trigger());
    await user.click(await screen.findByRole('menuitem', { name: /^Image/ }));
    const dialog = within(await screen.findByRole('dialog'));
    const hd = await dialog.findByRole('radio', { name: /^HD/ });
    expect(hd).toHaveTextContent('Large One');
    expect(hd).toHaveTextContent('12');
    await user.click(hd);

    expect(onChange).toHaveBeenCalledWith('image', {
      choiceId: 'hd',
      modelKey: '',
    });
    await user.click(dialog.getByRole('button', { name: 'Done' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(trigger()).toHaveTextContent('Auto, 1 set');
  });

  it('shows no credit price for writing, which is billed by length', async () => {
    const { user } = renderChoices(vi.fn().mockResolvedValue([]));

    await user.click(trigger());
    await user.click(
      await screen.findByRole('menuitem', { name: /^Articles/ }),
    );
    const dialog = within(await screen.findByRole('dialog'));
    const choices = await dialog.findAllByRole('radio');

    expect(choices).toHaveLength(3);
    for (const choice of choices) {
      expect(choice.textContent).not.toMatch(/credit/i);
      expect(choice).toBeEnabled();
    }
  });

  it('names an exact model once its list is there', async () => {
    let resolveModels: (models: IModel[]) => void = () => undefined;
    const { user } = renderChoices(
      () =>
        new Promise((resolve) => {
          resolveModels = resolve;
        }),
      { image: { choiceId: '', modelKey: hdImage.key } },
    );

    await user.click(trigger());
    const row = await screen.findByRole('menuitem', { name: /^Image/ });
    expect(row).toHaveTextContent('Specific model');
    resolveModels([draftImage, hdImage]);

    await waitFor(() => expect(row).toHaveTextContent('Large One'));
  });

  it('offers another try when the models cannot be read', async () => {
    const getModels = vi
      .fn()
      .mockRejectedValueOnce(new Error('offline'))
      .mockResolvedValue([draftImage, hdImage]);
    const { user } = renderChoices(getModels);

    await user.click(trigger());
    await user.click(await screen.findByRole('menuitem', { name: /^Image/ }));
    const dialog = within(await screen.findByRole('dialog'));
    expect(
      await dialog.findByText('Could not load the models.'),
    ).toBeInTheDocument();
    await user.click(dialog.getByRole('button', { name: 'Try again' }));

    expect(await dialog.findByRole('radio', { name: /^HD/ })).toBeEnabled();
  });

  it('never offers a result on a model the organization turned off', async () => {
    brandState.settings = { enabledModelIds: [draftImage.key] };
    const { user } = renderChoices(
      vi.fn().mockResolvedValue([draftImage, hdImage]),
    );

    await user.click(trigger());
    await user.click(await screen.findByRole('menuitem', { name: /^Image/ }));
    const dialog = within(await screen.findByRole('dialog'));
    await dialog.findByRole('radio', { name: /^Draft/ });

    expect(dialog.queryByText('Large One')).toBeNull();
  });
});
