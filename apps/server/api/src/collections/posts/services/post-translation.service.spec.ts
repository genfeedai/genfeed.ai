import { CreditsUtilsService } from '@api/collections/credits/services/credits.utils.service';
import { PostTranslationService } from '@api/collections/posts/services/post-translation.service';
import { PostsService } from '@api/collections/posts/services/posts.service';
import { NotFoundException } from '@api/exceptions/not-found.exception';
import { OpenRouterService } from '@api/services/integrations/openrouter/services/openrouter.service';
import { Platform, TargetExecutionState } from '@genfeedai/contracts';
import { LoggerService } from '@libs/logger/logger.service';
import { ConflictException, ServiceUnavailableException } from '@nestjs/common';
import { Test } from '@nestjs/testing';

interface TranslatedPost {
  description: string;
  id: string;
  label: string;
  thumbnailText: string;
}

const params = {
  languages: ['fr' as const],
  organizationId: 'org_1',
  postId: 'post_1',
  userId: 'user_1',
};

const source = {
  brandId: 'brand_1',
  category: 'TEXT',
  credentialId: 'credential_1',
  description: 'We shipped it. https://genfeed.ai @genfeed #launch',
  groupId: 'group_1',
  id: 'post_1',
  ingredients: [{ category: 'IMAGE', id: 'image_1' }],
  label: 'Launch',
  language: null,
  order: 0,
  organizationId: 'org_1',
  parentId: null,
  platform: Platform.TWITTER,
  targetSettings: {},
  timezone: 'Europe/Malta',
};

const reply = {
  ...source,
  description: 'More below.',
  id: 'post_2',
  ingredients: [{ category: 'VIDEO', id: 'video_1' }],
  label: '',
  order: 1,
  parentId: 'post_1',
  threadDelayMinutes: 5,
};

function completion(posts: TranslatedPost[]) {
  return { choices: [{ message: { content: JSON.stringify({ posts }) } }] };
}

