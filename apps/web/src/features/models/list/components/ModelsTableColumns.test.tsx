import {
  CostTier,
  ModelCategory,
  ModelLifecycle,
  ModelProvider,
  PricingType,
  QualityTier,
} from '@genfeedai/contracts';
import { MODEL_KEYS } from '@genfeedai/contracts/constants';
import type { IModel } from '@genfeedai/contracts/interfaces';
import { getModelCategoryLabel } from '@genfeedai/helpers/ui/icons/model-category-icon';
import { getModelProviderLabel } from '@genfeedai/helpers/ui/model-badge.helper';
import { act, fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import {
  afterAll,
  afterEach,
  beforeAll,
  describe,
  expect,
  it,
  vi,
} from 'vitest';

import { buildUnregisteredPinnedModels } from '@/features/models/helpers/system-use.helper';
import { buildModelsTableColumns } from './ModelsTableColumns';

vi.mock('next-intl', async () => {
  const { translateFromCatalog } = await import(
    '../../../../../tests/next-intl.stub'
  );
  return { useTranslations: translateFromCatalog };
});

const TABLE_COPY: Record<string, string> = {
  'table.approvedStatus': 'Approved',
  'table.categoryHeader': 'Category',
  'table.costBasisPerMegapixel': 'Basis: {units} megapixel',
  'table.costBasisPerSecond': 'Basis: {duration} {unit}',
  'table.costBreakdown':
    'Provider {base} + Margin {margin} = Total {total} ({credits} credits)',
  'table.costFree': 'Free',
  'table.costHeader': 'Cost',
  'table.defaultHeader': 'Default',
  'table.labelHeader': 'Label',
  'table.legacyStatus': 'Legacy',
  'table.lifecycleHeader': 'Lifecycle',
  'table.pendingStatus': 'Pending',
  'table.pricingLockedReason':
    'This paid model has no usable price, so it cannot be marked Available or Recommended.',
  'table.pricingUnavailable': 'Pricing unavailable',
  'table.providerBreakdownUnavailable':
    'Provider breakdown unavailable. Final price: {credits} credits.',
  'table.providerHeader': 'Provider',
  'table.qualityHeader': 'Quality',
  'table.registryHeader': 'Registry',
  'table.rejectedStatus': 'Rejected',
  'table.secondUnit': 'second',
  'table.secondsUnit': 'seconds',
  'table.costPerMillionTokens': 'per 1M tokens',
  'table.costTokenRates': 'Input / output:',
  'table.costUnresolved': 'Unresolved',
  'table.notInCatalog': 'Not in catalog',
  'table.seededStatus': 'Seeded',
  'table.systemUseHeader': 'System use',
  'table.usageRunsHeader': 'Runs ({days}d)',
  'table.usageVendorCostHeader': 'Vendor cost ({days}d)',
  'table.variablePricing': 'Variable',
  'table.variablePricingDescription':
    'Uses reviewed rates. Final cost depends on the generation settings.',
};

function translate(
  key: string,
  values?: Record<string, string | number>,
): string {
  const template = TABLE_COPY[key] ?? key;

  if (!values) {
    return template;
  }

  return template.replace(/\{(\w+)\}/g, (_, token: string) =>
    String(values[token] ?? ''),
  );
}

function buildModel(overrides: Partial<IModel> = {}): IModel {
  return {
    category: ModelCategory.IMAGE,
    cost: 1,
    costTier: CostTier.LOW,
    id: 'model-1',
    isActive: true,
    isDefault: false,
    lifecycle: ModelLifecycle.AVAILABLE,
    isDeleted: false,
    key: 'flux-dev',
    label: 'Flux Dev',
    qualityTier: QualityTier.STANDARD,
    ...overrides,
  } as IModel;
}

function renderColumn(
  header: string,
  model: IModel,
  isAdminScope = false,
  onOpenDetails: (model: IModel) => void = vi.fn(),
  options: {
    handleLifecycleChange?: (model: IModel, lifecycle: ModelLifecycle) => void;
    isModelEnabled?: (modelId: string) => boolean;
  } = {},
): void {
  const columns = buildModelsTableColumns({
    handleAdminToggle: vi.fn(),
    handleLifecycleChange: options.handleLifecycleChange ?? vi.fn(),
    handleToggleModel: vi.fn(),
    isAdminScope,
    isModelEnabled: options.isModelEnabled ?? (() => true),
    isOnlyDefaultInCategory: () => false,
    onOpenDetails,
    togglingModelId: null,
    translate,
  });
  const column = columns.find((entry) => entry.header === header);
  if (!column?.render) {
    throw new Error(`Missing ${header} column`);
  }
  render(column.render(model));
}

describe('buildModelsTableColumns', () => {
  describe('token-priced text models', () => {
    const textModel = (overrides: Partial<IModel> = {}) =>
      buildModel({
        category: ModelCategory.TEXT,
        cost: 0,
        inputCostPerMillionTokens: 3,
        outputCostPerMillionTokens: 15,
        ...overrides,
      });

    it('shows the input and output rates per million tokens to admins', () => {
      renderColumn('Cost', textModel(), true);

      expect(
        screen.getByText('Input / output: $3 USD / $15 USD per 1M tokens'),
      ).toBeInTheDocument();
      expect(screen.queryByText('Unresolved')).not.toBeInTheDocument();
    });

    it('keeps a stored credit price beside the token rates', () => {
      renderColumn('Cost', textModel({ cost: 2 }), true);

      expect(screen.getByText('2')).toBeInTheDocument();
      expect(screen.getByText(/per 1M tokens/)).toBeInTheDocument();
    });

    it('stays unresolved when a rate is missing', () => {
      renderColumn(
        'Cost',
        textModel({ outputCostPerMillionTokens: undefined }),
        true,
      );

      expect(screen.getByText('Unresolved')).toBeInTheDocument();
      expect(screen.queryByText(/per 1M tokens/)).not.toBeInTheDocument();
    });

    it('does not show vendor token rates outside the admin', () => {
      renderColumn('Cost', textModel({ cost: 2 }));

      expect(screen.queryByText(/per 1M tokens/)).not.toBeInTheDocument();
    });
  });

  it('shows a quality bar and pricing symbol instead of a Value label', () => {
    const columns = buildModelsTableColumns({
      handleAdminToggle: vi.fn(),
      handleLifecycleChange: vi.fn(),
      handleToggleModel: vi.fn(),
      isAdminScope: false,
      isModelEnabled: () => true,
      isOnlyDefaultInCategory: () => false,
      onOpenDetails: vi.fn(),
      togglingModelId: null,
      translate,
    });

    expect(columns.map((column) => column.header)).toContain('Quality');
    expect(columns.map((column) => column.header)).toContain('Cost');
    expect(columns.map((column) => column.header)).not.toContain('Description');
    expect(columns.map((column) => column.header)).not.toContain('Value');
    expect(columns.map((column) => column.header)).not.toContain('Provider');
    expect(columns.map((column) => column.header)).not.toContain('Category');
    expect(
      columns
        .filter((column) => column.header)
        .every((column) => column.sortable),
    ).toBe(true);
  });

  it('shows what the system pins to a model in the System use column', () => {
    renderColumn(
      'System use',
      buildModel({ key: 'google/veo-3', provider: ModelProvider.GOOGLE }),
      true,
    );

    expect(screen.getByText('Upgrade')).toBeInTheDocument();
    expect(screen.getByText('CLI defaults')).toBeInTheDocument();
  });

  it('shows what a model ran and cost the vendor in the admin once usage is loaded', () => {
    const usage = {
      byModelId: new Map([
        ['model-1', { generations: 1234, vendorCostUsd: 5.5 }],
      ]),
      periodDays: 30,
    };
    const build = (isAdminScope: boolean, withUsage: boolean) =>
      buildModelsTableColumns({
        handleAdminToggle: vi.fn(),
        handleLifecycleChange: vi.fn(),
        handleToggleModel: vi.fn(),
        isAdminScope,
        isModelEnabled: () => true,
        isOnlyDefaultInCategory: () => false,
        onOpenDetails: vi.fn(),
        togglingModelId: null,
        translate,
        usage: withUsage ? usage : undefined,
      });
    const headers = (columns: ReturnType<typeof build>) =>
      columns.map((column) => column.header);

    expect(headers(build(true, false))).not.toContain('Runs (30d)');
    expect(headers(build(false, true))).not.toContain('Runs (30d)');
    const columns = build(true, true);
    expect(headers(columns)).toEqual(
      expect.arrayContaining(['Runs (30d)', 'Vendor cost (30d)']),
    );
    const runs = columns.find((column) => column.header === 'Runs (30d)');
    const cost = columns.find(
      (column) => column.header === 'Vendor cost (30d)',
    );
    render(
      <>
        {runs?.render?.(buildModel())}
        {cost?.render?.(buildModel())}
        {runs?.render?.(buildModel({ id: 'unused-model' }))}
      </>,
    );

    expect(screen.getByText('1,234')).toBeTruthy();
    expect(screen.getByText('$5.50')).toBeTruthy();
    expect(screen.getByText('0')).toBeTruthy();
  });

  it('keeps System use out of the organization view', () => {
    const columns = buildModelsTableColumns({
      handleAdminToggle: vi.fn(),
      handleLifecycleChange: vi.fn(),
      handleToggleModel: vi.fn(),
      isAdminScope: false,
      isModelEnabled: () => true,
      isOnlyDefaultInCategory: () => false,
      onOpenDetails: vi.fn(),
      togglingModelId: null,
      translate,
    });

    expect(columns.map((column) => column.header)).not.toContain('System use');
  });

  it('shows a pinned model the registry lacks as read-only', () => {
    const [kling] = buildUnregisteredPinnedModels(
      new Set(
        buildUnregisteredPinnedModels(new Set())
          .map((row) => row.key)
          .filter((key) => key !== 'kling-v2'),
      ),
    );

    renderColumn('Registry', kling, true);
    expect(screen.getByText('Not in catalog')).toBeInTheDocument();
  });

  it('does not offer lifecycle or label editing on an unregistered row', () => {
    const [row] = buildUnregisteredPinnedModels(new Set());
    renderColumn('Lifecycle', row, true);
    expect(screen.queryByRole('combobox')).not.toBeInTheDocument();
  });

  it('renders lifecycle as a single control with no successor picker', () => {
    const model = buildModel({ lifecycle: ModelLifecycle.RETIRED });
    renderColumn('Lifecycle', model, true);

    expect(
      screen.getByRole('combobox', { name: 'Lifecycle for Flux Dev' }),
    ).toBeInTheDocument();
    expect(screen.getAllByRole('combobox')).toHaveLength(1);
  });

  it.each(Object.values(ModelProvider))(
    'renders a named provider logo for %s',
    (provider) => {
      renderColumn('Label', buildModel({ provider }), false);

      const logo = screen.getByRole('img', {
        name: getModelProviderLabel(provider),
      });
      expect(logo).toHaveAccessibleName();
      expect(
        screen.getByTitle(`${getModelProviderLabel(provider)} · Image`),
      ).toBeInTheDocument();
      expect(logo.querySelector('svg')).toHaveClass('size-4');
      expect(logo).not.toHaveClass('uppercase');
    },
  );

  it('keeps an unknown provider readable without inventing a logo', () => {
    renderColumn(
      'Label',
      buildModel({ provider: 'future-provider' as ModelProvider }),
      false,
    );

    const provider = screen.getByRole('img', { name: 'Future-provider' });
    expect(provider).toHaveTextContent('F');
    expect(provider.querySelector('svg')).toBeNull();
  });

  it.each(Object.values(ModelCategory))(
    'shows the %s category on the model avatar',
    (category) => {
      renderColumn('Label', buildModel({ category }), true);
      expect(
        screen.getByRole('img', { name: getModelCategoryLabel(category) }),
      ).toBeInTheDocument();
    },
  );

  it('marks the HeyGen avatar model without treating every HeyGen voice as an avatar', () => {
    renderColumn(
      'Label',
      buildModel({
        category: ModelCategory.VOICE,
        key: MODEL_KEYS.HEYGEN_AVATAR,
        label: 'Avatar',
        provider: ModelProvider.HEYGEN,
      }),
      false,
    );

    expect(screen.getByRole('img', { name: 'HeyGen' })).toBeInTheDocument();
    expect(screen.getByRole('img', { name: 'Avatar' })).toHaveClass(
      'lucide-square-user',
    );
    expect(
      screen.queryByRole('img', { name: 'Voice' }),
    ).not.toBeInTheDocument();
    expect(screen.getByTitle('HeyGen · Avatar')).toBeInTheDocument();

    renderColumn(
      'Label',
      buildModel({
        category: ModelCategory.VOICE,
        key: 'heygen/voice-clone',
        label: 'HeyGen Avatar Voice',
        provider: ModelProvider.HEYGEN,
      }),
      true,
    );
    expect(screen.getAllByRole('img', { name: 'Avatar' })).toHaveLength(1);
    expect(screen.getByRole('img', { name: 'Voice' })).toBeInTheDocument();
  });

  it('marks Argil Atom as an avatar while its voice category stays unchanged', () => {
    const model = buildModel({
      category: ModelCategory.VOICE,
      key: MODEL_KEYS.ARGIL_ATOM,
      label: 'Atom',
      provider: ModelProvider.REPLICATE,
    });
    renderColumn('Label', model, true);

    expect(screen.getByRole('img', { name: 'Avatar' })).toHaveClass(
      'lucide-square-user',
    );
    expect(
      screen.queryByRole('img', { name: 'Voice' }),
    ).not.toBeInTheDocument();
    expect(model.category).toBe(ModelCategory.VOICE);
  });

  it('keeps a normal Replicate voice model on the microphone', () => {
    renderColumn(
      'Label',
      buildModel({
        category: ModelCategory.VOICE,
        key: 'replicate/Atom',
        label: 'Atom',
        provider: ModelProvider.REPLICATE,
      }),
      true,
    );

    expect(screen.getByRole('img', { name: 'Voice' })).toHaveClass(
      'lucide-mic-2',
    );
    expect(
      screen.queryByRole('img', { name: 'Avatar' }),
    ).not.toBeInTheDocument();
  });

  it('shows an avatar mark for Kling avatar video without changing its category', () => {
    const model = buildModel({
      category: ModelCategory.VIDEO,
      key: MODEL_KEYS.REPLICATE_KWAIVGI_KLING_AVATAR_V2,
      provider: ModelProvider.REPLICATE,
    });
    renderColumn('Label', model, true);

    expect(screen.getByRole('img', { name: 'Avatar' })).toBeInTheDocument();
    expect(
      screen.queryByRole('img', { name: 'Video' }),
    ).not.toBeInTheDocument();
    expect(model.category).toBe(ModelCategory.VIDEO);
  });

  it.each(['avatar', 'ai_avatar'])(
    'accepts the exact %s capability on an unknown model key',
    (capability) => {
      renderColumn(
        'Label',
        buildModel({
          capabilities: [capability],
          category: ModelCategory.IMAGE,
          key: 'custom/unknown',
        }),
        true,
      );

      expect(screen.getByRole('img', { name: 'Avatar' })).toBeInTheDocument();
      expect(
        screen.queryByRole('img', { name: 'Image' }),
      ).not.toBeInTheDocument();
    },
  );

  it('keeps discovery confidence beside the model identity', () => {
    renderColumn('Label', buildModel({ categoryConfidence: 0.65 }), true);
    expect(screen.getByText('65% confidence')).toBeInTheDocument();
  });

  it('renders the picker quality meter and dollar cost mark', () => {
    renderColumn('Quality', buildModel({ qualityTier: QualityTier.ULTRA }));
    renderColumn('Cost', buildModel({ costTier: CostTier.HIGH }));

    expect(screen.getByRole('meter', { name: 'Quality' })).toHaveAttribute(
      'aria-valuenow',
      '4',
    );
    expect(screen.getByText('$$$')).toBeInTheDocument();
  });

  it('labels an explicitly basic model without promoting it to premium', () => {
    renderColumn('Quality', buildModel({ qualityTier: QualityTier.BASIC }));

    expect(screen.getByText('Basic')).toBeInTheDocument();
  });

  it('renders canonical quality and the exact numeric cost when tiers are missing', () => {
    renderColumn('Quality', buildModel({ qualityTier: undefined }));
    renderColumn('Cost', buildModel({ costTier: undefined }));

    expect(screen.getByRole('meter', { name: 'Quality' })).toHaveAttribute(
      'aria-valuenow',
      '3',
    );
    expect(screen.getByText('Premium')).toBeInTheDocument();
    expect(screen.getByText('1')).toBeInTheDocument();
  });

  it('distinguishes a zero credit price from an explicitly free model', () => {
    renderColumn('Cost', buildModel({ cost: 0, costTier: undefined }));
    renderColumn(
      'Cost',
      buildModel({ cost: 0, costTier: undefined, isFree: true }),
    );

    expect(screen.getByText('Unresolved')).toBeInTheDocument();
    expect(screen.getByText('Free')).toBeInTheDocument();
  });

  it('leaves the label to the row sidebar outside the admin', () => {
    renderColumn('Label', buildModel({ label: 'Flux Dev' }), false);

    expect(screen.getByText('Flux Dev')).toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: 'View details for Flux Dev' }),
    ).not.toBeInTheDocument();
  });

  it('opens the model editor from the admin label', () => {
    const onOpenDetails = vi.fn();
    renderColumn(
      'Label',
      buildModel({ label: 'Flux Dev' }),
      true,
      onOpenDetails,
    );

    screen.getByRole('button', { name: 'View details for Flux Dev' }).click();
    expect(onOpenDetails).toHaveBeenCalledWith(
      expect.objectContaining({ label: 'Flux Dev' }),
    );
  });

  it('keeps the key and description out of the admin table', () => {
    const columns = buildModelsTableColumns({
      handleAdminToggle: vi.fn(),
      handleLifecycleChange: vi.fn(),
      handleToggleModel: vi.fn(),
      isAdminScope: true,
      isModelEnabled: () => true,
      isOnlyDefaultInCategory: () => false,
      onOpenDetails: vi.fn(),
      togglingModelId: null,
      translate,
    });

    expect(columns.map((column) => column.key)).not.toContain('key');
    expect(columns.map((column) => column.header)).toContain('Provider');
    expect(columns.map((column) => column.header)).not.toContain('Category');
    const labelColumn = columns.find((column) => column.header === 'Label');

    expect(labelColumn?.subtext).toBeUndefined();
  });

  const brandModel = buildModel({
    category: ModelCategory.IMAGE,
    key: 'black-forest-labs/flux-3',
    provider: ModelProvider.REPLICATE,
  });

  it('shows the brand behind the model, not the provider, as the admin avatar', () => {
    renderColumn('Label', brandModel, true);

    expect(
      screen.queryByRole('img', {
        name: getModelProviderLabel(ModelProvider.REPLICATE),
      }),
    ).not.toBeInTheDocument();
    expect(screen.getByRole('img', { name: 'BFL' })).toBeInTheDocument();
    expect(
      screen.getByRole('img', {
        name: getModelCategoryLabel(ModelCategory.IMAGE),
      }),
    ).toBeInTheDocument();
  });

  it('shows the provider in its own admin column', () => {
    renderColumn('Provider', brandModel, true);

    expect(
      screen.getByText(getModelProviderLabel(ModelProvider.REPLICATE)),
    ).toBeInTheDocument();
  });

  it('keeps the provider as the avatar outside admin', () => {
    renderColumn(
      'Label',
      buildModel({ provider: ModelProvider.REPLICATE }),
      false,
    );

    expect(
      screen.getByRole('img', {
        name: getModelProviderLabel(ModelProvider.REPLICATE),
      }),
    ).toBeInTheDocument();
  });

  it('places the model description under its label outside admin', () => {
    const model = buildModel({ description: 'Detailed model description' });
    const columns = buildModelsTableColumns({
      handleAdminToggle: vi.fn(),
      handleLifecycleChange: vi.fn(),
      handleToggleModel: vi.fn(),
      isAdminScope: false,
      isModelEnabled: () => true,
      isOnlyDefaultInCategory: () => false,
      onOpenDetails: vi.fn(),
      togglingModelId: null,
      translate,
    });

    const labelColumn = columns.find((column) => column.header === 'Label');

    expect(labelColumn?.subtext?.(model)).toBe('Detailed model description');
  });
});

