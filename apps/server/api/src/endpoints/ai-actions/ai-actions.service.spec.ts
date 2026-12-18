import { PromptsService } from '@api/collections/prompts/services/prompts.service';
import { AiActionsService } from '@api/endpoints/ai-actions/ai-actions.service';
import {
  AiActionType,
  type ExecuteAiActionDto,
} from '@api/endpoints/ai-actions/dto/ai-action.dto';
import { AgentContextAssemblyService } from '@api/services/agent-context-assembly/agent-context-assembly.service';
import { AgentChatModelRegistryService } from '@api/services/agent-orchestrator/agent-chat-model-registry.service';
import { ByokService } from '@api/services/byok/byok.service';
import { HarnessGenerationService } from '@api/services/harness/harness-generation.service';
import { TextGenerationReceiptService } from '@api/services/harness/text-generation-receipt.service';
import { OpenRouterService } from '@api/services/integrations/openrouter/services/openrouter.service';
import { PromptEnhancementService } from '@api/services/prompt-enhancement/prompt-enhancement.service';
import { ByokProvider } from '@genfeedai/contracts';
import { LoggerService } from '@libs/logger/logger.service';
import {
  BadRequestException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';

describe('AiActionsService', () => {
  let service: AiActionsService;
  let contextAssemblyService: vi.Mocked<AgentContextAssemblyService>;
  let openRouterService: vi.Mocked<OpenRouterService>;
  let byokService: vi.Mocked<ByokService>;
  let loggerService: vi.Mocked<LoggerService>;
  let harness: { formatBrief: vi.Mock; resolveTextBrief: vi.Mock };
  let receipts: { build: vi.Mock };

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        PromptEnhancementService,
        {
          provide: AgentChatModelRegistryService,
          useValue: {
            resolveModelKey: vi.fn().mockResolvedValue('admin/default-text'),
          },
        },
        {
          provide: PromptsService,
          useValue: { findOne: vi.fn().mockResolvedValue(null) },
        },
        AiActionsService,
        {
          provide: AgentContextAssemblyService,
          useValue: {
            assembleContext: vi.fn().mockResolvedValue(null),
            buildSystemPrompt: vi.fn().mockReturnValue(''),
          },
        },
        {
          provide: OpenRouterService,
          useValue: {
            chatCompletion: vi.fn(),
          },
        },
        {
          provide: ByokService,
          useValue: {
            resolveApiKey: vi.fn(),
          },
        },
        {
          provide: HarnessGenerationService,
          useValue: {
            formatBrief: vi.fn().mockReturnValue('BRAND RULES'),
            resolveTextBrief: vi.fn().mockResolvedValue({ id: 'brief' }),
          },
        },
        {
          provide: TextGenerationReceiptService,
          useValue: {
            build: vi.fn().mockResolvedValue({ model: 'm', status: 'applied' }),
          },
        },
        {
          provide: LoggerService,
          useValue: {
            error: vi.fn(),
            log: vi.fn(),
          },
        },
      ],
    }).compile();

    service = module.get<AiActionsService>(AiActionsService);
    contextAssemblyService = module.get(AgentContextAssemblyService);
    openRouterService = module.get(OpenRouterService);
    byokService = module.get(ByokService);
    loggerService = module.get(LoggerService);
    harness = module.get(HarnessGenerationService);
    receipts = module.get(TextGenerationReceiptService);
  });

  it('should be defined', () => {
    expect(service).toBeDefined();
  });

  describe('execute', () => {
    describe('brand rules for copy actions', () => {
      const actor = { brandId: 'brand-1', userId: 'user-1' };
      const completion = {
        choices: [{ message: { content: 'Rewritten' } }],
        usage: { total_tokens: 10 },
      } as never;

      beforeEach(() => {
        byokService.resolveApiKey.mockResolvedValue(undefined);
        openRouterService.chatCompletion.mockResolvedValue(completion);
      });

      it('writes a rewrite against the brand brief and returns a receipt', async () => {
        const result = await service.execute(
          'org_123',
          { action: AiActionType.REWRITE, content: 'Draft' },
          actor,
        );

        const request = openRouterService.chatCompletion.mock.calls[0][0];
        expect(request.messages[0].content).toContain('BRAND RULES');
        expect(result.receipt).toEqual({ model: 'm', status: 'applied' });
        expect(result.notice).toBeUndefined();
      });

      it('says so when the default packs wrote it', async () => {
        harness.resolveTextBrief.mockResolvedValueOnce({
          receipts: { brandOs: 'none', fallback: 'default_packs' },
        });

        const result = await service.execute(
          'org_123',
          { action: AiActionType.REWRITE, content: 'Draft' },
          actor,
        );

        expect(result.notice).toContain("Genfeed's default style");
      });

      it('stops with a retryable error when no brief can be built', async () => {
        harness.resolveTextBrief.mockResolvedValueOnce(null);
        harness.formatBrief.mockReturnValueOnce('');

        await expect(
          service.execute(
            'org_123',
            { action: AiActionType.REWRITE, content: 'Draft' },
            actor,
          ),
        ).rejects.toThrow(ServiceUnavailableException);
        expect(openRouterService.chatCompletion).not.toHaveBeenCalled();
      });

      it('returns YouTube links without tracking parameters', async () => {
        openRouterService.chatCompletion.mockResolvedValue({
          ...(completion as object),
          choices: [
            {
              message: {
                content: 'Watch https://youtu.be/dQw4w9WgXcQ?utm_source=x',
              },
            },
          ],
        } as never);

        const result = await service.execute(
          'org_123',
          { action: AiActionType.REWRITE, content: 'Draft' },
          actor,
        );

        expect(result.result).toBe(
          'Watch https://www.youtube.com/watch?v=dQw4w9WgXcQ',
        );
      });

      it('leaves analysis actions without the brand brief', async () => {
        await service.execute(
          'org_123',
          { action: AiActionType.GRAMMAR_CHECK, content: 'Draft' },
          actor,
        );

        expect(harness.resolveTextBrief).not.toHaveBeenCalled();
        expect(receipts.build).not.toHaveBeenCalled();
      });
    });

    it('should throw BadRequestException for unknown action', async () => {
      const dto: ExecuteAiActionDto = {
        action: 'unknown_action' as never,
        content: 'test content',
      };

      await expect(service.execute('org_123', dto)).rejects.toThrow(
        BadRequestException,
      );
      await expect(service.execute('org_123', dto)).rejects.toThrow(
        'Unknown action type: unknown_action',
      );
    });

    it('assembles brand context with brandMemory + performancePatterns + recentPosts enabled (#3019)', async () => {
      const dto: ExecuteAiActionDto = {
        action: AiActionType.REWRITE,
        content: 'Test content',
      };

      byokService.resolveApiKey.mockResolvedValue(undefined);
      openRouterService.chatCompletion.mockResolvedValue({
        choices: [{ message: { content: 'Result' } }],
        usage: { total_tokens: 50 },
      } as never);

      await service.execute('org_123', dto);

      expect(contextAssemblyService.assembleContext).toHaveBeenCalledWith({
        layers: {
          brandGuidance: true,
          brandIdentity: true,
          brandMemory: true,
          performancePatterns: true,
          ragContext: true,
          recentPosts: true,
        },
        organizationId: 'org_123',
        query: 'Test content',
      });
    });

    it('should execute action without BYOK successfully', async () => {
      const dto: ExecuteAiActionDto = {
        action: AiActionType.REWRITE,
        content: 'Image description',
        context: { brand: 'TestBrand', tone: 'professional' },
      };

      byokService.resolveApiKey.mockResolvedValue(undefined);
      openRouterService.chatCompletion.mockResolvedValue({
        choices: [{ message: { content: 'Generated caption' } }],
        usage: { total_tokens: 100 },
      } as never);

      const result = await service.execute('org_123', dto);

      expect(byokService.resolveApiKey).toHaveBeenCalledWith(
        'org_123',
        ByokProvider.OPENROUTER,
      );
      expect(openRouterService.chatCompletion).toHaveBeenCalledWith(
        expect.objectContaining({
          max_tokens: 2000,
          messages: expect.arrayContaining([
            expect.objectContaining({ role: 'system' }),
            expect.objectContaining({ content: dto.content, role: 'user' }),
          ]),
          temperature: 0.7,
        }),
        undefined,
      );
      expect(result).toEqual({
        isByok: false,
        result: 'Generated caption',
        tokensUsed: 100,
      });
    });

    it('should execute action with BYOK API key', async () => {
      const dto: ExecuteAiActionDto = {
        action: AiActionType.HOOK_GENERATOR,
        content: 'Original hook',
      };

      byokService.resolveApiKey.mockResolvedValue({
        apiKey: 'sk-custom-key',
      } as never);
      openRouterService.chatCompletion.mockResolvedValue({
        choices: [{ message: { content: 'Improved hook text' } }],
        usage: { total_tokens: 150 },
      } as never);

      const result = await service.execute('org_456', dto);

      expect(openRouterService.chatCompletion).toHaveBeenCalledWith(
        expect.anything(),
        'sk-custom-key',
      );
      expect(result).toEqual({
        isByok: true,
        result: 'Improved hook text',
        tokensUsed: 150,
      });
    });

    it('should handle context variable replacement', async () => {
      const dto: ExecuteAiActionDto = {
        action: AiActionType.REWRITE,
        content: 'Test content',
        context: {
          brand: 'MyBrand',
          tone: 'casual',
        },
      };

      byokService.resolveApiKey.mockResolvedValue(undefined);
      openRouterService.chatCompletion.mockResolvedValue({
        choices: [{ message: { content: 'Result' } }],
        usage: { total_tokens: 50 },
      } as never);

      await service.execute('org_123', dto);

      const callArgs = openRouterService.chatCompletion.mock.calls[0][0];
      const systemMessage = callArgs.messages.find(
        (m: { role: string }) => m.role === 'system',
      );
      expect(systemMessage).toBeDefined();
    });

    it('names the target language in the translate prompt', async () => {
      byokService.resolveApiKey.mockResolvedValue(undefined);
      openRouterService.chatCompletion.mockResolvedValue({
        choices: [{ message: { content: 'Hola' } }],
        usage: { total_tokens: 50 },
      } as never);

      await service.execute('org_123', {
        action: AiActionType.TRANSLATE,
        content: 'Hello',
        context: { language: 'Spanish' },
      });

      const systemPrompt = String(
        openRouterService.chatCompletion.mock.calls[0][0].messages.find(
          (message: { role: string }) => message.role === 'system',
        )?.content,
      );
      expect(systemPrompt).toContain('Translate this text into Spanish.');
      expect(systemPrompt).not.toContain('{{');
    });

    it('holds add-hashtags to the limit of the channel it is for', async () => {
      byokService.resolveApiKey.mockResolvedValue(undefined);
      openRouterService.chatCompletion.mockResolvedValue({
        choices: [{ message: { content: '#run #fit' } }],
        usage: { total_tokens: 50 },
      } as never);

      await service.execute('org_123', {
        action: AiActionType.ADD_HASHTAGS,
        content: 'Morning run',
        context: { platform: 'instagram' },
      });

      const callArgs = openRouterService.chatCompletion.mock.calls[0][0];
      const systemMessage = callArgs.messages.find(
        (m: { role: string }) => m.role === 'system',
      );
      expect(systemMessage?.content).toContain('at most 5 relevant hashtags');
      expect(systemMessage?.content).not.toContain('5-10');
    });

    it('should trim whitespace from result', async () => {
      const dto: ExecuteAiActionDto = {
        action: AiActionType.REWRITE,
        content: 'Test',
      };

      byokService.resolveApiKey.mockResolvedValue(undefined);
      openRouterService.chatCompletion.mockResolvedValue({
        choices: [{ message: { content: '  Trimmed result  \n' } }],
        usage: { total_tokens: 75 },
      } as never);

      const result = await service.execute('org_123', dto);

      expect(result.result).toBe('Trimmed result');
    });

    it('delegates Enhance to the shared core while preserving assembled context and BYOK', async () => {
      const dto: ExecuteAiActionDto = {
        action: AiActionType.ENHANCE_PROMPT,
        content: 'Original',
        context: { category: 'MODELS_PROMPT_IMAGE' },
      };
      contextAssemblyService.assembleContext.mockResolvedValue({
        brand: {},
      } as never);
      contextAssemblyService.buildSystemPrompt.mockReturnValue(
        'Existing brand preamble',
      );
      byokService.resolveApiKey.mockResolvedValue({
        apiKey: 'byok-fixture',
      } as never);
      openRouterService.chatCompletion.mockResolvedValue({
        choices: [{ message: { content: 'Enhanced' } }],
        usage: { total_tokens: 12 },
      } as never);
      const result = await service.execute('org_123', dto);
      expect(result).toEqual({
        result: 'Enhanced',
        tokensUsed: 12,
        isByok: true,
      });
      expect(openRouterService.chatCompletion).toHaveBeenCalledWith(
        expect.objectContaining({
          model: 'admin/default-text',
          messages: [
            expect.objectContaining({
              content: expect.stringContaining('Existing brand preamble'),
            }),
            { content: 'Original', role: 'user' },
          ],
        }),
        'byok-fixture',
      );
    });

    it('includes cinematography lexicon guidance for enhance-prompt', async () => {
      const dto: ExecuteAiActionDto = {
        action: AiActionType.ENHANCE_PROMPT,
        content: 'shot from above, moody',
        context: { category: 'MODELS_PROMPT_IMAGE' },
      };

      byokService.resolveApiKey.mockResolvedValue(undefined);
      openRouterService.chatCompletion.mockResolvedValue({
        choices: [{ message: { content: 'high-angle shot, low-key' } }],
        usage: { total_tokens: 40 },
      } as never);

      await service.execute('org_123', dto);

      const callArgs = openRouterService.chatCompletion.mock.calls[0][0];
      const systemMessage = callArgs.messages.find(
        (message: { role: string }) => message.role === 'system',
      );
      expect(systemMessage?.content).toContain('Cinematography vocabulary');
      expect(systemMessage?.content).toContain('high-angle shot');
    });

    it('omits cinematography lexicon guidance for text-only enhance-prompt categories', async () => {
      const dto: ExecuteAiActionDto = {
        action: AiActionType.ENHANCE_PROMPT,
        content: 'rewrite this caption',
        context: { category: 'ARTICLE' },
      };

      byokService.resolveApiKey.mockResolvedValue(undefined);
      openRouterService.chatCompletion.mockResolvedValue({
        choices: [{ message: { content: 'rewritten caption' } }],
        usage: { total_tokens: 20 },
      } as never);

      await service.execute('org_123', dto);

      const callArgs = openRouterService.chatCompletion.mock.calls[0][0];
      const systemMessage = callArgs.messages.find(
        (message: { role: string }) => message.role === 'system',
      );
      expect(systemMessage?.content).not.toContain('Cinematography vocabulary');
    });

    it('should handle empty response content', async () => {
      const dto: ExecuteAiActionDto = {
        action: AiActionType.REWRITE,
        content: 'Test',
      };

      byokService.resolveApiKey.mockResolvedValue(undefined);
      openRouterService.chatCompletion.mockResolvedValue({
        choices: [{ message: { content: null } }],
        usage: { total_tokens: 10 },
      } as never);

      const result = await service.execute('org_123', dto);

      expect(result.result).toBe('');
    });

    it('should log and rethrow errors from OpenRouter', async () => {
      const dto: ExecuteAiActionDto = {
        action: AiActionType.REWRITE,
        content: 'Test',
      };

      const error = {
        message: 'API rate limit exceeded',
        response: {
          status: 429,
          statusText: 'Too Many Requests',
        },
      };

      byokService.resolveApiKey.mockResolvedValue(undefined);
      openRouterService.chatCompletion.mockRejectedValue(error);

      await expect(service.execute('org_789', dto)).rejects.toThrow();

      expect(loggerService.error).toHaveBeenCalledWith(
        'AiActionsService.execute failed for org=org_789 action=rewrite',
        {
          message: 'API rate limit exceeded',
          status: 429,
          statusText: 'Too Many Requests',
        },
      );
    });

    it('should handle non-standard errors', async () => {
      const dto: ExecuteAiActionDto = {
        action: AiActionType.REWRITE,
        content: 'Test',
      };

      byokService.resolveApiKey.mockResolvedValue(undefined);
      openRouterService.chatCompletion.mockRejectedValue('string error');

      await expect(service.execute('org_999', dto)).rejects.toBe(
        'string error',
      );

      expect(loggerService.error).toHaveBeenCalledWith(
        expect.stringContaining('AiActionsService.execute failed'),
        expect.objectContaining({
          message: 'Unknown error',
        }),
      );
    });
  });
});
