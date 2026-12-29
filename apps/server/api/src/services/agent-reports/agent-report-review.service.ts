import {
  isYoutubeHiddenFromChatApps,
  isYoutubePlatform,
  YoutubeAppOnlyException,
} from '@api/action-origin/youtube-app-only.policy';
import { AgentReportAccessService } from '@api/services/agent-reports/agent-report-access.service';
import {
  type AgentReportReviewToken,
  agentReportBindings,
  agentReportTokenKey,
} from '@api/services/agent-reports/agent-report-binding';
import { BotAccountLinksService } from '@api/services/bot-account-links/bot-account-links.service';
import { CacheService } from '@api/services/cache/cache.service';
import { TurboRunReviewService } from '@api/services/turbo-run/turbo-run-review.service';
import { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import { scopedWhere } from '@api/tenancy/scoped-where';
import { CredentialPlatform } from '@genfeedai/contracts';
import { IntegrationPlatform, IntegrationStatus } from '@genfeedai/prisma';
import { Traced } from '@libs/tracing/traced';
import { BadRequestException, Injectable } from '@nestjs/common';

export interface ResolveAgentReportReviewInput {
  organizationId: string;
  remoteUserId: string;
  channelId: string;
  token: string;
  decision: 'approve' | 'reject';
}
@Traced()
@Injectable()
export class AgentReportReviewService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly cache: CacheService,
    private readonly access: AgentReportAccessService,
    private readonly review: TurboRunReviewService,
    private readonly accountLinks: BotAccountLinksService,
  ) {}
  async resolve(
    platform: 'telegram' | 'discord',
    input: ResolveAgentReportReviewInput,
  ): Promise<{ success: true; message: string }> {
    const key = agentReportTokenKey(input.token);
    const receipt = await this.cache.get<AgentReportReviewToken>(key);
    if (
      !receipt ||
      receipt.organizationId !== input.organizationId ||
      receipt.platform !== platform ||
      receipt.binding.channelId !== input.channelId
    )
      throw new BadRequestException('This review action is unavailable');
    const reviewer = await this.accountLinks.resolve(
      platform === 'telegram'
        ? CredentialPlatform.TELEGRAM
        : CredentialPlatform.DISCORD,
      input.remoteUserId,
    );
    if (
      reviewer?.organizationId !== receipt.organizationId ||
      reviewer.userId !== receipt.binding.userId
    )
      throw new BadRequestException('This review action is unavailable');
    const integration = await this.prisma.orgIntegration.findFirst({
      where: scopedWhere(input.organizationId, {
        id: receipt.integrationId,
        platform:
          platform === 'telegram'
            ? IntegrationPlatform.TELEGRAM
            : IntegrationPlatform.DISCORD,
        status: IntegrationStatus.ACTIVE,
      }),
      select: { config: true },
    });
    const stillBound = agentReportBindings(integration?.config).some(
      (binding) =>
        binding.userId === receipt.binding.userId &&
        binding.brandId === receipt.binding.brandId &&
        binding.channelId === input.channelId,
    );
    if (
      !stillBound ||
      !(await this.access.canReview(
        input.organizationId,
        receipt.binding.userId,
        receipt.binding.brandId,
      ))
    )
      throw new BadRequestException('This review action is unavailable');
    const strategy = await this.prisma.agentStrategy.findFirst({
      where: scopedWhere(input.organizationId, {
        id: receipt.strategyId,
        brandId: receipt.binding.brandId,
      }),
      select: { id: true },
    });
    if (!strategy)
      throw new BadRequestException('This review action is unavailable');
    if (isYoutubeHiddenFromChatApps()) {
      const post = await this.prisma.post.findFirst({
        select: { credential: { select: { platform: true } }, platform: true },
        where: scopedWhere(input.organizationId, { id: receipt.postId }),
      });
      if (
        isYoutubePlatform(post?.platform) ||
        isYoutubePlatform(post?.credential?.platform)
      )
        throw new YoutubeAppOnlyException();
    }
    const claimed = await this.cache.getdel<AgentReportReviewToken>(key);
    if (!claimed)
      throw new BadRequestException(
        'This review action has expired or was already used',
      );
    const expected = { [receipt.postId]: receipt.postVersion };
    if (input.decision === 'approve') {
      await this.review.approveItems(
        receipt.turboRunId,
        [receipt.itemId],
        input.organizationId,
        receipt.binding.userId,
        false,
        expected,
      );
    } else {
      await this.review.rejectItems(
        receipt.turboRunId,
        [receipt.itemId],
        input.organizationId,
        'Rejected from agent report',
        receipt.binding.userId,
        expected,
      );
    }
    return {
      success: true,
      message:
        input.decision === 'approve'
          ? 'Draft approved through the review queue.'
          : 'Draft rejected.',
    };
  }
}
