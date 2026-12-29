import { BrandAccessService } from '@api/authorization/brand-access/brand-access.service';
import { refreshWorkflowActor } from '@api/authorization/brand-access/workflow-actor.util';
import {
  AUTONOMOUS_PRODUCER_TEMPLATES,
  AutonomousProducerInstallService,
} from '@api/collections/workflows/autonomous-producers/autonomous-producer-install.service';
import { isCanonicalPlatformSeed } from '@api/collections/workflows/utils/workflow-platform-seed.util';
import type { WorkflowSchedulePrincipal } from '@api/collections/workflows/utils/workflow-schedule-actor.util';
import { OrganizationModuleAccessService } from '@api/common/organization-modules/organization-module-access.service';
import { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import { isCloudDeployment } from '@genfeedai/config';
import { WorkflowStatus } from '@genfeedai/contracts';
import { Traced } from '@libs/tracing/traced';
import {
  ConflictException,
  ForbiddenException,
  Injectable,
  ServiceUnavailableException,
} from '@nestjs/common';

const [DISPATCHER_TEMPLATE_ID] = AUTONOMOUS_PRODUCER_TEMPLATES.outreach;
/** Copies of the dispatcher read per organization; one is normal. */
const MAX_DISPATCHERS = 20;

type Dispatcher = {
  currentVersion: { contentHash: string } | null;
  platformSeedKey: string | null;
  scheduleInitiatingActor: unknown;
};

/**
 * The workflow that sends the targets of every active campaign of an
 * organization. A campaign without it shows as active and sends nothing.
 */
@Traced()
@Injectable()
export class OutreachDispatcherService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly moduleAccess: OrganizationModuleAccessService,
    private readonly brandAccess: BrandAccessService,
    private readonly producerInstall: AutonomousProducerInstallService,
  ) {}

  /**
   * Makes sure a campaign that starts now is sent, or refuses with the reason.
   * An organization that never had the dispatcher gets it. One that somebody
   * paused or deleted stays off: turning it on again would also send the other
   * campaigns that person stopped with it.
   */
  async ensureSending(input: {
    brandId?: string | null;
    organizationId: string;
    principal?: WorkflowSchedulePrincipal;
  }): Promise<void> {
    const { brandId, organizationId, principal } = input;
    // The scheduler skips an organization without Automation silently.
    await this.moduleAccess.assertAccess(organizationId, 'automation');

    const running = await this.prisma.workflow.findMany({
      select: {
        currentVersion: { select: { contentHash: true } },
        platformSeedKey: true,
        scheduleInitiatingActor: true,
      },
      take: MAX_DISPATCHERS,
      where: {
        isDeleted: false,
        isScheduleEnabled: true,
        organizationId,
        sourceTemplateId: DISPATCHER_TEMPLATE_ID,
        status: WorkflowStatus.ACTIVE,
      },
    });
    for (const dispatcher of running) {
      if (await this.canSendFor(dispatcher, organizationId, brandId)) return;
    }
    if (running.length > 0) {
      throw new ConflictException(
        'Sequences are sent by the "Dispatch Active Campaigns" workflow, and the person it runs for has no access to this brand. Ask an owner or admin to turn its schedule off and on again in Automation, then start the sequence.',
      );
    }

    const outcome = principal
      ? (
          await this.producerInstall.installOnOptIn({
            organizationId,
            principal,
            producer: 'outreach',
          })
        )[DISPATCHER_TEMPLATE_ID]
      : 'unauthorized';
    switch (outcome) {
      case 'installed':
        return;
      case 'kept':
        throw new ConflictException(
          'Sending is turned off: the "Dispatch Active Campaigns" workflow was paused or deleted. Turn on its schedule or install it again in Automation, then start the sequence.',
        );
      case 'unauthorized':
        throw new ForbiddenException(
          'Sending is not set up for this organization yet. An owner, admin or creator has to start the first sequence.',
        );
      default:
        throw new ServiceUnavailableException(
          'Sending could not be set up. Try to start the sequence again.',
        );
    }
  }

  /** Whether the scheduler runs this dispatcher, and it sees the brand. */
  private async canSendFor(
    dispatcher: Dispatcher,
    organizationId: string,
    brandId: string | null | undefined,
  ): Promise<boolean> {
    if (!isCloudDeployment()) return true;
    if (dispatcher.platformSeedKey) return isCanonicalPlatformSeed(dispatcher);
    if (!dispatcher.scheduleInitiatingActor) return false;
    try {
      const actor = await refreshWorkflowActor(
        this.prisma,
        this.brandAccess,
        dispatcher.scheduleInitiatingActor,
        organizationId,
      );
      if (!actor) return false;
      const limit = await this.brandAccess.memberBrandLimit(actor);
      return !limit || Boolean(brandId && limit.brandIds.includes(brandId));
    } catch (error: unknown) {
      if (error instanceof ForbiddenException) return false;
      throw error;
    }
  }
}
