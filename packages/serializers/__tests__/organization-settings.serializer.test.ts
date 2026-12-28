import { SubscriptionTier } from '@genfeedai/contracts';
import { OrganizationSerializer } from '@serializers/server/organizations/organization.serializer';
import { OrganizationSettingSerializer } from '@serializers/server/organizations/organization-settings.serializer';
import { describe, expect, it } from 'vitest';

const settingsFixture = {
  hasOrganizationBilling: true,
  hasPaidModuleSubscription: false,
  id: 'organization-settings-fixture',
  isDeleted: false,
  organizationId: 'organization-fixture',
  seatsLimit: 1,
  timezone: 'UTC',
};

describe('OrganizationSettingSerializer subscription tier', () => {
  it.each([
    SubscriptionTier.FREE,
    SubscriptionTier.SCALE,
    SubscriptionTier.ENTERPRISE,
    'future-tier',
    'FREE',
    '',
    null,
  ])('retains raw tier %j and neighboring settings', (subscriptionTier) => {
    const settings = { ...settingsFixture, subscriptionTier };
    const before = structuredClone(settings);

    expect(OrganizationSettingSerializer.serialize(settings)).toEqual({
      data: {
        attributes: {
          hasOrganizationBilling: true,
          hasPaidModuleSubscription: false,
          isDeleted: false,
          seatsLimit: 1,
          subscriptionTier,
          timezone: 'UTC',
        },
        id: 'organization-settings-fixture',
        type: 'organization-setting',
      },
    });
    expect(settings).toEqual(before);
  });

  it('leaves out the retired white label setting while its column still exists', () => {
    const { data } = OrganizationSettingSerializer.serialize({
      ...settingsFixture,
      isWhitelabelEnabled: true,
    });
    expect(data.attributes).not.toHaveProperty('isWhitelabelEnabled');
  });

  it('does not invent a tier when the source settings have none', () => {
    expect(OrganizationSettingSerializer.serialize(settingsFixture)).toEqual({
      data: {
        attributes: {
          hasOrganizationBilling: true,
          hasPaidModuleSubscription: false,
          isDeleted: false,
          seatsLimit: 1,
          timezone: 'UTC',
        },
        id: 'organization-settings-fixture',
        type: 'organization-setting',
      },
    });
  });
});

describe('OrganizationSettingSerializer secrets', () => {
  it('reports whether each secret is set', () => {
    const document = OrganizationSettingSerializer.serialize({
      ...settingsFixture,
      hasByokKeys: true,
      hasByokOpenrouterApiKey: false,
      hasWebhookSecret: true,
    });

    expect(document.data).toMatchObject({
      attributes: {
        hasByokKeys: true,
        hasByokOpenrouterApiKey: false,
        hasWebhookSecret: true,
      },
    });
  });

  it('leaves the webhook secret out of the organization relation', () => {
    const document = OrganizationSerializer.serialize({
      id: 'organization-fixture',
      settings: { ...settingsFixture, webhookSecret: 'signing-secret' },
    });

    expect(JSON.stringify(document)).not.toContain('signing-secret');
  });

  it('still writes a new webhook secret into a request body', () => {
    expect(
      OrganizationSettingSerializer.serialize({
        ...settingsFixture,
        webhookSecret: 'replacement-secret',
      }).data,
    ).toMatchObject({
      attributes: { webhookSecret: 'replacement-secret' },
    });
  });
});
