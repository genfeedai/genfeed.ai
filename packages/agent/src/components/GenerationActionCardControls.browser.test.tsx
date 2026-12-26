import { GenerationActionCardControls } from '@genfeedai/agent/components/GenerationActionCardControls';
import { ModelCategory, ModelProvider } from '@genfeedai/contracts';
import type { IModel } from '@genfeedai/contracts/interfaces';
import { OptionSelect } from '@ui/primitives/option-select';
import { RectangleHorizontal } from 'lucide-react';
import { NextIntlClientProvider } from 'next-intl';
import { beforeEach, expect, it, vi } from 'vitest';
import { render } from 'vitest-browser-react';
import messages from '../../../../apps/web/messages/en/agent.json';
import uiMessages from '../../../../apps/web/messages/en/ui.json';
import '../../tests/fixtures/generation-controls.browser.css';

vi.mock('@genfeedai/helpers', async () => {
  const { cn } = await import('@genfeedai/helpers/formatting/cn/cn.util');
  return { cn };
});

vi.mock(
  '@genfeedai/contexts/user/use-is-choosing-models/use-is-choosing-models',
  () => ({
    useIsChoosingModels: () => true,
  }),
);

vi.mock('@ui/dropdowns/model-selector/useModelFavorites', () => ({
  useModelFavorites: () => ({
    favoriteModelKeys: [],
    onFavoriteToggle: vi.fn(),
  }),
}));

beforeEach(() => {
  document.documentElement.dataset.theme = 'dark';
});

const MODEL = {
  category: ModelCategory.IMAGE,
  cost: 14,
  createdAt: '2026-01-01',
  id: 'nano-banana-pro',
  isActive: true,
  isDefault: false,
  isDeleted: false,
  key: 'google/nano-banana-pro',
  label: 'Nano Banana Pro With A Long Name',
  provider: ModelProvider.REPLICATE,
  updatedAt: '2026-01-01',
} as IModel;

function renderControls(
  width: number,
  overrides: Partial<Parameters<typeof GenerationActionCardControls>[0]> = {},
) {
  return render(
    <NextIntlClientProvider
      locale="en"
      messages={{ agent: messages, ui: uiMessages }}
    >
      <div data-testid="column" style={{ width }}>
        <GenerationActionCardControls
          aspectRatio="16:9"
          availableAspectRatios={['16:9', '1:1', '9:16']}
          duration={5}
          durationOptions={[]}
          estimatedCredits={14}
          filteredModels={[MODEL]}
          hasImageInput={false}
          isDisabled={false}
          isEstimateAvailable
          isImage
          isPromptEmpty={false}
          maxOutputs={4}
          modelSelection={{ choiceId: '', modelKey: MODEL.key }}
          modelsError={null}
          modelsLoading={false}
          onAspectRatioChange={vi.fn()}
          onDecline={vi.fn()}
          onDurationChange={vi.fn()}
          onGenerate={vi.fn()}
          onModelChange={vi.fn()}
          onOutputsChange={vi.fn()}
          onPromptChange={vi.fn()}
          onResolutionChange={vi.fn()}
          onRetryLoadModels={vi.fn()}
          outputs={1}
          prompt="A tangerine microphone on deep navy"
          resolutionOptions={[]}
          showDecline
          showDuration={false}
          showGenerate
          textareaRef={{ current: null }}
          variant="docked"
          {...overrides}
        />
      </div>
    </NextIntlClientProvider>,
  );
}

/** The distinct rows (by top edge) a set of elements sits on. */
function rowsOf(elements: Element[]): Element[][] {
  const rows: { top: number; items: Element[] }[] = [];
  for (const element of elements) {
    const top = element.getBoundingClientRect().top;
    const row = rows.find((candidate) => Math.abs(candidate.top - top) < 8);
    if (row) {
      row.items.push(element);
    } else {
      rows.push({ items: [element], top });
    }
  }
  return rows.sort((a, b) => a.top - b.top).map((row) => row.items);
}

it('shows the icon and the label of a closed select on one line', async () => {
  const { container } = await render(
    <OptionSelect
      ariaLabel="Aspect ratio"
      onValueChange={vi.fn()}
      options={[
        {
          icon: <RectangleHorizontal size={16} />,
          label: '16:9',
          value: '16:9',
        },
      ]}
      value="16:9"
    />,
  );
  const trigger = container.querySelector('button') as HTMLElement;
  const icon = trigger.querySelector('svg') as SVGElement;
  // The innermost span holding the text: the value, not its wrapper.
  const label = [...trigger.querySelectorAll('span')].find(
    (node) =>
      node.textContent === '16:9' && node.querySelector('span') === null,
  ) as HTMLElement;
  expect(icon).not.toBeNull();
  expect(label).not.toBeNull();
  const iconBox = icon.getBoundingClientRect();
  const labelBox = label.getBoundingClientRect();
  // Side by side: the label starts after the icon and shares its line.
  expect(labelBox.left).toBeGreaterThanOrEqual(iconBox.right - 1);
  expect(
    Math.abs(
      iconBox.top + iconBox.height / 2 - (labelBox.top + labelBox.height / 2),
    ),
  ).toBeLessThan(6);
});

it('keeps the controls on one row when the review has room', async () => {
  await renderControls(760);
  const row = document.querySelector('[data-testid="generation-controls-row"]');
  const buttons = [...(row?.querySelectorAll('button') ?? [])];
  expect(buttons.length).toBeGreaterThanOrEqual(5);
  expect(rowsOf(buttons)).toHaveLength(1);
});

it('wraps a metered quote and keeps Generate visible at 360px', async () => {
  await renderControls(360, { estimatedCredits: 174, maximumCredits: 174 });
  const column = document.querySelector(
    '[data-testid="column"]',
  ) as HTMLElement;
  const submit = column.querySelector(
    '[aria-label="Generate image"]',
  ) as HTMLElement;
  const bounds = column.getBoundingClientRect();
  const buttons = [...column.querySelectorAll('button')];
  expect(rowsOf(buttons.slice(-2))).toHaveLength(1);
  expect(submit.getBoundingClientRect().right).toBeLessThanOrEqual(
    bounds.right + 1,
  );
  expect(column.scrollWidth).toBeLessThanOrEqual(column.clientWidth + 1);
  expect(column.textContent).toContain(
    'Up to 174 credits. Unused credits are returned.',
  );
  await page_screenshot('generation-metered-360');
});
it('moves the price and buttons down together at 360px, never leaving a control alone', async () => {
  await renderControls(360);
  const row = document.querySelector('[data-testid="generation-controls-row"]');
  const buttons = [...(row?.querySelectorAll('button') ?? [])];
  const rows = rowsOf(buttons);
  expect(rows).toHaveLength(2);
  for (const members of rows) {
    expect(members.length).toBeGreaterThanOrEqual(2);
  }
  // The settings share the first row; Decline and Generate share the second.
  expect(rows[1]?.map((node) => node.getAttribute('aria-label'))).toEqual([
    'Decline this generation',
    'Generate image',
  ]);
  // Nothing spills out of the column.
  const column = document.querySelector(
    '[data-testid="column"]',
  ) as HTMLElement;
  expect(row?.scrollWidth).toBeLessThanOrEqual(column.clientWidth + 1);
  await page_screenshot('generation-controls-360');
});

async function page_screenshot(name: string): Promise<void> {
  const { page } = await import('vitest/browser');
  await page.screenshot({
    ...(name === 'generation-metered-360'
      ? { element: page.getByTestId('column') }
      : {}),
    path: `../../dist/vitest/screenshots/${name}.png`,
  });
}
