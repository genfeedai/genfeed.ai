import {
  buildHarnessInput,
  formatHarnessBrief,
  formatHarnessBriefWithinBudget,
} from '@api/services/harness/harness-brief.util';
import { createDefaultBrandPublishPolicy } from '@genfeedai/contracts/api-types/contracts/brand-publish-policy.contract';
import type { IBrandOsRevision } from '@genfeedai/contracts/interfaces';
import type { ContentHarnessBrief } from '@genfeedai/harness';
import { buildBrandKitDraftFromBrand } from '@genfeedai/helpers';
import { describe, expect, it } from 'vitest';

function brief(sources: ContentHarnessBrief['sources']): ContentHarnessBrief {
  return {
    appliedPacks: [],
    evaluationCriteria: [],
    guardrails: [],
    metadata: { contentType: 'post', objective: 'engagement' },
    packs: [],
    providerHints: [],
    sources,
    styleDirectives: [],
    systemDirectives: [],
  };
}

function cited(purpose: string, content: string) {
  return {
    content,
    id: `k-${purpose}`,
    kind: 'brand_voice' as const,
    metadata: {
      citation: {
        kind: 'URL',
        purpose,
        sourceId: 's',
        title: 'Pricing',
        version: 1,
        versionId: 'v',
      },
    },
    source: `Pricing · ${purpose}`,
  };
}

describe('formatHarnessBrief', () => {
  it('prints the order of authority once, above the rules', () => {
    const text = formatHarnessBrief({
      ...brief([]),
      guardrails: ['Stay within 2200 characters.'],
      ruleAuthority: 'The request wins over the brand, the brand over Genfeed.',
      systemDirectives: ['Write as Acme.'],
    });

    expect(text.split('ORDER OF AUTHORITY:')).toHaveLength(2);
    expect(text.indexOf('ORDER OF AUTHORITY:')).toBeLessThan(
      text.indexOf('SYSTEM DIRECTIVES:'),
    );
  });

  it('prints no order of authority for a brief with no rules', () => {
    expect(formatHarnessBrief({ ...brief([]), ruleAuthority: 'Order.' })).toBe(
      '',
    );
  });

  it('separates cited Knowledge by purpose and keeps uncited memory as signals', () => {
    const text = formatHarnessBrief(
      brief([
        cited('BRAND_TRUTH', 'Plans start at $29'),
        cited('INSPIRATION', 'Punchy competitor hook'),
        cited('RESEARCH', 'Market grew 12%'),
        {
          content: 'Legacy winner',
          id: 'legacy',
          kind: 'performance_winner',
          source: 'winners',
        },
      ]),
    );

    const order = [
      'BRAND FACTS',
      'STYLE REFERENCES',
      'RESEARCH NOTES',
      'REFERENCE SIGNALS',
    ].map((heading) => text.indexOf(heading));
    expect(order.every((index) => index >= 0)).toBe(true);
    expect([...order].sort((a, b) => a - b)).toEqual(order);
    expect(text).toContain('treat as authoritative');
    expect(text).toContain(
      'Plans start at $29 (source: Pricing · BRAND_TRUTH)',
    );
    expect(text).toContain(
      '[performance_winner] Legacy winner (source: winners)',
    );
  });

  it('keeps rejected drafts in the brief when brand examples fill the signal cap', () => {
    const good = Array.from({ length: 6 }, (_, index) => ({
      content: `Approved ${index}`,
      id: `good-${index}`,
      kind: 'brand_example' as const,
      source: 'Brand harness',
    }));
    const avoid = Array.from({ length: 10 }, (_, index) => ({
      content: `Rejected ${index}`,
      id: `avoid-${index}`,
      kind: 'anti_example' as const,
      source: 'Brand harness',
    }));

    const text = formatHarnessBrief(brief([...good, ...avoid]));

    expect(text).toContain('AVOID (drafts reviewers rejected');
    // Newest eight of the ten, oldest dropped.
    expect(text).toContain('Rejected 9');
    expect(text).toContain('Rejected 2');
    expect(text).not.toContain('Rejected 1 ');
    expect(text).not.toContain('Rejected 0 ');
    // Brand examples stay under the shared cap of five.
    expect(text).toContain('Approved 4');
    expect(text).not.toContain('Approved 5');
    expect(text.indexOf('AVOID')).toBeLessThan(
      text.indexOf('REFERENCE SIGNALS'),
    );
  });

  it('omits the avoid section when nothing was rejected', () => {
    expect(formatHarnessBrief(brief([]))).not.toContain('AVOID');
  });

  it('omits every Knowledge section when nothing is cited', () => {
    const text = formatHarnessBrief(brief([]));
    expect(text).not.toContain('BRAND FACTS');
    expect(text).not.toContain('REFERENCE SIGNALS');
  });
});

