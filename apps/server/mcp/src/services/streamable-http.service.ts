import {
  getMcpToolOutputSchema,
  getToolByName,
  MCP_TOOL_OUTPUT_SCHEMA,
} from '@genfeedai/actions';
import {
  type McpAccessMode,
  mostRestrictiveMcpAccessMode,
} from '@genfeedai/mcp-kit';
import { LoggerService } from '@libs/logger/logger.service';
import { enrichWideEvent } from '@libs/logger/wide-event/wide-event.context';
import { ConfigService } from '@mcp/config/config.service';
import { mcpRequestId } from '@mcp/mcp/public-discovery';
import {
  buildMcpServerInstructions,
  getMcpServerInfo,
  MCP_SERVER_CAPABILITIES,
} from '@mcp/mcp/server-identity';
import { getPublicMcpUrl, getPublicWebsiteUrl } from '@mcp/mcp/setup-page';
import { ClientService } from '@mcp/services/client.service';
import {
  canPromptForApproval,
  createApprovalPromptCodec,
  promptForApproval,
  readApprovalPromptRound,
} from '@mcp/services/mcp-approval-prompt.util';
import { createCardApprovalProofs } from '@mcp/services/mcp-card-approval-proof.util';
import {
  type McpLocalTurn,
  readMcpLocalTurn,
} from '@mcp/services/mcp-local-turn.util';
import {
  describeMcpRequest,
  describeMcpToolFailure,
} from '@mcp/services/mcp-request-event.util';
import { withMcpStructuredContent } from '@mcp/services/mcp-structured-result.util';
import { PostHogAnalyticsService } from '@mcp/services/posthog-analytics.service';
import { ToolRegistryService } from '@mcp/services/tool-registry.service';
import type {
  McpAuthContext,
  McpRequest,
} from '@mcp/shared/interfaces/mcp-request.interface';
import { McpSharedLookups } from '@mcp/shared/utils/mcp-shared-lookups';
import { filterBrandKitTools } from '@mcp/tools/brand-kit.tool';
import {
  CallToolResultSchema,
  ListToolsResultSchema,
} from '@modelcontextprotocol/core';
import { toNodeHandler } from '@modelcontextprotocol/node';
import { createMcpHandler, Server } from '@modelcontextprotocol/server';
import { HttpService } from '@nestjs/axios';
import { Injectable } from '@nestjs/common';
import type { Request, Response } from 'express';

/**
 * The `/mcp` POST route uses a route-scoped JSON parser (see `main.ts`), so
 * `body` is `unknown` rather than express's default `any`; GET/DELETE never
 * populate it.
 */
interface StatelessMcpRequest extends McpRequest {
  body: unknown;
}

/** Serves modern MCP requests and legacy stateless clients from one scoped factory. */
/** Prefix of the SDK's report for a request it rejected with a 400. */
const REJECTED_INBOUND_REQUEST_PREFIX = 'Rejected inbound request (';

@Injectable()
export class StreamableHttpService {
  /**
   * Whether the `/mcp` Express routes are live. Each request builds a throwaway
   * `Server` + transport pair, so there is no long-lived object to poll —
   * "ready" means the bootstrap in `main.ts` mounted the routes that create
   * them. Health and manifest endpoints report this, and nothing else.
   */
  private isTransportMounted = false;

  /** Account reads that parallel calls on one connection share. */
  private readonly sharedLookups = new McpSharedLookups();

  constructor(
    private readonly logger: LoggerService,
    private readonly httpService: HttpService,
    private readonly configService: ConfigService,
    private readonly analyticsService: PostHogAnalyticsService,
  ) {}

  /**
   * Called once by the bootstrap after the `/mcp` POST/GET/DELETE routes are
   * registered on the Express instance.
   */
  markTransportMounted(): void {
    this.isTransportMounted = true;
    this.logger.log('MCP Streamable HTTP transport mounted at /mcp');
  }

  isTransportReady(): boolean {
    return this.isTransportMounted;
  }

  async handlePost(req: Request, res: Response): Promise<void> {
    await this.processRequest(req, res);
  }

  async handleGet(req: Request, res: Response): Promise<void> {
    await this.processRequest(req, res);
  }

  async handleDelete(req: Request, res: Response): Promise<void> {
    await this.processRequest(req, res);
  }

  /**
   * The SDK reports a request it turned away with a 400 (a body and headers
   * that disagree, a missing Mcp-Method header) through the same callback as
   * a handler fault. The client is told and fixes its request, so only the
   * rest are errors.
   */
  private logHandlerError(message: string, error: unknown): void {
    if (
      error instanceof Error &&
      error.message.startsWith(REJECTED_INBOUND_REQUEST_PREFIX)
    ) {
      this.logger.warn(message, error.message);
      return;
    }
    this.logger.error(message, error);
  }

