import {
  getMcpToolOutputSchema,
  getToolByName,
  MCP_TOOL_OUTPUT_SCHEMA,
} from '@genfeedai/actions';
import {
  type McpAccessMode,
  type McpEndpoint,
  mcpEndpointAccessMode,
  mostRestrictiveMcpAccessMode,
} from '@genfeedai/mcp-kit';
import { resolveInternalCallerKey } from '@libs/auth/internal-caller-keys';
import { LoggerService } from '@libs/logger/logger.service';
import { enrichWideEvent } from '@libs/logger/wide-event/wide-event.context';
import { ConfigService } from '@mcp/config/config.service';
import { mcpRequestId } from '@mcp/mcp/public-discovery';
import {
  buildMcpServerInstructions,
  buildSeparateMcpServerInstructions,
  getMcpServerInfo,
  MCP_SERVER_CAPABILITIES,
} from '@mcp/mcp/server-identity';
import { getPublicMcpUrl, getPublicWebsiteUrl } from '@mcp/mcp/setup-page';
import { AuthService } from '@mcp/services/auth.service';
import { ClientService } from '@mcp/services/client.service';
import {
  canPromptForApproval,
  createApprovalPromptCodec,
  promptForApproval,
  readApprovalPromptRound,
} from '@mcp/services/mcp-approval-prompt.util';
import { createCardApprovalProofs } from '@mcp/services/mcp-card-approval-proof.util';
import {
  createCardDirectAnswers,
  isCardDirectAnswerEnabled,
  readCardDirectAnswerRequest,
  verifyCardDirectAnswer,
} from '@mcp/services/mcp-card-direct-answer.util';
import { logMcpFailure } from '@mcp/services/mcp-failure-log.util';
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
import { SeparateToolRegistry } from '@mcp/services/separate-tool-registry';
import { SeparateWorkflowCatalog } from '@mcp/services/separate-workflow-catalog';
import { ToolRegistryService } from '@mcp/services/tool-registry.service';
import type {
  CardDirectAnswerGrant,
  CardDirectAnswerReply,
  CardDirectAnswerSessionKey,
} from '@mcp/shared/interfaces/mcp-card-direct-answer.interface';
import type {
  McpAuthContext,
  McpRequest,
} from '@mcp/shared/interfaces/mcp-request.interface';
import { resolveApiBaseUrl } from '@mcp/shared/utils/api-url.util';
import { McpSharedLookups } from '@mcp/shared/utils/mcp-shared-lookups';
import { filterBrandKitTools } from '@mcp/tools/brand-kit.tool';
import { isWaitingForApproval } from '@mcp/tools/mcp-waiting-approval.util';
import { CARD_APPROVAL_PROOF_ARGUMENT } from '@mcp/ui/card-approval-proof';
import {
  CallToolResultSchema,
  ListToolsResultSchema,
} from '@modelcontextprotocol/core';
import { toNodeHandler } from '@modelcontextprotocol/node';
import { createMcpHandler, Server } from '@modelcontextprotocol/server';
import { HttpService } from '@nestjs/axios';
import { Injectable } from '@nestjs/common';
import type { Request, Response } from 'express';
import { firstValueFrom } from 'rxjs';

/**
 * The `/mcp` POST route uses a route-scoped JSON parser (see `main.ts`), so
 * `body` is `unknown` rather than express's default `any`; GET/DELETE never
 * populate it.
 */
interface StatelessMcpRequest extends McpRequest {
  body: unknown;
}

/** Serves modern MCP requests and legacy stateless clients from one scoped factory. */
/** Where the approval card POSTs its answer (#13248); `main.ts` mounts it. */
export const CARD_DIRECT_ANSWER_PATH = '/card/approval';

