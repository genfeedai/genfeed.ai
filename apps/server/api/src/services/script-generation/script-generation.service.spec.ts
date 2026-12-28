import { ScriptGenerationService } from '@api/services/script-generation/script-generation.service';
import { testTextTaskModel } from '@api/services/text-task-model/text-task-model.fixture';
import { ServiceUnavailableException } from '@nestjs/common';
import { describe, expect, it, vi } from 'vitest';

const request = {
  brandId: 'brand-1',
  durationSeconds: 30,
  organizationId: 'org-1',
  platform: 'tiktok',
  topic: 'Launch day',
  userId: 'user-1',
};

function createService(
  brief: { text: string } | null = { text: 'BRIEF' },
  textTaskModel = testTextTaskModel(),
  scriptCheck: Record<string, unknown> = {
    mode: 'observe',
    observe: vi.fn().mockResolvedValue(undefined),
  },
) {
  const harness = {
    formatBrief: vi.fn((value: { text: string } | null) => value?.text ?? ''),
    resolveTextBrief: vi.fn().mockResolvedValue(brief),
  };
  const llm = {
    chatCompletion: vi.fn().mockResolvedValue({
      choices: [{ message: { content: ' Hook line.\nBeat one. ' } }],
    }),
  };
  const logger = { warn: vi.fn() };
  const service = new ScriptGenerationService(
    harness as never,
    llm as never,
    logger as never,
    textTaskModel,
    scriptCheck as never,
  );
  return { harness, llm, scriptCheck, service };
}

describe('ScriptGenerationService', () => {
  it('writes the script against the composed script brief', async () => {
    const textTaskModel = testTextTaskModel({ copywriting: 'openai/saved' });
    const { harness, llm, service } = createService(undefined, textTaskModel);

    await expect(service.generate(request)).resolves.toEqual({
      content: 'Hook line.\nBeat one.',
      model: 'openai/saved',
    });

    expect(harness.resolveTextBrief).toHaveBeenCalledWith(
      expect.objectContaining({
        brandId: 'brand-1',
        contentType: 'script',
        organizationId: 'org-1',
        topic: 'Launch day',
      }),
    );
    const [params, organizationId] = llm.chatCompletion.mock.calls[0];
    expect(organizationId).toBe('org-1');
    expect(params.model).toBe('openai/saved');
    expect(textTaskModel.resolve).toHaveBeenCalledWith(
      'copywriting',
      expect.objectContaining({ brandId: 'brand-1', organizationId: 'org-1' }),
    );
    expect(params.messages[0].content).toContain('BRIEF');
    expect(params.messages[1].content).toContain('Launch day');
    expect(params.messages[1].content).toContain('about 30 seconds');
  });

  it('writes from the default packs and returns the notice when the brand rules could not be read', async () => {
    const { llm, service } = createService({
      receipts: { brandOs: 'none', fallback: 'default_packs' },
      text: 'DEFAULT BRIEF',
    } as never);

    const result = await service.generate(request);

    expect(llm.chatCompletion.mock.calls[0][0].messages[0].content).toContain(
      'DEFAULT BRIEF',
    );
    expect(result.content).toBe('Hook line.\nBeat one.');
    expect(result.notice).toContain("Genfeed's default style");
  });

  it.each([null, { text: '   ' }])(
    'fails instead of writing a generic script when the brief is %j',
    async (brief) => {
      const { llm, service } = createService(brief);

      await expect(service.generate(request)).rejects.toBeInstanceOf(
        ServiceUnavailableException,
      );
      expect(llm.chatCompletion).not.toHaveBeenCalled();
    },
  );

  it('hands over the script as written while the check only observes', async () => {
    const { scriptCheck, service } = createService(undefined, undefined, {
      mode: 'observe',
      // Still running: the script must not wait for it.
      observe: vi.fn(() => new Promise(() => {})),
    });

    await expect(service.generate(request)).resolves.toEqual({
      content: 'Hook line.\nBeat one.',
      model: expect.any(String),
    });
    expect(scriptCheck.observe).toHaveBeenCalledWith(
      expect.objectContaining({
        brief: { guardrails: [], text: 'BRIEF' },
        draft: { content: 'Hook line.\nBeat one.', isCutOff: false },
      }),
    );
  });

  it('returns the checked script and the model that wrote it once repairs are on', async () => {
    const { service } = createService(undefined, undefined, {
      checkAndRepair: vi.fn().mockResolvedValue({
        check: { failures: [], state: 'repaired' },
        content: 'Better script.',
        rewriteModel: 'writer/rewrite',
      }),
      mode: 'repair',
    });

    await expect(service.generate(request)).resolves.toEqual({
      check: { failures: [], state: 'repaired' },
      content: 'Better script.',
      model: 'writer/rewrite',
    });
  });
});
