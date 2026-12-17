import {
  hashBrandedGenerationRequestV1,
  hashBrandedGenerationTextV1,
} from '@api/services/branded-generation-receipts/branded-generation-hash.util';
import { BrandedGenerationPromptStoreService } from '@api/services/branded-generation-receipts/branded-generation-prompt-store.service';
import { BrandedGenerationReceiptAccessService } from '@api/services/branded-generation-receipts/branded-generation-receipt-access.service';
import type { BrandedGenerationCompilerRecipeV1 } from '@api/services/branded-generation-receipts/branded-generation-recompile.types';
import { brandAccessFixture } from '@api/shared/testing/brand-access.fixture';
import type {
  BrandedGenerationInputV1,
  BrandedGenerationReceiptV1,
} from '@genfeedai/contracts/interfaces/content/branded-generation.interface';
import type { Prisma } from '@genfeedai/prisma';
import * as credentialCipher from '@libs/crypto/credential-cipher';
import { EncryptionUtil } from '@libs/utils/encryption/encryption.util';
import { Logger } from '@nestjs/common';
import { afterEach, describe, expect, it, vi } from 'vitest';

const actor = { organizationId: 'org', brandId: 'brand', actorId: 'user' };

function fixture() {
  const access = new BrandedGenerationReceiptAccessService(
    brandAccessFixture(),
  );
  vi.spyOn(access, 'assertBrand').mockResolvedValue({ isOwnerOrAdmin: false });
  const store = new BrandedGenerationPromptStoreService(access);
  const mock = {
    generationPromptSnapshot: {
      create: vi.fn().mockResolvedValue({}),
      findFirst: vi.fn(),
      updateMany: vi.fn().mockResolvedValue({ count: 1 }),
    },
  };
  return {
    access,
    store,
    mock,
    tx: mock as unknown as Prisma.TransactionClient,
  };
}

function receipt(
  reference: BrandedGenerationReceiptV1['prompts']['original'],
): BrandedGenerationReceiptV1 {
  const clock = '2026-10-01T17:00:00.000Z';
  return {
    schemaVersion: 1,
    id: 'receipt',
    ...actor,
    requestKey: 'request',
    candidateIndex: 0,
    requestHash: hashBrandedGenerationTextV1('request'),
    revision: 2,
    state: 'created',
    mode: 'raw',
    surface: 'api',
    contentType: 'post',
    format: 'text',
    createdAt: clock,
    updatedAt: clock,
    snapshot: null,
    resolutionHash: null,
    layers: [],
    learning: null,
    prompts: { original: reference, enhanced: null, compiled: null },
    execution: null,
    artifact: null,
    validation: null,
    compliance: 'not_claimed',
    diagnostics: [],
    costs: [],
    budget: {
      version: 'brand-enforcement-v1',
      maximumGenerationAttempts: 1,
      automaticPaidRetries: 0,
      generationAttemptsUsed: 0,
    },
    isDeleted: false,
  };
}

function baseline(): BrandedGenerationCompilerRecipeV1[4] {
  return {
    schemaVersion: 1,
    brandFeedback: { status: 'not_applicable', sourceIds: [] },
    global: {
      status: 'not_applicable',
      scope: { format: 'text', objective: 'engagement' },
    },
    privateAccount: {
      mode: 'no_destination',
      configVersion: 'v1',
      synthetic: false,
      application: {
        status: 'unavailable',
        reasonCodes: ['no_destination'],
        privatePolicyApplied: false,
        sharedReleaseApplied: false,
        revalidatedAt: '2026-10-01T00:00:00.000Z',
      },
    },
  };
}

function retainedInput(): BrandedGenerationInputV1 {
  return {
    schemaVersion: 1,
    ...actor,
    requestKey: 'request',
    candidateIndex: 0,
    surface: 'api',
    contentType: 'post',
    format: 'text',
    mode: 'raw',
    originalPrompt: '  original 😀  ',
    provider: 'provider',
    model: 'model',
    generationParameters: {},
    knowledgeSourceIds: [],
    knowledgeSpaceIds: [],
    parentRequestId: 'parent',
    runId: 'run',
  };
}

