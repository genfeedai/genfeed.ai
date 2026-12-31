import type { SourceTool } from '../../../interfaces/source-tool.interface';

export const MCP_AGENT_CONTROL_TOOLS: SourceTool[] = [
  {
    creditCost: 0,
    description:
      'Open a new conversation with the Genfeed agent and return its id. Nothing runs until a message is sent to it.',
    name: 'create_chat',
    parameters: {
      properties: {
        brandId: {
          description:
            'Brand the conversation works on, from the brand list. Required when the organization has several brands.',
          type: 'string',
        },
      },
      type: 'object',
    },
    requiredRole: 'user',
  },
  {
    creditCost: 0,
    description:
      'Send a message to the Genfeed agent in an existing conversation and start its turn. Returns at once with runId and status queued; read the answer with get_chat_reply. The turn uses credits like a message sent in the app. When the agent is waiting on a question, the message answers it. Publishing and other approvals still wait for a person in Genfeed.',
    name: 'send_chat_message',
    parameters: {
      properties: {
        message: {
          description: 'Message to send',
          type: 'string',
        },
        requestId: {
          description:
            'Any id you choose for this message. Send the same one when you retry after a timeout or an error, so the message runs once.',
          maxLength: 128,
          type: 'string',
        },
        threadId: {
          description: 'The conversation id',
          type: 'string',
        },
      },
      required: ['threadId', 'message'],
      type: 'object',
    },
    requiredRole: 'user',
  },
  {
    creditCost: 0,
    description:
      'Read how far the Genfeed agent is with a message you sent: queued, running, waiting on a question, completed, failed or cancelled, with the answer once it is done. Only reads runs you started with send_chat_message.',
    name: 'get_chat_reply',
    parameters: {
      additionalProperties: false,
      properties: {
        runId: {
          description: 'The runId send_chat_message returned',
          type: 'string',
        },
        threadId: {
          description: 'The conversation id',
          type: 'string',
        },
      },
      required: ['threadId', 'runId'],
      type: 'object',
    },
    requiredRole: 'user',
  },
];
