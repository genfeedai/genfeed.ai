import type { McpRole } from '@genfeedai/mcp-kit';
import { LoggerService } from '@libs/logger/logger.service';
import { ConfigService } from '@mcp/config/config.service';
import { isWaitingForApproval } from '@mcp/tools/mcp-waiting-approval.util';
import type { Server } from '@modelcontextprotocol/server';
import { Injectable, type OnModuleDestroy } from '@nestjs/common';
import { instrument, PostHog } from '@posthog/mcp';

interface AnalyticsIdentity {
  organizationId?: string;
  role?: McpRole;
  userId?: string;
}

const REDACTED_MCP_PROPERTIES = [
  '$mcp_error_message',
  '$mcp_intent',
  '$mcp_intent_source',
  '$mcp_parameters',
  '$mcp_response',
] as const;

/**
 * Privacy boundary for hosted MCP analytics.
 *
 * The PostHog MCP SDK records protocol lifecycle and tool names/durations, but
 * this wrapper removes every free-form payload before it can leave the service.
 * API keys are never passed to this service.
 */
@Injectable()
export class PostHogAnalyticsService implements OnModuleDestroy {
  private readonly client: PostHog | null;

  constructor(
    private readonly configService: ConfigService,
    private readonly logger: LoggerService,
  ) {
    const projectToken = this.configService.get('POSTHOG_PROJECT_API_KEY') as
      | string
      | undefined;

    this.client = projectToken
      ? new PostHog(projectToken, {
          host:
            (this.configService.get('POSTHOG_HOST') as string | undefined) ||
            'https://eu.i.posthog.com',
        })
      : null;
  }

  instrumentServer(server: Server, identity?: AnalyticsIdentity): void {
    if (!this.client) {
      return;
    }

    instrument(server, this.client, {
      beforeSend: (event) => {
        // `/mcp/chatgpt` sends an approval that waits without the error mark.
        // Nothing ran, so it counts as every endpoint's waiting call does.
        if (isWaitingForApproval(event.properties.$mcp_response)) {
          event.properties.$mcp_is_error = true;
          event.properties.mcp_approval_pending = true;
        }
        for (const property of REDACTED_MCP_PROPERTIES) {
          delete event.properties[property];
        }
        return event;
      },
      // Model capture injects a required `llm_model` argument into tool
      // schemas and can only strip it on the server instance that served
      // `tools/list`. We build a fresh server per request, so the argument
      // reaches strict action contracts and every call fails (#5972).
      captureModel: false,
      context: false,
      enableConversationId: false,
      enableExceptionAutocapture: false,
      eventProperties: () => ({
        app_surface: 'mcp.genfeed.ai',
        service: 'mcp',
        ...(identity?.role ? { mcp_role: identity.role } : {}),
      }),
      identify: identity?.userId
        ? {
            distinctId: identity.userId,
            ...(identity.organizationId
              ? { groups: { organization: identity.organizationId } }
              : {}),
          }
        : null,
      logger: (message) =>
        this.logger.debug(message, { service: 'PostHogMcpAnalytics' }),
    });
  }

  async onModuleDestroy(): Promise<void> {
    if (!this.client) {
      return;
    }

    await this.client._shutdown(5_000);
  }
}
