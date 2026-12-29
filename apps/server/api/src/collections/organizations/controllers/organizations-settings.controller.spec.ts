import type { AuthenticatedUser } from '@api/auth/interfaces/authenticated-user.interface';
import { BrandsService } from '@api/collections/brands/services/brands.service';
import { IngredientsService } from '@api/collections/ingredients/services/ingredients.service';
import { MembersService } from '@api/collections/members/services/members.service';
import { DefaultModelFieldsService } from '@api/collections/models/services/default-model-fields.service';
import { OrganizationSettingsService } from '@api/collections/organization-settings/services/organization-settings.service';
import { PublishingQuotaTierService } from '@api/collections/organization-settings/services/publishing-quota-tier.service';
import { VoyagerOrgModelsService } from '@api/collections/organization-settings/services/voyager-org-models.service';
import { OrganizationsSettingsController } from '@api/collections/organizations/controllers/organizations-settings.controller';
import {
  CALLER_USER_ID,
  createOrganizationSettingsWorld,
  HOME_BRAND_ID,
  HOME_ORG_ID,
  MODEL_KEYS_BY_TYPE,
  type OrganizationSettingsWorld,
  OTHER_BRAND_ID,
  OTHER_ORG_ID,
  WEBHOOK_URL,
} from '@api/collections/organizations/controllers/organizations-settings.world.testing';
import { AgentPolicyOverridesService } from '@api/collections/organizations/services/agent-policy-overrides.service';
import { AccessBootstrapCacheService } from '@api/common/services/access-bootstrap-cache.service';
import { RolesGuard } from '@api/helpers/guards/roles/roles.guard';
import { ByokService } from '@api/services/byok/byok.service';
import { WebhookDispatchService } from '@api/services/webhook-client/webhook-client.module';
import {
  ApiKeyScope,
  ByokProvider,
  MemberRole,
  MetadataExtension,
} from '@genfeedai/contracts';
import { SUBSCRIPTIONS_SERVICE } from '@genfeedai/contracts/interfaces/billing';
import { LoggerService } from '@libs/logger/logger.service';
import { EncryptionUtil } from '@libs/utils/encryption/encryption.util';
import type { INestApplication } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { Test } from '@nestjs/testing';
import type { NextFunction, Request, Response } from 'express';
import request from 'supertest';

vi.unmock('@genfeedai/prisma');

const deployment = vi.hoisted(() => ({ isBilled: false }));
vi.mock('@genfeedai/config', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@genfeedai/config')>()),
  hasOrganizationBilling: () => deployment.isBilled,
  isSelfHostedDeployment: () => false,
  usesMeteredCredits: () => deployment.isBilled,
}));

const ORDINARY_ROLES = [
  MemberRole.USER,
  MemberRole.CREATOR,
  MemberRole.ANALYTICS,
  MemberRole.SUPPORT,
];
const MANAGER_ROLES = [MemberRole.OWNER, MemberRole.ADMIN];

