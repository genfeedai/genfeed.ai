/**
 * User Setup Service
 * Handles all initialization logic after a user is created.
 * This service is called after user creation to set up:
 * - Default organization
 * - Organization settings
 * - User settings
 * - Default brand
 * - Credit balance
 * - Member record
 */

import { randomUUID } from 'node:crypto';
import { BillingAccountsService } from '@api/collections/billing-accounts/services/billing-accounts.service';
import type { BrandDocument } from '@api/collections/brands/schemas/brand.schema';
import { BrandsService } from '@api/collections/brands/services/brands.service';
import { CreditBalanceService } from '@api/collections/credits/services/credit-balance.service';
import { OnboardingCreditGrantsService } from '@api/collections/credits/services/onboarding-credit-grants.service';
import { MembersService } from '@api/collections/members/services/members.service';
import type { OrganizationSettingDocument } from '@api/collections/organization-settings/schemas/organization-setting.schema';
import { OrganizationSettingsService } from '@api/collections/organization-settings/services/organization-settings.service';
import type { OrganizationDocument } from '@api/collections/organizations/schemas/organization.schema';
import { OrganizationsService } from '@api/collections/organizations/services/organizations.service';
import { RolesService } from '@api/collections/roles/services/roles.service';
import { resolveOrganizationCreatorRole } from '@api/collections/roles/utils/resolve-organization-creator-role.util';
import { SettingsService } from '@api/collections/settings/services/settings.service';
import { CacheService } from '@api/services/cache/cache.service';
import {
  getPersonalEmailDomainList,
  resolveDefaultOrganizationCategory,
} from '@api/shared/utils/email-class/email-class.util';
import { OrganizationCategory } from '@genfeedai/contracts';
import {
  DEFAULT_THEME,
  PERSONAL_ORGANIZATION_LABEL,
} from '@genfeedai/contracts/constants';
import {
  buildPersonalOrganizationSlugSeed,
  resolveSignupOrganizationLabel,
  resolveSignupWorkspaceLabel,
  sleep,
} from '@genfeedai/helpers';
import type { Member, Setting } from '@genfeedai/prisma';
import { LoggerService } from '@libs/logger/logger.service';
import { Traced } from '@libs/tracing/traced';
import { ForbiddenException, Injectable } from '@nestjs/common';

/** Longer than a setup run; a dead holder's claim expires on its own. */
const USER_SETUP_CLAIM_TTL_SECONDS = 60;
const USER_SETUP_CLAIM_RETRY_DELAY_MS = 150;
const USER_SETUP_CLAIM_MAX_WAIT_MS = 10_000;

export interface UserSetupProfile {
  email?: string | null;
  name?: string | null;
}

export interface UserSetupResult {
  organization: OrganizationDocument;
  organizationSettings: OrganizationSettingDocument;
  userSettings: Setting;
  brand: BrandDocument;
  member: Member;
}

@Traced()
@Injectable()
export class UserSetupService {
  private readonly context = 'UserSetupService';

  constructor(
    private readonly organizationsService: OrganizationsService,
    private readonly organizationSettingsService: OrganizationSettingsService,
    private readonly brandsService: BrandsService,
    private readonly membersService: MembersService,
    private readonly rolesService: RolesService,
    private readonly settingsService: SettingsService,
    private readonly billingAccountsService: BillingAccountsService,
    private readonly creditBalanceService: CreditBalanceService,
    private readonly onboardingCreditGrantsService: OnboardingCreditGrantsService,
    private readonly cacheService: CacheService,
    private readonly logger: LoggerService,
  ) {}