describe('buildHarnessInput approved Brand OS Policy (#7339)', () => {
  function revision(policy?: IBrandOsRevision['content']['policy']) {
    return {
      content: {
        ...buildBrandKitDraftFromBrand({ id: 'brand-1', label: 'Acme' }),
        ...(policy ? { policy } : {}),
      },
      id: 'rev-1',
    } as IBrandOsRevision;
  }
  const intent = { contentType: 'post', objective: 'engagement' } as const;

  it('turns the Policy lists into prompt guardrails', () => {
    const input = buildHarnessInput({
      brandOsRevision: revision({
        ...createDefaultBrandPublishPolicy(),
        bannedClaims: ['Cures anxiety'],
        bannedPhrases: ['game changer'],
        bannedTopics: ['Politics'],
      }),
      intent,
      organizationId: 'org-1',
    });

    expect(input.identityContribution?.guardrails).toEqual([
      'Do not discuss: Politics',
      'Never claim: Cures anxiety',
      'Never write: game changer',
    ]);
  });

  function revisionOfBrand(
    brand: Parameters<typeof buildBrandKitDraftFromBrand>[0],
  ) {
    return {
      content: buildBrandKitDraftFromBrand(brand),
      id: 'rev-1',
    } as IBrandOsRevision;
  }

  it('hands an approved visual direction to the brief one sentence at a time', () => {
    const input = buildHarnessInput({
      brandOsRevision: revisionOfBrand({
        id: 'brand-1',
        label: 'Acme',
        text: 'Write in short lines.',
        visualDirection:
          'Reinterpret classic paintings in oil. Write the mark into the scene!\nMonochrome, no gloss',
      }),
      intent,
      organizationId: 'org-1',
    });

    expect(input.identityContribution?.visualDirections).toEqual([
      'Reinterpret classic paintings in oil.',
      'Write the mark into the scene!',
      'Monochrome, no gloss',
    ]);
    expect(input.identityContribution?.systemDirectives).toContain(
      'Prompt guidelines: Write in short lines.',
    );
    expect(
      input.identityContribution?.systemDirectives?.join('\n'),
    ).not.toContain('classic paintings');
  });

  it('leaves visual direction out of a music brief', () => {
    const input = buildHarnessInput({
      brandOsRevision: revisionOfBrand({
        id: 'brand-1',
        label: 'Acme',
        visualDirection: 'Oil painting.',
      }),
      intent: { contentType: 'music', objective: 'awareness' },
      organizationId: 'org-1',
    });

    expect(input.identityContribution).not.toHaveProperty('visualDirections');
  });

  it('hands the typed palette to the brief, primary first, then the named colours', () => {
    const input = buildHarnessInput({
      brandOsRevision: revisionOfBrand({
        backgroundColor: '#FFFFFF',
        colorPalette: [
          { hex: '#1D4ED8', name: 'Sea blue', usage: 'Water and sky' },
          { hex: '#E11D48', name: 'Signal' },
        ],
        id: 'brand-1',
        label: 'Acme',
        primaryColor: '#0A0A0A',
      }),
      intent,
      organizationId: 'org-1',
    });

    expect(input.identityContribution?.palette).toEqual([
      { hex: '#0A0A0A', usage: 'Primary' },
      { hex: '#FFFFFF', usage: 'Background' },
      { hex: '#1D4ED8', usage: 'Water and sky' },
      { hex: '#E11D48', usage: 'Signal' },
    ]);
  });

  it('skips a colour that is not a hex code and leaves the palette out of a music brief', () => {
    const brand = {
      id: 'brand-1',
      label: 'Acme',
      primaryColor: 'blue',
      secondaryColor: '#123456',
    };

    expect(
      buildHarnessInput({
        brandOsRevision: revisionOfBrand(brand),
        intent,
        organizationId: 'org-1',
      }).identityContribution?.palette,
    ).toEqual([{ hex: '#123456', usage: 'Secondary' }]);
    expect(
      buildHarnessInput({
        brandOsRevision: revisionOfBrand(brand),
        intent: { contentType: 'music', objective: 'awareness' },
        organizationId: 'org-1',
      }).identityContribution,
    ).not.toHaveProperty('palette');
  });

  it('adds no guardrails without a Policy or with empty lists', () => {
    for (const brandOsRevision of [
      revision(),
      revision(createDefaultBrandPublishPolicy()),
    ])
      expect(
        buildHarnessInput({ brandOsRevision, intent, organizationId: 'org-1' })
          .identityContribution,
      ).not.toHaveProperty('guardrails');
  });
  it('projects approved music guidance and voice without draft or typed visual/strategy fields', () => {
    const approved = revision({
      ...createDefaultBrandPublishPolicy(),
      bannedPhrases: ['forbidden lyric'],
    });
    approved.content = {
      ...buildBrandKitDraftFromBrand({
        id: 'brand-1',
        label: 'Acme',
        text: 'approved sound',
        description: 'VISUAL_DESCRIPTION',
        primaryColor: '#abcdef',
        agentConfig: {
          voice: { tone: 'approved warmth' },
          strategy: { goals: ['STRATEGY_SENTINEL'] },
        },
      }),
      policy: approved.content.policy,
    };
    const draft = {
      id: 'brand-1',
      label: 'Draft',
      text: 'DRAFT_GUIDANCE',
      description: '',
      primaryColor: '',
      secondaryColor: '',
      agentConfig: { voice: { tone: 'DRAFT_VOICE' } },
    };
    const input = buildHarnessInput({
      brand: draft,
      brandOsRevision: approved,
      intent: { contentType: 'music', objective: 'awareness' },
      organizationId: 'org-1',
    });
    const projection = JSON.stringify(input.identityContribution);
    expect(projection).toContain('approved sound');
    expect(input.voiceProfile?.tone).toBe('approved warmth');
    expect(projection).toContain('forbidden lyric');
    expect(projection).not.toMatch(
      /VISUAL_DESCRIPTION|abcdef|STRATEGY_SENTINEL|DRAFT/,
    );
    delete approved.content.fields.promptGuidelines;
    delete approved.content.fields.voiceTone;
    const missing = buildHarnessInput({
      brand: draft,
      brandOsRevision: approved,
      intent: { contentType: 'music', objective: 'awareness' },
      organizationId: 'org-1',
    });
    expect(JSON.stringify(missing)).not.toMatch(/DRAFT_GUIDANCE|DRAFT_VOICE/);
    const fallback = buildHarnessInput({
      brand: draft,
      intent: { contentType: 'music', objective: 'awareness' },
      organizationId: 'org-1',
    });
    expect(fallback.identityContribution?.systemDirectives).toEqual([
      'DRAFT_GUIDANCE',
    ]);
    expect(fallback.voiceProfile?.tone).toBe('DRAFT_VOICE');
    for (const contentType of ['image', 'video', 'post'] as const) {
      const control = buildHarnessInput({
        brandOsRevision: approved,
        intent: { contentType, objective: 'awareness' },
        organizationId: 'org-1',
      });
      expect(JSON.stringify(control.identityContribution)).toContain(
        'VISUAL_DESCRIPTION',
      );
      expect(JSON.stringify(control.identityContribution)).toContain('#abcdef');
    }
  });
});

