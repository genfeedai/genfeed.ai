import type { ClientService } from '@mcp/services/client.service';
import { executionFailureResult } from '@mcp/tools/execution-failure-result';
import { toolDataText } from '@mcp/ui/card-text';

type AgentChatToolResult = Promise<{
  content: Array<{ text: string; type: 'text' }>;
}>;

function requiredStringArg(args: Record<string, unknown>, key: string): string {
  const value = args[key];
  if (typeof value !== 'string' || value.trim().length === 0) {
    throw new Error(`${key} required`);
  }
  return value;
}

function textDataResult(label: string, payload: unknown, name: string) {
  const failure = executionFailureResult(payload);
  return {
    ...failure,
    structuredContent: { data: payload, ...failure.structuredContent },
    content: [
      {
        text: `${label}:\n\n${toolDataText(payload, name)}`,
        type: 'text' as const,
      },
    ],
  };
}

export function handleAgentChatTool(
  client: ClientService,
  name: string,
  args: Record<string, unknown>,
) {
  const handlers: Record<
    string,
    (args: Record<string, unknown>) => AgentChatToolResult
  > = {
    create_chat: async () => {
      const chat = await client.createChat();
      return textDataResult('Chat created', chat, name);
    },
    send_chat_message: async (a) => {
      const result = await client.sendChatMessage(
        requiredStringArg(a, 'threadId'),
        requiredStringArg(a, 'message'),
      );
      return textDataResult('Response', result, name);
    },
  };

  const handler = handlers[name];
  if (!handler) throw new Error(`Unknown agent chat tool: ${name}`);
  return handler(args);
}
