import { runWithActionOrigin } from '@api/index';
import type { ToolExecutionContext } from '@api/services/agent-orchestrator/tools/agent-tool-executor.service';
import { AgentTranslatePostToolHandler } from '@api/services/agent-orchestrator/tools/agent-translate-post-tool-handler.service';
import { ActionOrigin } from '@genfeedai/contracts';
import {
  ConflictException,
  ForbiddenException,
  UnprocessableEntityException,
} from '@nestjs/common';

type HandlerArguments = ConstructorParameters<
  typeof AgentTranslatePostToolHandler
>;

const context = {
  organizationId: 'org-1',
  userId: 'user-1',
} as ToolExecutionContext;

function createHandler() {
  const postsService = {
    findOneSelect: vi.fn().mockResolvedValue({ brandId: 'brand-1' }),
  };
  const loggerService = { error: vi.fn() };
  const scope = { assertBrandAuthorized: vi.fn().mockResolvedValue(undefined) };
  const translation = {
    translate: vi.fn().mockResolvedValue({
      creditCost: 2,
      drafts: [
        { id: 'post-es', language: 'es' },
        { id: 'post-ja', language: 'ja' },
      ],
      failedLanguages: ['de'],
    }),
  };
  const credits = {
    deductCreditsFromOrganization: vi.fn().mockResolvedValue(undefined),
  };
  const handler = new AgentTranslatePostToolHandler(
    postsService as unknown as HandlerArguments[0],
    loggerService as unknown as HandlerArguments[1],
    scope as unknown as HandlerArguments[2],
    translation as unknown as HandlerArguments[3],
    credits as unknown as HandlerArguments[4],
  );
  const run = (params: Record<string, unknown>) =>
    runWithActionOrigin({ origin: ActionOrigin.MCP }, () =>
      handler.translatePost(params, context),
    );
  return {
    credits,
    handler,
    loggerService,
    postsService,
    run,
    scope,
    translation,
  };
}

const params = { languages: ['es', 'ja', 'de'], postId: 'post-1' };

describe('AgentTranslatePostToolHandler', () => {
  it('returns the saved drafts and charges only for them', async () => {
    const f = createHandler();

    await expect(f.run(params)).resolves.toEqual({
      creditsUsed: 2,
      data: {
        drafts: [
          { id: 'post-es', language: 'es' },
          { id: 'post-ja', language: 'ja' },
        ],
        failedLanguages: ['de'],
        sourcePostId: 'post-1',
        status: 'draft',
      },
      isBillingDelegated: true,
      success: true,
    });
    expect(
      f.credits.deductCreditsFromOrganization.mock.calls[0]?.slice(0, 3),
    ).toEqual(['org-1', 'user-1', 2]);
  });

  it('reads the source post inside the caller organization only', async () => {
    const f = createHandler();
    f.postsService.findOneSelect.mockResolvedValue(null);

    const result = await f.run(params);

    expect(f.postsService.findOneSelect.mock.calls[0]?.[0]).toEqual({
      id: 'post-1',
      isDeleted: false,
      organizationId: 'org-1',
    });
    expect(result).toEqual({
      creditsUsed: 0,
      error: 'Post post-1 not found',
      success: false,
    });
    expect(f.translation.translate).not.toHaveBeenCalled();
  });

  it('refuses a post whose brand the caller cannot use', async () => {
    const f = createHandler();
    f.scope.assertBrandAuthorized.mockRejectedValue(
      new ForbiddenException('Brand access denied'),
    );

    await expect(f.run(params)).resolves.toMatchObject({
      error: 'Brand access denied',
      success: false,
    });
    expect(f.translation.translate).not.toHaveBeenCalled();
  });

  it('still requires a validated scope outside the MCP', async () => {
    const f = createHandler();

    const result = await f.handler.translatePost(params, context);

    expect(result.success).toBe(false);
    expect(f.translation.translate).not.toHaveBeenCalled();
  });

  it.each([
    { languages: ['es'] },
    { postId: 'post-1' },
    { languages: [], postId: 'post-1' },
    { languages: ['klingon'], postId: 'post-1' },
  ])('refuses %o before reading anything', async (invalid) => {
    const f = createHandler();

    const result = await f.run(invalid);

    expect(result).toMatchObject({ creditsUsed: 0, success: false });
    expect(f.postsService.findOneSelect).not.toHaveBeenCalled();
  });

  it.each([
    new UnprocessableEntityException('This post has no text to translate.'),
    new ConflictException('This agent has made its post for today.'),
  ])('passes on the reason "$message" and charges nothing', async (refusal) => {
    const f = createHandler();
    f.translation.translate.mockRejectedValue(refusal);

    await expect(f.run(params)).resolves.toEqual({
      creditsUsed: 0,
      error: refusal.message,
      success: false,
    });
    expect(f.credits.deductCreditsFromOrganization).not.toHaveBeenCalled();
  });

  it('hides an internal failure and logs it', async () => {
    const f = createHandler();
    f.translation.translate.mockRejectedValue(
      new Error('connect ECONNREFUSED 10.0.0.4'),
    );

    const result = await f.run(params);

    expect(result.error).not.toContain('10.0.0.4');
    expect(f.loggerService.error).toHaveBeenCalled();
  });
});
