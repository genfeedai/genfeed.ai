import {
  isTrustedMcpConfirmationProof,
  isTrustedMcpOriginProof,
  readTrustedYoutubeApprovalProof,
} from '@api/action-origin/mcp-origin-proof.util';
import type { AuthenticatedUser } from '@api/auth/interfaces/authenticated-user.interface';
import { normalizeActionOrigin, runWithActionOrigin } from '@api/index';
import {
  ActionOrigin,
  MCP_ACTION_ORIGIN_PROOF_HEADER,
  MCP_CONFIRMATION_PROOF_HEADER,
  MCP_YOUTUBE_APPROVAL_PROOF_HEADER,
} from '@genfeedai/contracts';
import {
  GENERATION_ENTRY_HEADER,
  type GenerationEntry,
  GenerationEntryAttribution,
  GenerationEntryChannel,
} from '@genfeedai/contracts/interfaces/content/generation-entry.interface';
import { ConfigService } from '@libs/config/config.service';
import {
  type CallHandler,
  type ExecutionContext,
  Injectable,
  type NestInterceptor,
} from '@nestjs/common';
import type { Request } from 'express';
import { Observable } from 'rxjs';

type ActionOriginRequest = Request & {
  user?: AuthenticatedUser;
};

@Injectable()
export class ActionOriginInterceptor implements NestInterceptor {
  constructor(private readonly configService: ConfigService) {}

  intercept(
    executionContext: ExecutionContext,
    next: CallHandler,
  ): Observable<unknown> {
    const request = executionContext
      .switchToHttp()
      .getRequest<ActionOriginRequest>();
    const metadata = request.user;
    const origin = this.resolveOrigin(request, metadata);
    const generationEntry = this.resolveGenerationEntry(origin, request);
    const youtubeApprovalId =
      origin === ActionOrigin.MCP
        ? readTrustedYoutubeApprovalProof(
            this.configService.get('GENFEEDAI_API_KEY'),
            request.headers[MCP_YOUTUBE_APPROVAL_PROOF_HEADER],
          )
        : null;
    const context = {
      ...(youtubeApprovalId ? { youtubeApprovalId } : {}),
      ...(this.hasRejectedMcpOriginProof(request)
        ? { isMcpOriginProofRejected: true }
        : {}),
      ...(generationEntry ? { generationEntry } : {}),
      ...(origin === ActionOrigin.MCP &&
      this.hasTrustedConfirmationProof(request)
        ? { isConfirmedInConversation: true }
        : {}),
      ...(metadata?.apiKeyId ? { apiKeyId: metadata.apiKeyId } : {}),
      ...(metadata?.userId || metadata?.id
        ? { actorUserId: metadata.userId || metadata.id }
        : {}),
      origin,
    };

    // handle() binds the async context it is called in, and Nest runs the route
    // handler in that bound context. Call it inside the store, or the handler
    // sees no origin at all.
    return new Observable<unknown>((subscriber) =>
      runWithActionOrigin(context, () => {
        const subscription = next.handle().subscribe({
          complete: () => subscriber.complete(),
          error: (error: unknown) => subscriber.error(error),
          next: (value: unknown) => subscriber.next(value),
        });
        return () => subscription.unsubscribe();
      }),
    );
  }

  private resolveGenerationEntry(
    origin: ActionOrigin,
    request: ActionOriginRequest,
  ): GenerationEntry | undefined {
    if (origin === ActionOrigin.MCP)
      return {
        channel: GenerationEntryChannel.MCP,
        attribution: GenerationEntryAttribution.SERVER_VERIFIED,
      };
    if (origin === ActionOrigin.API || origin === ActionOrigin.CLI)
      return {
        channel: GenerationEntryChannel.API,
        attribution: GenerationEntryAttribution.SERVER_VERIFIED,
      };
    const hint = request.headers[GENERATION_ENTRY_HEADER];
    if (
      origin === ActionOrigin.UI &&
      (hint === GenerationEntryChannel.WEB ||
        hint === GenerationEntryChannel.DESKTOP)
    ) {
      return {
        channel: hint,
        attribution: GenerationEntryAttribution.CLIENT_REPORTED,
      };
    }
    return undefined;
  }

  private resolveOrigin(
    request: ActionOriginRequest,
    metadata: AuthenticatedUser | undefined,
  ): ActionOrigin {
    if (this.hasTrustedMcpOriginProof(request)) {
      return ActionOrigin.MCP;
    }

    if (metadata?.isApiKey === true) {
      const storedOrigin = normalizeActionOrigin(metadata.actionOrigin);
      return storedOrigin === ActionOrigin.CLI ||
        storedOrigin === ActionOrigin.MCP ||
        storedOrigin === ActionOrigin.UI
        ? storedOrigin
        : ActionOrigin.API;
    }

    return ActionOrigin.UI;
  }

  private hasTrustedConfirmationProof(request: ActionOriginRequest): boolean {
    return isTrustedMcpConfirmationProof(
      this.configService.get('GENFEEDAI_API_KEY'),
      request.headers[MCP_CONFIRMATION_PROOF_HEADER],
    );
  }

  private hasRejectedMcpOriginProof(request: ActionOriginRequest): boolean {
    return (
      request.headers[MCP_ACTION_ORIGIN_PROOF_HEADER] !== undefined &&
      !this.hasTrustedMcpOriginProof(request)
    );
  }

  private hasTrustedMcpOriginProof(request: ActionOriginRequest): boolean {
    return isTrustedMcpOriginProof(
      this.configService.get('GENFEEDAI_API_KEY'),
      request.headers[MCP_ACTION_ORIGIN_PROOF_HEADER],
    );
  }
}
