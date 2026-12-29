import { ContentGeneratorService } from '@api/collections/content-intelligence/services/content-generator.service';
import { InsufficientCreditsException } from '@api/exceptions/business-logic.exception';
import { RetiredModelException } from '@api/helpers/exceptions/retired-model/retired-model.exception';
import { LlmDispatcherService } from '@api/services/integrations/llm/llm-dispatcher.service';
import { ContentWritingHandler } from '@api/services/skill-executor/handlers/content-writing.handler';
import { SkillBrandBriefService } from '@api/services/skill-executor/skill-brand-brief.service';
import { createSkillChargeLedger } from '@api/services/skill-executor/skill-charge.fixture';
import { SkillChargeService } from '@api/services/skill-executor/skill-charge.service';
import { testTextTaskModel } from '@api/services/text-task-model/text-task-model.fixture';
import { TextTaskModelService } from '@api/services/text-task-model/text-task-model.service';
import { actionContractFor } from '@api/shared/testing/action-contract.fixture';
import {
  GENERATE_CONTENT_TEXT_CREDITS,
  LLM_DEFAULTS,
} from '@genfeedai/contracts/constants';
import { LoggerService } from '@libs/logger/logger.service';
import { ServiceUnavailableException } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import { describe, expect, it, vi } from 'vitest';