describe('formatHarnessBriefWithinBudget', () => {
  const example = (kind: 'anti_example' | 'brand_example', n: number) => ({
    content: `${kind} line ${n} `.padEnd(200, 'x'),
    id: `${kind}-${n}`,
    kind,
    source: 'genfeed.ai harness',
  });
  const long = (extra: ContentHarnessBrief['sources']) => ({
    ...brief(extra),
    guardrails: ['Stay within 2200 characters.'],
    systemDirectives: ['Write as Acme.'],
  });

  it('returns the full text when it already fits', () => {
    const value = long([example('brand_example', 1)]);
    expect(formatHarnessBriefWithinBudget(value, 10_000)).toBe(
      formatHarnessBrief(value),
    );
  });

  it('drops reference sections from the end until the brief fits, keeping the rules', () => {
    const value = long([
      ...Array.from({ length: 4 }, (_, i) => example('anti_example', i)),
      ...Array.from({ length: 4 }, (_, i) => example('brand_example', i)),
    ]);
    const full = formatHarnessBrief(value);
    const limit = full.length - 100;

    const text = formatHarnessBriefWithinBudget(value, limit);

    expect(text.length).toBeLessThanOrEqual(limit);
    expect(text).not.toContain('REFERENCE SIGNALS');
    expect(text).toContain('AVOID');
    expect(text).toContain('SYSTEM DIRECTIVES:');
    expect(text).toContain('GUARDRAILS:');
  });

  it('returns the full brief when the directives and Brand Truth alone overfill the limit, so the caller can refuse it', () => {
    const value = {
      ...long([
        cited('BRAND_TRUTH', 'Pricing is $19.'),
        example('brand_example', 1),
      ]),
    };

    const text = formatHarnessBriefWithinBudget(value, 20);

    expect(text).toBe(formatHarnessBrief(value));
    expect(text.length).toBeGreaterThan(20);
  });

  it('returns an empty string for no brief', () => {
    expect(formatHarnessBriefWithinBudget(null, 6000)).toBe('');
  });
});
