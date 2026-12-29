import { BrandIdentityIntegrityError } from '@api/services/branded-generation-receipts/brand-identity-snapshot-projection.util';
import { hashBrandIdentitySnapshotV1 } from '@api/services/branded-generation-receipts/branded-generation-hash.util';
import type { BrandedTextGenerationRequestV1 } from '@api/services/branded-text-generation/branded-text-generation.types';
import {
  BRAND,
  type BrandedTextWorld,
  createBrandedTextWorld,
  INPUT,
  ORG,
  USER,
} from '@api/services/branded-text-generation/branded-text-generation.world.testing';
import type {
  BrandedGenerationInputV1,
  BrandIdentitySnapshotV1,
} from '@genfeedai/contracts/interfaces/content/branded-generation.interface';
import { ConflictException } from '@nestjs/common';

vi.unmock('@genfeedai/prisma');

const run = (
  world: BrandedTextWorld,
  overrides: Partial<BrandedTextGenerationRequestV1> = {},
) => world.service.generate({ ...world.request, ...overrides });

const receiptOf = (world: BrandedTextWorld) => world.stored()[0];

const errorCodes = (world: BrandedTextWorld) =>
  receiptOf(world)?.diagnostics.map((diagnostic) => diagnostic.code);

/** Adds rules to the approved brand, as an owner's saved revision would. */
const withRules = (
  world: BrandedTextWorld,
  rules: Partial<BrandIdentitySnapshotV1['generationRules']>,
) => {
  const snapshot = {
    ...world.identity.approved,
    generationRules: { ...world.identity.approved.generationRules, ...rules },
  };
  world.identity.approved = {
    ...snapshot,
    contentHash: hashBrandIdentitySnapshotV1(snapshot),
  };
};

