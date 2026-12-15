import {
  accountToolText,
  dataToolResult,
  formatToolData,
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
            role: 'user',
          },
        },
        { firstPaymentUrl: 'https://app.genfeed.ai/onboarding/plans' },
      ),
    ).toBe(
      [
        'Connected to Genfeed.',
        'Role: User',
        'Account setup: Complete',
        'Pay $5 to start: it buys $10 of credits, and the first X, Instagram and LinkedIn posts are written with them (https://app.genfeed.ai/onboarding/plans).',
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

  it('keeps names, metrics, and follow-up data while hiding technical fields', () => {
    const data = {
      brands: [
        {
          id: 'brand-private',
          name: 'Genfeed',
          organizationId: 'org-private',
          isActive: true,
          credentials: [{ accessToken: 'secret' }],
        },
      ],
      nextCursor: 'cursor-private',
    };
    const result = dataToolResult(data, 'Brands');
    expect(result.structuredContent.data).toBe(data);
    expect(result.content[0].text).toContain('Genfeed');
    expect(result.content[0].text).not.toMatch(/private|secret|\{|\}/);
    expect(formatToolData({ brands: [] })).toBe('Brands: None found.');
  });

  it('preserves short content, bounds lists, and does not invent success', () => {
    expect(
      formatToolData({ status: 'FAILED', message: 'Try again.' }),
    ).toContain('Status: Failed');
    expect(formatToolData({ content: 'A {literal} code example' })).toContain(
      'A {literal} code example',
    );
    expect(
      formatToolData({ cost: { credits: null }, isAvailable: false }),
    ).toContain('Credits: Unavailable');
    expect(
      formatToolData(
        Array.from({ length: 30 }, (_, i) => ({ name: `Item ${i}` })),
      ),
    ).toContain('25 more');
  });

  it('reads a TikTok Inbox receipt as delivered, not published', () => {
    const inbox = formatToolData({
      isInboxDelivery: true,
      label: 'Launch clip',
      state: 'published',
      status: 'public',
    });
    expect(inbox).toContain('State: Delivered to TikTok Inbox');
    expect(inbox).toContain('Status: Delivered to TikTok Inbox');
    expect(inbox).not.toMatch(/Published|Public/);

    expect(
      formatToolData({ label: 'Live clip', state: 'published' }),
    ).toContain('State: Published');
  });

  it('keeps validation and token health metrics visible, while omitting auth material', () => {
    const text = formatToolData({
      isValid: false,
      tokenFreshness: 'pass',
      accessToken: 'secret',
      authToken: 'secret',
      external_id: 'opaque',
      result: { organizationId: 'private', name: 'Example' },
    });
    expect(text).toContain('Is Valid: No');
    expect(text).toContain('Token Freshness: pass');
    expect(text).not.toMatch(/secret|opaque|private/);
  });
  it('keeps connection links usable without displaying URL identifiers as text', () => {
    const data = {
      authorizationUrl: 'https://example.com/oauth?state=private',
      userID: 'private',
      id: 'private',
      isValid: true,
    };
    const result = dataToolResult(data);
    expect(result.content[0].text).toContain(
      '[Open authorization](https://example.com/oauth?state=private)',
    );
    expect(result.content[0].text.replace(/\]\([^)]*\)/g, ']')).not.toContain(
      'private',
    );
    expect(result.structuredContent.data).toBe(data);
  });

  it('bounds deep, wide and long summaries while retaining full machine data', () => {
    const data = {
      status: 'FAILED',
      message: 'Reconnect first.',
      rows: Array.from({ length: 30 }, (_, i) => ({
        name: `Row ${i}`,
        content: 'Long paragraph '.repeat(1000),
        nested: { a: { b: { c: 'deep' } } },
      })),
    };
    const result = dataToolResult(data);
    expect(result.structuredContent.data).toBe(data);
    const text = result.content[0].text;
    expect(text.length).toBeLessThanOrEqual(2400);
    expect(text).toContain('Status: Failed');
    expect(text).toContain('Reconnect first.');
    expect(text).toContain('structured result');
    expect(text).not.toContain('Row 5');
  });

  it('keeps usable links atomic and preserves omitted fields in structured data', () => {
    const data = {
      name: 'Example',
      ...Object.fromEntries(
        Array.from({ length: 40 }, (_, i) => [
          `field${i}`,
          'Details '.repeat(50),
        ]),
      ),
      authorizationUrl: `https://example.com/auth?state=${'x'.repeat(4000)}`,
    };
    const result = dataToolResult(data);
    expect(result.structuredContent.data).toBe(data);
    const text = result.content[0].text;
    expect(text.length).toBeLessThanOrEqual(
      2400 + data.authorizationUrl.length + 30,
    );
    expect(text).toContain('Example');
    expect(text).not.toMatch(/\[[^\]]*$/);
    expect(text).toContain(`](${data.authorizationUrl})`);
    expect(formatToolData([{ authorizationUrl: data.authorizationUrl }])).toBe(
      `- [Open authorization](${data.authorizationUrl})`,
    );
    expect(formatToolData({ authorizationUrl: data.authorizationUrl })).toBe(
      `[Open authorization](${data.authorizationUrl})`,
    );
    expect(text).toContain('structured result');
  });

  it('keeps unicode previews valid and prioritizes errors after many details', () => {
    const result = formatToolData({
      ...Object.fromEntries(
        Array.from({ length: 20 }, (_, i) => [`field${i}`, 'detail']),
      ),
      message: 'Correct the input.',
      status: 'FAILED',
      name: '😀'.repeat(300),
    });
    expect(result).toContain('Correct the input.');
    expect(result).toContain('Status: Failed');
    expect(result).not.toMatch(/[\uD800-\uDBFF](?![\uDC00-\uDFFF])/u);
    expect(result).toContain('structured result');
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

    it('appends the receipt to a data result next to the summary', () => {
      const result = dataToolResult(
        { generationHarness: applied, status: 'PROCESSING' },
        'Generate',
      );

      expect(result.content[0].text).toContain('Status: Processing');
      expect(result.content[0].text).toContain(
        'Prompt sent to the model:\nA calm studio portrait, soft light',
      );
      expect(result.content[0].text).not.toMatch(/private/);
      expect(result.structuredContent.data).toMatchObject({
        generationHarness: { enhancedPrompt: applied.enhancedPrompt },
      });
    });
  });
});
