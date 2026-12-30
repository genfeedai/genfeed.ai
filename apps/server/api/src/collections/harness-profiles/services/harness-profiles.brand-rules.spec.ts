import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@genfeedai/prisma', async () => {
  const { canonicalPrismaMock } = await import(
    '@api/shared/testing/prisma-mock'
  );
  return canonicalPrismaMock();
});

import { HarnessProfilesService } from '@api/collections/harness-profiles/services/harness-profiles.service';
import { NotFoundException } from '@api/exceptions/not-found.exception';
import { createHarnessProfileStore } from '@api/shared/testing/harness-profile-store';
import { HarnessProfileSerializer } from '@genfeedai/serializers';
import { createMockLogger } from '@libs/logger/logger.mock';

describe('HarnessProfilesService brand rules', () => {
  const logger = createMockLogger();
  let store: ReturnType<typeof createHarnessProfileStore>;
  let service: HarnessProfilesService;

  beforeEach(() => {
    vi.clearAllMocks();
    store = createHarnessProfileStore({ 'brand-1': 'org-1' });
    service = new HarnessProfilesService(store.prisma, logger);
  });

  it('clears a stored instruction list when it is saved empty', async () => {
    const profile = await service.create(
      {
        brandId: 'brand-1',
        label: 'Acme',
        rules: {
          styleDirectives: ['Keep sentences short'],
          systemDirectives: ['Write about paper boats'],
        },
        scope: 'brand',
      },
      'org-1',
      'user-1',
    );

    await service.update(
      profile.id,
      { rules: { systemDirectives: [] } },
      'org-1',
    );

    const contribution = await service.buildContributionForBrand(
      'org-1',
      'brand-1',
    );
    expect(JSON.stringify(contribution)).not.toContain('paper boats');
    expect(JSON.stringify(contribution)).toContain('Keep sentences short');
  });

  it('returns the stored instruction lists to the app', async () => {
    const profile = await service.create(
      {
        brandId: 'brand-1',
        label: 'Acme',
        rules: { systemDirectives: ['Write about paper boats'] },
        scope: 'brand',
      },
      'org-1',
      'user-1',
    );

    const document = HarnessProfileSerializer.serialize(profile);

    expect(JSON.stringify(document)).toContain('Write about paper boats');
  });

  it('creates the brand harness and shows accepted rules in what generation reads', async () => {
    const result = await service.saveAcceptedRules({
      brandId: 'brand-1',
      organizationId: 'org-1',
      rules: ['Never use "synergy".', 'Prefer "help" over "empower".'],
      userId: 'user-1',
    });

    expect(result.added).toEqual([
      'Never use "synergy".',
      'Prefer "help" over "empower".',
    ]);
    const contribution = await service.buildContributionForBrand(
      'org-1',
      'brand-1',
    );
    expect(contribution?.guardrails).toEqual([
      'Never use "synergy".',
      'Prefer "help" over "empower".',
    ]);
  });

  it('adds to the existing rules and skips one already saved, ignoring case and punctuation', async () => {
    await service.saveAcceptedRules({
      brandId: 'brand-1',
      organizationId: 'org-1',
      rules: ['Never use "synergy".'],
    });

    const result = await service.saveAcceptedRules({
      brandId: 'brand-1',
      organizationId: 'org-1',
      rules: ['never use synergy', 'Never use "leverage".'],
    });

    expect(result.added).toEqual(['Never use "leverage".']);
    expect(result.profile.guardrails).toEqual([
      'Never use "synergy".',
      'Never use "leverage".',
    ]);
    expect(store.profiles).toHaveLength(1);
  });

  it('writes nothing when every rule is already saved', async () => {
    await service.saveAcceptedRules({
      brandId: 'brand-1',
      organizationId: 'org-1',
      rules: ['Never use "synergy".'],
    });
    const revisionsBefore = store.revisions.length;

    const result = await service.saveAcceptedRules({
      brandId: 'brand-1',
      organizationId: 'org-1',
      rules: ['Never use "synergy".'],
    });

    expect(result.added).toEqual([]);
    expect(store.revisions).toHaveLength(revisionsBefore);
  });

  it('refuses a brand that belongs to another organization and saves nothing', async () => {
    await expect(
      service.saveAcceptedRules({
        brandId: 'brand-1',
        organizationId: 'org-2',
        rules: ['Never use "synergy".'],
      }),
    ).rejects.toBeInstanceOf(NotFoundException);

    expect(store.profiles).toEqual([]);
  });

  it('keeps the guardrails the brand already had', async () => {
    store.profiles.push({
      brandId: 'brand-1',
      content: { guardrails: ['Avoid generic AI phrasing'] },
      createdAt: new Date(),
      createdById: null,
      currentVersion: 1,
      description: null,
      id: 'profile-existing',
      isDefault: true,
      isDeleted: false,
      label: 'Content rules',
      organizationId: 'org-1',
      scope: 'brand',
      status: 'active',
      updatedAt: new Date(),
    });

    const result = await service.saveAcceptedRules({
      brandId: 'brand-1',
      organizationId: 'org-1',
      rules: ['Never use "synergy".'],
    });

    expect(result.profile.id).toBe('profile-existing');
    expect(result.profile.guardrails).toEqual([
      'Avoid generic AI phrasing',
      'Never use "synergy".',
    ]);
  });

  it('records the accepted rules as a rule-proposal revision by the user', async () => {
    await service.saveAcceptedRules({
      brandId: 'brand-1',
      organizationId: 'org-1',
      rules: ['Never use "synergy".'],
      userId: 'user-1',
    });

    expect(
      store.revisions.map((revision) => [
        revision.version,
        revision.source,
        revision.actorUserId,
      ]),
    ).toEqual([
      [1, 'RULE_PROPOSAL', 'user-1'],
      [2, 'RULE_PROPOSAL', 'user-1'],
    ]);
  });

  it('previews what would be added without writing a profile or a revision', async () => {
    const result = await service.previewAcceptedRules({
      brandId: 'brand-1',
      organizationId: 'org-1',
      rules: ['Never use "synergy".'],
    });

    expect(result).toEqual({
      added: ['Never use "synergy".'],
      alreadySaved: [],
    });
    expect(store.profiles).toEqual([]);
    expect(store.revisions).toEqual([]);
  });

  it('previews a rule the brand already has as already saved', async () => {
    await service.saveAcceptedRules({
      brandId: 'brand-1',
      organizationId: 'org-1',
      rules: ['Never use "synergy".'],
    });

    const result = await service.previewAcceptedRules({
      brandId: 'brand-1',
      organizationId: 'org-1',
      rules: ['never use synergy', 'Never use "leverage".'],
    });

    expect(result).toEqual({
      added: ['Never use "leverage".'],
      alreadySaved: ['never use synergy'],
    });
  });

  it('refuses to preview for a brand of another organization', async () => {
    await expect(
      service.previewAcceptedRules({
        brandId: 'brand-1',
        organizationId: 'org-2',
        rules: ['Never use "synergy".'],
      }),
    ).rejects.toBeInstanceOf(NotFoundException);
  });

  describe('rules limited to some platforms', () => {
    const createLimited = () =>
      service.create(
        {
          brandId: 'brand-1',
          guardrails: ['No hype'],
          label: 'Rules',
          platformRules: {
            bannedPhrases: [{ platforms: ['twitter'], text: 'thread' }],
            guardrails: [{ platforms: ['linkedin'], text: 'No emoji' }],
            lineRules: [{ platforms: ['instagram'], text: 'Five words' }],
          },
          scope: 'founder',
          structure: { lineRules: ['One idea per line'] },
          voice: { bannedPhrases: ['game changer'] },
        },
        'org-1',
        'user-1',
      );
    const read = (platform?: string) =>
      service.buildContributionForBrand('org-1', 'brand-1', platform);

    it('adds a limited rule only to content for its platforms', async () => {
      await createLimited();

      expect((await read('linkedin'))?.guardrails).toEqual([
        'No hype',
        'No emoji',
        'Avoid phrase: game changer.',
      ]);
      expect((await read('x'))?.guardrails).toEqual([
        'No hype',
        'Avoid phrase: game changer.',
        'Avoid phrase: thread.',
      ]);
      expect((await read('instagram'))?.styleDirectives).toContain(
        'Line rules: One idea per line | Five words.',
      );
      const general = await read();
      expect(general?.guardrails).toEqual([
        'No hype',
        'Avoid phrase: game changer.',
      ]);
      expect(general?.styleDirectives).toContain(
        'Line rules: One idea per line.',
      );
    });

    it('keeps a limited rule limited when the same line is written again', async () => {
      const profile = await createLimited();

      const updated = await service.update(
        profile.id,
        {
          guardrails: ['No hype', 'no  emoji'],
          voice: { bannedPhrases: ['game changer', 'Thread'] },
        },
        'org-1',
      );

      expect(updated.guardrails).toEqual(['No hype']);
      expect(updated.voice.bannedPhrases).toEqual(['game changer']);
      expect(updated.platformRules?.guardrails).toEqual([
        { platforms: ['linkedin'], text: 'No emoji' },
      ]);
    });

    it('ignores a stored page-level platform list and scope, and keeps both on save', async () => {
      const profile = await createLimited();
      const stored = store.profiles[0];
      stored.content = { ...stored.content, platforms: ['linkedin'] };

      const updated = await service.update(
        profile.id,
        { guardrails: ['No hype', 'No jargon'] },
        'org-1',
      );

      expect((await read('tiktok'))?.guardrails).toEqual([
        'No hype',
        'No jargon',
        'Avoid phrase: game changer.',
      ]);
      expect(updated.scope).toBe('founder');
      expect(store.profiles[0].content.platforms).toEqual(['linkedin']);
    });

    it('counts a limited rule as already saved', async () => {
      await createLimited();

      const result = await service.saveAcceptedRules({
        brandId: 'brand-1',
        organizationId: 'org-1',
        rules: ['No emoji.'],
      });

      expect(result.added).toEqual([]);
    });
  });
});