describe('BrandedTextGenerationService', () => {
  describe('a fresh generation', () => {
    it('saves the post and leaves a receipt of what was sent and accepted', async () => {
      const world = createBrandedTextWorld();

      const outcome = await run(world);

      expect(outcome).toMatchObject({
        hasNewDispatch: true,
        kind: 'completed',
        text: 'Hello world',
      });
      expect(world.posts()).toMatchObject([{ description: 'Hello world' }]);
      expect(world.completions).toHaveLength(1);
      expect(world.completions[0]).toMatchObject({
        apiKey: 'byok-key',
        request: {
          max_tokens: 500,
          model: INPUT.model,
          reasoning: { enabled: false },
          temperature: 0.8,
        },
      });
      // The compiled brief, not the bare prompt, is what the model reads.
      expect(JSON.stringify(world.completions[0]?.request.messages)).toContain(
        'Summit Outdoor',
      );
      expect(receiptOf(world)).toMatchObject({
        actorId: USER,
        artifact: { id: outcome.kind === 'completed' ? outcome.postId : '' },
        brandId: BRAND,
        execution: {
          model: INPUT.model,
          provider: 'openrouter',
          providerAttemptRef: 'openrouter:gen-1',
        },
        organizationId: ORG,
      });
      expect(outcome.receipt.state).toBe(receiptOf(world)?.state);
      expect(['ready', 'needs_review']).toContain(outcome.receipt.state);
      expect(receiptOf(world)?.validation).not.toBeNull();
    });

    it('admits the credit hold after the brief is stored and before the model runs', async () => {
      const world = createBrandedTextWorld();
      let seen: unknown;

      await run(world, {
        admitDispatch: async () => {
          seen = {
            completions: world.completions.length,
            state: receiptOf(world)?.state,
          };
        },
      });

      expect(seen).toEqual({ completions: 0, state: 'resolved' });
    });

    it('neither calls the model nor saves when the credit hold is refused', async () => {
      const world = createBrandedTextWorld();

      await expect(
        run(world, {
          admitDispatch: async () => {
            throw new Error('budget_exhausted');
          },
        }),
      ).rejects.toThrow('budget_exhausted');

      expect(world.completions).toEqual([]);
      expect(world.posts()).toEqual([]);
    });

    it('checks the continuation before any private key lookup', async () => {
      const world = createBrandedTextWorld();

      await expect(
        run(world, {
          reauthorize: async () => {
            throw new Error('key_revoked');
          },
        }),
      ).rejects.toThrow('key_revoked');

      expect(world.keyLookups).toEqual([]);
      expect(world.stored()).toEqual([]);
    });

    it('keeps the accepted dispatch on the receipt when the initiator is revoked before saving', async () => {
      const world = createBrandedTextWorld();

      await expect(
        run(world, {
          reauthorize: async () => {
            if (receiptOf(world)?.state === 'dispatched')
              throw new Error('key_revoked');
          },
        }),
      ).rejects.toThrow('key_revoked');

      expect(world.posts()).toEqual([]);
      expect(receiptOf(world)?.state).toBe('dispatched');
    });

    it("refuses an actor who is not the request's own", async () => {
      const world = createBrandedTextWorld();

      await expect(
        run(world, {
          initiatingActor: { organizationId: ORG, userId: 'user-b' },
        }),
      ).rejects.toThrow('Brand access denied');
      expect(world.stored()).toEqual([]);
    });

    it('refuses a brand of another organization before looking up a key', async () => {
      const world = createBrandedTextWorld();

      await expect(
        run(world, { input: { ...INPUT, brandId: 'brand-foreign' } }),
      ).rejects.toThrow();

      expect(world.keyLookups).toEqual([]);
      expect(world.stored()).toEqual([]);
    });

    it('writes a thread through the same receipt and refuses it as a single post', async () => {
      const world = createBrandedTextWorld();
      const request = {
        ...world.request,
        input: { ...INPUT, format: 'thread' as const },
      };

      const outcome = await world.service.generateThread(request);

      expect(outcome.kind).toBe('completed');
      expect(receiptOf(world)?.format).toBe('thread');
      await expect(world.service.generate(request)).rejects.toThrow(
        'brand_format_unsupported',
      );
    });
  });

  describe('a request that can never run', () => {
    it.each([
      ['a non-approved mode', { mode: 'raw' }, 'brand_mode_unsupported'],
      ['a non-text format', { format: 'image' }, 'brand_format_unsupported'],
      [
        'another provider',
        { provider: 'replicate' },
        'provider_capability_unsupported',
      ],
      [
        'a model the router does not serve',
        { model: 'black-forest-labs/flux-schnell' },
        'provider_capability_unsupported',
      ],
      [
        'unknown generation parameters',
        { generationParameters: { maxTokens: 500, n: 2, temperature: 0.8 } },
        'generation_parameters_invalid',
      ],
      [
        'an out-of-range temperature',
        { generationParameters: { maxTokens: 500, temperature: 3 } },
        'generation_parameters_invalid',
      ],
      [
        'an empty request key',
        { requestKey: '' },
        'branded_generation_input_invalid',
      ],
    ])(
      'refuses %s without a receipt or a key lookup',
      async (_label, override, message) => {
        const world = createBrandedTextWorld();

        await expect(
          run(world, {
            input: { ...INPUT, ...override } as BrandedGenerationInputV1,
          }),
        ).rejects.toThrow(message);

        expect(world.stored()).toEqual([]);
        expect(world.keyLookups).toEqual([]);
      },
    );

    it('refuses a missing provider key before a receipt or a charge', async () => {
      const world = createBrandedTextWorld();
      world.provider.isKeyMissing = true;
      let admissions = 0;

      await expect(
        run(world, {
          admitDispatch: async () => {
            admissions += 1;
          },
        }),
      ).rejects.toThrow('Missing provider key: OPENROUTER_API_KEY');

      expect(world.stored()).toEqual([]);
      expect(admissions).toBe(0);
      expect(world.completions).toEqual([]);
    });
  });

  describe('a brand that cannot be used', () => {
    const stopsBeforeTheModel = async (world: BrandedTextWorld) => {
      const outcome = await run(world);
      expect(outcome).toMatchObject({ hasNewDispatch: false, kind: 'stopped' });
      expect(world.completions).toEqual([]);
      expect(receiptOf(world)?.state).toBe('blocked');
      return outcome;
    };

    it.each([
      ['brand_identity_unavailable', 'no_approved_revision'],
      ['brand_identity_integrity_failed', 'brand_identity_integrity_failed'],
      ['brand_identity_asset_unavailable', 'brand_identity_asset_unavailable'],
    ])('records a blocked receipt for %s', async (failure, code) => {
      const world = createBrandedTextWorld();
      world.identity.failure = new ConflictException(failure);

      await stopsBeforeTheModel(world);

      expect(errorCodes(world)).toContain(code);
    });

    it('records which integrity check failed', async () => {
      const world = createBrandedTextWorld();
      world.identity.failure = new BrandIdentityIntegrityError(
        'rules_hash_mismatch',
      );

      await stopsBeforeTheModel(world);

      expect(JSON.stringify(receiptOf(world)?.diagnostics)).toContain(
        'rules_hash_mismatch',
      );
    });

    it.each([new ConflictException('other'), new Error('database down')])(
      'passes on an unknown failure and resolves nothing (%s)',
      async (failure) => {
        const world = createBrandedTextWorld();
        world.identity.failure = failure;

        await expect(run(world)).rejects.toBe(failure);

        expect(receiptOf(world)?.state).toBe('created');
      },
    );

    it('answers 503 and resolves nothing when skills cannot be read', async () => {
      const world = createBrandedTextWorld();
      world.skills.failure = new Error('skills down');

      await expect(run(world)).rejects.toMatchObject({
        message: 'skill_context_unavailable',
        status: 503,
      });

      expect(receiptOf(world)?.state).toBe('created');
      expect(world.completions).toEqual([]);
    });
  });

  describe('a draft brand', () => {
    const draft: BrandedGenerationInputV1 = {
      ...INPUT,
      draftRevisionId: 'draft-1',
      mode: 'provisional_brand',
    };

    it('writes from the named draft, never the approved revision', async () => {
      const world = createBrandedTextWorld();

      const outcome = await run(world, { input: draft });

      expect(outcome.kind).toBe('completed');
      expect(receiptOf(world)?.snapshot).toMatchObject({
        approval: 'provisional',
        revisionId: 'draft-1',
      });
    });

    it('stops when the named draft is gone', async () => {
      const world = createBrandedTextWorld();
      world.identity.failure = new ConflictException(
        'brand_identity_unavailable',
      );

      const outcome = await run(world, { input: draft });

      expect(outcome.kind).toBe('stopped');
      expect(errorCodes(world)).toContain('no_draft_revision');
      expect(world.completions).toEqual([]);
    });
  });

  describe('what the model answers', () => {
    it.each([
      ['the call fails', { error: new Error('boom') }],
      ['the answer has no id', { id: null }],
      ['the id is not usable', { id: 'bad\u0007id' }],
    ])('blocks the receipt when %s', async (_label, reply) => {
      const world = createBrandedTextWorld();
      world.replies.push(reply);

      const outcome = await run(world);

      expect(outcome).toMatchObject({
        hasNewDispatch: false,
        kind: 'stopped',
        postId: null,
        reasonCode: 'provider_attempt_ref_unavailable',
      });
      expect(receiptOf(world)?.state).toBe('blocked');
      expect(world.completions).toHaveLength(1);
      expect(world.posts()).toEqual([]);
    });

    it.each([
      ['is empty', '   ', 'provider_output_empty'],
      [
        'is too long for the channel',
        'x'.repeat(281),
        'channel_limit_exceeded',
      ],
    ])(
      'fails a text that %s without saving or retrying',
      async (_label, content, reason) => {
        const world = createBrandedTextWorld();
        world.replies.push({ content });

        const outcome = await run(world);

        expect(outcome).toMatchObject({
          hasNewDispatch: true,
          kind: 'stopped',
          reasonCode: reason,
        });
        expect(receiptOf(world)?.state).toBe('failed');
        expect(world.completions).toHaveLength(1);
        expect(world.posts()).toEqual([]);
      },
    );

    it('records the reason the caller gives for refusing a text', async () => {
      const world = createBrandedTextWorld();

      const outcome = await run(world, {
        acceptText: () => false,
        classifyRejectedText: () => 'provider_output_unusable',
      });

      expect(outcome).toMatchObject({
        kind: 'stopped',
        reasonCode: 'provider_output_unusable',
      });
      expect(world.posts()).toEqual([]);
    });

    it('saves YouTube links without tracking parameters', async () => {
      const world = createBrandedTextWorld();
      world.replies.push({
        content:
          'Watch https://youtu.be/dQw4w9WgXcQ?utm_source=x&utm_medium=social',
      });

      await run(world);

      expect(world.posts()).toMatchObject([
        { description: 'Watch https://www.youtube.com/watch?v=dQw4w9WgXcQ' },
      ]);
    });

    it('fails the receipt when the text cannot be saved', async () => {
      const world = createBrandedTextWorld();

      const outcome = await run(world, {
        persistText: async () => {
          throw new Error('db');
        },
      });

      expect(outcome).toMatchObject({
        kind: 'stopped',
        postId: null,
        reasonCode: 'artifact_persist_failed',
      });
      expect(receiptOf(world)?.state).toBe('failed');
    });

    it.each([['cannot be found', async () => ({ postId: 'missing' })]])(
      'keeps the post id when the saved post %s',
      async (_label, persistText) => {
        const world = createBrandedTextWorld();

        const outcome = await run(world, { persistText });

        expect(outcome).toMatchObject({
          kind: 'stopped',
          postId: 'missing',
          reasonCode: 'artifact_bind_failed',
        });
      },
    );
  });

  describe('what the compiler is handed', () => {
    it('stops before the model when handed a tactic the compiler does not know', async () => {
      const world = createBrandedTextWorld();

      const outcome = await run(world, {
        learningContribution: { styleDirectives: ['Open with a question.'] },
      });

      expect(outcome).toMatchObject({
        kind: 'stopped',
        reasonCode: 'learning_contribution_unrecognized',
      });
      expect(world.completions).toEqual([]);
    });

    it('records that no global learning release was available', async () => {
      const world = createBrandedTextWorld();

      await run(world);

      expect(receiptOf(world)?.learning).toMatchObject({
        global: {
          status: 'unavailable',
          reasonCode: 'global_learning_unavailable',
          scope: {
            format: 'text',
            objective: 'engagement',
            platform: 'twitter',
          },
        },
        privateAccount: world.request.privateLearning,
      });
    });
  });

  describe('brand rules and checking', () => {
    it('blocks before the model when a required rule cannot be checked', async () => {
      const world = createBrandedTextWorld();
      withRules(world, {
        typography: [
          {
            availability: 'unavailable',
            evidenceIds: ['e'],
            family: 'Inter',
            id: 'font',
            required: true,
            role: 'body',
            style: 'normal',
            weight: 400,
          },
        ],
      });

      const outcome = await run(world);

      expect(outcome).toMatchObject({
        hasNewDispatch: false,
        kind: 'stopped',
        reasonCode: 'exact_font_unavailable',
      });
      expect(world.completions).toEqual([]);
    });

    it('reports a broken hard rule as stopped, keeping the saved post', async () => {
      const world = createBrandedTextWorld();
      withRules(world, {
        mandatory: [
          {
            evidenceIds: ['e'],
            id: 'tagline',
            match: 'literal',
            required: true,
            text: '#summit',
          },
        ],
      });

      const outcome = await run(world);

      expect(outcome).toMatchObject({
        hasNewDispatch: true,
        kind: 'stopped',
        postId: String(world.posts()[0]?.id),
      });
      expect(receiptOf(world)?.state).toBe('blocked');
      await expect(run(world)).resolves.toMatchObject({
        kind: 'stopped',
        postId: String(world.posts()[0]?.id),
        reasonCode: outcome.kind === 'stopped' ? outcome.reasonCode : '',
      });
    });

    it('asks for review when the validator is down', async () => {
      const world = createBrandedTextWorld();
      vi.spyOn(world.validator, 'validateBrandArtifact').mockRejectedValue(
        new Error('validator down'),
      );

      const outcome = await run(world);

      expect(outcome).toMatchObject({ kind: 'completed', text: 'Hello world' });
      expect(receiptOf(world)?.state).toBe('needs_review');
    });

    it('stays checking when nothing can be recorded, then only validates on retry', async () => {
      const world = createBrandedTextWorld();
      const validator = vi
        .spyOn(world.validator, 'validateBrandArtifact')
        .mockRejectedValue(new Error('validator down'));
      const recording = vi
        .spyOn(world.receipts, 'recordValidation')
        .mockRejectedValue(new Error('database down'));

      const first = await run(world);

      expect(first).toMatchObject({ kind: 'completed', text: 'Hello world' });
      expect(receiptOf(world)?.state).toBe('checking');

      validator.mockRestore();
      recording.mockRestore();
      const again = await run(world);

      expect(again).toMatchObject({
        hasNewDispatch: false,
        kind: 'completed',
        postId: String(world.posts()[0]?.id),
      });
      expect(world.completions).toHaveLength(1);
      expect(receiptOf(world)?.validation).not.toBeNull();
    });

    it('gives a generic reason for a cancelled receipt', async () => {
      const world = createBrandedTextWorld();
      await expect(
        run(world, {
          admitDispatch: async () => {
            throw new Error('interrupted');
          },
        }),
      ).rejects.toThrow('interrupted');
      const resolved = receiptOf(world);
      await world.receipts.cancel(
        { actorId: USER, brandId: BRAND, organizationId: ORG },
        resolved?.id ?? '',
        { expectedRevision: resolved?.revision ?? 0, operationKey: 'cancel' },
      );

      await expect(run(world)).resolves.toMatchObject({
        hasNewDispatch: false,
        kind: 'stopped',
        reasonCode: 'branded_generation_blocked',
      });
      expect(world.completions).toEqual([]);
    });
  });

  describe('asking again with the same request key', () => {
    it('returns the saved post without a second call, charge or validation', async () => {
      const world = createBrandedTextWorld();
      const first = await run(world);
      const revision = receiptOf(world)?.revision;
      let admissions = 0;

      const again = await run(world, {
        admitDispatch: async () => {
          admissions += 1;
        },
      });

      expect(again).toMatchObject({
        hasNewDispatch: false,
        kind: 'completed',
        postId: first.kind === 'completed' ? first.postId : null,
        text: null,
      });
      expect(world.completions).toHaveLength(1);
      expect(world.posts()).toHaveLength(1);
      expect(receiptOf(world)?.revision).toBe(revision);
      expect(admissions).toBe(0);
    });

    it('returns the stored reason for a stopped receipt', async () => {
      const world = createBrandedTextWorld();
      world.replies.push({ content: ' ' });
      await run(world);

      await expect(run(world)).resolves.toMatchObject({
        hasNewDispatch: false,
        kind: 'stopped',
        reasonCode: 'provider_output_empty',
      });
      expect(world.completions).toHaveLength(1);
    });

    it('refuses the same key with a different prompt', async () => {
      const world = createBrandedTextWorld();
      await run(world);

      await expect(
        run(world, { input: { ...INPUT, originalPrompt: 'Something else' } }),
      ).rejects.toThrow('request_payload_conflict');
      expect(world.completions).toHaveLength(1);
    });

    it.each(['resolved', 'dispatched'])(
      'answers in progress while the first is %s',
      async (state) => {
        const world = createBrandedTextWorld();
        const stop = async () => {
          if (receiptOf(world)?.state === state) throw new Error('interrupted');
        };
        await expect(
          run(world, { admitDispatch: stop, reauthorize: stop }),
        ).rejects.toThrow('interrupted');
        const calls = world.completions.length;

        await expect(run(world)).resolves.toMatchObject({
          hasNewDispatch: false,
          kind: 'in_progress',
        });
        expect(world.completions).toHaveLength(calls);
      },
    );

    it('lets only one of two concurrent requests reach the model', async () => {
      const world = createBrandedTextWorld();

      const outcomes = await Promise.all([run(world), run(world)]);

      expect(world.completions).toHaveLength(1);
      expect(outcomes.map((outcome) => outcome.kind).sort()).toEqual([
        'completed',
        'in_progress',
      ]);
    });
  });
});
