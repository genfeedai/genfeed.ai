import { AgentChatInputToolbar } from '@genfeedai/agent/components/AgentChatInputToolbar';
import { AgentComposerPicker } from '@genfeedai/agent/components/AgentComposerPicker';
import type { AgentRuntimeSelection } from '@genfeedai/agent/hooks/use-agent-runtime-selection';
import type { AgentRuntimeOption } from '@genfeedai/agent/models/agent-runtime.model';
import type { AgentApiService } from '@genfeedai/agent/services/agent-api.service';
import {
  buildAgentRuntimeCatalog,
  DESKTOP_ANTIGRAVITY_CLI_RUNTIME_OPTION,
} from '@genfeedai/agent/utils/agent-runtime-options.util';
import { AgentGenerationMode } from '@genfeedai/contracts';
import type { ModelChoices } from '@genfeedai/contracts/constants/generation-choices.constant';
import PromptBarComposer from '@ui/prompt-bars/components/shell/PromptBarComposer';
import { NextIntlClientProvider } from 'next-intl';
import { useState } from 'react';
import { beforeEach, expect, it, vi } from 'vitest';
import { page } from 'vitest/browser';
import { render } from 'vitest-browser-react';
import agent from '../../../../apps/web/messages/en/agent.json';
import ui from '../../../../apps/web/messages/en/ui.json';
import '../../tests/fixtures/composer-picker.browser.css';

vi.mock('@genfeedai/helpers', async () => {
  const { cn } = await import('@genfeedai/helpers/formatting/cn/cn.util');
  return { cn };
});
vi.mock('@genfeedai/agent/hooks/use-agent-choice-models', () => ({
  useAgentChoiceModels: () => ({
    getModels: () => ({ hasError: false, isLoading: false, models: [] }),
    load: () => undefined,
  }),
}));
vi.mock('@genfeedai/agent/hooks/use-agent-default-choice', () => ({
  useAgentDefaultChoice: () => ({
    canSave: false,
    hasError: false,
    isDefault: false,
    isSaving: false,
    saved: { choiceId: '', modelKey: '' },
  }),
}));
vi.mock('@ui/dropdowns/model-selector/useModelFavorites', () => ({
  useModelFavorites: () => ({
    favoriteModelKeys: [],
    onFavoriteToggle: vi.fn(),
  }),
}));

const catalog = buildAgentRuntimeCatalog({
  desktopTools: {
    anyDetected: true,
    antigravity: true,
    claude: true,
    codex: true,
    detected: ['antigravity', 'claude', 'codex', 'opencode'],
    grok: false,
    opencode: true,
    upgradesRequired: [],
  },
});

const toOptions = (labels: string[]) =>
  labels.map((label) => ({ label, value: label.toLowerCase() }));

