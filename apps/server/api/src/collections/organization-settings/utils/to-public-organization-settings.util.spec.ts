import { toPublicOrganizationSettings } from '@api/collections/organization-settings/utils/to-public-organization-settings.util';

describe('toPublicOrganizationSettings', () => {
  it('replaces each stored secret with whether it is set', () => {
    const result = toPublicOrganizationSettings({
      byokKeys: { openai: { apiKey: 'ciphertext', isEnabled: true } },
      byokOpenrouterApiKey: 'openrouter-key',
      timezone: 'UTC',
      webhookSecret: 'signing-secret',
    });

    expect(result).toStrictEqual({
      hasByokKeys: true,
      hasByokOpenrouterApiKey: true,
      hasWebhookSecret: true,
      timezone: 'UTC',
    });
  });

  it.each([
    { byokKeys: {}, byokOpenrouterApiKey: null, webhookSecret: null },
    { byokKeys: { openai: { apiKey: '' } }, webhookSecret: '' },
    {},
  ])('reports unset secrets for %o', (settings) => {
    expect(toPublicOrganizationSettings(settings)).toStrictEqual({
      hasByokKeys: false,
      hasByokOpenrouterApiKey: false,
      hasWebhookSecret: false,
    });
  });
});
