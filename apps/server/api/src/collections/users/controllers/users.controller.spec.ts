import { runWithActionOrigin } from '@api/action-origin/action-origin.context';
import { OUTSIDE_CALLERS } from '@api/action-origin/youtube-app-only.testing';
import type { AuthenticatedUser } from '@api/auth/interfaces/authenticated-user.interface';
import {
  ACCOUNT_USER_ID,
  ACTIVE_ORG_ID,
  ASSIGNED_BRAND_ID,
  createUsersAccountWorld,
  IMAGE_MODEL_KEY,
  OTHER_USER_ID,
  SECOND_ORG_BRAND_ID,
  SECOND_ORG_ID,
  UNASSIGNED_BRAND_ID,
  type UsersAccountWorld,
} from '@api/collections/users/controllers/users-account.world.testing';
import { UpdateUserDto } from '@api/collections/users/dto/update-user.dto';
import { ValidationPipe } from '@api/helpers/pipes/validation.pipe';
import type { Row } from '@api/shared/testing/in-memory-tables';
import { MemberRole } from '@genfeedai/contracts';
import { runWithTenantContext } from '@libs/prisma/tenant-context';
import { BadRequestException, ForbiddenException } from '@nestjs/common';

vi.unmock('@genfeedai/prisma');

const deployment = vi.hoisted(() => ({ isCloud: true }));
vi.mock('@genfeedai/config', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@genfeedai/config')>()),
  isCloudDeployment: () => deployment.isCloud,
}));

const ALL_CACHES = ['request', 'bootstrap', 'identity', 'membership'];

type Request = Parameters<UsersAccountWorld['controller']['findMe']>[0];
type Body<M extends 'updateMe' | 'updateOnboardingStatus'> = Parameters<
  UsersAccountWorld['controller'][M]
>[M extends 'updateMe' ? 2 : 3];
type SettingsBody = Parameters<
  UsersAccountWorld['relationships']['updateMeSettings']
>[2];