  /**
   * Handle a single MCP request with a throwaway server + transport. The SDK's
   * `handleRequest` performs method-appropriate handling (JSON-RPC over POST;
   * 405 for GET/DELETE in stateless mode), so all HTTP verbs route here.
   */
  private async processRequest(req: Request, res: Response): Promise<void> {
    const request = req as StatelessMcpRequest;
    const authContext = request.authContext;
    // The request event is the only record of a call in production, which logs
    // at info: put the method and tool name on it, never the arguments.
    enrichWideEvent(describeMcpRequest(request.body));
    const handler = createMcpHandler(
      () =>
        this.buildServer(
          authContext,
          request.routeAccessMode,
          readMcpLocalTurn(request.headers),
        ),
      {
        legacy: 'stateless',
        responseMode: 'auto',
        maxRequestBodySize: 1024 * 1024,
        onerror: (error) => this.logHandlerError('MCP handler failed', error),
      },
    );
    const handleRequest = toNodeHandler(handler, {
      maxRequestBodySize: 1024 * 1024,
      onerror: (error) =>
        this.logger.error('MCP request adapter failed', error),
    });

    try {
      // POST requests use a route-scoped JSON parser so the authentication
      // boundary can classify public discovery methods. GET/DELETE have no
      // body, and the SDK accepts `undefined` for those verbs.
      await handleRequest(req, res, request.body ?? undefined);
    } catch (error: unknown) {
      this.logger.error('Failed to handle MCP request', error);
      if (!res.headersSent) {
        res.status(500).json({
          error: { code: -32603, message: 'Internal server error' },
          id: mcpRequestId(request.body),
          jsonrpc: '2.0',
        });
      }
    } finally {
      await handler.close().catch(() => undefined);
    }
  }

  private buildServer(
    authContext?: McpAuthContext,
    routeAccessMode: McpAccessMode = 'standard',
    localTurn?: McpLocalTurn,
  ): Server {
    const accessMode = mostRestrictiveMcpAccessMode(
      routeAccessMode,
      authContext?.accessMode,
    );
    const toolRegistry = this.createToolRegistry(
      authContext,
      routeAccessMode,
      localTurn,
    );

    const serverInfo = getMcpServerInfo(
      getPublicMcpUrl(),
      getPublicWebsiteUrl(),
      accessMode,
    );
    const approvalPromptCodec = createApprovalPromptCodec(
      this.configService.get('GENFEEDAI_API_KEY'),
      authContext?.token,
    );
    const server = new Server(serverInfo, {
      capabilities: MCP_SERVER_CAPABILITIES,
      instructions: buildMcpServerInstructions(accessMode),
      ...(approvalPromptCodec
        ? { requestState: { verify: approvalPromptCodec.verify } }
        : {}),
    });

    // Answered without a token on purpose (see PUBLIC_DISCOVERY_METHODS in
    // mcp/public-discovery.ts): the server card lists no tools, so registries
    // and scanners learn the catalog only from here. It is names and schemas,
    // already public in this repository; every `tools/call` still needs a
    // bearer token.
    server.setRequestHandler('tools/list', () =>
      ListToolsResultSchema.parse({
        tools: filterBrandKitTools(
          toolRegistry.getTools(),
          authContext?.hasBrandKitEditAccess,
        ),
      }),
    );

    server.setRequestHandler('tools/call', async (request, ctx) => {
      const args = request.params.arguments ?? {};
      const promptRound = readApprovalPromptRound(ctx, request.params.name);
      const result = await toolRegistry.handleToolCall({
        name: request.params.name,
        arguments: args,
        ...(promptRound.answer ? { approvalAnswer: promptRound.answer } : {}),
      });
      // Ask the person in their client instead of only linking to the inbox
      // (#9647); clients that cannot ask keep the pending result below.
      if (
        approvalPromptCodec &&
        !promptRound.wasPrompted &&
        canPromptForApproval(ctx)
      ) {
        const prompt = await promptForApproval(
          approvalPromptCodec,
          ctx,
          { args, toolName: request.params.name },
          result,
        );
        if (prompt) return prompt;
      }
      const tool = getToolByName(request.params.name);
      const parsed = CallToolResultSchema.parse(result);
      if (parsed.isError)
        enrichWideEvent(describeMcpToolFailure(parsed.structuredContent));
      return server.projectCallToolResult(
        withMcpStructuredContent(parsed, tool),
        tool ? getMcpToolOutputSchema(tool) : MCP_TOOL_OUTPUT_SCHEMA,
      );
    });

    server.setRequestHandler('resources/list', () => ({
      resources: authContext
        ? toolRegistry.getResources()
        : toolRegistry.getPublicResources(),
    }));

    server.setRequestHandler('resources/read', async (request) =>
      toolRegistry.handleResourceRead(request.params),
    );

    this.analyticsService.instrumentServer(server, authContext);

    return server;
  }

  /**
   * A registry bound to its own caller: a fresh API client carrying this
   * request's bearer token, the caller's role and the most restrictive access
   * mode. Never share one across requests, since the token lives on the client.
   */
  createToolRegistry(
    authContext?: McpAuthContext,
    routeAccessMode: McpAccessMode = 'standard',
    localTurn?: McpLocalTurn,
  ): ToolRegistryService {
    return new ToolRegistryService(
      this.createClientService(authContext?.token),
      this.logger,
      authContext?.role ?? 'user',
      this.configService,
      mostRestrictiveMcpAccessMode(routeAccessMode, authContext?.accessMode),
      authContext?.canSwitchOrganizations === true,
      createCardApprovalProofs(this.configService.get('GENFEEDAI_API_KEY'), {
        token: authContext?.token,
        userId: authContext?.userId,
      }) ?? undefined,
      localTurn,
    );
  }

  private createClientService(bearerToken?: string): ClientService {
    const client = new ClientService(
      this.logger,
      this.httpService,
      this.configService,
      this.sharedLookups,
    );

    if (bearerToken) {
      client.setBearerToken(bearerToken);
    }

    return client;
  }
}