describe('PostTranslationService', () => {
  let service: PostTranslationService;
  let saved: Array<Record<string, unknown>>;
  const postsService = {
    create: vi.fn(),
    findOne: vi.fn(),
    getFullThread: vi.fn(),
    remove: vi.fn(),
  };
  const openRouterService = { chatCompletion: vi.fn() };
  const creditsUtilsService = {
    checkOrganizationCreditsAvailable: vi.fn(),
    getOrganizationCreditsBalance: vi.fn(),
  };

  beforeEach(async () => {
    vi.resetAllMocks();
    saved = [];
    creditsUtilsService.checkOrganizationCreditsAvailable.mockResolvedValue(
      true,
    );
    postsService.getFullThread.mockResolvedValue([source]);
    postsService.create.mockImplementation(
      async (input: Record<string, unknown>) => {
        const draft = { ...input, id: `draft_${saved.length + 1}` };
        saved.push(draft);
        return draft;
      },
    );
    openRouterService.chatCompletion.mockImplementation(
      async ({ messages }: { messages: Array<{ content: string }> }) => {
        const language = /code "(\w+)"/.exec(messages[0].content)?.[1];
        const { posts } = JSON.parse(messages[1].content) as {
          posts: TranslatedPost[];
        };
        const mark = (text: string) => (text ? `[${language}] ${text}` : '');
        return completion(
          posts.map((post) => ({
            description: mark(post.description),
            id: post.id,
            label: mark(post.label),
            thumbnailText: mark(post.thumbnailText),
          })),
        );
      },
    );

    const module = await Test.createTestingModule({
      providers: [
        PostTranslationService,
        { provide: PostsService, useValue: postsService },
        { provide: OpenRouterService, useValue: openRouterService },
        { provide: CreditsUtilsService, useValue: creditsUtilsService },
        {
          provide: LoggerService,
          useValue: {
            debug: vi.fn(),
            error: vi.fn(),
            log: vi.fn(),
            warn: vi.fn(),
          },
        },
      ],
    }).compile();
    service = module.get(PostTranslationService);
  });

  it('saves one linked draft per language and charges each one', async () => {
    const result = await service.translate({
      ...params,
      languages: ['fr', 'ja'],
    });

    expect(saved.map((draft) => draft.language).sort()).toEqual(['fr', 'ja']);
    expect(saved.find((draft) => draft.language === 'fr')).toMatchObject({
      brandId: 'brand_1',
      credentialId: 'credential_1',
      description: `[fr] ${source.description}`,
      ingredients: ['image_1'],
      label: '[fr] Launch',
      originalPostId: 'post_1',
      platform: Platform.TWITTER,
      targetExecutionState: TargetExecutionState.DRAFT,
      timezone: 'Europe/Malta',
    });
    expect(saved.every((draft) => !('groupId' in draft))).toBe(true);
    expect(result).toMatchObject({ creditCost: 2, failedLanguages: [] });
  });

  it('rebuilds a whole thread with its media and timing', async () => {
    postsService.getFullThread.mockResolvedValue([
      source,
      { ...reply, ingredients: undefined },
    ]);
    postsService.findOne.mockResolvedValue(reply);

    const result = await service.translate(params);

    expect(result.drafts.map((draft) => draft.id)).toEqual(['draft_1']);
    expect(saved[1]).toMatchObject({
      description: '[fr] More below.',
      ingredients: ['video_1'],
      label: 'Untitled',
      order: 1,
      originalPostId: 'post_2',
      parentId: 'draft_1',
      threadDelayMinutes: 5,
    });
  });

  it('translates the text on a video thumbnail', async () => {
    postsService.getFullThread.mockResolvedValue([
      {
        ...source,
        platform: Platform.YOUTUBE,
        targetSettings: { playlistId: 'list_1', thumbnailText: 'Watch this' },
      },
    ]);

    await service.translate(params);

    expect(saved[0].targetSettings).toEqual({
      playlistId: 'list_1',
      thumbnailText: '[fr] Watch this',
    });
  });

  it('keeps a translation over the channel limit and flags it', async () => {
    const long = 'é'.repeat(25_001);
    openRouterService.chatCompletion.mockResolvedValue(
      completion([
        { description: long, id: 'post_1', label: 'Titre', thumbnailText: '' },
      ]),
    );

    await service.translate(params);

    expect(saved[0].description).toBe(long);
    expect(saved[0].targetValidationIssues).not.toEqual([]);
  });

  it.each([
    ['a missing post', []],
    [
      'an untranslated caption',
      [{ description: '', id: 'post_1', label: 'Titre', thumbnailText: '' }],
    ],
    [
      'an unknown post',
      [
        { description: 'a', id: 'other', label: 'b', thumbnailText: '' },
        { description: 'a', id: 'post_1', label: 'b', thumbnailText: '' },
      ],
    ],
  ])('saves nothing when the model returns %s', async (_case, posts) => {
    openRouterService.chatCompletion.mockResolvedValue(completion(posts));

    await expect(service.translate(params)).rejects.toBeInstanceOf(
      ServiceUnavailableException,
    );
    expect(saved).toEqual([]);
  });

  it('returns and charges only the languages that were saved', async () => {
    const translate = openRouterService.chatCompletion.getMockImplementation();
    openRouterService.chatCompletion.mockImplementation(async (input) => {
      if (input.messages[0].content.includes('"de"')) {
        throw new Error('provider down');
      }
      return translate?.(input);
    });

    const result = await service.translate({
      ...params,
      languages: ['fr', 'de'],
    });

    expect(saved.map((draft) => draft.language)).toEqual(['fr']);
    expect(result).toMatchObject({ creditCost: 1, failedLanguages: ['de'] });
  });

  it('gives the reason when a content agent has no post left', async () => {
    postsService.create.mockRejectedValue(
      new ConflictException('This agent has made its post for today.'),
    );

    await expect(
      service.translate({ ...params, languages: ['fr', 'ja'] }),
    ).rejects.toThrow('This agent has made its post for today.');
  });

  it('removes the drafts of a thread that could not be completed', async () => {
    postsService.getFullThread.mockResolvedValue([source, reply]);
    postsService.findOne.mockResolvedValue(reply);
    postsService.create
      .mockResolvedValueOnce({ id: 'draft_root' })
      .mockRejectedValueOnce(new Error('write failed'));

    await expect(service.translate(params)).rejects.toBeInstanceOf(
      ServiceUnavailableException,
    );
    expect(postsService.remove).toHaveBeenCalledWith('draft_root');
  });

  it("does not find another organization's post", async () => {
    postsService.getFullThread.mockResolvedValue([]);

    await expect(service.translate(params)).rejects.toBeInstanceOf(
      NotFoundException,
    );
  });

  it.each([
    ['the language it is already in', [{ ...source, language: 'fr' }]],
    ['no text', [{ ...source, description: '', label: '' }]],
    ['too much text', [{ ...source, description: 'a'.repeat(20_001) }]],
    [
      'too many posts',
      Array.from({ length: 26 }, (_, index) => ({
        ...source,
        id: `post_${index}`,
      })),
    ],
  ])('rejects a post with %s before calling the model', async (_c, thread) => {
    postsService.getFullThread.mockResolvedValue(thread);

    await expect(service.translate(params)).rejects.toMatchObject({
      status: 400,
    });
    expect(openRouterService.chatCompletion).not.toHaveBeenCalled();
  });

  it('checks the balance before calling the model', async () => {
    creditsUtilsService.checkOrganizationCreditsAvailable.mockResolvedValue(
      false,
    );
    creditsUtilsService.getOrganizationCreditsBalance.mockResolvedValue(0);

    await expect(service.translate(params)).rejects.toThrow();
    expect(openRouterService.chatCompletion).not.toHaveBeenCalled();
    expect(saved).toEqual([]);
  });
});