function compiledFixture() {
  vi.stubEnv('TOKEN_ENCRYPTION_KEY', 'branded-unit-test-secret');
  const f = fixture();
  const input = retainedInput();
  const recipe: BrandedGenerationCompilerRecipeV1 = [
    'snapshot-brief-v1',
    [],
    [],
    [],
    baseline(),
    {},
  ];
  const prepared = f.store.prepareCompiled(
    ' exact compiled 😀 ',
    input,
    recipe,
  );
  if (!prepared.record) throw new Error('Missing compiled cipher fixture');
  const saved = receipt({
    retention: 'unavailable',
    contentHash: hashBrandedGenerationTextV1(input.originalPrompt),
  });
  Object.assign(saved, {
    requestHash: hashBrandedGenerationRequestV1(input),
    parentRequestId: input.parentRequestId,
    runId: input.runId,
  });
  saved.prompts.compiled = prepared.reference;
  f.mock.generationPromptSnapshot.findFirst.mockResolvedValue(prepared.record);
  return { ...f, input, recipe, prepared, saved };
}

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
});

describe('linear prompt ciphertext validation and failure logging', () => {
  it.each([
    ['empty body', `${'a'.repeat(32)}::${'b'.repeat(32)}`],
    ['odd multi-byte body', `${'a'.repeat(32)}:abc:${'b'.repeat(32)}`],
    [
      'extra colon in iv',
      `${'a'.repeat(16)}:${'a'.repeat(15)}:ab:${'b'.repeat(32)}`,
    ],
    ['extra colon in body', `${'a'.repeat(32)}:a::b:${'b'.repeat(32)}`],
    [
      'extra colon in tag',
      `${'a'.repeat(32)}:ab:${'b'.repeat(15)}:${'b'.repeat(16)}`,
    ],
    ['short iv', `${'a'.repeat(30)}:abcd:${'b'.repeat(32)}`],
    ['long iv', `${'a'.repeat(34)}:ab:${'b'.repeat(32)}`],
    ['short tag', `${'a'.repeat(32)}:abcd:${'b'.repeat(30)}`],
    ['long tag', `${'a'.repeat(32)}:ab:${'b'.repeat(34)}`],
    ['non-hex slash in body', `${'a'.repeat(32)}:/a:${'b'.repeat(32)}`],
    ['non-hex at-sign in iv', `${'a'.repeat(31)}@:ab:${'b'.repeat(32)}`],
    ['non-hex G in body', `${'a'.repeat(32)}:Ga:${'b'.repeat(32)}`],
    ['non-hex backtick in body', `${'a'.repeat(32)}:\`a:${'b'.repeat(32)}`],
    ['non-hex g in tag', `${'a'.repeat(32)}:ab:${'b'.repeat(31)}g`],
    ['trailing newline', `${'a'.repeat(32)}:ab:${'b'.repeat(32)}\n`],
    [
      'prompt max plus one',
      `${'a'.repeat(32)}:${'a'.repeat(786491)}:${'b'.repeat(32)}`,
    ],
  ])(
    'rejects malformed ciphertext (%s) before key lookup, decryption, and persistence',
    async (_label, ciphertext) => {
      vi.stubEnv('TOKEN_ENCRYPTION_KEY', 'branded-unit-test-secret');
      const { store, tx, mock } = fixture();
      const prepared = store.prepare('exact');
      if (!prepared.record) throw new Error('Missing encrypted fixture');
      const decrypt = vi.spyOn(EncryptionUtil, 'decrypt');
      const key = vi.spyOn(credentialCipher, 'resolveTokenEncryptionKey');
      mock.generationPromptSnapshot.findFirst.mockResolvedValue({
        ...prepared.record,
        ciphertext,
        format: 'genfeed.branded-generation-prompt.v1',
      });
      expect(
        await store.read(tx, actor, receipt(prepared.reference), 'original'),
      ).toEqual({
        status: 'unavailable',
        reasonCode: 'prompt_integrity_failed',
      });
      await expect(
        store.persist(tx, actor, 'receipt', 0, 'original', {
          ...prepared,
          record: { ...prepared.record, ciphertext },
        }),
      ).rejects.toThrow('prompt_integrity_failed');
      expect(decrypt).not.toHaveBeenCalled();
      expect(key).not.toHaveBeenCalled();
      expect(mock.generationPromptSnapshot.create).not.toHaveBeenCalled();
    },
  );

  it('accepts minimum-length mixed-case hex ciphertext across all hex boundaries', async () => {
    vi.stubEnv('TOKEN_ENCRYPTION_KEY', 'branded-unit-test-secret');
    const { store, tx, mock } = fixture();
    const prepared = store.prepare('exact');
    if (!prepared.record) throw new Error('Missing encrypted fixture');
    const minimumMixedCase =
      '0123456789abcdefABCDEF0123456789:09AFaf:FEDCBAfedcba98765432100123456789';
    expect(minimumMixedCase).toHaveLength(72);
    const minimumTwoCharBody =
      '0123456789abcdefABCDEF0123456789:aF:FEDCBAfedcba98765432100123456789';
    expect(minimumTwoCharBody).toHaveLength(68);
    for (const ciphertext of [minimumMixedCase, minimumTwoCharBody]) {
      await store.persist(tx, actor, 'receipt', 0, 'original', {
        ...prepared,
        record: { ...prepared.record, ciphertext },
      });
    }
    expect(mock.generationPromptSnapshot.create).toHaveBeenCalledTimes(2);
  });

  it('accepts maximum-size compiled ciphertext and rejects max+1 and max+2 before crypto', async () => {
    const f = compiledFixture();
    if (!f.prepared.record) throw new Error('Missing bounded fixture');
    const maxCompiledCiphertext = `${'0'.repeat(32)}:${'aF'.repeat(4194304)}:${'f'.repeat(32)}`;
    expect(maxCompiledCiphertext).toHaveLength(8388674);
    const compiledPlaintext = EncryptionUtil.decrypt(
      f.prepared.record.ciphertext,
    );
    const encryptSpy = vi
      .spyOn(EncryptionUtil, 'encrypt')
      .mockReturnValue(maxCompiledCiphertext);
    const decryptSpy = vi
      .spyOn(EncryptionUtil, 'decrypt')
      .mockReturnValue(compiledPlaintext);
    const prepared = f.store.prepareCompiled(
      ' exact compiled 😀 ',
      f.input,
      f.recipe,
    );
    expect(prepared.reference.retention).toBe('retained');
    expect(prepared.record?.ciphertext).toBe(maxCompiledCiphertext);
    expect(encryptSpy).toHaveBeenCalledTimes(1);
    expect(decryptSpy).toHaveBeenCalledWith(maxCompiledCiphertext);

    await f.store.persist(f.tx, actor, 'receipt', 1, 'compiled', prepared);
    expect(f.mock.generationPromptSnapshot.create).toHaveBeenCalledTimes(1);

    f.mock.generationPromptSnapshot.findFirst.mockResolvedValue(
      prepared.record,
    );
    expect(await f.store.readCompiled(f.tx, actor, f.saved)).toMatchObject({
      status: 'retained',
      text: ' exact compiled 😀 ',
    });

    encryptSpy.mockRestore();
    decryptSpy.mockRestore();
    const key = vi.spyOn(credentialCipher, 'resolveTokenEncryptionKey');
    const decrypt = vi.spyOn(EncryptionUtil, 'decrypt');
    const overMaxCiphertexts = [
      `${'0'.repeat(32)}:${'a'.repeat(8388609)}:${'f'.repeat(32)}`,
      `${'0'.repeat(32)}:${'aF'.repeat(4194305)}:${'f'.repeat(32)}`,
    ];
    for (const overMax of overMaxCiphertexts) {
      f.mock.generationPromptSnapshot.findFirst.mockResolvedValue({
        ...f.prepared.record,
        ciphertext: overMax,
      });
      expect(await f.store.readCompiled(f.tx, actor, f.saved)).toEqual({
        status: 'unavailable',
        reasonCode: 'prompt_integrity_failed',
      });
      await expect(
        f.store.persist(f.tx, actor, 'receipt', 1, 'compiled', {
          ...f.prepared,
          record: { ...f.prepared.record, ciphertext: overMax },
        }),
      ).rejects.toThrow('prompt_integrity_failed');
    }
    expect(key).not.toHaveBeenCalled();
    expect(decrypt).not.toHaveBeenCalled();
  });

  it('logs safe preparation failure causes without disclosing prompt text or keys', () => {
    const f = compiledFixture();
    const warn = vi.spyOn(Logger.prototype, 'warn').mockImplementation(() => {
      // suppress test console output
    });

    vi.stubEnv('TOKEN_ENCRYPTION_KEY', '');
    expect(
      f.store.prepareCompiled('secret-prompt', f.input, f.recipe).record,
    ).toBeNull();
    expect(warn).not.toHaveBeenCalled();

    vi.stubEnv('TOKEN_ENCRYPTION_KEY', 'branded-unit-test-secret');
    vi.spyOn(EncryptionUtil, 'encrypt').mockImplementation(() => {
      throw new RangeError('internal-detail-secret-prompt');
    });
    expect(f.store.prepareCompiled('secret-prompt', f.input, f.recipe)).toEqual(
      {
        reference: {
          retention: 'unavailable',
          reasonCode: 'prompt_snapshot_unavailable',
          contentHash: hashBrandedGenerationTextV1('secret-prompt'),
        },
        record: null,
      },
    );
    expect(warn).toHaveBeenCalledWith(
      'Failed to prepare compiled prompt snapshot: RangeError',
    );
    expect(String(warn.mock.calls[0]?.[0])).not.toContain('secret-prompt');
  });
});