function Composer({ isDesktop }: { isDesktop: boolean }) {
  const [selectedRuntime, setRuntime] = useState<AgentRuntimeOption>({
    ...DESKTOP_ANTIGRAVITY_CLI_RUNTIME_OPTION,
    requestedModel: 'gemini-4-neon',
  });
  const [modelChoices, setModelChoices] = useState<ModelChoices>({});
  const isLocal = selectedRuntime.category === 'local';
  const selection: AgentRuntimeSelection = {
    capabilities: isLocal
      ? {
          configOptions: [
            {
              currentValue: 'high',
              id: 'thought_level',
              label: 'Thinking',
              options: toOptions(['Low', 'Medium', 'High', 'Extra']),
            },
            {
              currentValue: 'default',
              id: 'mode',
              label: 'Mode',
              options: toOptions(['Default', 'Accept edits', 'Auto', 'Plan']),
            },
          ],
          models: [
            { id: 'gemini-4-neon', label: 'Gemini Neon' },
            { id: 'gemini-4-carbon', label: 'Gemini Carbon' },
            { id: 'gemini-helium', label: 'Gemini Helium' },
            { id: 'claude-opus-5-5', label: 'Claude Opus 5.5' },
            { id: 'claude-sonnet-5-5', label: 'Claude Sonnet 5.5' },
          ],
          runtimeKey: 'local/antigravity-cli',
          transport: 'acp',
        }
      : null,
    catalog,
    hasDesktopCliRuntimes: true,
    onRuntimeChange: setRuntime,
    runtimeNotice: null,
    selectedRuntime,
    switchToHosted: () => undefined,
    updateFailure: null,
    webBlockedRuntime: null,
  };

  return (
    <PromptBarComposer>
      <p className="px-1 py-2 text-sm text-muted-foreground">
        Ask for help with content, review, or planning…
      </p>
      <AgentChatInputToolbar
        canSendMessage
        canUseVoiceInput
        disabled={false}
        generationMode={AgentGenerationMode.AUTO}
        hasEditor
        isEmptyComposer={false}
        isListening={false}
        isTranscribing={false}
        isUploading={false}
        modelChoices={
          <AgentComposerPicker
            apiService={{} as AgentApiService}
            creditsAvailable={100}
            isChoosingModels={!isDesktop}
            modelChoices={modelChoices}
            onModelChoiceChange={(type, choice) =>
              setModelChoices((current) => ({ ...current, [type]: choice }))
            }
            runtimeSelection={isDesktop ? selection : undefined}
          />
        }
        onAddFiles={() => undefined}
        onGenerationModeChange={() => undefined}
        onInsertReference={() => undefined}
        onSend={() => undefined}
        onStartListening={() => undefined}
        onStop={undefined}
        onStopListening={() => undefined}
        promptText="Plan next week"
        showStop={false}
      />
    </PromptBarComposer>
  );
}

function renderComposer(isDesktop: boolean, width: number) {
  return render(
    <NextIntlClientProvider locale="en" messages={{ agent, ui }}>
      <div style={{ padding: '440px 8px 8px', width }}>
        <Composer isDesktop={isDesktop} />
      </div>
    </NextIntlClientProvider>,
  );
}

beforeEach(() => {
  document.documentElement.dataset.theme = 'dark';
});

it.each([
  ['Desktop', true, 760],
  ['Desktop', true, 320],
  ['web', false, 760],
  ['web', false, 320],
] as const)(
  'keeps the %s prompt bar on one row (desktop %s, %ipx)',
  async (_name, isDesktop, width) => {
    await page.viewport(width, 620);
    await renderComposer(isDesktop, width);

    const toolbar = page.getByTestId('prompt-bar-toolbar').element();
    const box = toolbar.getBoundingClientRect();
    const buttons = Array.from(toolbar.querySelectorAll('button')).map(
      (button) => button.getBoundingClientRect(),
    );
    expect(buttons.length).toBeGreaterThanOrEqual(4);
    expect(new Set(buttons.map(({ top }) => Math.round(top))).size).toBe(1);
    for (const [index, button] of buttons.entries()) {
      expect(button.left).toBeGreaterThanOrEqual(box.left - 1);
      expect(button.right).toBeLessThanOrEqual(box.right + 1);
      if (index > 0) {
        expect(button.left).toBeGreaterThanOrEqual(buttons[index - 1].right);
      }
    }

    await page.getByTestId('agent-composer-picker').click();
    const panel = page.getByRole('dialog').element().getBoundingClientRect();
    expect(panel.left).toBeGreaterThanOrEqual(0);
    expect(panel.right).toBeLessThanOrEqual(width);
    // What is being typed stays in view.
    expect(panel.bottom).toBeLessThanOrEqual(
      page.getByTestId('prompt-bar-composer').element().getBoundingClientRect()
        .top,
    );
  },
);

it('switches the logo with the runtime', async () => {
  await page.viewport(760, 620);
  await renderComposer(true, 760);
  const chip = page.getByTestId('agent-composer-picker');
  const logo = () =>
    chip
      .element()
      .querySelector('[data-runtime-logo]')
      ?.getAttribute('data-runtime-logo');
  expect(logo()).toBe('antigravity');

  await chip.click();
  for (const [name, provider] of [
    ['Claude Code', 'claude'],
    ['Codex', 'codex'],
    ['OpenCode', 'opencode'],
    ['Genfeed', 'genfeed'],
  ]) {
    await page.getByRole('button', { exact: true, name }).click();
    await expect.poll(logo).toBe(provider);
  }
});
