import { RetiredModelException } from '@api/helpers/exceptions/retired-model/retired-model.exception';
import { ConversationModelChoiceService } from '@api/services/router/conversation-model-choice.service';
import {
  LLM_DEFAULTS,
  type ModelChoices,
  type ModelChoiceType,
} from '@genfeedai/contracts/constants';
import { ForbiddenException } from '@nestjs/common';
import { describe, expect, it, vi } from 'vitest';

type ThreadWhere = { id?: string; organizationId?: string };

const scope = { organizationId: 'org-1', threadId: 'thread-1' };

/** What Genfeed recommends for each choice; a test can move it forward. */
function setup(modelChoices: unknown = {}, runtimeKey?: string) {
  const recommended: Record<string, string> = {
    'avatar:draft': 'avatar/draft',
    'conversation:quick': 'chat/quick',
    'image:draft': 'image/draft',
    'video:hd': 'video/hd',
    'voice:hd': 'voice/hd',
  };
  const router = {
    resolveGenerationChoice: vi.fn(
      async (type: ModelChoiceType, choiceId: string) =>
        recommended[`${type}:${choiceId}`],
    ),
  };
  const prisma = {
    agentThread: {
      findFirst: vi.fn(async ({ where }: { where: ThreadWhere }) =>
        where.id === 'thread-1' && where.organizationId === 'org-1'
          ? {
              config: { modelChoices },
              runtimeKey,
              requestedModel: 'meta/meta-llama-3.1-405b-instruct',
            }
          : null,
      ),
    },
  };
  const registration = {
    validateModelForOrg: vi.fn(async (key: string) => ({ key })),
  };
  return {
    recommended,
    registration,
    router,
    service: new ConversationModelChoiceService(
      router as never,
      prisma as never,
      registration as never,
    ),
  };
}

const pick = (choiceId: string, modelKey = '') => ({ choiceId, modelKey });

describe('ConversationModelChoiceService', () => {
  it.each([
    ['image', 'draft', 'image/draft'],
    ['video', 'hd', 'video/hd'],
    ['avatar', 'draft', 'avatar/draft'],
    ['voice', 'hd', 'voice/hd'],
    ['conversation', 'quick', 'chat/quick'],
    ['article', 'finished', LLM_DEFAULTS.contentWriting],
    ['post', 'draft', LLM_DEFAULTS.productTextFallback],
  ] as const)(
    'runs the model recommended for %s %s',
    async (type, choiceId, model) => {
      const { service } = setup({ [type]: pick(choiceId) });
      await expect(service.find(type, scope)).resolves.toBe(model);
    },
  );

  it('keeps the existing conversation choice or policy default for a saved hosted runtime', async () => {
    const { service } = setup({}, 'hosted/replicate');
    await expect(service.find('conversation', scope)).resolves.toBeUndefined();
    const picked = setup({ conversation: pick('quick') }, 'hosted/replicate');
    await expect(picked.service.find('conversation', scope)).resolves.toBe(
      'chat/quick',
    );
  });

  it('moves a choice to the newest recommended model and leaves an exact pick alone', async () => {
    const choices: ModelChoices = {
      image: pick('draft'),
      video: pick('', 'video/exact'),
    };
    const { recommended, service } = setup(choices);
    recommended['image:draft'] = 'image/newer';
    recommended['video:hd'] = 'video/newer';

    await expect(service.find('image', scope)).resolves.toBe('image/newer');
    await expect(service.find('video', scope)).resolves.toBe('video/exact');
  });

  it('leaves a type nobody picked on Auto', async () => {
    const { service } = setup({ image: pick('draft') });
    await expect(service.find('video', scope)).resolves.toBeUndefined();
  });

  it('reaches no other conversation, organization or work without one', async () => {
    const { service } = setup({ image: pick('draft') });
    for (const other of [
      { organizationId: 'org-1', threadId: 'thread-2' },
      { organizationId: 'org-2', threadId: 'thread-1' },
      { organizationId: 'org-1' },
      { organizationId: null, threadId: 'thread-1' },
    ]) {
      await expect(service.find('image', other)).resolves.toBeUndefined();
    }
  });

  it('ignores picks it cannot read', async () => {
    const { service } = setup({ image: 'draft', video: pick('portrait') });
    await expect(service.find('image', scope)).resolves.toBeUndefined();
    await expect(service.find('video', scope)).resolves.toBeUndefined();
  });

  it('passes the request limits on to the choice', async () => {
    const { router, service } = setup({ video: pick('hd') });
    await service.find('video', {
      ...scope,
      eligibleModelKeys: ['video/hd'],
      hasImageInput: true,
    });
    expect(router.resolveGenerationChoice.mock.calls[0]).toEqual([
      'video',
      'hd',
      {
        eligibleModelKeys: ['video/hd'],
        hasImageInput: true,
        organizationId: 'org-1',
      },
    ]);
  });

  it('falls back when the exact model cannot run this request', async () => {
    const { registration, service } = setup({
      voice: pick('', 'voice/exact'),
    });
    await expect(
      service.find('voice', { ...scope, eligibleModelKeys: ['voice/other'] }),
    ).resolves.toBeUndefined();

    registration.validateModelForOrg.mockRejectedValue(
      new ForbiddenException('Model not enabled for this organization'),
    );
    await expect(service.find('voice', scope)).resolves.toBeUndefined();
  });

  it.each(['conversation', 'article', 'post'] as const)(
    'ignores an image-reading model picked for %s',
    async (type) => {
      const { registration, service } = setup({
        [type]: pick('', 'brand/reader'),
      });
      registration.validateModelForOrg.mockResolvedValue({
        capabilities: ['brand-ocr'],
        category: 'text',
        key: 'brand/reader',
      } as never);

      await expect(service.find(type, scope)).resolves.toBeUndefined();
    },
  );

  it('stops on a retired exact model instead of swapping it', async () => {
    const { registration, service } = setup({
      image: pick('', 'image/retired'),
    });
    registration.validateModelForOrg.mockRejectedValue(
      Object.create(RetiredModelException.prototype),
    );
    await expect(service.find('image', scope)).rejects.toBeInstanceOf(
      RetiredModelException,
    );
  });
});
