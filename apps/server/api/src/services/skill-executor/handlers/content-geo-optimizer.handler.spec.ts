import { InsufficientCreditsException } from '@api/exceptions/business-logic.exception';
import { AgentChatModelRegistryService } from '@api/services/agent-orchestrator/agent-chat-model-registry.service';
import { LlmDispatcherService } from '@api/services/integrations/llm/llm-dispatcher.service';
import { LlmStructuredOutputError } from '@api/services/integrations/llm/llm-structured-output.error';
import { ContentGeoOptimizerHandler } from '@api/services/skill-executor/handlers/content-geo-optimizer.handler';
import { SkillBrandBriefService } from '@api/services/skill-executor/skill-brand-brief.service';
import { createSkillChargeLedger } from '@api/services/skill-executor/skill-charge.fixture';
import { SkillChargeService } from '@api/services/skill-executor/skill-charge.service';
import { GENERATE_CONTENT_TEXT_CREDITS } from '@genfeedai/contracts/constants';
import { LoggerService } from '@libs/logger/logger.service';
import { ServiceUnavailableException } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import { beforeEach, describe, expect, it, vi } from 'vitest';

describe('ContentGeoOptimizerHandler', () => {
  let handler: ContentGeoOptimizerHandler;

  const mockLlmDispatcherService = {
    completeStructured: vi.fn(),
  };

  const mockLoggerService = {
    warn: vi.fn(),
  };

  const mockSkillBrandBriefService = {
    resolve: vi.fn(),
  };

  const mockAgentChatModelRegistryService = {
    getCheapestSelectableKey: vi.fn(() => 'gpt-5.4-mini'),
    isTrustedSelectableKey: vi.fn(async () => true),
  };

  const baseContext = {
    brandId: 'brand-id',
    brandVoice: 'Evidence-led and plainspoken',
    organizationId: 'org-id',
    platforms: ['blog'],
    userId: 'owner-id',
    workloadId: 'run-1:step-1',
  };

  let ledger: ReturnType<typeof createSkillChargeLedger>;

  async function createHandler(
    options: Parameters<typeof createSkillChargeLedger>[0] = {},
  ) {
    ledger = createSkillChargeLedger(options);
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        ContentGeoOptimizerHandler,
        { provide: LlmDispatcherService, useValue: mockLlmDispatcherService },
        { provide: LoggerService, useValue: mockLoggerService },
        {
          provide: AgentChatModelRegistryService,
          useValue: mockAgentChatModelRegistryService,
        },
        {
          provide: SkillBrandBriefService,
          useValue: mockSkillBrandBriefService,
        },
        { provide: SkillChargeService, useValue: ledger.skillCharge },
      ],
    }).compile();

    handler = module.get(ContentGeoOptimizerHandler);
  }

  beforeEach(async () => {
    vi.clearAllMocks();
    mockSkillBrandBriefService.resolve.mockResolvedValue(
      'Brand brief: evidence-led and plainspoken. Guardrails: no hype claims.',
    );
    await createHandler();
  });

  it('returns a GEO scorecard and FAQ JSON-LD with LLM rewrite output', async () => {
    mockLlmDispatcherService.completeStructured.mockResolvedValue({
      rewrittenContent:
        '## Direct answer\n\nGEO-ready content gives answer engines short, source-backed answer blocks.',
      suggestions: ['Add author credentials.'],
    });

    const result = await handler.execute(baseContext, {
      content:
        '## How does GEO work?\n\nGEO-ready content gives answer engines concise answers in 2026. https://example.com/source',
      faq: [
        {
          answer: 'Use concise answer blocks and source URLs.',
          question: 'How do I optimize for answer engines?',
        },
      ],
      sources: ['https://example.com/source'],
      title: 'GEO Optimization Guide',
      url: 'https://example.com/geo',
    });

    expect(result.skillSlug).toBe('content-geo-optimizer');
    expect(result.type).toBe('text');
    expect(result.content).toContain('## Direct answer');
    expect(result.metadata.llmApplied).toBe(true);
    expect(result.metadata.schemaType).toBe('FAQPage');
    expect(result.metadata.geoScorecard).toMatchObject({
      rating: expect.any(String),
      score: expect.any(Number),
    });
    expect(result.metadata.jsonLd).toMatchObject({
      '@context': 'https://schema.org',
      '@type': 'FAQPage',
      mainEntity: [
        expect.objectContaining({
          '@type': 'Question',
          name: 'How do I optimize for answer engines?',
        }),
      ],
    });
  });

  it('rewrites against the harness brief for the content title', async () => {
    mockLlmDispatcherService.completeStructured.mockResolvedValue({
      rewrittenContent: '## Direct answer\n\nShort answer.',
      suggestions: [],
    });

    await handler.execute(
      { ...baseContext, userId: 'user-1' },
      { content: 'GEO content should answer the user clearly.', title: 'GEO' },
    );

    expect(mockSkillBrandBriefService.resolve).toHaveBeenCalledWith(
      expect.objectContaining({ brandId: 'brand-id', userId: 'user-1' }),
      { contentType: 'article', topic: 'GEO' },
    );
    const [request] = mockLlmDispatcherService.completeStructured.mock.calls[0];
    expect(request.messages[1].content).toContain(
      'Guardrails: no hype claims.',
    );
    expect(request.messages[1].content).not.toContain(
      'Evidence-led and plainspoken',
    );
  });

  it('fails with a 503 instead of the deterministic fallback when the brand brief is unavailable', async () => {
    mockSkillBrandBriefService.resolve.mockRejectedValue(
      new ServiceUnavailableException('Brand context could not be loaded'),
    );

    await expect(
      handler.execute(baseContext, {
        content: 'GEO content should answer the user clearly.',
        title: 'GEO',
      }),
    ).rejects.toBeInstanceOf(ServiceUnavailableException);
    expect(mockLlmDispatcherService.completeStructured).not.toHaveBeenCalled();
  });

  it('falls back deterministically and emits Article JSON-LD when the LLM fails', async () => {
    mockLlmDispatcherService.completeStructured.mockRejectedValue(
      new Error('provider unavailable'),
    );

    const result = await handler.execute(baseContext, {
      authorName: 'Genfeed',
      content: 'GEO content should answer the user clearly. It needs sources.',
      datePublished: '2026-06-28',
      title: 'GEO Content',
    });

    expect(result.content).toContain('## Direct answer: GEO Content');
    expect(result.metadata.llmApplied).toBe(false);
    expect(result.metadata.schemaType).toBe('Article');
    expect(result.metadata.jsonLd).toMatchObject({
      '@type': 'Article',
      author: { '@type': 'Person', name: 'Genfeed' },
      headline: 'GEO Content',
    });
    expect(mockLoggerService.warn).toHaveBeenCalledWith(
      'content-geo-optimizer LLM call failed, using fallback',
      expect.objectContaining({ error: expect.any(Error) }),
    );
  });

  it('emits HowTo JSON-LD for step-based GEO output', async () => {
    mockLlmDispatcherService.completeStructured.mockResolvedValue({
      rewrittenContent: 'Step-by-step answer engine optimization, rewritten.',
      suggestions: [],
    });

    const result = await handler.execute(baseContext, {
      content: 'Step-by-step answer engine optimization.',
      steps: ['Write a direct answer.', 'Add JSON-LD.'],
      title: 'Optimize for answer engines',
    });

    expect(result.metadata.schemaType).toBe('HowTo');
    expect(result.metadata.jsonLd).toMatchObject({
      '@type': 'HowTo',
      step: [
        expect.objectContaining({
          position: 1,
          text: 'Write a direct answer.',
        }),
        expect.objectContaining({ position: 2, text: 'Add JSON-LD.' }),
      ],
    });
  });

  it('asks the dispatcher for the GEO schema instead of prompting for JSON', async () => {
    mockLlmDispatcherService.completeStructured.mockResolvedValue({
      rewrittenContent: '## Direct answer\n\nRewritten.',
      suggestions: [],
    });

    await handler.execute(baseContext, { content: 'Some GEO content.' });

    expect(mockLlmDispatcherService.completeStructured).toHaveBeenCalledWith(
      expect.objectContaining({ schemaName: 'content_geo_optimization' }),
      'org-id',
    );
    const [params] = mockLlmDispatcherService.completeStructured.mock
      .calls[0] as [{ messages: Array<{ content: string }> }];
    expect(params.messages[0].content).not.toContain('Return only JSON');
    expect(params.messages[1].content).not.toContain('exact JSON shape');
  });

  it('keeps the source content when the model misses the schema twice', async () => {
    mockLlmDispatcherService.completeStructured.mockRejectedValue(
      new LlmStructuredOutputError('content_geo_optimization', [
        {
          code: 'too_small',
          message: 'expected >= 1',
          path: 'rewrittenContent',
        },
      ]),
    );

    const result = await handler.execute(baseContext, {
      content: 'GEO content should answer the user clearly.',
      title: 'GEO Content',
    });

    expect(result.metadata.llmApplied).toBe(false);
    expect(mockLoggerService.warn).toHaveBeenCalled();
  });

  it('requires source content', async () => {
    await expect(handler.execute(baseContext, {})).rejects.toThrow(
      'content-geo-optimizer requires content',
    );
  });

  describe('charge', () => {
    const article = { content: 'Some GEO content.' };

    it('charges one text price for a rewrite', async () => {
      mockLlmDispatcherService.completeStructured.mockResolvedValue({
        rewrittenContent: 'Clear answer first.',
      });

      await handler.execute(baseContext, article);

      expect(ledger.charges).toEqual([GENERATE_CONTENT_TEXT_CREDITS]);
      expect(ledger.heldCredits()).toBe(0);
    });

    it('does not charge the fallback used when the model fails', async () => {
      mockLlmDispatcherService.completeStructured.mockRejectedValue(
        new Error('provider down'),
      );

      const result = await handler.execute(baseContext, article);

      expect(result.metadata.llmApplied).toBe(false);
      expect(ledger.charges).toEqual([]);
      expect(ledger.heldCredits()).toBe(0);
    });

    it('refuses before the model call when the balance is too low', async () => {
      await createHandler({ balance: 0 });

      await expect(
        handler.execute(baseContext, article),
      ).rejects.toBeInstanceOf(InsufficientCreditsException);
      expect(
        mockLlmDispatcherService.completeStructured,
      ).not.toHaveBeenCalled();
    });
  });
});