  /**
   * Initialize all required resources for a newly created user.
   * This is called after user creation (for non-invited users).
   *
   * @param userId - The user's canonical id
   * @returns UserSetupResult with all created entities
   * @throws Error if any critical step fails (cascading failure)
   */
  async initializeUserResources(
    userId: string,
    category?: OrganizationCategory,
    profile?: UserSetupProfile,
  ): Promise<UserSetupResult> {
    // Sign-up, the first authenticated request, onboarding and the checkout
    // webhook can all reach this for one new user at the same moment, and each
    // step is a check-then-create. One caller at a time holds a cache claim
    // (no database connection); the others wait for it, then run the same
    // idempotent steps, which find the holder's rows and create nothing.
    const claimKey = `user-setup:${userId}`;
    const token = randomUUID();
    const claimed = await this.acquireSetupClaim(claimKey, token, userId);
    try {
      return await this.provisionUserResources(userId, category, profile);
    } finally {
      if (claimed) {
        await this.cacheService.releaseOwnedClaim(claimKey, token);
      }
    }
  }

  /**
   * Resolves true when this caller holds the claim. A cache outage or an
   * exhausted wait proceeds without it: sign-up must never block, and the
   * steps re-read before creating.
   */
  private async acquireSetupClaim(
    claimKey: string,
    token: string,
    userId: string,
  ): Promise<boolean> {
    for (
      let waitedMs = 0;
      waitedMs <= USER_SETUP_CLAIM_MAX_WAIT_MS;
      waitedMs += USER_SETUP_CLAIM_RETRY_DELAY_MS
    ) {
      const outcome = await this.cacheService.acquireOwnedClaim(
        claimKey,
        token,
        USER_SETUP_CLAIM_TTL_SECONDS,
      );
      if (outcome === 'claimed') {
        return true;
      }
      if (outcome === 'unavailable') {
        return false;
      }
      await sleep(USER_SETUP_CLAIM_RETRY_DELAY_MS);
    }
    this.logger.warn(
      `Timed out waiting for the user setup claim for user ${userId}; continuing without it`,
      this.context,
    );
    return false;
  }

  private async provisionUserResources(
    userId: string,
    category?: OrganizationCategory,
    profile?: UserSetupProfile,
  ): Promise<UserSetupResult> {
    let organization: OrganizationDocument | null = null;
    let organizationSettings: OrganizationSettingDocument | null = null;
    let userSettings: Setting | null = null;
    let brand: BrandDocument | null = null;
    let member: Member | null = null;
    try {
      // Step 1: Create organization (REQUIRED - cascading failure)
      const workspaceLabel = resolveSignupWorkspaceLabel({
        email: profile?.email,
        name: profile?.name,
        personalEmailDomains: getPersonalEmailDomainList(),
      });
      const organizationResult = await this.getOrCreateOrganization(
        userId,
        category ?? resolveDefaultOrganizationCategory(profile?.email),
        resolveSignupOrganizationLabel({
          email: profile?.email,
          name: profile?.name,
          personalEmailDomains: getPersonalEmailDomainList(),
        }),
      );
      organization = organizationResult.organization;

      // Step 2: Create organization settings (REQUIRED - cascading failure)
      organizationSettings = await this.getOrCreateOrganizationSettings(
        organization.id,
      );

      // Step 3: Create user settings (REQUIRED - cascading failure)
      userSettings = await this.getOrCreateUserSettings(userId);

      // Step 4: Create brand (REQUIRED - cascading failure)
      brand = await this.getOrCreateBrand(
        organization.id,
        userId,
        workspaceLabel,
      );

      // Default daily post/newsletter/image workflows are no longer
      // auto-provisioned. Operators create schedules from Automation when they
      // want them.

      // Billing-account linking verifies that the caller administers the
      // organization. Establish the canonical membership before invoking that
      // authorization boundary so first-time signup can finish provisioning.
      member = await this.getOrCreateMember(
        organization.id,
        userId,
        brand.id.toString(),
      );

      await this.billingAccountsService.ensureForOrganization({
        label: organization.label,
        organizationId: organization.id.toString(),
        planTier: organizationSettings.subscriptionTier ?? null,
        userId,
      });

      // Create credit balance (REQUIRED - cascading failure)
      await this.creditBalanceService.getOrCreateBalance(
        organization.id.toString(),
      );
      this.logger.log(
        `Created credit balance for organization ${organization.id}`,
        this.context,
      );

      await this.onboardingCreditGrantsService.grantSignupGift(
        organization.id,
        userId,
      );

      // Log success summary
      this.logger.log(
        `User setup completed for user ${userId} - org: ${organization.id}, brand: ${brand.id}, member: ${member.id}`,
        this.context,
      );

      return {
        brand,
        member,
        organization,
        organizationSettings,
        userSettings,
      };
    } catch (error: unknown) {
      // A prepared workspace waiting for its invitation to be accepted is a
      // deliberate refusal, not a setup failure: report it quietly.
      if (error instanceof ForbiddenException) {
        this.logger.warn(`User setup refused for user ${userId}`, {
          context: this.context,
          error: error.message,
          userId: userId.toString(),
        });
        throw error;
      }
      // CASCADING FAILURE: Log error and rethrow
      this.logger.error(`CRITICAL: User setup failed for user ${userId}`, {
        brandCreated: !!brand,
        error: (error as Error)?.message,
        errorName: (error as Error)?.name,
        errorStack: (error as Error)?.stack,
        memberCreated: !!member,
        organizationCreated: !!organization,
        organizationSettingsCreated: !!organizationSettings,
        userId: userId.toString(),
        userSettingsCreated: !!userSettings,
      });
      throw error;
    }
  }

