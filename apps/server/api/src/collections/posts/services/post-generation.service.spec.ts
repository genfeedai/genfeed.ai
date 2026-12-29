import type { EnhancePostDto } from '@api/collections/posts/dto/enhance-post.dto';
import {
  type GenerateHooksDto,
  HookPlatform,
} from '@api/collections/posts/dto/generate-hooks.dto';
import { TweetTone } from '@api/collections/posts/dto/generate-tweets.dto';
import {
  BRAND,
  createPostGenerationWorld,
  MEMBER,
  NOW,
  ORG,
  PLATFORM_KEY,
  type PostGenerationWorld,
} from '@api/collections/posts/services/__tests__/post-generation.world.testing';
import type { Row } from '@api/shared/testing/in-memory-tables';
import {
  CredentialPlatform,
  PostFormat,
  PromptTemplateKey,
  SystemPromptKey,
  TargetExecutionState,
} from '@genfeedai/contracts';
import { API_KEY_ALLOWED_BRANDS_METADATA_KEY } from '@genfeedai/contracts/constants';
import {
  BadRequestException,
  ServiceUnavailableException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const MODEL = 'openai/picked';
const OWN_KEY = 'own-openrouter-key';
const dispatch = { modelKey: MODEL };
const identity = {
  brandId: BRAND,
  id: MEMBER,
  organizationId: ORG,
  userId: MEMBER,
};

let world: PostGenerationWorld;

beforeEach(() => {
  vi.useFakeTimers({ now: NOW, toFake: ['Date'] });
  world = createPostGenerationWorld();
});

afterEach(() => {
  vi.useRealTimers();
});

describe('rewriting a post', () => {
  const enhance = (
    post = world.seedPost('post-1'),
    dto: Partial<EnhancePostDto> = {},
  ) =>
    world.service.enhancePost(
      post,
      { prompt: 'Make it shorter', ...dto },
      { organizationId: ORG },
      dispatch,
    );

  it('saves the new text on that post only', async () => {
    world.seedPost('post-2');
    world.answer('Out on Friday.');

    expect(await enhance()).toMatchObject({
      description: 'Out on Friday.',
      id: 'post-1',
      targetExecutionState: TargetExecutionState.DRAFT,
    });
    expect(world.row('post', 'post-1').description).toBe('Out on Friday.');
    expect(world.row('post', 'post-2').description).toBe('We ship on Friday.');
  });

  it('hands a proposal back without saving it', async () => {
    world.answer('Out on Friday.');

    expect(await enhance(undefined, { isDraft: true })).toMatchObject({
      description: 'Out on Friday.',
      id: 'post-1',
      platform: CredentialPlatform.TWITTER,
    });
    expect(world.row('post', 'post-1').description).toBe('We ship on Friday.');
  });

  it('pauses a scheduled post until its new text is approved', async () => {
    world.seed('credential', {
      brandId: BRAND,
      id: 'cred-x',
      isConnected: true,
      organizationId: ORG,
      platform: CredentialPlatform.TWITTER,
    });
    const post = world.seedPost('post-1', {
      credentialId: 'cred-x',
      scheduledDate: new Date('2026-07-09T12:00:00.000Z'),
      targetExecutionState: TargetExecutionState.SCHEDULED,
    });
    world.answer('Out on Friday.');

    await enhance(post);

    expect(world.row('post', 'post-1')).toMatchObject({
      description: 'Out on Friday.',
      targetError: { code: 'publish_reapproval_required' },
      targetExecutionState: TargetExecutionState.PAUSED,
    });
  });

  it('leaves the post as it was when the provider fails', async () => {
    await expect(enhance()).rejects.toThrow('The provider is down');

    expect(world.row('post', 'post-1').description).toBe('We ship on Friday.');
  });
});

describe('writing the new text', () => {
  const rewrite = (
    post: Row = {},
    dto: Partial<EnhancePostDto> = {},
    byokApiKey?: string,
  ) =>
    world.service.enhanceDescription(
      {
        description: 'We ship on Friday.',
        platform: CredentialPlatform.TWITTER,
        ...post,
      },
      { prompt: 'Make it shorter', ...dto },
      { organizationId: ORG },
      { ...dispatch, byokApiKey },
    );

  describe('what the model is asked', () => {
    beforeEach(() => {
      world.answer('Out on Friday.');
    });

    it('gives it the post, the request and the channel', async () => {
      expect(await rewrite()).toBe('Out on Friday.');

      expect(world.requests).toHaveLength(1);
      const [{ user }] = world.requests;
      expect(user).toContain('Rewrite the twitter post below');
      expect(user).toContain('Current post:\nWe ship on Friday.');
      expect(user).toContain('Request:\nMake it shorter');
      expect(user).toContain('Tone: professional');
    });

    it('gives it the text as it was written, not escaped for HTML', async () => {
      const description = `Don't say "R&D" <3 = win`;
      const prompt = `Keep "R&D" & the <3`;

      await rewrite({ description }, { prompt });

      const [{ user }] = world.requests;
      expect(user).toContain(`Current post:\n${description}\n`);
      expect(user).toContain(`Request:\n${prompt}\n`);
    });

    it('writes in the tone that was picked', async () => {
      await rewrite({}, { tone: TweetTone.CASUAL });

      expect(world.requests[0].user).toContain(`Tone: ${TweetTone.CASUAL}`);
    });

    it('starts from nothing when the post has no text or channel', async () => {
      await rewrite({ description: null, platform: null });

      const [{ user }] = world.requests;
      expect(user).toContain('Rewrite the social media post below');
      expect(user).toContain('Current post:\n\nRequest:');
      expect(user).not.toContain('Length:');
    });

    it('runs the priced model on the key of the platform', async () => {
      await rewrite();

      expect(world.requests[0]).toMatchObject({
        key: PLATFORM_KEY,
        model: MODEL,
      });
    });

    it("runs on the organization's own key when it brought one", async () => {
      await rewrite({}, {}, OWN_KEY);

      expect(world.requests[0]).toMatchObject({ key: OWN_KEY, model: MODEL });
    });

    it('turns thinking off, so the budget goes to the text', async () => {
      await rewrite();

      expect(world.requests[0].reasoning).toEqual({ enabled: false });
    });

    it.each([
      ['a short post', 18, 3500],
      ['a post of 3,500 characters', 3500, 3500],
      ['a long post', 9000, 9000],
    ])('leaves room to rewrite %s whole', async (_name, length, maxTokens) => {
      await rewrite({ description: 'a'.repeat(length) });

      expect(world.requests[0].maxTokens).toBe(maxTokens);
    });

    it.each([
      ['twitter', SystemPromptKey.TWITTER],
      ['LinkedIn', SystemPromptKey.LINKEDIN],
      ['instagram', SystemPromptKey.INSTAGRAM],
      ['tiktok', SystemPromptKey.TIKTOK],
      ['youtube', SystemPromptKey.YOUTUBE],
      ['bluesky', SystemPromptKey.DEFAULT],
    ])('follows the house rules for %s', async (platform, key) => {
      for (const known of Object.values(SystemPromptKey))
        world.seedPrompt(known, `Rules of ${known}`);

      await rewrite({ platform });

      expect(world.requests[0].system).toBe(`Rules of ${key}`);
    });
  });

  it("follows the organization's own house rules", async () => {
    world.seedPrompt(SystemPromptKey.TWITTER, 'House rules');
    world.seedPrompt(SystemPromptKey.TWITTER, 'Our rules', ORG);
    world.answer('Out on Friday.');

    await rewrite();

    expect(world.requests[0].system).toBe('Our rules');
  });

  it('lets a model that takes a temperature write freely', async () => {
    world.answer('Out on Friday.');

    await world.service.enhanceDescription(
      { description: 'We ship on Friday.', platform: null },
      { prompt: 'Make it shorter' },
      { organizationId: ORG },
      { modelKey: 'deepseek/writer' },
    );

    expect(world.requests[0].temperature).toBe(0.8);
  });

  describe('the prompt it is asked with', () => {
    const KEY = PromptTemplateKey.POST_ENHANCEMENT;

    beforeEach(() => {
      world.answer('Out on Friday.');
    });

    it('uses the template of the platform', async () => {
      world.seedPrompt(KEY, 'House: {{currentDescription}} {{userRequest}}');

      await rewrite();

      expect(world.requests[0].user).toContain(
        'House: We ship on Friday. Make it shorter',
      );
      expect(world.warnings).toEqual([]);
    });

    it("prefers the organization's own template, never another one's", async () => {
      world.seedPrompt(KEY, 'House');
      world.seedPrompt(KEY, 'Foreign', 'org-2');
      world.seedPrompt(KEY, 'Ours', ORG);

      await rewrite();

      expect(world.requests[0].user.startsWith('Ours\n')).toBe(true);
    });

    it.each([
      ['switched off', { isActive: false }],
      ['deleted', { isDeleted: true }],
    ])(
      'writes with the built-in prompt when the template is %s',
      async (_name, columns) => {
        Object.assign(world.seedPrompt(KEY, 'House'), columns);

        expect(await rewrite()).toBe('Out on Friday.');

        expect(world.requests[0].user).toContain('Rewrite the twitter post');
        expect(world.warnings).toEqual([
          expect.stringContaining(`${KEY} is missing`),
        ]);
      },
    );

    it('is never wrapped in the general text template', async () => {
      world.seedPrompt(PromptTemplateKey.TEXT_DEFAULT, 'General');

      await rewrite();

      expect(world.requests[0].user).toContain('Rewrite the twitter post');
    });

    it('stops when the templates cannot be read', async () => {
      world.world.onQuery = (_statement, { where }) => {
        if ((where as Row).key === KEY) throw new Error('database unavailable');
      };

      await expect(rewrite()).rejects.toThrow('database unavailable');
      expect(world.requests).toEqual([]);
    });
  });

  describe('the length of the answer', () => {
    const inThread = { parentId: 'post-root' };
    const X_RULE = '280 characters max as X counts them';

    it('returns the text without the space around it', async () => {
      world.answer('  Out on Friday.\n');

      expect(await rewrite()).toBe('Out on Friday.');
    });

    it('refuses an answer without text', async () => {
      world.answer('  \n');

      await expect(rewrite()).rejects.toThrow(
        new ServiceUnavailableException(
          'The AI returned no text for this rewrite. Try again.',
        ),
      );
      expect(world.requests).toHaveLength(1);
      expect(world.warnings).toContainEqual(expect.stringContaining(MODEL));
    });

    it('lets a stand-alone X post run long and names no number', async () => {
      world.answer('a'.repeat(900));

      expect(await rewrite({ format: PostFormat.STANDARD })).toHaveLength(900);
      expect(world.requests).toHaveLength(1);
      expect(world.requests[0].user).toContain(
        'whatever length the idea needs',
      );
      expect(world.requests[0].user).not.toContain('characters max');
    });

    it.each([
      ['a reply in a thread', inThread],
      ['the first post of a thread', { format: PostFormat.THREAD }],
    ])('holds %s to 280 characters', async (_name, post) => {
      world.answer('a'.repeat(281), 'b'.repeat(280));

      expect(await rewrite(post)).toBe('b'.repeat(280));

      expect(world.requests[0].user).toContain(X_RULE);
      expect(world.requests).toHaveLength(2);
    });

    it('takes a thread post of exactly 280 characters at once', async () => {
      world.answer('a'.repeat(280));

      expect(await rewrite(inThread)).toHaveLength(280);
      expect(world.requests).toHaveLength(1);
    });

    it('counts an emoji as two characters on X', async () => {
      world.answer('😀'.repeat(141), '😀'.repeat(140));

      expect(await rewrite(inThread)).toBe('😀'.repeat(140));
      expect(world.requests[1].user).toContain('counted 282');
    });

    it('counts a link as 23 characters on X', async () => {
      const text = `${'a'.repeat(256)} https://acme.com/${'b'.repeat(80)}`;
      world.answer(text);

      expect(await rewrite(inThread)).toBe(text);
      expect(world.requests).toHaveLength(1);
    });

    it('holds a post to the limit of its channel', async () => {
      world.answer('a'.repeat(3001), 'b'.repeat(3000));

      expect(await rewrite({ platform: 'linkedin' })).toBe('b'.repeat(3000));

      expect(world.requests[0].user).toContain('Length: 3000 characters max.');
    });

    it('asks once more with the same request and the length it counted', async () => {
      world.answer('a'.repeat(300), ' Short and complete. ');

      expect(await rewrite(inThread, {}, OWN_KEY)).toBe('Short and complete.');

      const [first, second] = world.requests;
      expect(second.user.startsWith(first.user)).toBe(true);
      expect(second.user).toContain('counted 300, over the limit of 280');
      expect({ ...second, user: '' }).toEqual({ ...first, user: '' });
    });

    it.each([
      ['still too long', 'b'.repeat(281)],
      ['empty', ' '],
    ])('refuses when the second answer is %s', async (_name, second) => {
      world.answer('a'.repeat(300), second, 'never asked for');

      await expect(rewrite(inThread)).rejects.toThrow(
        new UnprocessableEntityException(
          'The rewrite does not fit the 280-character limit for twitter. Shorten the instruction or the draft and try again.',
        ),
      );
      expect(world.requests).toHaveLength(2);
    });
  });
});

describe('writing hooks', () => {
  type Caller = Parameters<
    PostGenerationWorld['service']['generateHookVariations']
  >[1];
  const HOOKS = '["Hook one", "Hook two", "Hook three"]';
  const write = (
    dto: Partial<GenerateHooksDto> = {},
    caller: Partial<Caller> = {},
    byokApiKey?: string,
  ) =>
    world.service.generateHookVariations(
      { platform: HookPlatform.TWITTER, topic: 'Remote work', ...dto },
      { ...identity, ...caller },
      byokApiKey,
    );

  describe('the hooks that come back', () => {
    it('returns them with what they were written for', async () => {
      world.answer(HOOKS);

      expect(await write({ count: 3 })).toEqual({
        hooks: ['Hook one', 'Hook two', 'Hook three'],
        metadata: {
          count: 3,
          generatedAt: NOW.toISOString(),
          platform: 'twitter',
          topic: 'Remote work',
        },
      });
    });

    it('never returns more than were asked for', async () => {
      world.answer(HOOKS);

      const { hooks, metadata } = await write({ count: 2 });

      expect(hooks).toEqual(['Hook one', 'Hook two']);
      expect(metadata.count).toBe(2);
    });

    it('counts the hooks it got when the model wrote fewer', async () => {
      world.answer(HOOKS);

      expect((await write({ count: 10 })).metadata.count).toBe(3);
    });

    it('finds the list between other text', async () => {
      world.answer(
        `Here you go:\n\`\`\`json\n${HOOKS.replaceAll(', ', ',\n')}\n\`\`\`\nEnjoy!`,
      );

      expect((await write()).hooks).toHaveLength(3);
    });

    it('reads a broken list line by line', async () => {
      world.answer(
        [
          '[Hooks]',
          '1. "Most teams meet too often"',
          "2) 'Your calendar is lying to you'",
          '',
          'Too short',
          '10. Nobody reads the notes  ',
          '4. One hook more than asked for',
        ].join('\n'),
      );

      expect((await write({ count: 3 })).hooks).toEqual([
        'Most teams meet too often',
        'Your calendar is lying to you',
        'Nobody reads the notes',
      ]);
    });

    it.each([
      ['numbers', '1. Most teams meet too often\n2. Nobody reads the notes'],
      ['bullets', '- Most teams meet too often\n* Nobody reads the notes'],
      [
        'quotes, cut off before its end',
        '[\n"Most teams meet too often",\n"Nobody reads the notes",\n"And',
      ],
    ])('reads a plain list with %s', async (_kind, answer) => {
      world.answer(answer);

      expect((await write()).hooks).toEqual([
        'Most teams meet too often',
        'Nobody reads the notes',
      ]);
    });

    it('leaves out what is not text', async () => {
      world.answer('["Hook one", "  ", null, {"hook": "Hook two"}, " Three "]');

      const { hooks, metadata } = await write();

      expect(hooks).toEqual(['Hook one', 'Three']);
      expect(metadata.count).toBe(2);
    });

    it.each([
      ['nothing', ''],
      ['an empty list', '[]'],
      ['a list without text', '["", {"hook": "Hook one"}]'],
      ['a refusal', "I'm sorry, but I can't write hooks about this topic."],
    ])('is refused when the model answered %s', async (_kind, answer) => {
      world.answer(answer);

      await expect(write()).rejects.toThrow(
        new ServiceUnavailableException(
          'The AI returned no hooks for this topic. Try again.',
        ),
      );
      expect(world.warnings).toContainEqual(
        expect.stringContaining('returned no hooks for platform twitter'),
      );
    });

    it('passes on that the provider failed', async () => {
      await expect(write()).rejects.toThrow('The provider is down');
    });
  });

  describe('what the model is asked', () => {
    beforeEach(() => {
      world.answer(HOOKS);
    });

    it('asks for five hooks on the topic unless told otherwise', async () => {
      await write();

      const [{ user }] = world.requests;
      expect(user).toContain('Generate 5 different hook variations');
      expect(user).toContain('"Remote work"');
      expect(user).not.toContain('Tone:');
    });

    it('asks for the number and the tone that were picked', async () => {
      await write({ count: 2, tone: 'dry' });

      const [{ user }] = world.requests;
      expect(user).toContain('Generate 2 different hook variations');
      expect(user).toContain('Tone: dry.');
    });

    it.each([
      [HookPlatform.TWITTER, 'punchy, concise, attention-grabbing. Max 280'],
      [HookPlatform.LINKEDIN, 'Business-oriented'],
      [HookPlatform.INSTAGRAM, 'visual, emotional, curiosity-driven'],
      [HookPlatform.TIKTOK, 'Scroll-stopping'],
    ])('describes what works on %s', async (platform, guidance) => {
      await write({ platform });

      const [{ user }] = world.requests;
      expect(user).toContain(`Platform: ${platform} (`);
      expect(user).toContain(guidance);
      expect(user).toContain(`Optimized for ${platform} engagement`);
    });

    it('leaves the model room to think before it writes', async () => {
      await write();

      expect(world.requests[0].maxTokens).toBe(3900);
    });

    it.each([
      ['the platform', undefined, PLATFORM_KEY],
      ['the organization', OWN_KEY, OWN_KEY],
    ])('runs on the key of %s', async (_name, byokApiKey, key) => {
      await write({}, {}, byokApiKey);

      expect(world.requests[0].key).toBe(key);
    });

    it('is not wrapped in the general text template', async () => {
      world.seedPrompt(PromptTemplateKey.TEXT_DEFAULT, 'General');

      await write();

      expect(world.requests[0].user).toContain('Generate 5 different hook');
    });

    it("follows the organization's own house rules", async () => {
      world.seedPrompt(SystemPromptKey.HOOK_GENERATOR, 'House rules');
      world.seedPrompt(SystemPromptKey.HOOK_GENERATOR, 'Our rules', ORG);

      await write();

      expect(world.requests[0].system).toBe('Our rules');
    });

    it('writes in the voice of the brand', async () => {
      world.seedPrompt(SystemPromptKey.HOOK_GENERATOR, 'You write hooks.');
      world.seedPrompt(
        'system.brand-context',
        '{{brandName}}|{{brandDescription}}|{{brandText}}|{{brandTone}}',
      );
      Object.assign(world.row('brand', BRAND), {
        agentConfig: { voice: { tone: 'dry' } },
        description: 'Project tools',
        text: 'Ship it',
      });

      await write();

      expect(world.requests[0].system).toBe(
        'You write hooks.\n\nAcme|Project tools|Ship it|dry',
      );
    });
  });

  describe('the model that writes them', () => {
    const modelOf = async (
      dto: Partial<GenerateHooksDto> = {},
      caller: Partial<Caller> = {},
    ) => {
      world.answer(HOOKS);
      await write(dto, caller);
      return world.requests.at(-1)?.model;
    };

    it('writes freely when it takes a temperature', async () => {
      world.row('brand', BRAND).defaultCopywritingModel = 'deepseek/writer';

      expect(await modelOf()).toBe('deepseek/writer');
      expect(world.requests[0].temperature).toBe(0.8);
    });

    it("goes from the member's default to the brand's to the organization's", async () => {
      world.seedModel('openai/member');
      const setting = world.seed('setting', {
        defaultCopywritingModel: 'openai/member',
        userId: MEMBER,
      });
      const brand = world.row('brand', BRAND);
      Object.assign(brand, {
        agentConfig: {
          platformOverrides: { linkedin: { defaultModel: 'openai/linkedin' } },
        },
        defaultCopywritingModel: 'openai/brand',
      });
      world.seed('organizationSetting', {
        defaultCopywritingModel: 'openai/organization',
        organizationId: ORG,
      });

      expect(await modelOf()).toBe('openai/member');
      setting.defaultCopywritingModel = null;
      expect(await modelOf()).toBe('openai/brand');
      expect(await modelOf({ platform: HookPlatform.LINKEDIN })).toBe(
        'openai/linkedin',
      );
      brand.defaultCopywritingModel = null;
      expect(await modelOf()).toBe('openai/organization');
    });

    it.each([
      ['is not in the catalog', undefined],
      ['is switched off', { isActive: false }],
      ['belongs to another organization', { organizationId: 'org-2' }],
    ])("passes over the member's default when it %s", async (_name, model) => {
      if (model) world.seedModel('openai/member', model);
      world.seed('setting', {
        defaultCopywritingModel: 'openai/member',
        userId: MEMBER,
      });
      world.row('brand', BRAND).defaultCopywritingModel = 'openai/brand';

      expect(await modelOf()).toBe('openai/brand');
    });

    it('knows the member by the id of the session when that is all it has', async () => {
      world.seedModel('openai/member');
      world.seed('setting', {
        defaultCopywritingModel: 'openai/member',
        userId: MEMBER,
      });

      expect(await modelOf({}, { userId: undefined })).toBe('openai/member');
    });
  });

  describe('the brand they are written for', () => {
    const NO_BRAND = 'brandId is required to generate hook variations.';
    const NO_KEY_BRAND = `${NO_BRAND} Configure a default brand for this API key, or pass brandId explicitly.`;
    const brandOf = async (
      dto: Partial<GenerateHooksDto> = {},
      caller: Partial<Caller> = {},
    ) => {
      world.answer(HOOKS);
      await write(dto, caller);
      return world.requests[0].system.split('Brand: ')[1];
    };
    const viaKey = { apiKeyId: 'key-1', isApiKey: true };
    const seedKey = (columns: Row = {}) =>
      world.seed('apiKey', { id: 'key-1', organizationId: ORG, ...columns });

    beforeEach(() => {
      world.seedPrompt('system.brand-context', 'Brand: {{brandName}}');
      world.seed('brand', { id: 'brand-2', label: 'Two', organizationId: ORG });
      world.seed('brand', {
        id: 'foreign',
        label: 'Foreign',
        organizationId: 'org-2',
      });
    });

    it('is the brand that was named', async () => {
      expect(await brandOf({ brandId: 'brand-2' })).toBe('Two');
    });

    it.each([
      ['of another organization', 'foreign'],
      ['that does not exist', 'nowhere'],
    ])('is never swapped for a brand %s', async (_name, brandId) => {
      await expect(write({ brandId })).rejects.toMatchObject({ status: 404 });
      expect(world.requests).toEqual([]);
    });

    it('is the brand the member is working in', async () => {
      expect(await brandOf({}, { brandId: 'brand-2' })).toBe('Two');
    });

    it("is the member's saved brand when the open one is gone", async () => {
      world.row('brand', 'brand-2').isDeleted = true;

      expect(await brandOf({}, { brandId: 'brand-2' })).toBe('Acme');
    });

    it('is found by the id of the session when that is all it has', async () => {
      expect(await brandOf({}, { brandId: '', userId: undefined })).toBe(
        'Acme',
      );
    });

    it('is asked for when the saved one belongs to another organization', async () => {
      world.row('member', 'member-1').currentBrandId = 'foreign';

      await expect(write({}, { brandId: 'foreign' })).rejects.toThrow(
        new BadRequestException(NO_BRAND),
      );
      expect(world.requests).toEqual([]);
    });

    it('is asked for when the member has none', async () => {
      world.row('brand', BRAND).isDeleted = true;

      await expect(write()).rejects.toThrow(new BadRequestException(NO_BRAND));
      expect(world.requests).toEqual([]);
    });

    it('is asked for when it is deleted while the request runs', async () => {
      let reads = 0;
      world.world.onQuery = (statement) => {
        if (statement !== 'brand.findFirst') return;
        reads += 1;
        if (reads === 2) world.row('brand', BRAND).isDeleted = true;
      };

      await expect(write()).rejects.toThrow(new BadRequestException(NO_BRAND));
      expect(world.requests).toEqual([]);
    });

    it('is the default brand of an API key, not the open one', async () => {
      world.seed('apiKey', { defaultBrandId: BRAND, organizationId: ORG });
      seedKey({ defaultBrandId: 'brand-2' });

      expect(await brandOf({}, viaKey)).toBe('Two');
    });

    it("is the saved brand of the key's owner when the key has none", async () => {
      seedKey();

      expect(await brandOf({}, { ...viaKey, brandId: 'brand-2' })).toBe('Acme');
    });

    it('is asked for when neither the key nor its owner has one', async () => {
      seedKey({ defaultBrandId: 'foreign' });
      world.row('member', 'member-1').currentBrandId = null;

      await expect(write({}, viaKey)).rejects.toThrow(
        new BadRequestException(NO_KEY_BRAND),
      );
      expect(world.requests).toEqual([]);
    });

    describe('with an API key that is limited to some brands', () => {
      const limitedTo = (...allowed: string[]) => ({
        metadata: { [API_KEY_ALLOWED_BRANDS_METADATA_KEY]: allowed },
      });

      it('can be named when the key allows it', async () => {
        seedKey(limitedTo('brand-2'));

        expect(await brandOf({ brandId: 'brand-2' }, viaKey)).toBe('Two');
      });

      it('is refused when the key does not allow it', async () => {
        seedKey(limitedTo('brand-2'));

        await expect(write({ brandId: BRAND }, viaKey)).rejects.toMatchObject({
          status: 404,
        });
        expect(world.requests).toEqual([]);
      });

      it.each([
        ['has no default', {}, ['brand-2', BRAND]],
        [
          'has a default it does not allow',
          { defaultBrandId: BRAND },
          ['brand-2'],
        ],
      ])(
        'is the first allowed one when the key %s',
        async (_name, columns, allowed) => {
          seedKey({ ...limitedTo(...allowed), ...columns });

          expect(await brandOf({}, viaKey)).toBe('Two');
        },
      );

      it("is never the owner's brand outside the list", async () => {
        world.row('brand', 'brand-2').isDeleted = true;
        seedKey(limitedTo('brand-2'));

        await expect(write({}, viaKey)).rejects.toThrow(
          new BadRequestException(NO_KEY_BRAND),
        );
        expect(world.requests).toEqual([]);
      });
    });
  });
});

describe('turning a post into a thread', () => {
  const dto = { count: 3 };
  const seedThread = () => {
    world.seedPrompt(
      PromptTemplateKey.THREAD_EXPAND,
      'Add {{additionalCount}} replies to: {{originalContent}}',
    );
    const original = world.seedPost('post-1');
    const replies = ['reply-1', 'reply-2'].map((id) =>
      world.seedPost(id, {
        description: '',
        parentId: 'post-1',
        targetExecutionState: TargetExecutionState.PUBLISHING,
      }),
    );
    return { original, replies };
  };

  it("fills the waiting replies on the organization's own key", async () => {
    const { original, replies } = seedThread();
    world.answer('["First reply", "Second reply"]');

    await world.service.expandThreadAsync(original, replies, dto, identity, {
      byokApiKey: OWN_KEY,
      modelKey: MODEL,
    });

    expect(
      world
        .rows('post')
        .map((post) => [post.id, post.description, post.targetExecutionState]),
    ).toEqual([
      ['post-1', 'We ship on Friday.', TargetExecutionState.DRAFT],
      ['reply-1', 'First reply', TargetExecutionState.DRAFT],
      ['reply-2', 'Second reply', TargetExecutionState.DRAFT],
    ]);
    expect(world.requests).toHaveLength(1);
    expect(world.requests[0]).toMatchObject({ key: OWN_KEY, model: MODEL });
    expect(world.requests[0].user).toContain(
      'Add 2 replies to: We ship on Friday.',
    );
  });

  it('proposes replies without saving any', async () => {
    const { original } = seedThread();
    world.answer('["First reply", "Second reply"]');
    const before = structuredClone(world.rows('post'));

    expect(
      await world.service.draftThread(original, dto, identity, {
        byokApiKey: OWN_KEY,
        modelKey: MODEL,
      }),
    ).toEqual({ posts: ['First reply', 'Second reply'] });

    expect(world.rows('post')).toEqual(before);
    expect(world.updates).toEqual([]);
    expect(world.requests[0]).toMatchObject({ key: OWN_KEY, model: MODEL });
  });
});

/** The account runs and channel drafts have their own specs. */
describe('work that belongs to another service', () => {
  it('starts an account run', async () => {
    const run = {
      count: 3,
      credentialId: 'cred-x',
      format: 'post' as const,
      topic: 'Remote work',
    };

    expect(
      await world.service.startAccountContentGeneration(run, identity),
    ).toEqual([{ started: [run, identity] }]);
  });

  it('retries one failed post of a run', async () => {
    expect(
      await world.service.retryAccountContentGeneration(
        'post-1',
        'retry-key',
        identity,
      ),
    ).toEqual({ retried: ['post-1', 'retry-key', identity] });
  });

  it('prices and recovers a missed post', async () => {
    const quote = { quoteToken: 'quote' } as unknown as Parameters<
      PostGenerationWorld['service']['recoverDraft']
    >[1];

    expect(await world.service.quoteRecovery('post-1', identity)).toEqual({
      quoted: ['post-1', identity],
    });
    expect(await world.service.recoverDraft('post-1', quote, identity)).toEqual(
      { recovered: ['post-1', quote, identity] },
    );
  });

  it('drafts a channel post with the caller, its key and its options', async () => {
    const draft = {
      brandId: BRAND,
      platform: CredentialPlatform.TWITTER,
      prompt: 'Launch',
      requestKey: '7b1f6a3e-2c54-4d0e-9a8b-3f1c2d4e5a60',
    };
    const resolveKey = async () => OWN_KEY;
    const options = {};

    expect(
      await world.service.generateDraftText(
        draft,
        identity,
        resolveKey,
        options,
      ),
    ).toEqual({ drafted: [draft, identity, resolveKey, options] });
  });
});

describe('naming a post after its text', () => {
  const label = (text: string, length?: number) =>
    world.service.extractLabelFromTweet(text, length);

  it.each([
    ['keeps a short text', 'Short label', undefined, 'Short label'],
    [
      'keeps a text of exactly 50 characters',
      `${'word '.repeat(9)}words`,
      undefined,
      `${'word '.repeat(9)}words`,
    ],
    [
      'cuts a single long word',
      'a'.repeat(60),
      undefined,
      `${'a'.repeat(50)}...`,
    ],
    [
      'reads over markup and line breaks',
      '<p>Out</p>\n\n<b>on</b>  Friday',
      undefined,
      'Out on Friday',
    ],
    ['has no name for a blank text', '   ', undefined, ''],
    [
      'ends a long text at a word before 50 characters',
      'word '.repeat(20),
      undefined,
      `${'word '.repeat(9)}word...`,
    ],
    [
      'ends it earlier when told to',
      'word '.repeat(20),
      20,
      'word word word word...',
    ],
  ])('%s', (_name, text, length, expected) => {
    expect(label(text, length)).toBe(expected);
  });
});
