import { AdMultiplierRunsService } from '@api/collections/content-runs/services/ad-multiplier-runs.service';
import { parseStoryboardInput } from '@api/collections/content-runs/services/parse-storyboard-input';
import { OrganizationModuleAccessService } from '@api/common/organization-modules/organization-module-access.service';
import type { ToolExecutionContext } from '@api/services/agent-orchestrator/tools/agent-tool-executor.service';
import { readToolError } from '@api/services/agent-orchestrator/utils/read-tool-error.util';
import {
  AD_MULTIPLIER_ORIGINAL_LOOK,
  type AdMultiplierRun,
} from '@genfeedai/contracts/api-types/contracts/ad-multiplier-run.contract';
import {
  adVersionsToolSchema,
  startAdVersionsToolSchema,
} from '@genfeedai/contracts/api-types/contracts/ad-multiplier-tool.contract';
import type { AgentToolResult } from '@genfeedai/contracts/interfaces';
import { Traced } from '@libs/tracing/traced';
import { Injectable } from '@nestjs/common';

export function isAgentAdVersionsTool(toolName: string): boolean {
  switch (toolName) {
    case 'ad_versions':
    case 'start_ad_versions':
      return true;
    default:
      return false;
  }
}

/** What chat or MCP needs to show the versions and take the next step. */
function summarizeRun(run: AdMultiplierRun) {
  return {
    runId: run.id,
    brandId: run.brandId,
    sourceVideoId: run.selection.sourceVideoId,
    model: run.model,
    isFinished: run.versions.every(
      ({ state }) => state === 'ready' || state === 'failed',
    ),
    versions: run.versions.map((version) => ({
      id: version.id,
      /** Null for the person already in the video. */
      avatarImageId:
        version.lookId === AD_MULTIPLIER_ORIGINAL_LOOK ? null : version.lookId,
      /** Null when the version keeps the voice of the original. */
      voiceId:
        run.selection.avatars.find(({ imageId }) => imageId === version.lookId)
          ?.voiceId ?? null,
      language: version.language,
      state: version.state,
      credits: version.credits,
      billing: version.billing,
      assetId: version.assetId ?? null,
      errorCode: version.errorCode ?? null,
      isKept: version.isKept,
    })),
  };
}

/**
 * The ad multiplier (#7928) for chat and MCP, on the same service as the web
 * app. Only `start_ad_versions` spends credits, and only at an accepted price.
 */
@Traced()
@Injectable()
export class AgentAdVersionsToolHandler {
  constructor(
    private readonly runs: AdMultiplierRunsService,
    private readonly moduleAccess: OrganizationModuleAccessService,
  ) {}

  async execute(
    toolName: string,
    params: Record<string, unknown>,
    ctx: ToolExecutionContext,
  ): Promise<AgentToolResult> {
    try {
      const data =
        toolName === 'start_ad_versions'
          ? await this.start(params, ctx)
          : await this.work(params, ctx);
      return { creditsUsed: 0, data, success: true };
    } catch (error: unknown) {
      return {
        creditsUsed: 0,
        error: readToolError(error, 'The ad versions step failed.'),
        success: false,
      };
    }
  }

  private async work(
    params: Record<string, unknown>,
    { organizationId }: ToolExecutionContext,
  ): Promise<Record<string, unknown>> {
    const input = parseStoryboardInput(adVersionsToolSchema, params);
    const { brandId } = input;
    if (input.action !== 'list')
      await this.moduleAccess.assertAccess(organizationId, 'playground');
    switch (input.action) {
      case 'quote':
        return this.runs.quote(organizationId, brandId, input.selection);
      case 'list':
        return {
          runs: (
            await this.runs.list(organizationId, brandId, {
              sourceVideoId: input.sourceVideoId,
            })
          ).map(summarizeRun),
        };
      case 'get':
        return summarizeRun(
          await this.runs.advance(organizationId, brandId, input.runId),
        );
      case 'keep':
        return summarizeRun(
          await this.runs.keep(
            organizationId,
            brandId,
            input.runId,
            input.versionId,
            { isKept: input.isKept },
          ),
        );
    }
  }

  private async start(
    params: Record<string, unknown>,
    { organizationId, userId }: ToolExecutionContext,
  ): Promise<Record<string, unknown>> {
    const input = parseStoryboardInput(startAdVersionsToolSchema, params);
    const { brandId } = input;
    await this.moduleAccess.assertAccess(organizationId, 'playground');
    return summarizeRun(
      input.action === 'start'
        ? await this.runs.start(organizationId, brandId, userId, {
            clientRequestId: input.clientRequestId,
            inputHash: input.inputHash,
            selection: input.selection,
          })
        : await this.runs.retry(
            organizationId,
            brandId,
            input.runId,
            input.versionId,
            userId,
            { credits: input.credits },
          ),
    );
  }
}