  /**
   * Resolve the organization a user already belongs to via the `members`
   * collection — the source of truth that findMine and switchOrganization use.
   * Returns null when the user has no active membership or the referenced org
   * is missing/deleted.
   */
  private async findMembershipOrganization(
    userId: string,
  ): Promise<OrganizationDocument | null> {
    const membership = await this.membersService.findOneSelect(
      { isActive: true, userId: userId },
      { organizationId: true },
    );

    // Scalar FK: the legacy `organization` alias is undefined unless the query
    // populated the relation, so reading it here would make every membership
    // look orgless and spawn a duplicate organization on each setup run.
    if (!membership?.organizationId) {
      return null;
    }

    return this.organizationsService.findOne({
      id: membership.organizationId,
    });
  }

  private async getOrCreateOrganization(
    userId: string,
    category?: OrganizationCategory,
    organizationLabel?: string,
  ): Promise<{ organization: OrganizationDocument; wasCreated: boolean }> {
    // Membership is the source of truth for org access — findMine and
    // switchOrganization both resolve a user's orgs via the `members`
    // collection. Dedupe on membership first so a stale or missing legacy
    // `Organization.user` ownership field can't spawn a second
    // "Default Organization" for a user who already belongs to one (#1227).
    const memberOrganization = await this.findMembershipOrganization(userId);

    if (memberOrganization) {
      this.logger.warn(
        `Organization already exists (via membership) for user ${userId}`,
        this.context,
      );
      return { organization: memberOrganization, wasCreated: false };
    }

    // Legacy fallback: organizations created before membership became the
    // source of truth are keyed by the `user` ownership field.
    const existing = await this.organizationsService.findOne({
      userId: userId,
    });

    if (existing) {
      if (existing.isProactiveOnboarding) {
        const pendingHandoff = await this.organizationsService.findOneSelect(
          {
            id: existing.id,
            isDeleted: false,
            warmupAccounts: {
              some: {
                customerUserId: userId,
                isDeleted: false,
                status: { not: 'CLAIMED' },
              },
            },
          },
          { id: true },
        );
        if (pendingHandoff)
          throw new ForbiddenException(
            'Accept the prepared workspace invitation before continuing',
          );
      }
      this.logger.warn(
        `Organization already exists for user ${userId}`,
        this.context,
      );
      return { organization: existing, wasCreated: false };
    }

    this.logger.log(`Creating organization for user ${userId}`, this.context);

    const label = organizationLabel || resolveSignupWorkspaceLabel({});
    const slug = await this.organizationsService.generateUniqueSlug(
      label === PERSONAL_ORGANIZATION_LABEL
        ? buildPersonalOrganizationSlugSeed(userId)
        : label,
    );

    const organization = await this.organizationsService.create({
      category: category ?? OrganizationCategory.BUSINESS,
      isSelected: true,
      label,
      slug,
      userId,
    });

    if (!organization?.id) {
      throw new Error(
        `Organization creation failed for user ${userId} - id is missing`,
      );
    }

    this.logger.log(
      `Created organization ${organization.id} for user ${userId}`,
      this.context,
    );

    return { organization, wasCreated: true };
  }

