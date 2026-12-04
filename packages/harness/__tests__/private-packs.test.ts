import { describe, expect, it } from 'vitest';
import { composeContentHarnessBrief } from '../src/compose';
import { redactPrivateBrief } from '../src/privacy';
import { ContentHarnessRegistry } from '../src/registry';
import type { ContentHarnessPack } from '../src/types';

const PUBLIC_PACK: ContentHarnessPack = {
  contribute: () => ({
    guardrails: ['Never claim: guaranteed results'],
    styleDirectives: ['Short sentences'],
  }),
  id: 'public-pack',
  version: '1.0.0',
};

const PRIVATE_PACK: ContentHarnessPack = {
  contribute: () => ({
    evaluationCriteria: ['Secret scoring criterion'],
    guardrails: ['Never claim: guaranteed results', 'Secret hook formula'],
    styleDirectives: ['Secret cadence rule'],
  }),
  id: 'private-pack',
  isPrivate: true,
  version: '2.3.0',
};

async function compose(
  packs: ContentHarnessPack[],
  extra: Partial<Parameters<typeof composeContentHarnessBrief>[1]> = {},
) {
  const registry = new ContentHarnessRegistry();
  for (const pack of packs) registry.registerPack(pack);
  return composeContentHarnessBrief(registry, {
    intent: { contentType: 'post', objective: 'engagement', platform: 'x' },
    ...extra,
  });
}

describe('private packs', () => {
  it('applies a private pack in the full brief and names it in the privacy record', async () => {
    const brief = await compose([PUBLIC_PACK, PRIVATE_PACK]);

    expect(brief.appliedPacks).toEqual(['public-pack', 'private-pack']);
    expect(brief.guardrails).toContain('Secret hook formula');
    expect(brief.privacy).toEqual({
      lines: expect.arrayContaining([
        'Secret hook formula',
        'Secret cadence rule',
        'Secret scoring criterion',
      ]),
      packs: [{ id: 'private-pack', version: '2.3.0' }],
      sourceIds: [],
    });
  });

  it('leaves the text of a private pack out of the redacted brief but keeps its id and version', async () => {
    const brief = redactPrivateBrief(
      await compose([PUBLIC_PACK, PRIVATE_PACK]),
    );

    expect(JSON.stringify(brief)).not.toContain('Secret');
    expect(brief.appliedPacks).toContain('private-pack');
    expect(brief.privacy?.packs).toEqual([
      { id: 'private-pack', version: '2.3.0' },
    ]);
  });

  it('keeps a line a public pack also supplies', async () => {
    const brief = redactPrivateBrief(
      await compose([PUBLIC_PACK, PRIVATE_PACK]),
    );

    expect(brief.guardrails).toEqual(['Never claim: guaranteed results']);
    expect(brief.styleDirectives).toEqual(['Short sentences']);
  });

  it('redacts a private profile contribution without naming a pack', async () => {
    const brief = redactPrivateBrief(
      await compose([PUBLIC_PACK], {
        identityContribution: {
          isPrivate: true,
          styleDirectives: ['Private brand line'],
        },
      }),
    );

    expect(JSON.stringify(brief)).not.toContain('Private brand line');
    expect(brief.styleDirectives).toEqual(['Short sentences']);
  });

  it('removes sources only a private contribution supplied', async () => {
    const source = {
      content: 'Private research note',
      id: 'source-1',
      kind: 'research' as const,
    };
    const brief = redactPrivateBrief(
      await compose([
        {
          contribute: () => ({ sources: [source] }),
          id: 'private-sources',
          isPrivate: true,
          version: '1.0.0',
        },
      ]),
    );

    expect(brief.sources).toEqual([]);
  });

  it('returns a brief with no private contribution unchanged', async () => {
    const brief = await compose([PUBLIC_PACK]);

    expect(brief.privacy).toBeUndefined();
    expect(redactPrivateBrief(brief)).toBe(brief);
  });
});
