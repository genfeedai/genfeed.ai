import type { PostDocument } from '@api/collections/posts/post.schema';
import { PostThreadGenerationService } from '@api/collections/posts/services/post-thread-generation.service';
import { TargetExecutionState } from '@genfeedai/contracts';
import { testId } from '@helpers/testing/test-id.helper';
import { ServiceUnavailableException } from '@nestjs/common';
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@api/collections/templates/services/templates.service', () => ({
  TemplatesService: class {},
}));

const BRIEF = 'BRAND BRIEF: dry, concrete, no hashtags.';
const identity = {
  brandId: testId('brand'),
  organizationId: testId('org'),
  userId: testId('user'),
};

/**
 * What a thread is written from and what a draft returns. The rows a saved
 * expansion leaves are in post-thread-generation.service.postgres.spec.ts.
 */
describe('drafting thread replies', () => {
  let brief: Record<string, unknown>;
  let briefText: string;
  let briefRequests: Array<Record<string, unknown>>;
  let modelCalls: Array<{ apiKey?: string; model: string; prompt: string }>;
  let answer: string;
  let service: PostThreadGenerationService;

  const originalPost = {
    description: 'Original <b>tweet</b> content',
    id: testId('post', 1),
  } as PostDocument;
  const draft = (post = originalPost, byokApiKey?: string) =>
    service.draftThread(post, { count: 3 }, identity, {
      byokApiKey,
      modelKey: 'openai/saved',
    });

  /** A draft saves nothing, so every write it could reach refuses to run. */
  const refuse = () => {
    throw new Error('a draft must not write');
  };

  beforeEach(() => {
    brief = { id: 'brief' };
    briefText = BRIEF;
    briefRequests = [];
    modelCalls = [];
    answer = JSON.stringify(['Reply one', 'Reply two']);
    service = new PostThreadGenerationService(
      { record: refuse, update: refuse } as never,
      {
        formatBriefWithinBudget: () => briefText,
        resolveTextBrief: async (request: Record<string, unknown>) => {
          briefRequests.push(request);
          return brief;
        },
      } as never,
      { error: () => undefined, warn: () => undefined } as never,
      { patch: refuse } as never,
      {
        buildPrompt: async (_model: string, input: unknown) => ({ input }),
      } as never,
      {
        generateTextCompletionSync: async (
          model: string,
          { prompt }: { prompt: string },
          apiKey?: string,
        ) => {
          modelCalls.push({ apiKey, model, prompt });
          return answer;
        },
      } as never,
      {
        getRenderedPrompt: async (
          _key: string,
          values: { additionalCount: number; originalContent: string },
        ) =>
          `Add ${values.additionalCount} replies to: ${values.originalContent}`,
      } as never,
      { emit: refuse } as never,
    );
  });

  it('returns the replies without saving or announcing anything', async () => {
    expect(await draft()).toEqual({ posts: ['Reply one', 'Reply two'] });
  });

  it("writes against the brief of the post's own brand", async () => {
    await draft({ ...originalPost, brandId: 'brand-of-post' } as PostDocument);

    expect(briefRequests).toMatchObject([
      {
        brandId: 'brand-of-post',
        contentType: 'thread',
        organizationId: identity.organizationId,
        platform: 'twitter',
      },
    ]);
    expect(modelCalls[0]?.prompt).toContain('Add 2 replies to: Original');
    expect(modelCalls[0]?.prompt).toContain(BRIEF);
    expect(modelCalls[0]?.prompt).not.toContain('<b>');
  });

  it('says so when the replies come from the default style', async () => {
    brief = { receipts: { brandOs: 'none', fallback: 'default_packs' } };

    const drafted = await draft();

    expect(drafted.posts).toEqual(['Reply one', 'Reply two']);
    expect(drafted.notice).toContain("Written with Genfeed's default style");
  });

  it('fails with a retryable 503 and calls no model without a brief', async () => {
    briefText = '   ';

    await expect(draft()).rejects.toThrow(ServiceUnavailableException);
    expect(modelCalls).toEqual([]);
  });

  it('drops an invalid reply instead of returning an empty slot', async () => {
    answer = JSON.stringify(['Reply one', 'x'.repeat(400)]);

    expect(await draft()).toEqual({ posts: ['Reply one'] });
  });

  it('refuses an empty answer from the model', async () => {
    answer = '';

    await expect(draft()).rejects.toThrow('No content generated');
  });

  // #5375: the key captured with the request must reach the model call.
  it.each(['org-openrouter-key', undefined])(
    'calls the chosen model with the customer key %s',
    async (key) => {
      await draft(originalPost, key);

      expect(modelCalls).toMatchObject([{ model: 'openai/saved' }]);
      expect(modelCalls[0]?.apiKey).toBe(key);
    },
  );
});

describe('expanding a thread', () => {
  const { DRAFT, FAILED, PUBLISHING } = TargetExecutionState;

  /** Replies in memory. As in the posts service, only the placeholder method leaves PUBLISHING. */
  async function expand(replies: Record<string, { state: string }>) {
    const texts: Record<string, string> = {};
    const announced: { path: string; startedBy?: unknown }[] = [];
    const service = new PostThreadGenerationService(
      {
        record: async () => ({ id: 'activity' }),
        update: async () => null,
      } as never,
      {
        formatBriefWithinBudget: () => BRIEF,
        resolveTextBrief: async () => ({ id: 'brief' }),
      } as never,
      { error: () => undefined, warn: () => undefined } as never,
      {
        finishGenerationPlaceholder: async (
          id: string,
          _organizationId: string,
          dto: { description?: string; targetExecutionState: string },
        ) => {
          if (replies[id].state !== PUBLISHING) return null;
          replies[id].state = dto.targetExecutionState;
          if (dto.description) texts[id] = dto.description;
          return { id, ...dto };
        },
        patch: async () => {
          throw new Error('publishing cannot move to draft');
        },
      } as never,
      { buildPrompt: async () => ({ input: {} }) } as never,
      {
        generateTextCompletionSync: async () =>
          JSON.stringify(['Reply one', 'Reply two']),
      } as never,
      { getRenderedPrompt: async () => 'prompt' } as never,
      {
        emit: async (
          path: string,
          _data: unknown,
          { startedBy }: { startedBy?: unknown },
        ) => {
          announced.push({ path, startedBy });
        },
      } as never,
    );
    await service.expandThread(
      { description: 'Original', id: 'root' } as PostDocument,
      Object.keys(replies).map(
        (id) => ({ id, userId: 'starter' }) as PostDocument,
      ),
      { count: 3 },
      identity,
      { modelKey: 'openai/saved' } as never,
    );
    return { announced, texts };
  }

  it('saves every reply as a draft', async () => {
    const replies = { one: { state: PUBLISHING }, two: { state: PUBLISHING } };

    const { texts } = await expand(replies);

    expect(texts).toEqual({ one: 'Reply one', two: 'Reply two' });
    expect(replies).toEqual({ one: { state: DRAFT }, two: { state: DRAFT } });
  });

  it('leaves a reply alone that is no longer its placeholder', async () => {
    const replies = { one: { state: PUBLISHING }, two: { state: FAILED } };

    const { announced, texts } = await expand(replies);

    expect(texts).toEqual({ one: 'Reply one' });
    expect(replies.two.state).toBe(FAILED);
    expect(announced).toHaveLength(1);
  });

  it('names who asked for the replies in each live event', async () => {
    const { announced } = await expand({ one: { state: PUBLISHING } });

    expect(announced.map(({ startedBy }) => startedBy)).toEqual(['starter']);
  });
});