describe('OrganizationsSettingsController', () => {
  let app: INestApplication;
  let world: OrganizationSettingsWorld;
  let principal: AuthenticatedUser;

  beforeEach(async () => {
    deployment.isBilled = false;
    world = createOrganizationSettingsWorld();
    principal = {
      brandId: HOME_BRAND_ID,
      id: CALLER_USER_ID,
      organizationId: HOME_ORG_ID,
      userId: CALLER_USER_ID,
    };
    const { services } = world;
    const moduleRef = await Test.createTestingModule({
      controllers: [OrganizationsSettingsController],
      providers: [
        Reflector,
        { provide: MembersService, useValue: services.members },
        { provide: RolesGuard, useValue: services.roles },
        { provide: OrganizationSettingsService, useValue: services.settings },
        { provide: PublishingQuotaTierService, useValue: services.quotaTiers },
        { provide: BrandsService, useValue: services.brands },
        { provide: IngredientsService, useValue: services.ingredients },
        {
          provide: AgentPolicyOverridesService,
          useValue: services.agentPolicyOverrides,
        },
        {
          provide: DefaultModelFieldsService,
          useValue: services.defaultModelFields,
        },
        { provide: SUBSCRIPTIONS_SERVICE, useValue: services.subscriptions },
        { provide: ByokService, useValue: services.byok },
        {
          provide: VoyagerOrgModelsService,
          useValue: services.voyagerOrgModels,
        },
        { provide: WebhookDispatchService, useValue: services.webhooks },
        {
          provide: AccessBootstrapCacheService,
          useValue: services.bootstrapCache,
        },
        { provide: EventEmitter2, useValue: services.events },
        { provide: LoggerService, useValue: services.logger },
      ],
    })
      .overrideGuard(RolesGuard)
      .useValue(services.roles)
      .compile();
    app = moduleRef.createNestApplication();
    app.use((req: Request, _res: Response, next: NextFunction) => {
      Object.assign(req, {
        context: {
          isSuperAdmin: principal.isSuperAdmin === true,
          organizationId: principal.organizationId,
        },
        user: principal,
      });
      next();
    });
    await app.init();
  });

  afterEach(async () => {
    await app?.close();
  });

  const http = () => request(app.getHttpServer());
  const url = (organizationId: string, path: string) =>
    `/organizations/${organizationId}/${path}`;
  const read = (path: string, organizationId = HOME_ORG_ID) =>
    http().get(url(organizationId, path));
  const save = (body: object, organizationId = HOME_ORG_ID) =>
    http().patch(url(organizationId, 'settings')).send(body);
  const callerBecomes = (role: MemberRole) => {
    world.caller.roleId = role;
  };
  const asSuperAdmin = () => {
    principal = { ...principal, isSuperAdmin: true };
  };
  const asApiKey = (...scopes: string[]) => {
    principal = { ...principal, isApiKey: true, scopes };
  };
  const joinOtherOrganization = (role: MemberRole) =>
    world.seed('member', {
      organizationId: OTHER_ORG_ID,
      roleId: role,
      userId: CALLER_USER_ID,
    });
  const storedSettings = () =>
    structuredClone(world.rows('organizationSetting'));
  const dropSettings = (organizationId: string) =>
    Object.assign(world.settingsOf(organizationId), {
      organizationId: 'nobody',
    });

  /** Every route that only an owner, an admin or a superadmin may call. */
  const managerRoutes = [
    [
      'a webhook test',
      (org: string) =>
        http()
          .post(url(org, 'settings/webhooks/test'))
          .send({ event: 'target.published' }),
    ],
    ['the BYOK status', (org: string) => read('settings/byok', org)],
    [
      'one BYOK status',
      (org: string) => read(`settings/byok/${ByokProvider.OPENAI}`, org),
    ],
    [
      'a BYOK key check',
      (org: string) =>
        http()
          .post(url(org, `settings/byok/${ByokProvider.OPENAI}/validate`))
          .send({ apiKey: 'sk-test' }),
    ],
    [
      'saving a BYOK key',
      (org: string) =>
        http()
          .put(url(org, `settings/byok/${ByokProvider.OPENAI}`))
          .send({ apiKey: 'sk-test' }),
    ],
    [
      'removing a BYOK key',
      (org: string) =>
        http().delete(url(org, `settings/byok/${ByokProvider.OPENAI}`)),
    ],
    [
      'a settings save',
      (org: string) => save({ isVoiceControlEnabled: true }, org),
    ],
  ] as const;

  const expectUntouched = (before: unknown) => {
    expect(storedSettings()).toEqual(before);
    expect(world.webhookJobs).toEqual([]);
    expect(world.providerCalls).toEqual([]);
    expect(world.finished).toEqual([]);
  };

  describe.each(managerRoutes)('%s', (_name, send) => {
    it.each(ORDINARY_ROLES)('is refused to a %s member', async (role) => {
      callerBecomes(role);
      const before = storedSettings();
      await send(HOME_ORG_ID).expect(403);
      expectUntouched(before);
    });

    it.each(MANAGER_ROLES)('is open to an %s', async (role) => {
      callerBecomes(role);
      const response = await send(HOME_ORG_ID);
      expect(response.status).toBeLessThan(300);
    });

    it('is refused for an organization the caller is not in', async () => {
      const before = storedSettings();
      await send(OTHER_ORG_ID).expect(403);
      expectUntouched(before);
    });

    it('is refused for another organization where the caller is ordinary', async () => {
      joinOtherOrganization(MemberRole.CREATOR);
      const before = storedSettings();
      await send(OTHER_ORG_ID).expect(403);
      expectUntouched(before);
    });

    it('is refused to an API key of an owner without the admin scope', async () => {
      asApiKey();
      const before = storedSettings();
      await send(HOME_ORG_ID).expect(403);
      expectUntouched(before);
    });

    it('is refused to an API key that targets another organization', async () => {
      joinOtherOrganization(MemberRole.OWNER);
      asApiKey(ApiKeyScope.ADMIN);
      const before = storedSettings();
      await send(OTHER_ORG_ID).expect(403);
      expectUntouched(before);
    });
  });

  describe('reading settings', () => {
    it('creates the settings of the active organization when missing', async () => {
      dropSettings(HOME_ORG_ID);
      callerBecomes(MemberRole.USER);
      await read('settings').expect(200);
      expect(world.settingsOf(HOME_ORG_ID)).toBeDefined();
    });

    it('reports secrets as set without returning them', async () => {
      Object.assign(world.settingsOf(HOME_ORG_ID), {
        byokKeys: {
          openrouter: { apiKey: EncryptionUtil.encrypt('sk-or-secret') },
        },
        byokOpenrouterApiKey: 'encrypted-openrouter-key',
      });
      const response = await read('settings').expect(200);
      expect(response.body.data.attributes).toMatchObject({
        hasByokKeys: true,
        hasByokOpenrouterApiKey: true,
        hasWebhookSecret: true,
      });
      expect(response.text).not.toContain('signing secret');
      expect(response.text).not.toContain('encrypted-openrouter-key');
    });

    it.each(['a member', 'a superadmin'])(
      'gives %s the other organization without creating anything',
      async (who) => {
        if (who === 'a member') joinOtherOrganization(MemberRole.USER);
        else asSuperAdmin();
        const response = await read('settings', OTHER_ORG_ID).expect(200);
        expect(response.body.data.id).toBe(`settings of ${OTHER_ORG_ID}`);

        dropSettings(OTHER_ORG_ID);
        const count = world.rows('organizationSetting').length;
        await read('settings', OTHER_ORG_ID).expect(404);
        expect(world.rows('organizationSetting')).toHaveLength(count);
      },
    );

    it('refuses an organization the caller is not in', async () => {
      await read('settings', OTHER_ORG_ID).expect(403);
    });

    it('refuses an API key that targets another organization', async () => {
      joinOtherOrganization(MemberRole.OWNER);
      asApiKey(ApiKeyScope.ADMIN);
      await read('settings', OTHER_ORG_ID).expect(403);
    });
  });

  describe('saving settings', () => {
    it('stores the change on the addressed organization only', async () => {
      await save({ isVoiceControlEnabled: true }).expect(200);
      expect(world.settingsOf(HOME_ORG_ID).isVoiceControlEnabled).toBe(true);
      expect(world.settingsOf(OTHER_ORG_ID)).not.toHaveProperty(
        'isVoiceControlEnabled',
      );
    });

    it('lets an admin of another organization save its settings', async () => {
      joinOtherOrganization(MemberRole.ADMIN);
      await save({ isVoiceControlEnabled: true }, OTHER_ORG_ID).expect(200);
      expect(world.settingsOf(OTHER_ORG_ID).isVoiceControlEnabled).toBe(true);
      expect(world.settingsOf(HOME_ORG_ID)).not.toHaveProperty(
        'isVoiceControlEnabled',
      );
    });

    it('lets a superadmin save an organization they are not in', async () => {
      asSuperAdmin();
      await save({ seatsLimit: 10 }, OTHER_ORG_ID).expect(200);
      expect(world.settingsOf(OTHER_ORG_ID).seatsLimit).toBe(10);
      expect(world.settingsOf(HOME_ORG_ID)).not.toHaveProperty('seatsLimit');
    });

    it('accepts an API key with the settings scope on the live role', async () => {
      asApiKey(ApiKeyScope.ORGANIZATION_SETTINGS_WRITE);
      await save({ isVoiceControlEnabled: true }).expect(200);

      callerBecomes(MemberRole.CREATOR);
      await save({ isVoiceControlEnabled: false }).expect(403);
      expect(world.settingsOf(HOME_ORG_ID).isVoiceControlEnabled).toBe(true);
    });

    it('never echoes a saved webhook secret back', async () => {
      const response = await save({
        webhookSecret: 'replacement-secret',
      }).expect(200);
      expect(world.settingsOf(HOME_ORG_ID).webhookSecret).toBe(
        'replacement-secret',
      );
      expect(response.text).not.toContain('replacement-secret');
      expect(response.body.data.attributes.hasWebhookSecret).toBe(true);
    });

    it.each(['onboardingJourneyMissions', 'onboardingJourneyCompletedAt'])(
      'rejects externally written %s before anything is created',
      async (field) => {
        dropSettings(HOME_ORG_ID);
        const before = storedSettings();
        await save({ [field]: null }).expect(400);
        expectUntouched(before);
      },
    );

    it.each([
      { subscriptionTier: 'enterprise' },
      { seatsLimit: 999 },
      { brandsLimit: 999 },
    ])('keeps %o to superadmins', async (billing) => {
      const before = storedSettings();
      await save({ isVoiceControlEnabled: true, ...billing }).expect(400);
      expectUntouched(before);

      asSuperAdmin();
      await save(billing).expect(200);
      expect(world.settingsOf(HOME_ORG_ID)).toMatchObject(billing);
    });

    it('keeps release preview to superadmins', async () => {
      const before = storedSettings();
      await save({ isReleasePreviewEnabled: true }).expect(403);
      expectUntouched(before);

      asSuperAdmin();
      await save({ isReleasePreviewEnabled: true }).expect(200);
      expect(world.settingsOf(HOME_ORG_ID).isReleasePreviewEnabled).toBe(true);
    });

    it('lets an owner hide apps, released or not', async () => {
      const moduleOverrides = { automation: true, messages: true };
      await save({ moduleOverrides }).expect(200);
      expect(world.settingsOf(HOME_ORG_ID).moduleOverrides).toEqual(
        moduleOverrides,
      );
    });

    it('announces a skipped onboarding, and nothing for other saves', async () => {
      await save({ isFirstLogin: true }).expect(200);
      expect(world.finished).toEqual([]);

      await save({ isFirstLogin: false }).expect(200);
      expect(world.finished).toEqual([
        {
          organizationId: HOME_ORG_ID,
          outcome: 'skipped',
          userId: CALLER_USER_ID,
        },
      ]);
    });

    describe('marketplace spending', () => {
      const change = { isMarketplaceMemberPurchaseEnabled: true };

      it.each(MANAGER_ROLES)('is changed by a workspace %s', async (role) => {
        callerBecomes(role);
        await save(change).expect(200);
        expect(world.settingsOf(HOME_ORG_ID)).toMatchObject(change);
      });

      it('is not opened by a platform role without a workspace management role', async () => {
        callerBecomes(MemberRole.CREATOR);
        world.seed('brand', {
          assignedMemberId: world.caller.id,
          organizationId: HOME_ORG_ID,
        });
        asSuperAdmin();
        const before = storedSettings();
        await save(change).expect(403);
        expectUntouched(before);
      });
    });

    describe('daily publishing caps', () => {
      beforeEach(() => {
        deployment.isBilled = true;
      });

      /** An organization that never paid has no subscription row. */
      const onTier = (tier: 'trial' | 'credits' | 'plan') => {
        if (tier === 'trial')
          Object.assign(world.rows('subscription')[0], { isDeleted: true });
        if (tier === 'credits') world.gated.add(HOME_ORG_ID);
      };

      it.each([
        ['trial', { quotaTwitter: 3 }],
        ['credits', { quotaInstagram: 6 }],
        ['credits', { quotaTwitter: 0 }],
        ['plan', { quotaTwitter: 26 }],
        ['plan', { quotaTiktok: 11 }],
      ] as const)('refuses on %s the change %o', async (tier, change) => {
        onTier(tier);
        const before = storedSettings();
        await save(change).expect(400);
        expectUntouched(before);
      });

      it('saves a cap inside the plan ceiling', async () => {
        await save({ quotaTwitter: 25 }).expect(200);
        expect(world.settingsOf(HOME_ORG_ID).quotaTwitter).toBe(25);
      });
    });

    describe('default avatar', () => {
      const avatar = (organizationId: string) => {
        world.seed('metadata', {
          extension: MetadataExtension.JPG,
          id: 'metadata',
        });
        return world.seed('ingredient', {
          category: 'AVATAR',
          id: 'avatar',
          metadataId: 'metadata',
          organizationId,
        });
      };

      it('accepts an avatar image of the organization', async () => {
        avatar(HOME_ORG_ID);
        await save({ defaultAvatarIngredientId: 'avatar' }).expect(200);
        expect(world.settingsOf(HOME_ORG_ID).defaultAvatarIngredientId).toBe(
          'avatar',
        );
      });

      it('rejects one of another organization before creating settings', async () => {
        avatar(OTHER_ORG_ID);
        dropSettings(HOME_ORG_ID);
        const before = storedSettings();
        const response = await save({
          defaultAvatarIngredientId: 'avatar',
        }).expect(400);
        expect(response.body.message).toContain(
          'Default avatar must reference an avatar image ingredient',
        );
        expectUntouched(before);
      });
    });

    describe('models', () => {
      const off = (modelKey: string) => ({ isEnabled: false, modelKey });

      it('stores a turned-off model and returns the models that remain', async () => {
        const response = await save({
          modelChanges: [off(MODEL_KEYS_BY_TYPE.image)],
        }).expect(200);
        expect(world.settingsOf(HOME_ORG_ID).disabledModelKeys).toEqual([
          MODEL_KEYS_BY_TYPE.image,
        ]);
        expect(response.body.data.attributes.enabledModelIds).toEqual([
          `id of ${MODEL_KEYS_BY_TYPE.otherImage}`,
          `id of ${MODEL_KEYS_BY_TYPE.text}`,
        ]);
      });

      it('saves nothing when the last model would be turned off', async () => {
        const before = storedSettings();
        await save({
          modelChanges: [
            off(MODEL_KEYS_BY_TYPE.image),
            off(MODEL_KEYS_BY_TYPE.otherImage),
            off(MODEL_KEYS_BY_TYPE.text),
          ],
        }).expect(400);
        expectUntouched(before);
      });

      it.each(['provider/gone', MODEL_KEYS_BY_TYPE.image])(
        'refuses %s as the default text model',
        async (defaultModel) => {
          const before = storedSettings();
          await save({ defaultModel }).expect(400);
          expectUntouched(before);
        },
      );

      it('stores a trimmed agent model override', async () => {
        await save({
          agentPolicy: {
            thinkingModelOverride: `  ${MODEL_KEYS_BY_TYPE.text}  `,
          },
        }).expect(200);
        expect(world.settingsOf(HOME_ORG_ID).agentPolicy).toMatchObject({
          thinkingModelOverride: MODEL_KEYS_BY_TYPE.text,
        });
      });

      it('refuses an override for a model the same save turns off', async () => {
        const before = storedSettings();
        await save({
          agentPolicy: { thinkingModelOverride: MODEL_KEYS_BY_TYPE.text },
          modelChanges: [off(MODEL_KEYS_BY_TYPE.text)],
        }).expect(400);
        expectUntouched(before);
      });
    });
  });

  describe('webhook test delivery', () => {
    it.each([
      'target.published',
      'generation.completed',
      'workflow.execution.failed',
    ])('queues a %s sample for the organization endpoint', async (event) => {
      const response = await http()
        .post(url(HOME_ORG_ID, 'settings/webhooks/test'))
        .send({ event })
        .expect(200);
      expect(response.body.data).toMatchObject({
        event,
        isTest: true,
        status: 'queued',
      });
      expect(world.webhookJobs).toEqual([
        expect.objectContaining({
          endpoint: WEBHOOK_URL,
          organizationId: HOME_ORG_ID,
          secret: `signing secret of ${HOME_ORG_ID}`,
        }),
      ]);
      expect(world.settingsOf(HOME_ORG_ID).webhookDeliveryStatus).toMatchObject(
        { event, status: 'queued' },
      );
    });
  });

  describe('BYOK keys', () => {
    const keyUrl = (provider: ByokProvider, organizationId = HOME_ORG_ID) =>
      url(organizationId, `settings/byok/${provider}`);
    const storedKeys = (organizationId = HOME_ORG_ID) =>
      (world.settingsOf(organizationId).byokKeys ?? {}) as Record<
        string,
        { apiKey: string }
      >;

    it('checks a trimmed key with the provider and stores it encrypted', async () => {
      await http()
        .put(keyUrl(ByokProvider.OPENAI))
        .send({ apiKey: ' sk-test ' })
        .expect(200);
      const { apiKey } = storedKeys()[ByokProvider.OPENAI];
      expect(apiKey).not.toContain('sk-test');
      expect(EncryptionUtil.decrypt(apiKey)).toBe('sk-test');
      expect(world.providerCalls).toEqual([
        expect.objectContaining({
          headers: { Authorization: 'Bearer sk-test' },
        }),
      ]);
    });

    it('saves a superadmin key on the addressed organization', async () => {
      asSuperAdmin();
      await http()
        .put(keyUrl(ByokProvider.OPENAI, OTHER_ORG_ID))
        .send({ apiKey: 'sk-test' })
        .expect(200);
      expect(storedKeys(OTHER_ORG_ID)).toHaveProperty(ByokProvider.OPENAI);
      expect(storedKeys()).toEqual({});
    });

    it('requires a key', async () => {
      await http()
        .put(keyUrl(ByokProvider.OPENAI))
        .send({ apiKey: '  ' })
        .expect(400);
      const response = await http()
        .post(`${keyUrl(ByokProvider.OPENAI)}/validate`)
        .send({ apiKey: '  ' })
        .expect(200);
      expect(response.body).toEqual({
        error: 'API key is required',
        isValid: false,
      });
      expect(world.providerCalls).toEqual([]);
    });

    it('opts Voyager models in with the key and out when it is removed', async () => {
      await http()
        .put(keyUrl(ByokProvider.VOYAGER))
        .send({ apiKey: ' vy-test ' })
        .expect(200);
      expect(world.settingsOf(HOME_ORG_ID).enabledModelKeys).toEqual([
        MODEL_KEYS_BY_TYPE.voyager,
      ]);

      await http().delete(keyUrl(ByokProvider.VOYAGER)).expect(200);
      expect(world.settingsOf(HOME_ORG_ID).enabledModelKeys).toEqual([]);
      expect(storedKeys()).toEqual({});
    });
  });

  describe('the cached bootstrap', () => {
    beforeEach(async () => {
      await world.warmBootstrap();
    });

    it.each([
      ['a settings save', () => save({ isVoiceControlEnabled: true })],
      [
        'saving a BYOK key',
        () =>
          http()
            .put(url(HOME_ORG_ID, `settings/byok/${ByokProvider.OPENAI}`))
            .send({ apiKey: 'sk-test' }),
      ],
      [
        'removing a BYOK key',
        () =>
          http().delete(
            url(HOME_ORG_ID, `settings/byok/${ByokProvider.OPENAI}`),
          ),
      ],
      [
        'a webhook test',
        () =>
          http()
            .post(url(HOME_ORG_ID, 'settings/webhooks/test'))
            .send({ event: 'target.published' }),
      ],
    ])('is dropped for that organization by %s', async (_name, send) => {
      await send().expect(200);
      await expect(world.cachedBootstraps()).resolves.toEqual([OTHER_ORG_ID]);
    });

    it('is kept when a save is rejected', async () => {
      await save({ defaultModel: 'provider/gone' }).expect(400);
      await expect(world.cachedBootstraps()).resolves.toEqual([
        HOME_ORG_ID,
        OTHER_ORG_ID,
      ]);
    });
  });

  describe('subscription and fleet capabilities', () => {
    it('returns the subscription of the organization', async () => {
      const response = await read('subscription').expect(200);
      expect(response.body.data.id).toBe(`subscription of ${HOME_ORG_ID}`);
    });

    it('gives a superadmin the subscription of the organization named', async () => {
      asSuperAdmin();
      const response = await read('subscription', OTHER_ORG_ID).expect(200);
      expect(response.body.data.id).toBe(`subscription of ${OTHER_ORG_ID}`);
    });

    it('returns the fleet flag of the brand', async () => {
      const response = await read(
        `brands/${HOME_BRAND_ID}/fleet-capabilities`,
      ).expect(200);
      expect(response.body.data.attributes).toMatchObject({
        brandEnabled: true,
        brandId: HOME_BRAND_ID,
        organizationId: HOME_ORG_ID,
      });
    });

    it('does not find a brand of another organization', async () => {
      await read(`brands/${OTHER_BRAND_ID}/fleet-capabilities`).expect(404);
    });

    it.each(['subscription', `brands/${OTHER_BRAND_ID}/fleet-capabilities`])(
      'refuses %s of another organization, also to its member',
      async (path) => {
        joinOtherOrganization(MemberRole.OWNER);
        await read(path, OTHER_ORG_ID).expect(403);
      },
    );
  });
});
