import { BrandAccessModule } from '@api/authorization/brand-access/brand-access.module';
import { BrandAccessService } from '@api/authorization/brand-access/brand-access.service';
/**
 * Agent Conversations Module
 * Stores agent chat threads (rooms) for AI-powered agent interactions.
 * Messages are stored separately in the AgentMessagesModule.
 */

import { AgentMessagesModule } from '@api/collections/agent-messages/agent-messages.module';
import { AgentLocalTurnsController } from '@api/collections/agent-threads/controllers/agent-local-turns.controller';
import { AgentMasterThreadController } from '@api/collections/agent-threads/controllers/agent-master-thread.controller';
import { AgentRunsController } from '@api/collections/agent-threads/controllers/agent-runs.controller';
import { AgentThreadSharesController } from '@api/collections/agent-threads/controllers/agent-thread-shares.controller';
import { AgentThreadTurnsController } from '@api/collections/agent-threads/controllers/agent-thread-turns.controller';
import { AgentThreadsController } from '@api/collections/agent-threads/controllers/agent-threads.controller';
import { AgentLocalTurnCardsService } from '@api/collections/agent-threads/services/agent-local-turn-cards.service';
import { AgentMasterThreadService } from '@api/collections/agent-threads/services/agent-master-thread.service';
import { AgentThreadAccessService } from '@api/collections/agent-threads/services/agent-thread-access.service';
import { AgentThreadAudienceService } from '@api/collections/agent-threads/services/agent-thread-audience.service';
import { AgentThreadMentionsService } from '@api/collections/agent-threads/services/agent-thread-mentions.service';
import { AgentThreadSharesService } from '@api/collections/agent-threads/services/agent-thread-shares.service';
import { AgentThreadsService } from '@api/collections/agent-threads/services/agent-threads.service';
import { AgentTurnClaimsService } from '@api/collections/agent-threads/services/agent-turn-claims.service';
import { BrandsCoreModule } from '@api/collections/brands/brands-core.module';
import { MembersModule } from '@api/collections/members/members.module';
import { MentionsModule } from '@api/collections/mentions/mentions.module';
import { OrganizationsCoreModule } from '@api/collections/organizations/organizations-core.module';
import { UsersCoreModule } from '@api/collections/users/users-core.module';
import { CommonModule } from '@api/common/common.module';
import { AgentScopeContextService, SERVER_TOKENS } from '@api/index';
import { AgentThreadProjectorService } from '@api/services/agent-threading/services/agent-thread-projector.service';
import { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import { LoggerService } from '@libs/logger/logger.service';
import { Module } from '@nestjs/common';

@Module({
  controllers: [
    AgentRunsController,
    AgentMasterThreadController,
    AgentThreadsController,
    AgentThreadSharesController,
    AgentThreadTurnsController,
    AgentLocalTurnsController,
  ],
  exports: [
    AgentLocalTurnCardsService,
    AgentMasterThreadService,
    AgentScopeContextService,
    AgentThreadAccessService,
    AgentThreadAudienceService,
    AgentThreadMentionsService,
    AgentThreadSharesService,
    AgentThreadsService,
    AgentTurnClaimsService,
  ],
  imports: [
    BrandAccessModule,
    MembersModule,
    MentionsModule,
    AgentMessagesModule,
    UsersCoreModule,
    BrandsCoreModule,
    OrganizationsCoreModule,
    CommonModule,
  ],
  providers: [
    AgentLocalTurnCardsService,
    AgentTurnClaimsService,
    AgentThreadsService,
    AgentThreadAccessService,
    AgentThreadAudienceService,
    AgentThreadMentionsService,
    AgentThreadSharesService,
    AgentMasterThreadService,
    AgentThreadProjectorService,
    { provide: SERVER_TOKENS.logger, useExisting: LoggerService },
    { provide: SERVER_TOKENS.prisma, useExisting: PrismaService },
    {
      inject: [
        PrismaService,
        LoggerService,
        BrandAccessService,
        AgentThreadAccessService,
      ],
      provide: AgentScopeContextService,
      useFactory: (
        prisma: PrismaService,
        logger: LoggerService,
        access: BrandAccessService,
        threadAccess: AgentThreadAccessService,
      ) => new AgentScopeContextService(prisma, logger, access, threadAccess),
    },
  ],
})
export class AgentThreadsModule {}
