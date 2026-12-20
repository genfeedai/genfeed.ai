import {
  CostTier,
  ModelCategory,
  ModelLifecycle,
  ModelProvider,
  QualityTier,
} from '@genfeedai/contracts';
import type { IModel } from '@genfeedai/contracts/interfaces';
import type { ModelChoicePickerProps } from '@genfeedai/props/ui/model-selector/model-selector.props';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import ModelChoicePicker from '@ui/dropdowns/model-selector/ModelChoicePicker';
import { beforeAll, describe, expect, it, vi } from 'vitest';

vi.mock('next-intl', async () => {
  const { translateFromCatalog } = await import('@ui/tests/next-intl.stub');
  return { useTranslations: translateFromCatalog };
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
    provider: ModelProvider.REPLICATE,
    qualityTier: QualityTier.STANDARD,
    updatedAt: '2026-01-01',
    ...overrides,
  } as IModel;
}

const draftModel = createModel({ key: 'google/small', label: 'Small One' });
const hdModel = createModel({
  cost: 12,
  key: 'google/large',
  label: 'Large One',
  qualityTier: QualityTier.HIGH,
});
const plainModel = createModel({
  cost: 6,
  key: 'openai/other',
  label: 'Other One',
  lifecycle: ModelLifecycle.AVAILABLE,
});

function renderPicker(props: Partial<ModelChoicePickerProps> = {}) {
  const onChange = vi.fn();
  render(
    <ModelChoicePicker
      favoriteModelKeys={[]}
      models={[draftModel, hdModel, plainModel]}
      onChange={onChange}
      onFavoriteToggle={vi.fn()}
      selection={{ choiceId: '', modelKey: '' }}
      type={ModelCategory.IMAGE}
      {...props}
    />,
  );
  return { onChange, user: userEvent.setup() };
}

async function openDialog(user: ReturnType<typeof userEvent.setup>) {
  await user.click(screen.getByRole('button'));
  return within(await screen.findByRole('dialog'));
}

describe('ModelChoicePicker', () => {
  beforeAll(() => {
    // cmdk scrolls its active row into view; jsdom has no layout to scroll.
    Element.prototype.scrollIntoView = vi.fn();
  });

  it('offers results with their price and hides the ones no model serves', async () => {
    const { user } = renderPicker();
    const dialog = await openDialog(user);

    expect(dialog.getByText('What kind of image?')).toBeInTheDocument();
    expect(dialog.getByRole('radio', { name: /^Auto/ })).toBeChecked();
    const hd = dialog.getByRole('radio', { name: /^HD/ });
    expect(hd).toHaveTextContent('Now Large One');
    expect(hd).toHaveTextContent('12 credits');
    expect(
      dialog.queryByRole('radio', { name: /^Portrait/ }),
    ).not.toBeInTheDocument();
    expect(dialog.queryByText('Other One')).not.toBeInTheDocument();
  });

  it('picks a result without naming a model', async () => {
    const { onChange, user } = renderPicker();
    const dialog = await openDialog(user);

    await user.click(dialog.getByRole('radio', { name: /^HD/ }));

    expect(onChange).toHaveBeenCalledWith({ choiceId: 'hd', modelKey: '' });
  });

  it('keeps exact models behind one closed line', async () => {
    const { onChange, user } = renderPicker();
    const dialog = await openDialog(user);

    await user.click(
      dialog.getByRole('button', { name: 'Use a specific model' }),
    );
    await user.click(await dialog.findByText('Other One'));

    expect(onChange).toHaveBeenCalledWith({
      choiceId: '',
      modelKey: 'openai/other',
    });
  });

  it('shows the choice on the control and the model behind it in the title', () => {
    renderPicker({ selection: { choiceId: 'hd', modelKey: '' } });

    const trigger = screen.getByRole('button');
    expect(trigger).toHaveTextContent('HD');
    expect(trigger).toHaveAttribute('title', 'HD · Large One · 12 credits');
  });

  it('opens on the exact model that is in use', async () => {
    const { user } = renderPicker({
      selection: { choiceId: '', modelKey: 'openai/other' },
    });
    const dialog = await openDialog(user);

    expect(
      dialog.getByRole('button', { name: 'Specific model: Other One' }),
    ).toHaveAttribute('aria-expanded', 'true');
    expect(dialog.getByRole('radio', { name: /^Auto/ })).not.toBeChecked();
  });

  it('does not offer a result the credits cannot pay for', async () => {
    const { onChange, user } = renderPicker({ creditsAvailable: 5 });
    const dialog = await openDialog(user);

    const hd = dialog.getByRole('radio', { name: /^HD/ });
    expect(hd).toHaveAttribute('aria-disabled', 'true');
    expect(hd).toHaveTextContent('Needs 12 credits (you have 5)');
    await user.click(hd);
    expect(onChange).not.toHaveBeenCalled();

    await user.click(dialog.getByRole('radio', { name: /^Draft/ }));
    expect(onChange).toHaveBeenCalledWith({ choiceId: 'draft', modelKey: '' });
  });

  it('offers writing results without a price or a credit lock', async () => {
    const { onChange, user } = renderPicker({
      creditsAvailable: 0,
      models: [],
      type: 'article',
    });
    const dialog = await openDialog(user);

    expect(dialog.getByText('What kind of article?')).toBeInTheDocument();
    const finished = dialog.getByRole('radio', { name: /^Finished/ });
    expect(finished).not.toHaveTextContent(/credit/i);
    await user.click(finished);

    expect(onChange).toHaveBeenCalledWith({
      choiceId: 'finished',
      modelKey: '',
    });
  });

  it('lists the models straight away for a type without results', async () => {
    const { user } = renderPicker({
      models: [
        createModel({
          category: ModelCategory.MUSIC,
          key: 'fal-ai/lyria3/pro',
          label: 'Lyria 3 Pro',
        }),
      ],
      type: ModelCategory.MUSIC,
    });
    const dialog = await openDialog(user);

    expect(dialog.getByText('Choose a model')).toBeInTheDocument();
    expect(dialog.getByText('Lyria 3 Pro')).toBeInTheDocument();
  });

  it('never asks for a result when a type has none to offer', async () => {
    const editModel = createModel({
      category: ModelCategory.IMAGE_EDIT,
      cost: 0,
      key: 'google/edit',
      label: 'Edit One',
    });
    const { user } = renderPicker({
      models: [editModel],
      selection: { choiceId: '', modelKey: editModel.key },
      type: ModelCategory.IMAGE_EDIT,
    });
    const dialog = await openDialog(user);

    expect(dialog.getByText('Choose a model')).toBeInTheDocument();
    expect(dialog.queryByText(/^Pick the result/)).not.toBeInTheDocument();
    expect(dialog.queryByRole('radiogroup')).not.toBeInTheDocument();
    expect(
      dialog.queryByRole('button', { name: /specific model/i }),
    ).not.toBeInTheDocument();
    expect(dialog.getByRole('option', { name: /Edit One/ })).toBeVisible();
  });

  it('says how long the pick lasts only when it is kept on a conversation', async () => {
    const { user } = renderPicker({ isConversationScoped: true });
    const dialog = await openDialog(user);

    expect(
      dialog.getByText(/Your pick applies to this conversation\./),
    ).toBeInTheDocument();
  });
});
