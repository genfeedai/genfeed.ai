import { isRecord } from '@genfeedai/contracts/constants/type-guards.constant';

export interface BrowserMcpCaller {
  readonly threadId: string;
  readonly turnId: string;
}

export type BrowserMcpAction =
  | { type: 'back' }
  | { ref: number; type: 'click' }
  | { type: 'open'; url: string }
  | { key: BrowserMcpKey; type: 'press' }
  | { type: 'read' }
  | { type: 'screenshot' }
  | { direction: 'down' | 'up'; type: 'scroll' }
  | { ref: number; shouldClear: boolean; text: string; type: 'type' };

const BROWSER_MCP_KEYS = ['ArrowDown', 'ArrowUp', 'Enter', 'Escape'] as const;
export type BrowserMcpKey = (typeof BROWSER_MCP_KEYS)[number];

export type BrowserMcpContent =
  | { text: string; type: 'text' }
  | { data: string; mimeType: string; type: 'image' };

/** Runs the actions. Everything it may refuse, it refuses by throwing. */
export interface BrowserMcpHost {
  /** The turn ended: stop its waiting actions and let others use the browser. */
  releaseTurn: (turnId: string) => void;
  /** The signal fires when the agent stopped waiting for the answer. */
  run: (
    caller: BrowserMcpCaller,
    action: BrowserMcpAction,
    signal: AbortSignal,
  ) => Promise<BrowserMcpContent[]>;
}

const PROTOCOL_VERSION = '2025-03-26';
const MAX_TYPED_TEXT_LENGTH = 25_000;

const REF_SCHEMA = {
  description: 'Number in brackets from the latest page read.',
  minimum: 1,
  type: 'integer',
};

function tool(
  name: string,
  description: string,
  properties: Record<string, unknown> = {},
  required: string[] = Object.keys(properties),
) {
  return {
    description,
    inputSchema: {
      additionalProperties: false,
      properties,
      required,
      type: 'object',
    },
    name,
  };
}

const BROWSER_MCP_TOOLS = [
  tool(
    'browser_open',
    "Open a public web page in the user's Genfeed browser, where they may be signed in to their social accounts. Returns the page.",
    { url: { type: 'string' } },
  ),
  tool(
    'browser_read',
    'Read the open page again: its address, text and numbered controls.',
  ),
  tool(
    'browser_click',
    'Click a numbered control. Anything that could post, send, follow, like or change something waits for the user to approve it. If they decline, do not try again another way.',
    { ref: REF_SCHEMA },
  ),
  tool(
    'browser_type',
    'Type into a numbered text field. This only fills in a draft; it submits nothing.',
    {
      clear: {
        description: 'Replace what is there. Default false.',
        type: 'boolean',
      },
      ref: REF_SCHEMA,
      text: { maxLength: MAX_TYPED_TEXT_LENGTH, type: 'string' },
    },
    ['ref', 'text'],
  ),
  tool(
    'browser_press',
    'Press one key. Enter waits for the user to approve it.',
    { key: { enum: BROWSER_MCP_KEYS, type: 'string' } },
  ),
  tool('browser_scroll', 'Scroll the page, then read it.', {
    direction: { enum: ['down', 'up'], type: 'string' },
  }),
  tool('browser_back', 'Go back one page.'),
  tool(
    'browser_screenshot',
    'See the page as an image. Works while the browser is open on the screen.',
  ),
];

function parseRef(value: unknown): number | null {
  return typeof value === 'number' && Number.isInteger(value) && value > 0
    ? value
    : null;
}

function parseAction(
  name: string,
  args: Record<string, unknown>,
): BrowserMcpAction | null {
  const ref = parseRef(args.ref);
  switch (name) {
    case 'browser_open':
      return typeof args.url === 'string'
        ? { type: 'open', url: args.url }
        : null;
    case 'browser_read':
      return { type: 'read' };
    case 'browser_click':
      return ref ? { ref, type: 'click' } : null;
    case 'browser_type':
      return ref &&
        typeof args.text === 'string' &&
        args.text.length <= MAX_TYPED_TEXT_LENGTH
        ? {
            ref,
            shouldClear: args.clear === true,
            text: args.text,
            type: 'type',
          }
        : null;
    case 'browser_press': {
      const key = BROWSER_MCP_KEYS.find((candidate) => candidate === args.key);
      return key ? { key, type: 'press' } : null;
    }
    case 'browser_scroll':
      return args.direction === 'down' || args.direction === 'up'
        ? { direction: args.direction, type: 'scroll' }
        : null;
    case 'browser_back':
      return { type: 'back' };
    case 'browser_screenshot':
      return { type: 'screenshot' };
    default:
      return null;
  }
}

async function callTool(
  host: BrowserMcpHost,
  caller: BrowserMcpCaller,
  params: Record<string, unknown>,
  signal: AbortSignal,
): Promise<Record<string, unknown>> {
  const action = parseAction(
    typeof params.name === 'string' ? params.name : '',
    isRecord(params.arguments) ? params.arguments : {},
  );
  try {
    if (!action) throw new Error('Unknown browser tool or invalid input.');
    return { content: await host.run(caller, action, signal) };
  } catch (error) {
    const text =
      error instanceof Error ? error.message : 'The browser action failed.';
    return { content: [{ text, type: 'text' }], isError: true };
  }
}

/** JSON-RPC 2.0 MCP calls on `/mcp/browser`, for one local agent turn. */
export async function handleBrowserMcpJsonRpc(params: {
  bodyText: string;
  caller: BrowserMcpCaller;
  host: BrowserMcpHost;
  signal: AbortSignal;
}): Promise<{ body: Record<string, unknown> | null; statusCode: number }> {
  let request: unknown;
  try {
    request = JSON.parse(params.bodyText);
  } catch {
    request = null;
  }
  if (!isRecord(request) || typeof request.method !== 'string') {
    return {
      body: {
        error: { code: -32600, message: 'Invalid JSON-RPC request.' },
        id: null,
        jsonrpc: '2.0',
      },
      statusCode: 400,
    };
  }

  const { id, method } = request;
  if (method.startsWith('notifications/')) {
    return { body: null, statusCode: 202 };
  }
  const reply = (payload: Record<string, unknown>) => ({
    body: {
      id: typeof id === 'string' || typeof id === 'number' ? id : null,
      jsonrpc: '2.0',
      ...payload,
    },
    statusCode: 200,
  });

  switch (method) {
    case 'initialize':
      return reply({
        result: {
          capabilities: { tools: {} },
          protocolVersion: PROTOCOL_VERSION,
          serverInfo: { name: 'genfeed-browser', version: '0.1.0' },
        },
      });
    case 'ping':
      return reply({ result: {} });
    case 'tools/list':
      return reply({ result: { tools: BROWSER_MCP_TOOLS } });
    case 'tools/call':
      return reply({
        result: await callTool(
          params.host,
          params.caller,
          isRecord(request.params) ? request.params : {},
          params.signal,
        ),
      });
    default:
      return reply({
        error: {
          code: -32601,
          message: `Unsupported browser MCP method "${method}".`,
        },
      });
  }
}
