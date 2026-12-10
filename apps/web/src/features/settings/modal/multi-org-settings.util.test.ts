import type {
  IByokProviderStatus,
  IOrganizationSetting,
} from '@genfeedai/contracts/interfaces';
import { describe, expect, it } from 'vitest';
import {
  areStringSetsEqual,
  resolveMultiOrgField,
  summarizeMultiOrgByokProviders,
} from './multi-org-settings.util';

describe('multi-org-settings.util', () => {
  describe('resolveMultiOrgField', () => {
    it('returns empty when no settings are loaded', () => {
      expect(resolveMultiOrgField([], (s) => s.defaultLocale)).toEqual({
        kind: 'empty',
      });
    });

    it('returns uniform when every organization agrees on the field', () => {
      const settings = [
        { defaultLocale: 'en' } as IOrganizationSetting,
        { defaultLocale: 'en' } as IOrganizationSetting,
      ];
      expect(resolveMultiOrgField(settings, (s) => s.defaultLocale)).toEqual({
        kind: 'uniform',
        value: 'en',
      });
    });

    it('returns mixed when organizations differ on the field', () => {
      const settings = [
        { defaultLocale: 'en' } as IOrganizationSetting,
        { defaultLocale: 'fr' } as IOrganizationSetting,
      ];
      expect(resolveMultiOrgField(settings, (s) => s.defaultLocale)).toEqual({
        kind: 'mixed',
        values: ['en', 'fr'],
      });
    });

    it('supports order-insensitive array comparisons with areStringSetsEqual', () => {
      const uniform = [
        {
          webhookEventTypes: ['release.published', 'target.failed'],
        } as IOrganizationSetting,
        {
          webhookEventTypes: ['target.failed', 'release.published'],
        } as IOrganizationSetting,
      ];
      expect(
        resolveMultiOrgField(
          uniform,
          (s) => s.webhookEventTypes ?? [],
          areStringSetsEqual,
        ),
      ).toMatchObject({ kind: 'uniform' });

      const mixed = [
        { webhookEventTypes: ['release.published'] } as IOrganizationSetting,
        { webhookEventTypes: ['target.failed'] } as IOrganizationSetting,
      ];
      expect(
        resolveMultiOrgField(
          mixed,
          (s) => s.webhookEventTypes ?? [],
          areStringSetsEqual,
        ),
      ).toMatchObject({ kind: 'mixed' });
    });
  });

  describe('summarizeMultiOrgByokProviders', () => {
    const provider = (
      overrides: Partial<IByokProviderStatus>,
    ): IByokProviderStatus => ({
      description: 'desc',
      docsUrl: 'https://example.com',
      hasKey: false,
      isEnabled: false,
      label: 'OpenAI',
      maskedKey: null,
      provider: 'openai',
      requiresSecret: false,
      ...overrides,
    });

    it('marks a provider uniform when all organizations share the same state and mask', () => {
      const summary = summarizeMultiOrgByokProviders([
        [provider({ hasKey: true, isEnabled: true, maskedKey: 'sk-***1234' })],
        [provider({ hasKey: true, isEnabled: true, maskedKey: 'sk-***1234' })],
      ]);
      expect(summary).toHaveLength(1);
      expect(summary[0]?.isMixed).toBe(false);
      expect(summary[0]?.status.maskedKey).toBe('sk-***1234');
    });

    it('marks a provider mixed when one organization has a key and another does not', () => {
      const summary = summarizeMultiOrgByokProviders([
        [provider({ hasKey: true, isEnabled: true, maskedKey: 'sk-***1234' })],
        [provider({ hasKey: false, isEnabled: false, maskedKey: null })],
      ]);
      expect(summary[0]?.isMixed).toBe(true);
      expect(summary[0]?.connectedCount).toBe(1);
      expect(summary[0]?.totalCount).toBe(2);
      expect(summary[0]?.status.maskedKey).toBeNull();
    });

    it('marks a provider mixed when connected organizations carry different keys', () => {
      const summary = summarizeMultiOrgByokProviders([
        [provider({ hasKey: true, isEnabled: true, maskedKey: 'sk-***1111' })],
        [provider({ hasKey: true, isEnabled: true, maskedKey: 'sk-***2222' })],
      ]);
      expect(summary[0]?.isMixed).toBe(true);
    });
  });
});