describe('UsersController', () => {
  let t: UsersAccountWorld;
  let user: AuthenticatedUser;
  let superAdmin: AuthenticatedUser;
  let request: Request;

  beforeEach(() => {
    deployment.isCloud = true;
    t = createUsersAccountWorld();
    user = {
      id: 'user_subject_123',
      organizationId: ACTIVE_ORG_ID,
      userId: ACCOUNT_USER_ID,
    } as AuthenticatedUser;
    superAdmin = { ...user, isSuperAdmin: true };
    request = {
      get: () => 'localhost',
      headers: {},
      path: '/users',
      protocol: 'https',
    } as unknown as Request;
  });

  const requestIn = (organizationId: string) =>
    ({ ...request, context: { organizationId } }) as Request;
  const dropsFor = (userId: string) =>
    ALL_CACHES.map((name) => `${name} ${userId}`);
  const updateMe = (body: object) =>
    t.controller.updateMe(request, user, body as Body<'updateMe'>);
  const saveMine = (body: object) =>
    t.relationships.updateMeSettings(request, user, body as SettingsBody);
  const saveFor = (
    userId: string,
    body: object,
    caller: AuthenticatedUser = user,
    from: Request = request,
  ) =>
    t.relationships.updateSettings(from, caller, userId, body as SettingsBody);
  const notFound = { status: 404 };
  const snapshot = () =>
    structuredClone({
      members: t.rows('member'),
      settings: t.rows('setting'),
      users: t.rows('user'),
    });

  describe('notification preferences', () => {
    it('reads the default, then stores the change for the caller only', async () => {
      const read = () =>
        t.relationships.findWorkflowEmailNotificationPreference(request, user);
      const isEnabled = async () =>
        ((await read()).data?.attributes as { isEnabled?: boolean } | undefined)
          ?.isEnabled;
      const before = await isEnabled();

      await t.relationships.updateWorkflowEmailNotificationPreference(
        request,
        user,
        { isEnabled: !before },
      );

      expect(await isEnabled()).toBe(!before);
      expect(t.rows('notificationPreference')).toEqual([
        expect.objectContaining({ userId: ACCOUNT_USER_ID }),
      ]);
    });
  });

  describe('my brands', () => {
    const list = async () => {
      const response = await t.relationships.findMeBrands(
        user,
        request,
        {} as Parameters<typeof t.relationships.findMeBrands>[2],
      );
      return JSON.stringify(response);
    };
    const listed = async () => {
      const response = await list();
      return [
        ASSIGNED_BRAND_ID,
        UNASSIGNED_BRAND_ID,
        SECOND_ORG_BRAND_ID,
      ].filter((id) => response.includes(id));
    };

    it('shows a member the brands assigned to them', async () => {
      await expect(listed()).resolves.toEqual([ASSIGNED_BRAND_ID]);
    });

    it('shows an owner every brand of the active organization only', async () => {
      t.member.roleId = MemberRole.OWNER;

      await expect(listed()).resolves.toEqual([
        ASSIGNED_BRAND_ID,
        UNASSIGNED_BRAND_ID,
      ]);
    });

    it('shows nothing to somebody who is not a member', async () => {
      t.member.isDeleted = true;

      await expect(list()).rejects.toThrow(ForbiddenException);
    });

    it.each(OUTSIDE_CALLERS)(
      'leaves YouTube channels out of what %s lists',
      async (_name, caller) => {
        for (const platform of ['YOUTUBE', 'INSTAGRAM'])
          t.seed('credential', {
            brandId: ASSIGNED_BRAND_ID,
            id: `credential ${platform}`,
            platform,
          });

        const response = await runWithActionOrigin(caller, list);

        expect(response).toContain('credential INSTAGRAM');
        expect(response).not.toContain('credential YOUTUBE');
      },
    );
  });

  describe('choosing a brand', () => {
    const select = (brandId: string) =>
      t.relationships.updateBrandSelection(request, user, brandId);

    it('stores the brand on the membership and drops the access caches', async () => {
      await select(ASSIGNED_BRAND_ID);

      expect(t.member.currentBrandId).toBe(ASSIGNED_BRAND_ID);
      expect(t.dropped).toEqual(dropsFor(ACCOUNT_USER_ID));
    });

    it.each([
      ['an unassigned brand', UNASSIGNED_BRAND_ID],
      ['a brand of another organization', SECOND_ORG_BRAND_ID],
    ])('refuses %s', async (_name, brandId) => {
      await expect(select(brandId)).rejects.toThrow(ForbiddenException);
      await expect(updateMe({ selectedBrandId: brandId })).rejects.toThrow(
        ForbiddenException,
      );

      expect(t.member).not.toHaveProperty('currentBrandId');
      expect(t.dropped).toEqual([]);
    });

    it('selects through the profile route without touching the profile', async () => {
      const profile = structuredClone(t.userOf(ACCOUNT_USER_ID));

      const response = await updateMe({ selectedBrandId: ASSIGNED_BRAND_ID });

      expect(response.data?.id).toBe(ACCOUNT_USER_ID);
      expect(t.member.currentBrandId).toBe(ASSIGNED_BRAND_ID);
      expect(t.userOf(ACCOUNT_USER_ID)).toEqual(profile);
      expect(t.dropped).toEqual(dropsFor(ACCOUNT_USER_ID));
    });

    it('cannot clear the selection', async () => {
      const before = snapshot();

      await expect(updateMe({ selectedBrandId: null })).rejects.toThrow(
        'selectedBrandId cannot be cleared: choose another brand instead.',
      );
      await expect(updateMe({ selectedBrandId: '' })).rejects.toThrow(
        'selectedBrandId must be a brand id or null',
      );

      expect(snapshot()).toEqual(before);
      expect(t.dropped).toEqual([]);
    });
  });

  describe('reading an account', () => {
    it('gives a superadmin the settings and signup attribution', async () => {
      t.seed('userSignupAttribution', {
        referrerDomain: 'google.com',
        userId: OTHER_USER_ID,
      });

      const response = JSON.stringify(
        await t.controller.findOne(request, OTHER_USER_ID),
      );

      expect(response).toContain('google.com');
      expect(response).toContain(`settings of ${OTHER_USER_ID}`);
    });

    it('returns the current account', async () => {
      const response = await t.controller.findMe(request, user);

      expect(response.data?.id).toBe(ACCOUNT_USER_ID);
    });

    it('does not find a missing account', async () => {
      t.userOf(ACCOUNT_USER_ID).isDeleted = true;

      await expect(t.controller.findMe(request, user)).rejects.toMatchObject(
        notFound,
      );
      await expect(
        t.controller.findOne(request, ACCOUNT_USER_ID),
      ).rejects.toMatchObject(notFound);
    });

    describe('onboarding completed by a paid subscription', () => {
      const subscribe = (
        organizationId: string,
        userId = ACCOUNT_USER_ID,
        status = 'ACTIVE',
      ) => t.seed('subscription', { organizationId, status, userId });
      const isOnboarded = async (
        from: Request = request,
        caller: AuthenticatedUser = user,
        tenant = ACTIVE_ORG_ID,
      ) => {
        await runWithTenantContext({ organizationId: tenant }, () =>
          t.controller.findMe(from, caller),
        );
        return t.userOf(ACCOUNT_USER_ID).isOnboardingCompleted;
      };

      it.each([ACCOUNT_USER_ID, OTHER_USER_ID])(
        'counts a subscription of the active organization held by %s',
        async (holder) => {
          subscribe(ACTIVE_ORG_ID, holder);

          await expect(isOnboarded()).resolves.toBe(true);
          expect(t.dropped).toEqual(dropsFor(ACCOUNT_USER_ID));
        },
      );

      it('ignores the subscription of another organization', async () => {
        subscribe(SECOND_ORG_ID);

        await expect(isOnboarded()).resolves.toBe(false);
        expect(t.dropped).toEqual([]);
      });

      it('ignores a subscription that has ended', async () => {
        subscribe(ACTIVE_ORG_ID, ACCOUNT_USER_ID, 'CANCELLED');

        await expect(isOnboarded()).resolves.toBe(false);
      });

      it('follows the request organization when the token lags behind a switch', async () => {
        subscribe(SECOND_ORG_ID);

        await expect(
          isOnboarded(requestIn(SECOND_ORG_ID), user, SECOND_ORG_ID),
        ).resolves.toBe(true);
      });

      it('looks by user alone when the session has no organization', async () => {
        subscribe(SECOND_ORG_ID);
        const { organizationId: _none, ...caller } = user;

        await t.controller.findMe(request, caller as AuthenticatedUser);

        expect(t.userOf(ACCOUNT_USER_ID).isOnboardingCompleted).toBe(true);
      });

      it('counts a platform superadmin as entitled', async () => {
        await expect(isOnboarded(request, superAdmin)).resolves.toBe(true);
      });
    });
  });

  describe('profile and account flags', () => {
    it('saves the profile of the caller', async () => {
      await updateMe({ firstName: 'Updated' });

      expect(t.userOf(ACCOUNT_USER_ID).firstName).toBe('Updated');
      expect(t.userOf(OTHER_USER_ID)).not.toHaveProperty('firstName');
    });

    it('fails for a caller without an account', async () => {
      user = { ...user, userId: 'gone' };

      await expect(updateMe({ firstName: 'X' })).rejects.toThrow();
    });

    // The global pipe hands the controller a class instance on which fields
    // UpdateUserDto declares itself exist as `undefined` when left out.
    describe('with a body from the global validation pipe', () => {
      const parse = (body: Record<string, unknown>) =>
        new ValidationPipe().transform(body, {
          metatype: UpdateUserDto,
          type: 'body',
        }) as Promise<object>;

      it('updates the profile when no brand selection was sent', async () => {
        await updateMe(await parse({ firstName: 'Updated' }));

        expect(t.userOf(ACCOUNT_USER_ID).firstName).toBe('Updated');
        expect(t.member).not.toHaveProperty('currentBrandId');
      });

      it('writes no profile fields when only a brand was selected', async () => {
        const profile = structuredClone(t.userOf(ACCOUNT_USER_ID));

        await updateMe(await parse({ selectedBrandId: ASSIGNED_BRAND_ID }));

        expect(t.userOf(ACCOUNT_USER_ID)).toEqual(profile);
        expect(t.member.currentBrandId).toBe(ASSIGNED_BRAND_ID);
      });

      it('still rejects clearing the brand selection', async () => {
        await expect(
          updateMe(await parse({ selectedBrandId: null })),
        ).rejects.toThrow(BadRequestException);
      });
    });

    it('records the signup attribution of the current user once', async () => {
      await t.controller.recordMeSignupAttribution(user, {
        utmSource: 'chatgpt',
      });
      await t.controller.recordMeSignupAttribution(user, {
        utmSource: 'other',
      });

      expect(t.rows('userSignupAttribution')).toEqual([
        expect.objectContaining({
          userId: ACCOUNT_USER_ID,
          utmSource: 'chatgpt',
        }),
      ]);
    });

    it('dismisses the asset gate and drops every access cache', async () => {
      await t.controller.updateMeAssetGate(request, user, {
        hasDismissedAssetGate: true,
      });

      expect(t.userOf(ACCOUNT_USER_ID).hasDismissedAssetGate).toBe(true);
      expect(t.dropped).toEqual(dropsFor(ACCOUNT_USER_ID));
    });

    it('signs an avatar upload under the organization and user', async () => {
      const response = await t.controller.getAvatarUploadUrl(user, {
        contentType: 'image/png',
      });

      expect(response).toEqual({
        publicUrl: 'https://cdn.test/avatar',
        s3Key: 'avatars/key',
        uploadUrl: 'https://storage.test/upload',
      });
      expect(t.uploads).toEqual([
        [
          expect.stringMatching(
            new RegExp(`^${ACTIVE_ORG_ID}/${ACCOUNT_USER_ID}-\\d+$`),
          ),
          'avatars',
          'image/png',
        ],
      ]);
    });
  });

  describe('completing onboarding', () => {
    const complete = () => updateMe({ isOnboardingCompleted: true });
    const event = {
      organizationId: ACTIVE_ORG_ID,
      outcome: 'completed',
      userId: ACCOUNT_USER_ID,
    };

    it('marks the user and organization, announces it and counts it once', async () => {
      const response = await complete();

      expect(response.data?.id).toBe(ACCOUNT_USER_ID);
      expect(t.userOf(ACCOUNT_USER_ID)).toMatchObject({
        isOnboardingCompleted: true,
        onboardingCompletedAt: expect.any(Date),
        onboardingStepsCompleted: ['brand', 'providers', 'summary'],
      });
      expect(t.rows('organization')[0].onboardingCompleted).toBe(true);
      expect(t.announced).toEqual([event]);
      expect(t.captured).toEqual([
        {
          distinctId: ACCOUNT_USER_ID,
          event: 'onboarding_completed',
          organizationId: ACTIVE_ORG_ID,
        },
      ]);
      expect(t.dropped).toEqual(dropsFor(ACCOUNT_USER_ID));
    });

    it('announces a repeat again, without moving or counting the completion', async () => {
      await complete();
      const completedAt = t.userOf(ACCOUNT_USER_ID).onboardingCompletedAt;

      await complete();

      expect(t.userOf(ACCOUNT_USER_ID).onboardingCompletedAt).toEqual(
        completedAt,
      );
      expect(t.announced).toEqual([event, event]);
      expect(t.captured).toHaveLength(1);
    });

    it('counts once when two tabs finish at the same moment', async () => {
      await Promise.all([complete(), complete()]);

      expect(t.captured).toHaveLength(1);
    });

    it('is rejected when the account is missing', async () => {
      t.userOf(ACCOUNT_USER_ID).isDeleted = true;

      await expect(complete()).rejects.toThrow('User account not found');

      expect(t.userOf(ACCOUNT_USER_ID).isOnboardingCompleted).toBe(false);
      expect([t.announced, t.captured]).toEqual([[], []]);
    });
  });

  describe('onboarding status', () => {
    const update = (userId: string, body: object, caller = user) =>
      t.controller.updateOnboardingStatus(
        request,
        caller,
        userId,
        body as Body<'updateOnboardingStatus'>,
      );

    it('is read by its owner and by a superadmin', async () => {
      await expect(
        t.controller.getOnboardingStatus(request, user, ACCOUNT_USER_ID),
      ).resolves.toMatchObject({ data: { id: ACCOUNT_USER_ID } });
      await expect(
        t.controller.getOnboardingStatus(request, superAdmin, OTHER_USER_ID),
      ).resolves.toMatchObject({ data: { id: OTHER_USER_ID } });
    });

    it.each([OTHER_USER_ID, 'user_subject_123'])(
      'hides %s from a caller who is somebody else',
      async (userId) => {
        const before = snapshot();

        await expect(
          t.controller.getOnboardingStatus(request, user, userId),
        ).rejects.toMatchObject(notFound);
        await expect(
          update(userId, { isOnboardingCompleted: true }),
        ).rejects.toMatchObject(notFound);

        expect(snapshot()).toEqual(before);
        expect(t.dropped).toEqual([]);
      },
    );

    it('records when onboarding started and ended', async () => {
      await update(ACCOUNT_USER_ID, { isOnboardingCompleted: true });

      expect(t.userOf(ACCOUNT_USER_ID)).toMatchObject({
        isOnboardingCompleted: true,
        onboardingCompletedAt: expect.any(Date),
        onboardingStartedAt: expect.any(Date),
      });
      expect(t.dropped).toEqual(dropsFor(ACCOUNT_USER_ID));
    });

    it('keeps the first start time', async () => {
      const startedAt = new Date('2026-01-01T00:00:00Z');
      t.userOf(ACCOUNT_USER_ID).onboardingStartedAt = startedAt;

      await update(ACCOUNT_USER_ID, { onboardingStepsCompleted: ['brand'] });

      expect(t.userOf(ACCOUNT_USER_ID).onboardingStartedAt).toEqual(startedAt);
    });
  });

  describe('my settings', () => {
    it('returns them', async () => {
      t.settingsOf(ACCOUNT_USER_ID).theme = 'dark';

      const response = await t.relationships.findMeSettings(request, user);

      expect(response.data?.attributes).toMatchObject({ theme: 'dark' });
    });

    it('are not found for a user without any', async () => {
      t.settingsOf(ACCOUNT_USER_ID).userId = 'somebody else';

      await expect(
        t.relationships.findMeSettings(request, user),
      ).rejects.toMatchObject(notFound);
      await expect(saveMine({ theme: 'light' })).rejects.toMatchObject(
        notFound,
      );
    });

    it.each([
      { isSidebarProgressCollapsed: true, theme: 'light' },
      { isSidebarProgressCollapsed: false },
      { isAdvancedMode: false },
    ])('saves %o for the caller only', async (change) => {
      const response = await saveMine(change);

      expect(t.settingsOf(ACCOUNT_USER_ID)).toMatchObject(change);
      expect(t.settingsOf(OTHER_USER_ID)).not.toHaveProperty(
        Object.keys(change)[0],
      );
      expect(response.data?.id).toBe(`settings of ${ACCOUNT_USER_ID}`);
      expect(t.dropped).toEqual(dropsFor(ACCOUNT_USER_ID));
    });

    it('keeps the caches when the write fails', async () => {
      t.world.onQuery = (statement) => {
        if (statement === 'setting.update') throw new Error('write failed');
      };

      await expect(saveMine({ isAdvancedMode: false })).rejects.toThrow(
        'write failed',
      );
      expect(t.dropped).toEqual([]);
    });
  });

  describe('settings of a named user', () => {
    it('are saved when the route user is the caller', async () => {
      await saveFor(ACCOUNT_USER_ID, { theme: 'light' });

      expect(t.settingsOf(ACCOUNT_USER_ID).theme).toBe('light');
    });

    it.each([OTHER_USER_ID, 'user_subject_123'])(
      'are refused for %s',
      async (userId) => {
        const before = snapshot();

        await expect(saveFor(userId, { theme: 'light' })).rejects.toThrow(
          ForbiddenException,
        );

        expect(snapshot()).toEqual(before);
        expect(t.dropped).toEqual([]);
      },
    );

    it('are saved by a superadmin, dropping the caches of that user', async () => {
      await saveFor(OTHER_USER_ID, { theme: 'dark' }, superAdmin);

      expect(t.settingsOf(OTHER_USER_ID).theme).toBe('dark');
      expect(t.settingsOf(ACCOUNT_USER_ID)).not.toHaveProperty('theme');
      expect(t.dropped).toEqual(dropsFor(OTHER_USER_ID));
    });

    it('are refused when the request context revokes superadmin', async () => {
      const revoked = {
        ...request,
        context: { isSuperAdmin: false },
      } as unknown as Request;

      await expect(
        saveFor(OTHER_USER_ID, { theme: 'dark' }, superAdmin, revoked),
      ).rejects.toThrow(ForbiddenException);
      expect(t.settingsOf(OTHER_USER_ID)).not.toHaveProperty('theme');
    });

    it('refuses a default model the member cannot use', async () => {
      t.settingsOf(ACCOUNT_USER_ID).defaultImageModel = 'x/retired';

      await expect(
        saveFor(ACCOUNT_USER_ID, {
          defaultImageModel: 'x/wrong',
          theme: 'light',
        }),
      ).rejects.toBeInstanceOf(BadRequestException);
      expect(t.settingsOf(ACCOUNT_USER_ID)).not.toHaveProperty('theme');

      // A form resends the stored value, which must not block the save.
      await saveFor(ACCOUNT_USER_ID, {
        defaultImageModel: 'x/retired',
        theme: 'light',
      });
      await saveFor(ACCOUNT_USER_ID, { defaultImageModel: IMAGE_MODEL_KEY });
      expect(t.settingsOf(ACCOUNT_USER_ID)).toMatchObject({
        defaultImageModel: IMAGE_MODEL_KEY,
        theme: 'light',
      });
    });
  });

  describe('favorite workflows', () => {
    beforeEach(() => {
      for (const [id, organizationId] of [
        ['workflow-1', ACTIVE_ORG_ID],
        ['workflow-2', ACTIVE_ORG_ID],
        ['other-org-workflow', SECOND_ORG_ID],
      ])
        t.seed('workflow', { id, organizationId });
    });

    const stored = () => t.settingsOf(ACCOUNT_USER_ID).favoriteWorkflowIds;
    const favorites = (response: Awaited<ReturnType<typeof saveMine>>) =>
      (response.data?.attributes as Row | undefined)?.favoriteWorkflowIds;

    it.each([
      ['a workflow of another organization', ['other-org-workflow']],
      ['null', null],
    ])('rejects %s before writing anything', async (_name, ids) => {
      await expect(
        saveMine({ favoriteWorkflowIds: ids, theme: 'dark' }),
      ).rejects.toBeInstanceOf(BadRequestException);
      await expect(
        saveFor(ACCOUNT_USER_ID, { favoriteWorkflowIds: ids }),
      ).rejects.toBeInstanceOf(BadRequestException);

      expect(stored()).toEqual([]);
      expect(t.settingsOf(ACCOUNT_USER_ID)).not.toHaveProperty('theme');
      expect(t.dropped).toEqual([]);
    });

    it('keeps those of other organizations and returns only the live own ones', async () => {
      t.settingsOf(ACCOUNT_USER_ID).favoriteWorkflowIds = [
        'other-org-workflow',
      ];

      const response = await saveMine({
        favoriteWorkflowIds: ['workflow-1', 'workflow-2'],
        theme: 'dark',
      });

      expect(stored()).toEqual([
        'other-org-workflow',
        'workflow-1',
        'workflow-2',
      ]);
      expect(t.settingsOf(ACCOUNT_USER_ID).theme).toBe('dark');
      expect(favorites(response)).toEqual(['workflow-1', 'workflow-2']);
    });

    it('are left alone by a save that does not name them', async () => {
      t.settingsOf(ACCOUNT_USER_ID).favoriteWorkflowIds = [
        'other-org-workflow',
        'workflow-1',
      ];

      const response = await saveMine({ theme: 'dark' });

      expect(stored()).toEqual(['other-org-workflow', 'workflow-1']);
      expect(favorites(response)).toEqual(['workflow-1']);
    });

    it('is not found when the settings vanish before the locked write', async () => {
      t.world.onQuery = (statement, args) => {
        if (
          statement === 'setting.findFirst' &&
          (args.select as { favoriteWorkflowIds?: true } | undefined)
            ?.favoriteWorkflowIds
        )
          t.settingsOf(ACCOUNT_USER_ID).isDeleted = true;
      };

      await expect(
        saveMine({ favoriteWorkflowIds: ['workflow-1'] }),
      ).rejects.toMatchObject(notFound);
      expect(stored()).toEqual([]);
      expect(t.dropped).toEqual([]);
    });

    it('drops deleted ones when settings or the account are read', async () => {
      t.settingsOf(ACCOUNT_USER_ID).favoriteWorkflowIds = [
        'workflow-1',
        'deleted-workflow',
        'other-org-workflow',
      ];

      const settings = await t.relationships.findMeSettings(request, user);
      const me = JSON.stringify(await t.controller.findMe(request, user));

      expect(favorites(settings)).toEqual(['workflow-1']);
      expect(me).not.toContain('deleted-workflow');
      expect(me).not.toContain('other-org-workflow');
    });
  });

  describe('admin card edits', () => {
    const profile = { firstName: 'Jane', handle: 'jane', lastName: 'Example' };

    it('are refused to anybody but a platform superadmin', async () => {
      const before = snapshot();

      await expect(
        t.controller.updateAdminProfile(request, user, OTHER_USER_ID, profile),
      ).rejects.toThrow(ForbiddenException);
      await expect(
        t.controller.resetOnboarding(request, user, OTHER_USER_ID),
      ).rejects.toThrow(ForbiddenException);

      expect(snapshot()).toEqual(before);
      expect(t.dropped).toEqual([]);
    });

    it('update the profile and drop all identity and access caches', async () => {
      const response = await t.controller.updateAdminProfile(
        request,
        superAdmin,
        OTHER_USER_ID,
        profile,
      );

      expect(t.userOf(OTHER_USER_ID)).toMatchObject({
        ...profile,
        name: 'Jane Example',
      });
      expect(response.data?.id).toBe(OTHER_USER_ID);
      expect(t.dropped).toEqual(dropsFor(OTHER_USER_ID));
    });

    it('reset onboarding without announcing or counting a completion', async () => {
      Object.assign(t.userOf(OTHER_USER_ID), {
        isOnboardingCompleted: true,
        onboardingCompletedAt: new Date(),
      });

      await t.controller.resetOnboarding(request, superAdmin, OTHER_USER_ID);

      expect(t.userOf(OTHER_USER_ID)).toMatchObject({
        isOnboardingCompleted: false,
        onboardingCompletedAt: null,
      });
      expect(t.dropped).toEqual(dropsFor(OTHER_USER_ID));
      expect([t.announced, t.captured]).toEqual([[], []]);
    });

    it.each(['missing', OTHER_USER_ID])(
      'do not write to the missing or deleted user %s',
      async (userId) => {
        t.userOf(OTHER_USER_ID).isDeleted = true;
        const before = snapshot();

        await expect(
          t.controller.updateAdminProfile(request, superAdmin, userId, profile),
        ).rejects.toMatchObject(notFound);
        await expect(
          t.controller.resetOnboarding(request, superAdmin, userId),
        ).rejects.toMatchObject(notFound);

        expect(snapshot()).toEqual(before);
      },
    );
  });
});
