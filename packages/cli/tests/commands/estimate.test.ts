import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { estimateCommand } from '@/commands/estimate';

const { mockExecuteAgentTool, mockGetActiveBrand, mockRequireAuth } = vi.hoisted(() => ({
  mockExecuteAgentTool: vi.fn(),
  mockGetActiveBrand: vi.fn(),
  mockRequireAuth: vi.fn(),
}));

vi.mock('@/api/client', () => ({
  requireAuth: () => mockRequireAuth(),
}));

vi.mock('@/api/agent-tools', () => ({
  executeAgentTool: (name: string, parameters: Record<string, unknown>) =>
    mockExecuteAgentTool(name, parameters),
}));

vi.mock('@/config/store', () => ({
  getActiveBrand: () => mockGetActiveBrand(),
}));

vi.mock('@/utils/errors', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/utils/errors')>();
  return {
    ...actual,
    handleError: (error: unknown) => {
      throw error;
    },
  };
});

vi.mock('ora', () => {
  const spinner = { start: () => spinner, stop: vi.fn(() => spinner) };
  return { default: () => spinner };
});

function toolResult(estimate: Record<string, unknown>, balance: number | null = 4_820) {
  return { creditsUsed: 0, data: { cost: { balance, estimate }, models: [] }, success: true };
}

describe('estimate command', () => {
  let stdoutSpy: ReturnType<typeof vi.spyOn>;

  function output(): string {
    return stdoutSpy.mock.calls.map((call) => String(call[0])).join('');
  }

  beforeEach(() => {
    vi.clearAllMocks();
    stdoutSpy = vi.spyOn(process.stdout, 'write').mockImplementation(() => true);
    mockRequireAuth.mockResolvedValue('gf_test_key');
    mockGetActiveBrand.mockResolvedValue('brand-1');
  });

  afterEach(() => {
    stdoutSpy.mockRestore();
  });

  it('asks the generation options tool for the same estimate an agent reads', async () => {
    mockExecuteAgentTool.mockResolvedValue(
      toolResult({ credits: 12, isAutoPick: true, modelKey: 'google/veo-3.1', status: 'estimated' })
    );

    await estimateCommand.parseAsync(
      ['video', '--prompt', 'a drone shot', '--duration', '8', '--audio', '--json'],
      { from: 'user' }
    );

    expect(mockExecuteAgentTool).toHaveBeenCalledWith('get_generation_options', {
      brandId: 'brand-1',
      duration: 8,
      isAudioEnabled: true,
      prompt: 'a drone shot',
      type: 'video',
    });
    expect(JSON.parse(output())).toEqual({
      balance: 4_820,
      estimate: { credits: 12, isAutoPick: true, modelKey: 'google/veo-3.1', status: 'estimated' },
    });
  });

  it('sends the text and voice for a voice estimate', async () => {
    mockExecuteAgentTool.mockResolvedValue(
      toolResult({ billingMode: 'platform', credits: 3, status: 'estimated' })
    );

    await estimateCommand.parseAsync(
      ['voice', '--text', 'Hello there', '--voice', 'v-1', '--brand', 'brand-2', '--json'],
      { from: 'user' }
    );

    expect(mockExecuteAgentTool).toHaveBeenCalledWith('get_generation_options', {
      brandId: 'brand-2',
      text: 'Hello there',
      type: 'voice',
      voiceId: 'v-1',
    });
  });

  it('prints the cost, the model and the balance', async () => {
    mockExecuteAgentTool.mockResolvedValue(
      toolResult({
        credits: 1_234,
        isAutoPick: true,
        modelKey: 'openai/gpt-image-2',
        status: 'estimated',
      })
    );

    await estimateCommand.parseAsync(['image', '--prompt', 'a red bicycle'], { from: 'user' });

    expect(output()).toContain('1,234 credits');
    expect(output()).toContain('openai/gpt-image-2 (auto pick)');
    expect(output()).toContain('4,820 credits');
  });

  it('says so when the provider bills the organization own account', async () => {
    mockExecuteAgentTool.mockResolvedValue(
      toolResult({ billingMode: 'byok', credits: 0, status: 'estimated' })
    );

    await estimateCommand.parseAsync(['voice', '--text', 'Hi', '--voice', 'v-1'], { from: 'user' });

    expect(output()).toContain('your own provider key pays');
  });

  it('prints the reason instead of a price when the estimate is unavailable', async () => {
    mockExecuteAgentTool.mockResolvedValue(
      toolResult(
        {
          credits: null,
          status: 'unavailable',
          unavailableDetail:
            'Pass prompt so the router can pick the model to price, or pass modelKey.',
          unavailableReason: 'INSUFFICIENT_INPUT',
        },
        null
      )
    );

    await estimateCommand.parseAsync(['image'], { from: 'user' });

    expect(output()).toContain('unavailable');
    expect(output()).toContain('Pass prompt');
    expect(output()).toContain('unreadable');
  });

  it('rejects an unknown type before calling the API', async () => {
    await expect(estimateCommand.parseAsync(['audio'], { from: 'user' })).rejects.toThrow(
      'Unknown type "audio"'
    );
    expect(mockExecuteAgentTool).not.toHaveBeenCalled();
  });
});