  private async getOrCreateOrganizationSettings(
    organizationId: string,
  ): Promise<OrganizationSettingDocument> {
    return this.organizationSettingsService.ensureForOrganization(
      organizationId,
    );
  }

  private async getOrCreateUserSettings(userId: string): Promise<Setting> {
    const existing = await this.settingsService.findOne({
      userId: userId,
    });

    if (existing) {
      this.logger.warn(
        `User settings already exist for user ${userId}`,
        this.context,
      );
      return existing;
    }

    const settings = await this.settingsService.create({
      favoriteModelKeys: [],
      isAdvancedMode: false,
      isFirstLogin: true,
      isMenuCollapsed: false,
      isSidebarProgressCollapsed: false,
      isVerified: false,
      theme: DEFAULT_THEME,
      userId,
    } as unknown as Parameters<typeof this.settingsService.create>[0]);

    this.logger.log(`Created user settings for user ${userId}`, this.context);

    return settings;
  }

  private async getOrCreateBrand(
    organizationId: string,
    userId: string,
    workspaceLabel?: string,
  ): Promise<BrandDocument> {
    const existing = await this.brandsService.findOne({
      organizationId: organizationId,
    });

    if (existing) {
      this.logger.warn(
        `Brand already exists for organization ${organizationId}`,
        this.context,
      );
      return existing;
    }

    const label = workspaceLabel || resolveSignupWorkspaceLabel({});
    const slug = await this.brandsService.generateUniqueSlug(label);
    const brand = await this.brandsService.create({
      backgroundColor: '#000000',
      description: 'Default description. Use it as a pre-prompt',
      fontFamily: 'montserrat-black',
      label,
      organizationId,
      primaryColor: '#000000',
      secondaryColor: '#FFFFFF',
      slug,
      userId,
    } as unknown as Parameters<typeof this.brandsService.create>[0]);

    this.logger.log(
      `Created brand ${brand.id} for organization ${organizationId}`,
      this.context,
    );

    return brand;
  }

  private async getOrCreateMember(
    organizationId: string,
    userId: string,
    currentBrandId: string,
  ): Promise<Member> {
    const existing = await this.membersService.findOne({
      organizationId: organizationId,
      userId: userId,
    });

    if (existing) {
      if (existing.isActive === false) {
        const memberId = existing.id;
        const reactivated = await this.membersService.patch(memberId, {
          isActive: true,
        });

        this.logger.warn(
          `Reactivated inactive member for user ${userId} in organization ${organizationId}`,
          this.context,
        );
        return reactivated;
      }

      this.logger.warn(
        `Member already exists for user ${userId} in organization ${organizationId}`,
        this.context,
      );
      return existing;
    }

    const roleToAssign = await resolveOrganizationCreatorRole(
      this.rolesService,
    );

    const member = await this.membersService.create({
      currentBrandId,
      isActive: true,
      organizationId,
      roleId: String(roleToAssign.id),
      roleKey: roleToAssign.key,
      userId,
    } as unknown as Parameters<typeof this.membersService.create>[0]);

    this.logger.log(
      `Created member for user ${userId} in organization ${organizationId} with role ${roleToAssign.key}`,
      this.context,
    );

    return member;
  }
}