/** The requests whose answer carries the server instructions. */
const INSTRUCTION_METHODS: ReadonlySet<unknown> = new Set([
  'initialize',
  'server/discover',
]);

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

  /** The workflows `/mcp/chatgpt` lists, read from the API's live catalog. */
  private readonly workflowCatalog = new SeparateWorkflowCatalog();

  constructor(
    private readonly logger: LoggerService,
    private readonly httpService: HttpService,
    private readonly configService: ConfigService,
    private readonly analyticsService: PostHogAnalyticsService,
    private readonly authService?: AuthService,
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
      logMcpFailure(this.logger, 'warn', message, error);
      return;
    }
    logMcpFailure(this.logger, 'error', message, error);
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
          request.routeEndpoint,
          readMcpLocalTurn(request.headers),
          INSTRUCTION_METHODS.has(req.body?.method),
        ),
      {
        legacy: 'stateless',
        responseMode: 'auto',
        maxRequestBodySize: 1024 * 1024,
        onerror: (error) => this.logHandlerError('MCP handler failed', error),
      },
    );
    const subscription =
      req.body?.method === 'subscriptions/listen' &&
      req.body.params?.notifications?.toolsListChanged === true;
    const unsubscribe =
      subscription && authContext?.token && this.authService
        ? this.authService.watchPermissions(
            authContext.token,
            authContext,
            () => handler.notify.toolsChanged(),
            () => res.end(),
          )
        : undefined;
    const handleRequest = toNodeHandler(handler, {
      maxRequestBodySize: 1024 * 1024,
      onerror: (error) =>
        logMcpFailure(
          this.logger,
          'error',
          'MCP request adapter failed',
          error,
        ),
    });

    try {
      // POST requests use a route-scoped JSON parser so the authentication
      // boundary can classify public discovery methods. GET/DELETE have no
      // body, and the SDK accepts `undefined` for those verbs.
      await handleRequest(req, res, request.body ?? undefined);
    } catch (error: unknown) {
      logMcpFailure(
        this.logger,
        'error',
        'Failed to handle MCP request',
        error,
      );
      if (!res.headersSent) {
        res.status(500).json({
          error: { code: -32603, message: 'Internal server error' },
          id: mcpRequestId(request.body),
          jsonrpc: '2.0',
        });
      }
    } finally {
      unsubscribe?.();
      await handler.close().catch(() => undefined);
    }
  }

  private buildServer(
    authContext?: McpAuthContext,
    endpoint: McpEndpoint = 'standard',
    localTurn?: McpLocalTurn,
    sendsInstructions = false,
  ): Server {
    const routeAccessMode = mcpEndpointAccessMode(endpoint);
    const accessMode = mostRestrictiveMcpAccessMode(
      routeAccessMode,
      authContext?.accessMode,
    );
    const toolRegistry = this.createToolRegistry(
      authContext,
      routeAccessMode,
      localTurn,
      endpoint !== 'chatgpt',
    );
    const listStandardTools = () =>
      filterBrandKitTools(
        toolRegistry.getTools(),
        authContext?.hasBrandKitEditAccess,
      );
    const separateTools =
      endpoint === 'chatgpt'
        ? new SeparateToolRegistry({
            catalog: this.workflowCatalog,
            client: this.createClientService(authContext?.token),
            listStandardTools,
            registry: toolRegistry,
          })
        : undefined;

    const serverInfo = getMcpServerInfo(
      getPublicMcpUrl(),
      getPublicWebsiteUrl(),
      accessMode,
    );
    const approvalPromptCodec = createApprovalPromptCodec(
      this.configService.get('GENFEEDAI_API_KEY'),
      authContext?.token,
    );
    const instructions = separateTools
      ? buildSeparateMcpServerInstructions()
      : buildMcpServerInstructions(accessMode);
    const server = new Server(serverInfo, {
      capabilities: MCP_SERVER_CAPABILITIES,
      // Reading the catalog takes a while, so only for a request that is told.
      instructions: sendsInstructions
        ? (separateTools?.describe(instructions) ??
          toolRegistry.describeAvailability(instructions))
        : instructions,
      ...(approvalPromptCodec
        ? { requestState: { verify: approvalPromptCodec.verify } }
        : {}),
    });

    // Answered without a token on purpose (see PUBLIC_DISCOVERY_METHODS in
    // mcp/public-discovery.ts): the server card lists no tools, so registries
    // and scanners learn the catalog only from here. It is names and schemas,
    // already public in this repository; every `tools/call` still needs a
    // bearer token.
    server.setRequestHandler('tools/list', async () =>
      ListToolsResultSchema.parse({
        tools: separateTools
          ? await separateTools.listTools()
          : listStandardTools(),
      }),
    );

    server.setRequestHandler('tools/call', async (request, ctx) => {
      const args = request.params.arguments ?? {};
      const promptRound = readApprovalPromptRound(ctx, request.params.name);
      const result = await (separateTools ?? toolRegistry).handleToolCall({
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
      const tool = getToolByName(
        separateTools?.executedTool(request.params.name) ?? request.params.name,
      );
      const parsed = CallToolResultSchema.parse(result);
      if (parsed.isError || isWaitingForApproval(parsed))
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
    // The card's direct answer comes back in the standard wording, so a card
    // of an endpoint with its own wording answers through its host.
    canAnswerDirectly = true,
  ): ToolRegistryService {
    const serviceKey = this.configService.get('GENFEEDAI_API_KEY');
    const cardDirectAnswers =
      canAnswerDirectly && isCardDirectAnswerEnabled(this.configService)
        ? createCardDirectAnswers(
            serviceKey,
            new URL(CARD_DIRECT_ANSWER_PATH, getPublicMcpUrl()).href,
            { ...authContext, routeAccessMode },
          )
        : null;
    return new ToolRegistryService(
      this.createClientService(authContext?.token),
      this.logger,
      authContext?.role ?? 'user',
      this.configService,
      mostRestrictiveMcpAccessMode(routeAccessMode, authContext?.accessMode),
      authContext?.canSwitchOrganizations === true,
      createCardApprovalProofs(serviceKey, {
        token: authContext?.token,
        userId: authContext?.userId,
      }) ?? undefined,
      localTurn,
      cardDirectAnswers ?? undefined,
      authContext ? authContext.permissions : { anonymous: true },
    );
  }

  /**
   * The approval card's answer, POSTed to `/card/approval` instead of a host
   * tool call (#13248). The capability names the approval and the member; the
   * API lends a key scoped to that approval for this one answer, revoked after.
   * Every refusal is a 401 so the card falls back to the tool call.
   */
  async handleCardAnswer(body: unknown): Promise<CardDirectAnswerReply> {
    const refused = { body: { error: 'card_answer_refused' }, status: 401 };
    if (!isCardDirectAnswerEnabled(this.configService)) {
      return { body: { error: 'not_found' }, status: 404 };
    }
    const serviceKey = this.configService.get('GENFEEDAI_API_KEY');
    const request = readCardDirectAnswerRequest(body);
    const grant = request
      ? verifyCardDirectAnswer(serviceKey, request.capability)
      : null;
    if (!request || !grant) return refused;
    const session = await this.mintCardSession(grant);
    if (!session) return refused;
    try {
      const registry = this.createToolRegistry(
        {
          accessMode: grant.accessMode,
          canSwitchOrganizations: grant.canSwitchOrganizations,
          hasBrandKitEditAccess: grant.hasBrandKitEditAccess,
          organizationId: grant.organizationId,
          role: grant.role,
          token: session.key,
          userId: grant.userId,
        },
        grant.routeAccessMode,
      );
      const cardProof = createCardApprovalProofs(serviceKey, {
        userId: grant.userId,
      })?.mint(grant.approvalId, grant.reviewDigest);
      const result = await registry.handleToolCall({
        arguments: {
          approvalId: grant.approvalId,
          [CARD_APPROVAL_PROOF_ARGUMENT]: cardProof,
          decision: request.decision,
          ...(request.excludedIndexes
            ? { excludedIndexes: request.excludedIndexes }
            : {}),
          ...(request.organization
            ? { organization: request.organization }
            : {}),
        },
        name: 'answer_approval',
      });
      return {
        body: withMcpStructuredContent(
          CallToolResultSchema.parse(result),
          getToolByName('answer_approval'),
        ),
        status: 200,
      };
    } finally {
      await this.revokeCardSession(session.keyId);
    }
  }

  private internalApiRequest(path: string) {
    const base = resolveApiBaseUrl(
      this.configService.get('GENFEEDAI_API_URL') as string | undefined,
    );
    const key = resolveInternalCallerKey((name) => {
      const value = this.configService.get(name);
      return typeof value === 'string' ? value : undefined;
    }, 'mcp');
    if (!base || !key) return null;
    return {
      config: { headers: { Authorization: `Bearer ${key}` }, timeout: 5000 },
      url: `${base}${path}`,
    };
  }

  private async mintCardSession(
    grant: CardDirectAnswerGrant,
  ): Promise<CardDirectAnswerSessionKey | null> {
    const request = this.internalApiRequest(
      `/internal/mcp-approvals/${encodeURIComponent(grant.approvalId)}/card-sessions`,
    );
    if (!request) return null;
    try {
      const response = await firstValueFrom(
        this.httpService.post(
          request.url,
          { apiKeyId: grant.apiKeyId },
          request.config,
        ),
      );
      const data: unknown = response.data;
      if (typeof data !== 'object' || data === null) return null;
      const { key, keyId } = data as Record<string, unknown>;
      return typeof key === 'string' && typeof keyId === 'string'
        ? { key, keyId }
        : null;
    } catch (error: unknown) {
      logMcpFailure(
        this.logger,
        'warn',
        'Approval card session refused',
        error,
      );
      return null;
    }
  }

  private async revokeCardSession(keyId: string): Promise<void> {
    const request = this.internalApiRequest(
      `/internal/mcp-approvals/card-sessions/${encodeURIComponent(keyId)}`,
    );
    if (!request) return;
    try {
      await firstValueFrom(
        this.httpService.delete(request.url, request.config),
      );
    } catch (error: unknown) {
      // The key expires on its own within minutes.
      logMcpFailure(
        this.logger,
        'warn',
        'Approval card session was not revoked',
        error,
      );
    }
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