describe('admin numeric costs', () => {
  it('shows the numeric cost without the model-picker dollar tier', () => {
    renderColumn(
      'Cost',
      buildModel({ cost: 17, costTier: CostTier.HIGH }),
      true,
    );
    expect(screen.getByText('17')).toBeInTheDocument();
    expect(screen.queryByText('$$$')).not.toBeInTheDocument();
  });
  it('does not label an unpriced paid model as zero credits', () => {
    renderColumn('Cost', buildModel({ cost: 0, isFree: false }), true);
    expect(screen.getByText('Unresolved')).toBeInTheDocument();
  });
});

const LOCKED_REASON = TABLE_COPY['table.pricingLockedReason'] ?? '';

function openLifecycle(label: string) {
  fireEvent.keyDown(
    screen.getByRole('combobox', { name: `Lifecycle for ${label}` }),
    { key: 'ArrowDown' },
  );
}

function expectPromotionLocked(name: string, isLocked: boolean) {
  const option = screen.getByRole('option', { name });
  if (isLocked) {
    expect(option).toHaveAttribute('aria-disabled', 'true');
    return;
  }
  expect(option.getAttribute('aria-disabled')).not.toBe('true');
}

describe('paid model pricing lock', () => {
  const scrollIntoViewDescriptor = Object.getOwnPropertyDescriptor(
    HTMLElement.prototype,
    'scrollIntoView',
  );

  beforeAll(() => {
    Object.defineProperty(HTMLElement.prototype, 'scrollIntoView', {
      configurable: true,
      value: () => undefined,
      writable: true,
    });
  });

  afterAll(() => {
    if (scrollIntoViewDescriptor) {
      Object.defineProperty(
        HTMLElement.prototype,
        'scrollIntoView',
        scrollIntoViewDescriptor,
      );
      return;
    }
    Reflect.deleteProperty(HTMLElement.prototype, 'scrollIntoView');
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it.each([
    { cost: 0, label: 'zero' },
    { cost: Number.NaN, label: 'unresolved' },
  ])(
    'locks Available and Recommended for a paid model with a $label price',
    async ({ cost }) => {
      const handleLifecycleChange = vi.fn();
      const model = buildModel({
        cost,
        isFree: false,
      });
      renderColumn('Lifecycle', model, true, vi.fn(), {
        handleLifecycleChange,
      });

      const lifecycle = screen.getByRole('combobox', {
        name: 'Lifecycle for Flux Dev',
      });
      expect(lifecycle).toBeEnabled();
      expect(lifecycle).toHaveAttribute('title', LOCKED_REASON);
      expect(lifecycle).toHaveAttribute('aria-description', LOCKED_REASON);
      openLifecycle('Flux Dev');
      expectPromotionLocked('Available', true);
      expectPromotionLocked('Recommended', true);
      expectPromotionLocked('Legacy', false);
      expectPromotionLocked('Retired', false);

      await userEvent.click(screen.getByRole('option', { name: 'Available' }));
      await userEvent.click(
        screen.getByRole('option', { name: 'Recommended' }),
      );
      expect(handleLifecycleChange).not.toHaveBeenCalled();

      await userEvent.click(screen.getByRole('option', { name: 'Legacy' }));
      expect(handleLifecycleChange).toHaveBeenCalledWith(
        model,
        ModelLifecycle.LEGACY,
      );
    },
  );

  it.each([
    ['priced', buildModel({ cost: 4, isFree: false })],
    ['explicitly free', buildModel({ cost: 0, isFree: true })],
  ] as const)('keeps promotion available for a %s model', (_name, model) => {
    renderColumn('Lifecycle', model, true);
    const lifecycle = screen.getByRole('combobox', {
      name: 'Lifecycle for Flux Dev',
    });
    expect(lifecycle).toBeEnabled();
    expect(lifecycle).not.toHaveAttribute('title');
    openLifecycle('Flux Dev');
    expectPromotionLocked('Available', false);
    expectPromotionLocked('Recommended', false);
  });

  it('gates Default for an unpriced paid model and leaves priced and free models switchable', () => {
    renderColumn(
      'Default',
      buildModel({
        cost: 0,
        isFree: false,
        lifecycle: ModelLifecycle.RECOMMENDED,
      }),
      true,
    );
    renderColumn(
      'Default',
      buildModel({ cost: 8, lifecycle: ModelLifecycle.RECOMMENDED }),
      true,
    );
    renderColumn(
      'Default',
      buildModel({
        cost: 0,
        isFree: true,
        lifecycle: ModelLifecycle.RECOMMENDED,
      }),
      true,
    );

    const switches = screen.getAllByRole('switch');
    expect(switches[0]).toBeDisabled();
    expect(switches[1]).toBeEnabled();
    expect(switches[2]).toBeEnabled();
  });

  it('gates the catalog switch for an unpriced paid model', () => {
    renderColumn('', buildModel({ cost: 0, isFree: false }), false, vi.fn(), {
      isModelEnabled: () => false,
    });
    renderColumn('', buildModel({ cost: 0, isFree: false }), false, vi.fn(), {
      isModelEnabled: () => true,
    });
    renderColumn('', buildModel({ cost: 3 }), false);
    renderColumn('', buildModel({ cost: 0, isFree: true }), false);

    const switches = screen.getAllByRole('switch');
    expect(switches[0]).toBeDisabled();
    expect(switches[1]).toBeEnabled();
    expect(switches[2]).toBeEnabled();
    expect(switches[3]).toBeEnabled();
  });

  it('allows a server-validated conditional tariff and refuses scalar or sync-flag substitutes', () => {
    for (const fields of [
      { cost: 0, hasReviewedPricing: true },
      { cost: 50, hasReviewedPricing: false },
      {
        cost: 0,
        providerSyncStatus: 'fresh' as const,
        reviewedProviderContractVersion: 'rates:v1',
      },
    ]) {
      renderColumn(
        '',
        buildModel({
          ...fields,
          isFree: false,
          pricingType: 'conditional',
        }),
        false,
        vi.fn(),
        { isModelEnabled: () => false },
      );
    }
    const switches = screen.getAllByRole('switch');
    expect(switches[0]).toBeEnabled();
    expect(switches[1]).toBeDisabled();
    expect(switches[2]).toBeDisabled();
  });
});

describe('admin cost breakdown', () => {
  function focusCost(text: string) {
    const cost = screen.getByText(text);
    // Keyboard focus follows a key press; tooltips ignore programmatic focus.
    fireEvent.keyDown(document.body, { key: 'Tab' });
    fireEvent.focus(cost);
    return { cost, tooltip: screen.getByRole('tooltip') };
  }

  it('labels reviewed conditional pricing as variable without inventing a flat or free amount', () => {
    renderColumn(
      'Cost',
      buildModel({
        cost: 0,
        isFree: false,
        hasReviewedPricing: true,
        pricingType: 'conditional',
      }),
      true,
    );
    const { tooltip } = focusCost('Variable');
    expect(tooltip).toHaveTextContent(
      'Uses reviewed rates. Final cost depends on the generation settings.',
    );
    expect(screen.queryByText('Free')).not.toBeInTheDocument();
    expect(screen.queryByText('Unresolved')).not.toBeInTheDocument();
  });

  it('prices a seeded row from its reviewed rates although its stored pricing type is not conditional', () => {
    renderColumn(
      'Cost',
      buildModel({
        cost: 0,
        hasReviewedPricing: true,
        isFree: false,
        pricingType: PricingType.FLAT,
      }),
      true,
    );

    focusCost('Variable');
    expect(screen.queryByText('Unresolved')).not.toBeInTheDocument();
  });

  it('keeps the stored credit price of a flat row that also has reviewed rates', () => {
    renderColumn(
      'Cost',
      buildModel({
        cost: 14,
        hasReviewedPricing: true,
        isFree: false,
        pricingType: PricingType.FLAT,
      }),
      true,
    );

    expect(screen.getByText('14')).toBeInTheDocument();
  });

  it('shows provider base, uplift margin, and customer total for a flat price', () => {
    renderColumn(
      'Cost',
      buildModel({
        cost: 10,
        costTier: undefined,
        isFree: false,
        pricingType: PricingType.FLAT,
        providerCostUsd: 0.03,
      }),
      true,
    );

    const { cost, tooltip } = focusCost('10');
    expect(cost).toHaveAttribute('tabindex', '0');
    expect(tooltip).toHaveTextContent(
      'Provider $0.03 + Margin $0.07 = Total $0.10 (10 credits)',
    );
    expect(cost.getAttribute('aria-describedby')).toBe(tooltip.id);
    expect(screen.getByText('10')).toHaveTextContent('10');
  });

  it('prices a per-second model from the provider unit and default duration', () => {
    renderColumn(
      'Cost',
      buildModel({
        cost: 10,
        costTier: undefined,
        defaultDuration: 5,
        isFree: false,
        pricingType: PricingType.PER_SECOND,
        providerCostUsd: 0.01,
      }),
      true,
    );

    const { tooltip } = focusCost('10');
    expect(tooltip).toHaveTextContent(
      'Provider $0.05 + Margin $0.05 = Total $0.10 (10 credits)',
    );
    expect(tooltip).toHaveTextContent('Basis: 5 seconds');
  });

  it('prices one megapixel when dimensions are unknown', () => {
    renderColumn(
      'Cost',
      buildModel({
        cost: 10,
        costTier: undefined,
        isFree: false,
        pricingType: PricingType.PER_MEGAPIXEL,
        providerCostUsd: 0.02,
      }),
      true,
    );

    const { tooltip } = focusCost('10');
    expect(tooltip).toHaveTextContent(
      'Provider $0.02 + Margin $0.08 = Total $0.10 (10 credits)',
    );
    expect(tooltip).toHaveTextContent('Basis: 1 megapixel');
  });

  it('says the provider breakdown is unavailable when the base cost is missing', () => {
    renderColumn(
      'Cost',
      buildModel({
        cost: 12,
        costTier: undefined,
        isFree: false,
        pricingType: PricingType.FLAT,
      }),
      true,
    );

    const { tooltip } = focusCost('12');
    expect(tooltip).toHaveTextContent('Provider breakdown unavailable');
    expect(tooltip).toHaveTextContent('Final price: 12 credits');
    expect(tooltip).not.toHaveTextContent('Margin');
  });

  it('does not treat an unsupported pricing type as a flat provider unit', () => {
    renderColumn(
      'Cost',
      buildModel({
        cost: 10,
        costTier: undefined,
        isFree: false,
        pricingType: PricingType.PER_REQUEST,
        providerCostUsd: 0.03,
      }),
      true,
    );
    renderColumn(
      'Cost',
      buildModel({
        cost: 10,
        costTier: undefined,
        isFree: false,
        pricingType: 'per-token' as PricingType,
        providerCostUsd: 0.03,
      }),
      true,
    );

    for (const cost of screen.getAllByText('10')) {
      fireEvent.keyDown(document.body, { key: 'Tab' });
      fireEvent.focus(cost);
      const tooltip = screen.getByRole('tooltip');
      expect(tooltip).toHaveTextContent('Provider breakdown unavailable');
      expect(tooltip).toHaveTextContent('Final price: 10 credits');
      expect(tooltip).not.toHaveTextContent('$0.03');
      fireEvent.keyDown(cost, { key: 'Escape' });
    }
  });

  it('names a free model and refuses a fabricated margin for an unpriced paid model', () => {
    renderColumn(
      'Cost',
      buildModel({ cost: 0, costTier: undefined, isFree: true }),
      true,
    );
    const free = screen.getByText('Free');
    fireEvent.keyDown(document.body, { key: 'Tab' });
    fireEvent.focus(free);
    expect(screen.getByRole('tooltip')).toHaveTextContent('Free');
    expect(screen.getByRole('tooltip')).not.toHaveTextContent('$');
    fireEvent.keyDown(free, { key: 'Escape' });

    renderColumn(
      'Cost',
      buildModel({
        cost: 0,
        costTier: undefined,
        isFree: false,
        providerCostUsd: 0.03,
      }),
      true,
    );
    fireEvent.focus(screen.getByText('Unresolved'));
    const tooltip = screen.getByRole('tooltip');
    expect(tooltip).toHaveTextContent('Pricing unavailable');
    expect(tooltip).toHaveTextContent(LOCKED_REASON);
    expect(tooltip).not.toHaveTextContent('$');
    expect(tooltip).not.toHaveTextContent('Margin');
  });

  it('opens the same breakdown on hover', async () => {
    vi.useFakeTimers();
    renderColumn(
      'Cost',
      buildModel({
        cost: 10,
        costTier: undefined,
        isFree: false,
        pricingType: PricingType.FLAT,
        providerCostUsd: 0.03,
      }),
      true,
    );
    const cost = screen.getByText('10');
    fireEvent.pointerMove(cost, { pointerType: 'mouse' });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(250);
    });
    expect(screen.getByRole('tooltip')).toHaveTextContent(
      'Provider $0.03 + Margin $0.07 = Total $0.10 (10 credits)',
    );
  });

  it('keeps the provider breakdown off the non-admin cost cell', () => {
    renderColumn(
      'Cost',
      buildModel({
        cost: 10,
        costTier: undefined,
        providerCostUsd: 0.03,
      }),
      false,
    );
    const cost = screen.getByText('10');
    expect(cost).not.toHaveAttribute('tabindex');
    fireEvent.focus(cost);
    expect(screen.queryByRole('tooltip')).not.toBeInTheDocument();
  });
});
