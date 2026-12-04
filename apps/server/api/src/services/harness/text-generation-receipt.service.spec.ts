import { TextGenerationReceiptService } from '@api/services/harness/text-generation-receipt.service';
import type { ContentHarnessBrief } from '@genfeedai/harness';
import { describe, expect, it } from 'vitest';

const REQUEST = {
  brandId: 'brand-1',
  contentType: 'post' as const,
  model: 'google/gemini-4-neon',
  organizationId: 'org-1',
  platform: 'x',
  userId: 'user-1',
};

function briefWith(
  overrides: Partial<ContentHarnessBrief>,
): ContentHarnessBrief {
  return {
    appliedPacks: [],
    evaluationCriteria: [],
    guardrails: [],
    metadata: { brandId: 'brand-1', contentType: 'post', objective: 'x' },
    packs: [],
    providerHints: [],
    sources: [],
    styleDirectives: [],
    systemDirectives: [],
    ...overrides,
  } as ContentHarnessBrief;
}

function createService(
  resolveTextBrief: () => Promise<ContentHarnessBrief | null>,
) {
  return new TextGenerationReceiptService(
    { resolveTextBrief } as never,
    {
      listLoadedPackVersions: async () => [
        { id: 'core-content', version: '1.2.0' },
        { id: 'platform-x', version: '0.4.0' },
      ],
    } as never,
  );
}

describe('TextGenerationReceiptService', () => {
  it('lists the applied packs with their versions, the revision and the model', async () => {
    const service = createService(async () =>
      briefWith({
        appliedPacks: ['core-content', 'platform-x', 'private-pack'],
        receipts: {
          brandOs: 'approved',
          brandOsRevisionId: 'revision-7',
          harnessProfileId: 'profile-3',
          harnessProfileRevision: 4,
        },
        styleDirectives: ['Never say the secret rule text'],
      }),
    );

    const receipt = await service.build(REQUEST);

    expect(receipt).toEqual({
      appliedPacks: [
        { id: 'core-content', version: '1.2.0' },
        { id: 'platform-x', version: '0.4.0' },
        { id: 'private-pack', version: null },
      ],
      brandOs: 'approved',
      brandOsRevisionId: 'revision-7',
      harnessProfileId: 'profile-3',
      harnessProfileRevision: 4,
      model: 'google/gemini-4-neon',
      status: 'applied',
    });
    expect(JSON.stringify(receipt)).not.toContain('secret rule text');
  });

  it('says no brand rules applied when the brief has no packs, profile or revision', async () => {
    const service = createService(async () => briefWith({}));

    expect(await service.build(REQUEST)).toEqual({
      model: 'google/gemini-4-neon',
      reasonCode: 'no_brand_rules',
      status: 'none',
    });
  });

  it('says the default packs wrote the text when the brand rules could not be read', async () => {
    const service = createService(async () =>
      briefWith({
        appliedPacks: ['core-content', 'platform-x'],
        receipts: { brandOs: 'none', fallback: 'default_packs' },
      }),
    );

    expect(await service.build(REQUEST)).toEqual({
      model: 'google/gemini-4-neon',
      reasonCode: 'default_packs',
      status: 'none',
    });
  });

  it('reports the rules unavailable when no brief resolves', async () => {
    const service = createService(async () => null);

    expect(await service.build({ ...REQUEST, model: null })).toEqual({
      model: null,
      reasonCode: 'rules_unavailable',
      status: 'none',
    });
  });

  it('never fails the generation when the brief throws', async () => {
    const service = createService(async () => {
      throw new Error('database down');
    });

    expect(await service.build(REQUEST)).toEqual({
      model: 'google/gemini-4-neon',
      reasonCode: 'rules_unavailable',
      status: 'none',
    });
  });
});
