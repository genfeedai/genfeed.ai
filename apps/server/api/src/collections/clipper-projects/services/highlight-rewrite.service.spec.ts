import { NotFoundException } from '@api/exceptions/not-found.exception';
import {
  InternalServerErrorException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { HighlightRewriteService } from './highlight-rewrite.service';

describe('HighlightRewriteService', () => {
  const organizationId = 'org-1';
  let service: HighlightRewriteService;
  let mockOpenRouterService: {
    chatCompletion: ReturnType<typeof vi.fn>;
  };
  let mockClipperProjectsService: {
    findOne: ReturnType<typeof vi.fn>;
    patch: ReturnType<typeof vi.fn>;
  };
  let mockLoggerService: {
    error: ReturnType<typeof vi.fn>;
  };

  const mockProject = {
    id: 'project-1',
    highlights: [
      {
        clip_type: 'educational',
        end_time: 30,
        id: 'h1',
        start_time: 0,
        summary: 'This is a test script about how AI is changing the world.',
        tags: ['ai'],
        title: 'Test Highlight',
        virality_score: 75,
      },
      {
        clip_type: 'hook',
        end_time: 60,
        id: 'h2',
        start_time: 30,
        summary: '',
        tags: [],
        title: 'Another Highlight',
        virality_score: 60,
      },
    ],
    isDeleted: false,
  };

  beforeEach(() => {
    mockOpenRouterService = {
      chatCompletion: vi.fn().mockResolvedValue({
        choices: [
          {
            message: {
              content:
                'Stop scrolling. AI just changed everything. Here is why.',
            },
          },
        ],
      }),
    };

    mockClipperProjectsService = {
      findOne: vi.fn().mockResolvedValue(mockProject),
      patch: vi.fn().mockResolvedValue(undefined),
    };

    mockLoggerService = {
      error: vi.fn(),
    };

    service = new HighlightRewriteService(
      mockOpenRouterService as never,
      mockClipperProjectsService as never,
      mockLoggerService as never,
    );
  });

  it('returns rewritten script from LLM', async () => {
    const result = await service.rewrite(
      'project-1',
      'h1',
      organizationId,
      'tiktok',
      'hook',
    );

    expect(result.rewrittenScript).toBe(
      'Stop scrolling. AI just changed everything. Here is why.',
    );
    expect(result.originalScript).toBe(
      'This is a test script about how AI is changing the world.',
    );
    expect(mockOpenRouterService.chatCompletion).toHaveBeenCalledTimes(1);
  });

  it('persists rewrittenScript to highlight in DB', async () => {
    await service.rewrite('project-1', 'h1', organizationId, 'tiktok', 'hook');

    expect(mockClipperProjectsService.patch).toHaveBeenCalledWith(
      'project-1',
      expect.objectContaining({
        highlights: expect.arrayContaining([
          expect.objectContaining({
            id: 'h1',
            script: 'Stop scrolling. AI just changed everything. Here is why.',
          }),
        ]),
      }),
    );
  });

  it('uses correct platform in prompt', async () => {
    await service.rewrite(
      'project-1',
      'h1',
      organizationId,
      'linkedin',
      'educational',
    );

    const callArgs = mockOpenRouterService.chatCompletion.mock.calls[0][0];
    const prompt = callArgs.messages[0].content;

    expect(prompt).toContain('linkedin');
    expect(prompt).toContain('educational');
  });

  it('handles LLM error gracefully', async () => {
    mockOpenRouterService.chatCompletion.mockRejectedValue(
      new Error('LLM timeout'),
    );

    await expect(
      service.rewrite('project-1', 'h1', organizationId, 'tiktok', 'hook'),
    ).rejects.toThrow(InternalServerErrorException);

    expect(mockLoggerService.error).toHaveBeenCalled();
  });

  it('trims whitespace from response', async () => {
    mockOpenRouterService.chatCompletion.mockResolvedValue({
      choices: [
        {
          message: {
            content: '\n  Stop scrolling. AI just changed everything.  \n',
          },
        },
      ],
    });

    const result = await service.rewrite(
      'project-1',
      'h1',
      organizationId,
      'tiktok',
      'hook',
    );

    expect(result.rewrittenScript).toBe(
      'Stop scrolling. AI just changed everything.',
    );
  });

  it('handles missing originalScript', async () => {
    await expect(
      service.rewrite('project-1', 'h2', organizationId, 'tiktok', 'hook'),
    ).rejects.toThrow(NotFoundException);
  });

  it('scopes the project lookup to the current organization', async () => {
    await service.rewrite('project-1', 'h1', organizationId, 'tiktok', 'hook');

    expect(mockClipperProjectsService.findOne).toHaveBeenCalledWith({
      id: 'project-1',
      isDeleted: false,
      organizationId,
    });
  });

  it('preserves the missing project error', async () => {
    mockClipperProjectsService.findOne.mockResolvedValue(null);

    await expect(
      service.rewrite('project-1', 'h1', organizationId, 'tiktok', 'hook'),
    ).rejects.toThrow(NotFoundException);
  });

  it('preserves the missing highlight error', async () => {
    await expect(
      service.rewrite(
        'project-1',
        'missing-highlight',
        organizationId,
        'tiktok',
        'hook',
      ),
    ).rejects.toThrow(NotFoundException);
  });
});

describe('HighlightRewriteService brand rules', () => {
  const caller = { isApiKey: false, userId: 'user-1' };
  const project = {
    brandId: 'brand-1',
    highlights: [{ id: 'h1', summary: 'AI is changing the world.' }],
    id: 'project-1',
    isDeleted: false,
  };
  const harness = { formatBrief: vi.fn(), resolveTextBrief: vi.fn() };
  const openRouter = {
    chatCompletion: vi.fn().mockResolvedValue({
      choices: [{ message: { content: 'Rewritten.' } }],
    }),
  };
  const projects = { findOne: vi.fn(), patch: vi.fn() };
  const service = new HighlightRewriteService(
    openRouter as never,
    projects as never,
    { error: vi.fn() } as never,
    harness as never,
  );

  beforeEach(() => {
    vi.clearAllMocks();
    projects.findOne.mockResolvedValue(project);
    openRouter.chatCompletion.mockResolvedValue({
      choices: [{ message: { content: 'Rewritten.' } }],
    });
    harness.resolveTextBrief.mockResolvedValue({ id: 'brief' });
    harness.formatBrief.mockReturnValue('BRAND BRIEF: dry, concrete.');
  });

  const promptSent = () =>
    openRouter.chatCompletion.mock.calls[0][0].messages[0].content as string;

  it("writes against the project's brand brief, ahead of the rewrite rules", async () => {
    const result = await service.rewrite(
      'project-1',
      'h1',
      'org-1',
      'tiktok',
      'hook',
      caller,
    );

    expect(harness.resolveTextBrief).toHaveBeenCalledWith(
      expect.objectContaining({
        brandId: 'brand-1',
        contentType: 'script',
        organizationId: 'org-1',
        platform: 'tiktok',
        userId: 'user-1',
      }),
    );
    expect(promptSent().startsWith('BRAND BRIEF: dry, concrete.')).toBe(true);
    expect(promptSent()).toContain('the brand rules win');
    expect(result).not.toHaveProperty('notice');
  });

  it('says so when the default packs wrote it', async () => {
    harness.resolveTextBrief.mockResolvedValue({
      receipts: { brandOs: 'none', fallback: 'default_packs' },
    });

    const result = await service.rewrite(
      'project-1',
      'h1',
      'org-1',
      'tiktok',
      'hook',
      caller,
    );

    expect(result.notice).toContain("Genfeed's default style");
  });

  it('fails with a retryable 503 when no brief can be built', async () => {
    harness.formatBrief.mockReturnValue('  ');

    await expect(
      service.rewrite('project-1', 'h1', 'org-1', 'tiktok', 'hook', caller),
    ).rejects.toThrow(ServiceUnavailableException);
    expect(openRouter.chatCompletion).not.toHaveBeenCalled();
  });

  it('rewrites a project with no brand in the default style and says so', async () => {
    projects.findOne.mockResolvedValue({ ...project, brandId: null });

    const result = await service.rewrite(
      'project-1',
      'h1',
      'org-1',
      'tiktok',
      'hook',
      caller,
    );

    expect(harness.resolveTextBrief).not.toHaveBeenCalled();
    expect(result.notice).toContain('no brand');
  });
});
