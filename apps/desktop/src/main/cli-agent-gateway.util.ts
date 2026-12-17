import type {
  DesktopCliAgentEvent,
  IDesktopCliAgentMcpOutput,
  IDesktopCliAgentTurnRequest,
} from '@genfeedai/contracts/desktop';
import {
  buildMcpOutputKey,
  type LocalControlPlaneServer,
  type McpGatewayTurnHandle,
} from '@genfeedai/local-server';

export interface CliAgentGateway extends McpGatewayTurnHandle {
  mergeOutputs(
    outputs: readonly IDesktopCliAgentMcpOutput[],
  ): IDesktopCliAgentMcpOutput[];
}

interface CliAgentGatewayInput {
  emit: (event: DesktopCliAgentEvent) => void;
  mcpEndpoint: string;
  request: IDesktopCliAgentTurnRequest;
  resumeSessionId: string | null;
  startedAt: string;
  threadId: string;
  token: string;
  workspaceFolder: string | null;
}

/** One ordered set for live gateway results and the provider's final replay. */
export function bindCliAgentGateway(
  server: Pick<LocalControlPlaneServer, 'recordRunStart' | 'bindTurn'>,
  input: CliAgentGatewayInput,
  onCardsChanged: () => void,
): CliAgentGateway {
  const { request, threadId, workspaceFolder } = input;
  const { turnId } = request;
  const seen = new Map<string, IDesktopCliAgentMcpOutput>();
  const mergeOutputs = (outputs: readonly IDesktopCliAgentMcpOutput[]) => {
    for (const output of outputs) {
      const key = buildMcpOutputKey(output);
      if (!seen.has(key)) seen.set(key, output);
    }
    return [...seen.values()];
  };
  server.recordRunStart({
    model: request.model ?? null,
    runtimeKey: request.runtimeKey,
    sessionId: input.resumeSessionId,
    specialistRole: request.specialistRole ?? null,
    startedAt: input.startedAt,
    threadId,
    turnId,
    workspaceFolder,
  });
  const binding = server.bindTurn({
    brandId: request.brandId ?? null,
    onOutputs: (outputs) => {
      const previousCount = seen.size;
      const mcpOutputs = mergeOutputs(outputs);
      if (seen.size > previousCount)
        input.emit({ type: 'mcp-outputs', mcpOutputs });
      onCardsChanged();
    },
    threadId,
    turnId,
    upstreamEndpoint: input.mcpEndpoint,
    upstreamToken: input.token,
    workspaceFolder,
  });
  return { ...binding, mergeOutputs };
}
