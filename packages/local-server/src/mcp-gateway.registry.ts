import crypto from 'node:crypto';
import type { IDesktopCliAgentMcpOutput } from '@genfeedai/contracts/desktop';

const LOOPBACK_TOKEN_PREFIX = 'gfl_';

export interface McpGatewayTurnBindingInput {
  brandId?: string | null;
  onOutputs?: (outputs: IDesktopCliAgentMcpOutput[]) => void;
  threadId: string;
  turnId: string;
  upstreamEndpoint: string;
  upstreamToken: string;
  workspaceFolder?: string | null;
}

export interface McpGatewayTurnBinding {
  readonly brandId: string | null;
  readonly createdAt: string;
  readonly onOutputs?: (outputs: IDesktopCliAgentMcpOutput[]) => void;
  readonly threadId: string;
  readonly turnId: string;
  readonly turnToken: string;
  readonly upstreamEndpoint: string;
  readonly upstreamToken: string;
  readonly workspaceFolder: string | null;
}

export interface McpGatewayTurnHandle {
  readonly browserEndpoint?: string;
  readonly endpoint: string;
  readonly revoke: () => void;
  readonly studioEndpoint?: string;
  readonly turnToken: string;
}

export function timingSafeTokenEqual(left: string, right: string): boolean {
  const leftBytes = Buffer.from(left, 'utf8');
  const rightBytes = Buffer.from(right, 'utf8');
  if (leftBytes.length !== rightBytes.length) {
    return false;
  }
  return crypto.timingSafeEqual(leftBytes, rightBytes);
}

/**
 * Tracks ephemeral, turn-scoped loopback bearer tokens so child agent
 * processes never receive the user's raw `gf_` API key on disk or in env.
 */
export class McpGatewayRegistry {
  private readonly bindingsByTurnId = new Map<string, McpGatewayTurnBinding>();
  private readonly now: () => Date;

  constructor(options?: { now?: () => Date }) {
    this.now = options?.now ?? (() => new Date());
  }

  bindTurn(input: McpGatewayTurnBindingInput): McpGatewayTurnBinding {
    const turnToken = `${LOOPBACK_TOKEN_PREFIX}${crypto.randomBytes(24).toString('base64url')}`;
    const binding: McpGatewayTurnBinding = {
      brandId: input.brandId ?? null,
      createdAt: this.now().toISOString(),
      ...(input.onOutputs ? { onOutputs: input.onOutputs } : {}),
      threadId: input.threadId,
      turnId: input.turnId,
      turnToken,
      upstreamEndpoint: input.upstreamEndpoint,
      upstreamToken: input.upstreamToken,
      workspaceFolder: input.workspaceFolder ?? null,
    };
    this.bindingsByTurnId.set(input.turnId, binding);
    return binding;
  }

  resolveByToken(presentedToken: string): McpGatewayTurnBinding | null {
    if (!presentedToken?.startsWith(LOOPBACK_TOKEN_PREFIX)) {
      return null;
    }

    let matched: McpGatewayTurnBinding | null = null;
    for (const binding of this.bindingsByTurnId.values()) {
      if (timingSafeTokenEqual(binding.turnToken, presentedToken)) {
        matched = binding;
      }
    }
    return matched;
  }

  revokeTurn(turnId: string): boolean {
    return this.bindingsByTurnId.delete(turnId);
  }

  revokeAll(): void {
    this.bindingsByTurnId.clear();
  }

  activeCount(): number {
    return this.bindingsByTurnId.size;
  }
}
