import { AgentComposerPicker } from '@genfeedai/agent/components/AgentComposerPicker';
import type { AgentApiService } from '@genfeedai/agent/services/agent-api.service';
import {
  CostTier,
  ModelCategory,
  ModelLifecycle,
  QualityTier,
} from '@genfeedai/contracts';
import { MODEL_KEYS } from '@genfeedai/contracts/constants';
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

const account = vi.hoisted(() => ({
  patchSettings: vi.fn(),
  settings: {} as Record<string, string | null>,
}));

vi.mock('@genfeedai/contexts/user/user-context/user-context', async () => {
  const { useState } = await import('react');
  return {
    useOptionalUser: () => {
      const [currentUser, mutateUser] = useState<{
        id: string;
        settings: typeof account.settings;
      }>(() => ({ id: 'user-1', settings: account.settings }));
      return { currentUser, mutateUser };
    },
  };
});
vi.mock('@genfeedai/hooks/auth/use-authed-service/use-authed-service', () => ({
  useAuthedService: () => async () => ({
    patchSettings: account.patchSettings,
  }),
}));
vi.mock('@genfeedai/services/core/logger.service', () => ({
  logger: { error: vi.fn() },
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
  const { default: agent } = await import(
    '../../../../apps/web/messages/en/agent.json'
  );
  return { useTranslations: createTranslateFromCatalog({ agent, ui }) };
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
    <AgentComposerPicker
      apiService={apiService}
      creditsAvailable={100}
      isChoosingModels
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

/** Opens the picker, on one type when a name is given. */
async function openPicker(
  user: ReturnType<typeof userEvent.setup>,
  name?: RegExp,
) {
  await user.click(trigger());
  const picker = within(await screen.findByRole('dialog'));
  const types = within(
    await picker.findByRole('navigation', { name: 'What to make' }),
  );
  if (name) {
    await user.click(types.getByRole('button', { name }));
  }
  return { picker, types };
}

describe('AgentComposerPicker on the web', () => {
  beforeAll(() => {
    Element.prototype.scrollIntoView = vi.fn();
    Element.prototype.hasPointerCapture = vi.fn(() => false);
  });

  beforeEach(() => {
    brandState.settings = { enabledModelIds: [draftImage.key, hdImage.key] };
    account.settings = {};
    account.patchSettings.mockReset().mockResolvedValue({});
  });

  it('lists every type and reads only the one it opens on', async () => {
    const getModels = vi.fn().mockResolvedValue([]);
    const { user } = renderChoices(getModels);

    expect(trigger()).toHaveTextContent('Auto');
    const { types } = await openPicker(user);

    expect(types.getAllByRole('button').map((row) => row.textContent)).toEqual([
      'Image',
      'Video',
      'Talking videos',
      'Articles',
      'Posts',
      'Conversation',
      'Voice',
    ]);
    expect(getModels).toHaveBeenCalledTimes(1);
    expect(getModels).toHaveBeenCalledWith(
      expect.objectContaining({ category: ModelCategory.IMAGE }),
    );
  });

  it('keeps the picked result and counts it on the button', async () => {
    const getModels = vi.fn().mockResolvedValue([draftImage, hdImage]);
    const { onChange, user } = renderChoices(getModels);

    const { picker, types } = await openPicker(user, /^Image/);
    const hd = await picker.findByRole('radio', { name: /^HD/ });
    expect(hd).toHaveTextContent('Large One');
    expect(hd).toHaveTextContent('12');
    await user.click(hd);

    expect(onChange).toHaveBeenCalledWith('image', {
      choiceId: 'hd',
      modelKey: '',
    });
    expect(types.getByRole('button', { name: /^Image/ })).toHaveTextContent(
      'HD',
    );
    await user.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(trigger()).toHaveTextContent('Auto, 1 set');
  });

  it('shows no credit price for writing, which is billed by length', async () => {
    const { user } = renderChoices(vi.fn().mockResolvedValue([]));

    const { picker } = await openPicker(user, /^Articles/);
    const choices = await picker.findAllByRole('radio');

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

    const { types } = await openPicker(user);
    const row = types.getByRole('button', { name: /^Image/ });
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

    const { picker } = await openPicker(user);
    expect(
      await picker.findByText('Could not load the models.'),
    ).toBeInTheDocument();
    await user.click(picker.getByRole('button', { name: 'Try again' }));

    expect(await picker.findByRole('radio', { name: /^HD/ })).toBeEnabled();
  });

  it('never offers a result on a model the organization turned off', async () => {
    brandState.settings = { enabledModelIds: [draftImage.key] };
    const { user } = renderChoices(
      vi.fn().mockResolvedValue([draftImage, hdImage]),
    );

    const { picker } = await openPicker(user, /^Image/);
    await picker.findByRole('radio', { name: /^Draft/ });

    expect(picker.queryByText('Large One')).toBeNull();
  });

  async function openType(
    name: RegExp,
    {
      initial = {},
      models = [draftImage, hdImage],
    }: { initial?: ModelChoices; models?: IModel[] } = {},
  ) {
    brandState.settings = { enabledModelIds: models.map(({ key }) => key) };
    const { user } = renderChoices(vi.fn().mockResolvedValue(models), initial);
    const { picker } = await openPicker(user, name);
    return { picker, user };
  }

  it('makes the picked result the default, and removes it again', async () => {
    const { picker, user } = await openType(/^Image/, {
      initial: { image: { choiceId: 'hd', modelKey: '' } },
    });

    await user.click(picker.getByRole('button', { name: 'Make default' }));
    expect(account.patchSettings).toHaveBeenLastCalledWith('user-1', {
      defaultImageModel: 'choice:hd',
    });
    expect(
      await picker.findByText('This is your default in every conversation.'),
    ).toBeInTheDocument();

    await user.click(picker.getByRole('button', { name: 'Remove default' }));
    expect(account.patchSettings).toHaveBeenLastCalledWith('user-1', {
      defaultImageModel: null,
    });
    expect(
      await picker.findByRole('button', { name: 'Make default' }),
    ).toBeInTheDocument();
  });

  it('saves a video result for videos with and without a first picture', async () => {
    const { picker, user } = await openType(/^Video/, {
      initial: { video: { choiceId: 'hd', modelKey: '' } },
      models: [],
    });

    await user.click(picker.getByRole('button', { name: 'Make default' }));
    expect(account.patchSettings).toHaveBeenCalledWith('user-1', {
      defaultImageToVideoModel: 'choice:hd',
      defaultVideoModel: 'choice:hd',
    });
  });

  it('saves an exact video model only where that model can start', async () => {
    const { picker, user } = await openType(/^Video/, {
      initial: {
        video: {
          choiceId: '',
          modelKey: MODEL_KEYS.REPLICATE_WAN_VIDEO_WAN_2_7_T2V,
        },
      },
      models: [],
    });

    await user.click(picker.getByRole('button', { name: 'Make default' }));
    expect(account.patchSettings).toHaveBeenCalledWith('user-1', {
      defaultVideoModel: MODEL_KEYS.REPLICATE_WAN_VIDEO_WAN_2_7_T2V,
    });
  });

  it('says what Auto starts on when a default is saved', async () => {
    account.settings = { defaultImageModel: 'choice:hd' };
    const { picker } = await openType(/^Image/);

    expect(
      await picker.findByText('Auto uses your default, HD.'),
    ).toBeInTheDocument();
    expect(
      picker.getByRole('button', { name: 'Remove default' }),
    ).toBeInTheDocument();
  });

  it('keeps the pick and says so when the default cannot be saved', async () => {
    account.patchSettings.mockRejectedValue(new Error('offline'));
    const { picker, user } = await openType(/^Articles/, {
      initial: { article: { choiceId: 'finished', modelKey: '' } },
    });

    await user.click(
      picker.getByRole('button', {
        name: 'Make default for articles and posts',
      }),
    );
    expect(await picker.findByRole('alert')).toHaveTextContent(
      'Could not save your default. Try again.',
    );
    expect(
      picker.getByRole('button', {
        name: 'Make default for articles and posts',
      }),
    ).toBeEnabled();
  });

  it('offers no default for a type that has nowhere to save one', async () => {
    const { picker } = await openType(/^Talking videos/, {
      initial: { avatar: { choiceId: 'hd', modelKey: '' } },
      models: [],
    });

    expect(
      picker.queryByRole('button', { name: /default/i }),
    ).not.toBeInTheDocument();
  });
});
