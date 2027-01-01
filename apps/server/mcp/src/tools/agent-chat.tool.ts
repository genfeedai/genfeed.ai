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

function optionalStringArg(
  args: Record<string, unknown>,
  key: string,
): string | undefined {
  const value = args[key];
  return typeof value === 'string' && value.trim() ? value.trim() : undefined;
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
    create_chat: async (a) => {
      const chat = await client.createChat(optionalStringArg(a, 'brandId'));
      return textDataResult('Chat created', chat, name);
    },
    send_chat_message: async (a) => {
      const result = await client.sendChatMessage(
        requiredStringArg(a, 'threadId'),
        requiredStringArg(a, 'message'),
        optionalStringArg(a, 'requestId'),
      );
      return textDataResult('Message sent, turn started', result, name);
    },
    get_chat_reply: async (a) => {
      const reply = await client.getChatReply(
        requiredStringArg(a, 'threadId'),
        requiredStringArg(a, 'runId'),
      );
      return textDataResult('Chat reply', reply, name);
    },
  };

  const handler = handlers[name];
  if (!handler) throw new Error(`Unknown agent chat tool: ${name}`);
  return handler(args);
}
