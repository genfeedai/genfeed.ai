import { ORGANIZATION_CREATED_EVENT } from '@api/collections/organizations/constants/organization-events.constants';
import type { OrganizationCreatedEvent } from '@api/collections/organizations/organization-events.types';
import { OrganizationLogoService } from '@api/collections/organizations/services/organization-logo.service';
import { OrganizationsOperationsService } from '@api/collections/organizations/services/organizations-operations.service';
import { SkillLibraryService } from '@api/collections/skills/services/skill-library.service';
import { createUserSetupWorld } from '@api/collections/users/services/user-setup.world.testing';
import { UsersService } from '@api/collections/users/services/users.service';
import type { MediaUrlService } from '@api/services/media-urls/media-url.service';
import { EventEmitter2 } from '@nestjs/event-emitter';

/**
 * People with a workspace who create and switch organizations. Everything runs
 * on the real services and the in-memory tables of a sign-up; only the CDN
 * that signs logo links is a fake.
 */
export function createOrganizationsOperationsWorld(
  options: Parameters<typeof createUserSetupWorld>[0] = {},
) {
  const setup = createUserSetupWorld(options);
  const { cache, logger, prisma, services } = setup;

  /** The organizations announced as created, oldest first. */
  const announced: OrganizationCreatedEvent[] = [];
  const events = new EventEmitter2();
  events.on(ORGANIZATION_CREATED_EVENT, (event: OrganizationCreatedEvent) =>
    announced.push(event),
  );

  const operations = new OrganizationsOperationsService(
    services.billingAccounts,
    services.brands,
    services.members,
    services.organizationSettings,
    services.organizations,
    services.roles,
    new UsersService(prisma, logger),
    setup.accessCaches,
    new OrganizationLogoService(
      prisma,
      {
        buildUrl: (key: string) => `https://cdn.test/${key}`,
      } as unknown as MediaUrlService,
      logger,
    ),
    events,
    cache,
    new SkillLibraryService(prisma),
  );

  return {
    ...setup,
    announced,
    operations,
    /** Signs a person up at their company and returns their workspace. */
    signUp: async (userId: string, email: string) => {
      setup.seed('user', { email, id: userId });
      const { brand, member, organization } =
        await setup.service.initializeUserResources(userId, undefined, {
          email,
        });
      return { brand, member, organization };
    },
  };
}

export type OrganizationsOperationsWorld = ReturnType<
  typeof createOrganizationsOperationsWorld
>;
