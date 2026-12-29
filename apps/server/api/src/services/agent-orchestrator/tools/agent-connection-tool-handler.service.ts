import { assertPlatformAvailable } from '@api/action-origin/youtube-app-only.policy';
import { CredentialsService } from '@api/collections/credentials/services/credentials.service';
import { buildConnectChannelCard } from '@api/services/agent-orchestrator/tools/agent-connect-card.util';
import { AgentConnectionRequestService } from '@api/services/agent-orchestrator/tools/agent-connection-request.service';
import type { ToolExecutionContext } from '@api/services/agent-orchestrator/tools/agent-tool-executor.service';
import {
  APP_ROUTES,
  getConnectAccountLandingPath,
} from '@genfeedai/contracts/constants';
import type {
  AgentToolResult,
  AgentUiAction,
} from '@genfeedai/contracts/interfaces';
import { Traced } from '@libs/tracing/traced';
import { Injectable, Optional } from '@nestjs/common';

/**
 * Connection status and OAuth connect card tools.
 * Extracted from AgentToolExecutorService per #519.
 */
@Traced()
@Injectable()
export class AgentConnectionToolHandler {
  constructor(
    @Optional()
    private readonly credentialsService?: CredentialsService,
    @Optional()
    private readonly connectionRequests?: AgentConnectionRequestService,
  ) {}

  async getConnectionStatus(
    params: Record<string, unknown>,
    ctx: ToolExecutionContext,
  ): Promise<AgentToolResult> {
    // An outside caller cannot ask whether YouTube is connected.
    assertPlatformAvailable(params.platform);
    if (this.connectionRequests && (params.connectionId || params.platform)) {
      const result = await this.connectionRequests.status(params, ctx);
      if (!result.success) {
        return result;
      }
      const platform = String(result.data?.platform ?? params.platform ?? '');
      assertPlatformAvailable(platform);
      const isAuthorized = result.data?.state === 'authorized';
      return {
        ...result,
        nextActions: isAuthorized
          ? []
          : [
              this.buildOAuthConnectCard(
                platform,
                APP_ROUTES.AGENT.ROOT,
                'status',
              ),
            ],
      };
    }

    if (!this.credentialsService) {
      return {
        creditsUsed: 0,
        error: 'Credentials service not available',
        success: false,
      };
    }

    const platform = String(params.platform || '')
      .trim()
      .toLowerCase();
    const credential = platform
      ? await this.credentialsService.findOne({
          isConnected: true,
          organizationId: ctx.organizationId,
          platform,
        })
      : null;

    return {
      creditsUsed: 0,
      data: {
        connected: !!credential,
        credentialId: credential ? String(credential.id) : null,
        platform: platform || null,
      },
      nextActions: credential
        ? []
        : [
            this.buildOAuthConnectCard(
              platform,
              APP_ROUTES.AGENT.ROOT,
              'status',
            ),
          ],
      success: true,
    };
  }

  async initiateOAuthConnect(
    params: Record<string, unknown>,
    ctx: ToolExecutionContext,
  ): Promise<AgentToolResult> {
    const platform = String(params.platform || '')
      .trim()
      .toLowerCase();
    assertPlatformAvailable(platform);
    const returnTo = APP_ROUTES.AGENT.ROOT;

    if (platform && this.connectionRequests) {
      const result = await this.connectionRequests.start(params, ctx);
      const card = this.buildOAuthConnectCard(platform, returnTo, 'init');
      if (!result.success) {
        return {
          ...result,
          nextActions:
            result.data?.recoveryAction === 'select_brand' ? [] : [card],
        };
      }
      const authorizationUrl =
        typeof result.data?.authorizationUrl === 'string'
          ? result.data.authorizationUrl
          : card.ctas?.[0]?.href;
      return {
        ...result,
        data: {
          ...result.data,
          platform,
          returnTo,
        },
        nextActions: [
          {
            ...card,
            ctas: [{ href: authorizationUrl, label: `Connect ${platform}` }],
          },
        ],
      };
    }

    return {
      creditsUsed: 0,
      data: {
        platform: platform || null,
        returnTo,
      },
      nextActions: [this.buildOAuthConnectCard(platform, returnTo, 'init')],
      success: true,
    };
  }

  async connectSocialAccount(
    params: Record<string, unknown>,
    ctx: ToolExecutionContext,
  ): Promise<AgentToolResult> {
    return this.initiateOAuthConnect(params, ctx);
  }

  async resolveHandle(
    params: Record<string, unknown>,
    ctx: ToolExecutionContext,
  ): Promise<AgentToolResult> {
    if (!this.credentialsService) {
      return {
        creditsUsed: 0,
        error: 'Credentials service not available',
        success: false,
      };
    }

    const handle = params.handle as string;

    if (!handle) {
      return {
        creditsUsed: 0,
        error: 'handle parameter is required',
        success: false,
      };
    }

    const [credential, ...others] =
      await this.credentialsService.findConnectedByHandle(
        handle,
        ctx.organizationId,
      );

    if (!credential) {
      return {
        creditsUsed: 0,
        error: `No connected credential found for handle "${handle}"`,
        success: false,
      };
    }
    if (others.length) {
      const accounts = [credential, ...others]
        .map(
          ({ brandId, id, platform }) =>
            `${platform} (credentialId ${id}, brandId ${brandId})`,
        )
        .join('; ');
      return {
        creditsUsed: 0,
        error: `Several connected accounts use the handle "${handle}": ${accounts}. Ask which account to use.`,
        success: false,
      };
    }
    assertPlatformAvailable(credential.platform);

    return {
      creditsUsed: 0,
      data: {
        brandId: String(credential.brandId ?? ''),
        credentialId: String(credential.id),
        externalHandle: credential.externalHandle,
        externalName: credential.externalName,
        platform: credential.platform,
      },
      success: true,
    };
  }

  buildOAuthConnectCard(
    platform: string,
    returnTo: string,
    mode: 'init' | 'status',
  ): AgentUiAction {
    const normalizedPlatform = platform.trim().toLowerCase();

    if (!normalizedPlatform) {
      return buildConnectChannelCard(returnTo);
    }

    const connectHref = getConnectAccountLandingPath();
    const label = normalizedPlatform;

    return {
      ctas: [{ href: connectHref, label: `Connect ${label}` }],
      data: { platform: normalizedPlatform, returnTo },
      id: `${mode === 'init' ? 'oauth-init' : 'oauth-connect'}-${normalizedPlatform}-${Date.now()}`,
      platform: normalizedPlatform,
      title:
        mode === 'status'
          ? `${label} not connected`
          : `Connect ${label} account`,
      type: 'oauth_connect_card',
    };
  }
}