describe('ContentWritingHandler', () => {
  let handler: ContentWritingHandler;

  const mockContentGeneratorService = {
    generateContentWorkflow: vi.fn(),
  };

  const mockLlmDispatcherService = {
    chatCompletion: vi.fn(),
  };

  const mockLoggerService = {
    warn: vi.fn(),
  };

  const mockSkillBrandBriefService = {
    resolve: vi.fn(),
  };

  const baseContext = {
    brandId: 'test-object-id',
    brandVoice: 'Bold and witty',
    organizationId: 'test-object-id',
    platforms: ['instagram'],
    userId: 'owner-id',
    workloadId: 'run-1:step-1',
  };

  let ledger: ReturnType<typeof createSkillChargeLedger>;
  let textTaskModel: ReturnType<typeof testTextTaskModel>;

  async function createHandler(
    options: Parameters<typeof createSkillChargeLedger>[0] = {},
  ) {
    ledger = createSkillChargeLedger(options);
    textTaskModel = testTextTaskModel();
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        ContentWritingHandler,
        { provide: TextTaskModelService, useValue: textTaskModel },
        {
          provide: ContentGeneratorService,
          useValue: mockContentGeneratorService,
        },
        { provide: LlmDispatcherService, useValue: mockLlmDispatcherService },
        {
          provide: LoggerService,
          useValue: mockLoggerService,
        },
        {
          provide: SkillBrandBriefService,
          useValue: mockSkillBrandBriefService,
        },
        { provide: SkillChargeService, useValue: ledger.skillCharge },
      ],
    }).compile();

    handler = module.get(ContentWritingHandler);
  }

  beforeEach(async () => {
    vi.clearAllMocks();
    mockSkillBrandBriefService.resolve.mockResolvedValue(
      'Brand brief: bold and witty. Guardrails: no hype claims.',
    );
    await createHandler();
  });

  it('generates content draft with refinement', async () => {
    mockContentGeneratorService.generateContentWorkflow.mockResolvedValue([
      {
        content: 'Base generated content',
        hashtags: ['#ai'],
        patternUsed: 'freeform',
      },
    ]);

    mockLlmDispatcherService.chatCompletion.mockResolvedValue({
      choices: [
        {
          finish_reason: 'stop',
          message: { content: 'Refined content', role: 'assistant' },
        },
      ],
      id: '1',
      usage: { completion_tokens: 12, prompt_tokens: 24, total_tokens: 36 },
    });

    const result = await handler.execute(baseContext, {
      platform: 'instagram',
      topic: 'AI content workflows',
    });

    expect(result.content).toBe('Refined content');
    expect(result.skillSlug).toBe('content-writing');
    expect(result.type).toBe('text');
    expect(result.platforms).toEqual(['instagram']);
  });

  it('writes the draft and the rewrite against the harness brief', async () => {
    mockContentGeneratorService.generateContentWorkflow.mockResolvedValue([
      { content: 'Base draft', hashtags: [], patternUsed: 'freeform' },
    ]);
    mockLlmDispatcherService.chatCompletion.mockResolvedValue({
      choices: [{ message: { content: 'Rewrite', role: 'assistant' } }],
    });

    await handler.execute(
      { ...baseContext, userId: 'user-1' },
      { platform: 'twitter', topic: 'AI hooks' },
    );

    expect(mockSkillBrandBriefService.resolve).toHaveBeenCalledWith(
      expect.objectContaining({ brandId: 'test-object-id', userId: 'user-1' }),
      { contentType: 'post', platform: 'twitter', topic: 'AI hooks' },
    );
    expect(
      mockContentGeneratorService.generateContentWorkflow,
    ).toHaveBeenCalledWith(
      'user-1',
      'test-object-id',
      expect.objectContaining({ brandId: 'test-object-id', topic: 'AI hooks' }),
      true,
    );
  });

  it('refuses before any generation when the brand brief is unavailable', async () => {
    mockSkillBrandBriefService.resolve.mockRejectedValue(
      new ServiceUnavailableException('Brand context could not be loaded'),
    );

    await expect(
      handler.execute(baseContext, { topic: 'AI hooks' }),
    ).rejects.toBeInstanceOf(ServiceUnavailableException);

    expect(
      mockContentGeneratorService.generateContentWorkflow,
    ).not.toHaveBeenCalled();
    expect(mockLlmDispatcherService.chatCompletion).not.toHaveBeenCalled();
  });

  it('throws when topic is missing', async () => {
    await expect(handler.execute(baseContext, {})).rejects.toThrow(
      'content-writing requires a topic',
    );
  });

  it('falls back to base draft when LLM refinement fails', async () => {
    mockContentGeneratorService.generateContentWorkflow.mockResolvedValue([
      {
        content: 'Base generated content',
        hashtags: ['#ai'],
        patternUsed: 'freeform',
      },
    ]);

    mockLlmDispatcherService.chatCompletion.mockRejectedValue(
      new Error('LLM provider unavailable'),
    );

    const result = await handler.execute(baseContext, {
      topic: 'AI workflows',
    });

    expect(result.content).toBe('Base generated content');
    expect(result.skillSlug).toBe('content-writing');
    expect(mockLoggerService.warn).toHaveBeenCalledWith(
      'content-writing refinement failed, using base draft',
      expect.objectContaining({ error: expect.any(Error) }),
    );
  });

  it('uses first platform from context when platform param is missing', async () => {
    mockContentGeneratorService.generateContentWorkflow.mockResolvedValue([
      {
        content: 'Generated for twitter',
        hashtags: [],
        patternUsed: 'freeform',
      },
    ]);

    mockLlmDispatcherService.chatCompletion.mockResolvedValue({
      choices: [
        {
          finish_reason: 'stop',
          message: { content: 'Refined for twitter', role: 'assistant' },
        },
      ],
      id: '2',
      usage: { completion_tokens: 10, prompt_tokens: 20, total_tokens: 30 },
    });

    const result = await handler.execute(
      { ...baseContext, platforms: ['twitter'] },
      { topic: 'Thread about AI' },
    );

    expect(result.content).toBe('Refined for twitter');
    expect(
      mockContentGeneratorService.generateContentWorkflow,
    ).toHaveBeenCalled();
  });
  it('asks the rewrite to fit X and lead with a hook', async () => {
    mockContentGeneratorService.generateContentWorkflow.mockResolvedValue([
      { content: 'Base draft', hashtags: [], patternUsed: 'freeform' },
    ]);
    mockLlmDispatcherService.chatCompletion.mockResolvedValue({
      choices: [{ message: { content: 'Short rewrite', role: 'assistant' } }],
    });

    await handler.execute(baseContext, {
      platform: 'twitter',
      topic: 'AI hooks',
    });

    const [request] = mockLlmDispatcherService.chatCompletion.mock.calls[0];
    const systemPrompt = request.messages[0].content as string;
    expect(systemPrompt).toContain('Guardrails: no hype claims.');
    expect(systemPrompt).toContain(
      'twitter post of whatever length the idea needs',
    );
    expect(systemPrompt).not.toMatch(/\b(280|25,?000)\b/);
    expect(systemPrompt).toContain('strong hook in the first line');
  });

  it('keeps a base draft that fits X when the rewrite runs over', async () => {
    mockContentGeneratorService.generateContentWorkflow.mockResolvedValue([
      { content: 'Fits on X', hashtags: [], patternUsed: 'freeform' },
    ]);
    mockLlmDispatcherService.chatCompletion.mockResolvedValue({
      choices: [
        { message: { content: 'a'.repeat(25_001), role: 'assistant' } },
      ],
    });

    const result = await handler.execute(baseContext, {
      platform: 'twitter',
      topic: 'AI hooks',
    });

    expect(result.content).toBe('Fits on X');
    expect(mockLoggerService.warn).toHaveBeenCalledWith(
      'content-writing rewrite exceeded the platform limit, using base draft',
      { platform: 'twitter' },
    );
  });

  it('keeps an X rewrite that runs past 280 characters', async () => {
    mockContentGeneratorService.generateContentWorkflow.mockResolvedValue([
      { content: 'Fits on X', hashtags: [], patternUsed: 'freeform' },
    ]);
    mockLlmDispatcherService.chatCompletion.mockResolvedValue({
      choices: [{ message: { content: 'a'.repeat(281), role: 'assistant' } }],
    });

    const result = await handler.execute(baseContext, {
      platform: 'twitter',
      topic: 'AI hooks',
    });

    expect(result.content).toBe('a'.repeat(281));
  });

  describe('charge', () => {
    const post = { platform: 'instagram', topic: 'AI hooks' };
    const draft = { content: 'Draft', hashtags: [], patternUsed: 'freeform' };
    const rewrite = {
      choices: [{ message: { content: 'Rewrite', role: 'assistant' } }],
    };

    beforeEach(() => {
      mockContentGeneratorService.generateContentWorkflow.mockResolvedValue([
        draft,
      ]);
      mockLlmDispatcherService.chatCompletion.mockResolvedValue(rewrite);
    });

    it('charges one text price for the draft and its rewrite', async () => {
      await handler.execute(baseContext, post);

      expect(ledger.charges).toEqual([GENERATE_CONTENT_TEXT_CREDITS]);
      expect(ledger.heldCredits()).toBe(0);
    });

    it('charges a run that repeats after a crash only once', async () => {
      await handler.execute(baseContext, post);
      const repeated = await handler.execute(baseContext, post);

      expect(repeated.content).toBe('Rewrite');
      expect(ledger.charges).toEqual([GENERATE_CONTENT_TEXT_CREDITS]);
    });

    it('refuses before any generation when the balance is too low', async () => {
      await createHandler({ balance: GENERATE_CONTENT_TEXT_CREDITS - 1 });

      await expect(handler.execute(baseContext, post)).rejects.toBeInstanceOf(
        InsufficientCreditsException,
      );
      expect(
        mockContentGeneratorService.generateContentWorkflow,
      ).not.toHaveBeenCalled();
      expect(mockLlmDispatcherService.chatCompletion).not.toHaveBeenCalled();
    });

    it('leaves no charge and no hold when the draft fails', async () => {
      mockContentGeneratorService.generateContentWorkflow.mockRejectedValue(
        new Error('provider down'),
      );

      await expect(handler.execute(baseContext, post)).rejects.toThrow(
        'provider down',
      );
      expect(ledger.charges).toEqual([]);
      expect(ledger.heldCredits()).toBe(0);
    });

    it('does not charge a filled-in template that no model improved', async () => {
      mockContentGeneratorService.generateContentWorkflow.mockResolvedValue([
        { ...draft, isTemplate: true },
      ]);
      mockLlmDispatcherService.chatCompletion.mockRejectedValue(
        new Error('provider down'),
      );

      const result = await handler.execute(baseContext, post);

      expect(result.content).toBe('Draft');
      expect(ledger.charges).toEqual([]);
      expect(ledger.heldCredits()).toBe(0);
    });

    it('writes the draft on the model it checked for the charge', async () => {
      await handler.execute(baseContext, { ...post, model: 'other/model' });

      expect(
        mockContentGeneratorService.generateContentWorkflow,
      ).toHaveBeenCalledWith(
        'owner-id',
        'test-object-id',
        expect.objectContaining({ model: LLM_DEFAULTS.contentWriting }),
        true,
      );
    });

    it('keeps and charges the draft when the rewrite model is retired', async () => {
      textTaskModel.resolve.mockImplementation(async (_task, { explicit }) => {
        if (explicit) throw new RetiredModelException(explicit, 'Old model');
        return LLM_DEFAULTS.contentWriting;
      });

      const result = await handler.execute(baseContext, {
        ...post,
        model: 'old/model',
      });

      expect(result.content).toBe('Draft');
      expect(ledger.charges).toEqual([GENERATE_CONTENT_TEXT_CREDITS]);
    });

    it('returns an uncharged template when no model is usable', async () => {
      textTaskModel.resolve.mockRejectedValue(
        new RetiredModelException('old/model', 'Old model'),
      );
      mockContentGeneratorService.generateContentWorkflow.mockResolvedValue([
        { ...draft, isTemplate: true },
      ]);

      const result = await handler.execute(baseContext, post);

      expect(result.content).toBe('Draft');
      expect(ledger.charges).toEqual([]);
      expect(ledger.heldCredits()).toBe(0);
    });

    it('is free only when both models run on the organization key', async () => {
      await createHandler({ ownKeyModels: [LLM_DEFAULTS.contentWriting] });
      await handler.execute(baseContext, post);
      expect(ledger.charges).toEqual([]);

      await handler.execute(baseContext, { ...post, model: 'other/model' });
      expect(ledger.charges).toEqual([GENERATE_CONTENT_TEXT_CREDITS]);
    });
  });

  it('returns a freeform draft the action contract accepts', async () => {
    mockContentGeneratorService.generateContentWorkflow.mockResolvedValue([
      { content: 'Freeform draft', hashtags: [], patternUsed: 'freeform' },
    ]);
    mockLlmDispatcherService.chatCompletion.mockResolvedValue({
      choices: [{ message: { content: 'Rewrite', role: 'assistant' } }],
    });

    const draft = await handler.execute(baseContext, { topic: 'AI hooks' });

    expect(() =>
      actionContractFor('skill.content-writing.execute').validateOutput(draft),
    ).not.toThrow();
  });
});
