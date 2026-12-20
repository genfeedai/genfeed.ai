import {
  accountToolText,
  harnessReceiptText,
} from '@mcp/shared/utils/tool-result-text.util';

describe('MCP readable tool results', () => {
  it('confirms a profile lookup without exposing internal identifiers', () => {
    expect(
      accountToolText({
        profile: {
          isOnboardingCompleted: true,
          organizationId: 'org-private',
          role: 'user',
          userId: 'user-private',
        },
      }),
    ).toBe('Connected to Genfeed.\nRole: User\nAccount setup: Complete');
  });

  it('asks an organization that never paid to pay $5 to start', () => {
    expect(
      accountToolText(
        {
          profile: {
            isOnboardingCompleted: true,
            needsFirstPayment: true,
            organizationSlug: 'acme',
            role: 'user',
          },
        },
        { appUrl: 'https://app.genfeed.ai' },
      ),
    ).toBe(
      [
        'Connected to Genfeed.',
        'Role: User',
        'Account setup: Complete',
        'Pay $5 to start: it buys $10 of credits, and the first X, Instagram and LinkedIn posts are written with them (https://app.genfeed.ai/onboarding/plans?organization=acme).',
      ].join('\n'),
    );
  });

  it('names the organization, active brand and brands next to the ids it hides (#7138)', () => {
    const text = accountToolText({
      profile: {
        brandCount: 2,
        brandId: 'brand-private',
        brandName: 'Beta',
        brands: [
          { id: 'brand-private', name: 'Beta' },
          { id: 'brand-other', name: 'Acme' },
        ],
        organizationId: 'org-private',
        organizationName: 'Acme Studio',
        role: 'admin',
        userId: 'user-private',
      },
    });

    expect(text).toBe(
      [
        'Connected to Genfeed.',
        'Organization: Acme Studio',
        'Role: Admin',
        'Active brand: Beta',
        'Brands (2): Beta, Acme',
      ].join('\n'),
    );
    expect(text).not.toMatch(/private|brand-other/);
  });

  it('names the other organizations an all-organizations connection can act in', () => {
    const text = accountToolText({
      organizations: [
        { isDefault: true, name: 'Acme Studio' },
        { isDefault: false, name: 'North Studio' },
        { isDefault: false, name: 'South Studio' },
      ],
      profile: { organizationName: 'Acme Studio', role: 'owner' },
    });

    expect(text).toContain('Organization: Acme Studio');
    expect(text).toContain(
      'Organizations: Acme Studio (default), North Studio, South Studio.',
    );
  });

  it('says nothing about other organizations for a single-organization connection', () => {
    expect(
      accountToolText({
        organizations: [{ isDefault: true, name: 'Acme Studio' }],
        profile: { organizationName: 'Acme Studio', role: 'owner' },
      }),
    ).not.toContain('Organizations:');
  });

  it('reads a count when the brand names are unavailable (#7276)', () => {
    expect(accountToolText({ profile: { brandCount: 3, role: 'user' } })).toBe(
      'Connected to Genfeed.\nRole: User\nBrands: 3',
    );
  });

  it('points a caller with no brands at the app and an admin (#7176)', () => {
    const text = accountToolText(
      { profile: { brandCount: 0, brands: [], role: 'user' } },
      { brandsUrl: 'https://app.genfeed.ai/settings/brands' },
    );

    expect(text).toContain('Brands: none yet');
    expect(text).toContain('https://app.genfeed.ai/settings/brands');
    expect(text).toContain('organization admin');
  });

  it('says access is missing, not that there are no brands, when the organization has some', () => {
    const text = accountToolText({
      profile: {
        brandAccessMessage: 'You have no brand access. Ask an admin.',
        brandCount: 0,
        brands: [],
        organizationBrandCount: 4,
        role: 'user',
      },
    });

    expect(text).toContain(
      'Brands: none available to you. You have no brand access. Ask an admin.',
    );
    expect(text).not.toMatch(/none yet|create/i);
  });

  it('distinguishes zero balances from unavailable balances and reports usage', () => {
    expect(
      accountToolText({
        credits: { balance: 0 },
        usage: {
          usage7Days: 12,
          usage30Days: 40,
          trendPercentage: -5,
          breakdown: [{ source: 'image', amount: 12, count: 3 }],
        },
      }),
    ).toContain('Credits available: 0');
    expect(accountToolText({ credits: { balance: null } })).toContain(
      'Credits available: Unavailable',
    );
    expect(
      accountToolText({ usage: { usage7Days: 12, usage30Days: 40 } }),
    ).toContain('Credits used in the last 7 days: 12');
  });

  it('lists spend by source as readable lines and leaves chart series out', () => {
    const text = accountToolText({
      usage: {
        breakdown: [
          { amount: 12, count: 3, source: 'image-generation' },
          { amount: 4, count: 1, source: 'caption' },
        ],
        dailySeries: [{ amount: 12, date: '2026-01-02' }],
        usage30Days: 16,
      },
    });

    expect(text.split('\n')).toEqual([
      'Credits used in the last 30 days: 16',
      'Credits used by source in the last 30 days:',
      '- Image generation: 12',
      '- Caption: 4',
    ]);
  });

  describe('generation harness receipt', () => {
    const applied = {
      appliedPacks: [{ id: 'brand-voice', version: '1.2.0' }],
      brandId: 'brand-private',
      enhancedPrompt: 'A calm studio portrait, soft light',
      originalPrompt: 'portrait',
      source: 'brand',
      status: 'applied',
    };

    it('announces the submitted prompt, source and packs without identifiers', () => {
      const text = harnessReceiptText({
        generationHarness: {
          ...applied,
          brandedGenerationReceiptId: 'receipt-private',
          knowledgeReceipts: [{ sourceId: 'source-private' }],
        },
      });

      expect(text).toBe(
        [
          'Prompt enhancement: applied (brand setting)',
          'Prompt sent to the model:',
          'A calm studio portrait, soft light',
          'Your original prompt:',
          'portrait',
          'Applied packs: brand-voice 1.2.0',
        ].join('\n'),
      );
      expect(text).not.toMatch(/private/);
    });

    it('says the prompt went unchanged when enhancement was skipped', () => {
      expect(
        harnessReceiptText({
          generationHarness: {
            appliedPacks: [],
            enhancedPrompt: 'portrait',
            originalPrompt: 'portrait',
            source: 'request',
            status: 'skipped',
          },
        }),
      ).toBe(
        [
          'Prompt enhancement: skipped (this call)',
          'Prompt sent unchanged:',
          'portrait',
        ].join('\n'),
      );
    });

    it('says why Auto chose the model, and nothing when the reason is unreadable', () => {
      const textFor = (autoModel: unknown) =>
        harnessReceiptText({ generationHarness: { ...applied, autoModel } });

      expect(
        textFor({
          prioritize: 'balanced',
          reasons: ['prompt_strength', 'retired_reason', 'past_results'],
          strengths: ['portrait'],
        }),
      ).toContain(
        'Why Auto chose this model: strong at portrait; better recent results',
      );
      expect(textFor(undefined)).not.toContain('Why Auto');
      expect(textFor({ prioritize: 'x', reasons: ['tie'] })).not.toContain(
        'Why Auto',
      );
    });

    it('explains the production terms next to the words the user wrote', () => {
      const text = harnessReceiptText({
        generationHarness: {
          ...applied,
          vocabulary: [
            { heard: 'from above', termId: 'high-angle-shot' },
            { termId: 'film-noir' },
            { termId: 'retired-term' },
            null,
          ],
        },
      });

      expect(text).toMatch(
        /Production terms in the prompt:\n"from above" → high-angle shot: .+\nfilm noir: .+\nApplied packs/,
      );
      expect(text).not.toContain('retired-term');
    });

    it('stays silent when there is no usable receipt', () => {
      expect(harnessReceiptText({ id: 'x' })).toBeUndefined();
      expect(harnessReceiptText({ generationHarness: null })).toBeUndefined();
      expect(
        harnessReceiptText({ generationHarness: { status: 'applied' } }),
      ).toBeUndefined();
    });

    it('renders scannable human structured prompt blocks alongside the wire prompt when structuredPrompt is present', () => {
      const text = harnessReceiptText({
        generationHarness: {
          ...applied,
          structuredPrompt: {
            assetType: 'image',
            avoid: ['watermarks'],
            camera: 'Close-up',
            intent: 'Studio founder portrait',
            lighting: 'Soft window light',
            subject: 'Calm founder portrait',
          },
        },
      });

      expect(text).toContain('Structured prompt:');
      expect(text).toContain('INTENT\nStudio founder portrait');
      expect(text).toContain('SUBJECT\nCalm founder portrait');
      expect(text).toContain('CAMERA\nClose-up');
      expect(text).toContain('AVOID\nwatermarks');
      expect(text).toContain(
        'Prompt sent to the model:\nA calm studio portrait, soft light',
      );
    });

    it('renders voice structured prompt blocks with Verbatim mode', () => {
      const text = harnessReceiptText({
        generationHarness: {
          appliedPacks: [],
          enhancedPrompt: 'Welcome to Genfeed.',
          originalPrompt: 'Welcome to Genfeed.',
          source: 'brand',
          status: 'applied',
          structuredPrompt: {
            assetType: 'voice',
            delivery: 'Warm, confident',
            isVerbatim: true,
            pacing: 'measured',
            script: 'Welcome to Genfeed.',
          },
        },
      });

      expect(text).toContain('MODE\nVerbatim');
      expect(text).toContain('SCRIPT\nWelcome to Genfeed.');
      expect(text).toContain('DELIVERY\nWarm, confident');
    });
  });
});
