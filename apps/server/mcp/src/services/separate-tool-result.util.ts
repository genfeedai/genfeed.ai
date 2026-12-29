import { rewriteSeparateToolReferences } from '@genfeedai/actions';
import { APP_ROUTES } from '@genfeedai/contracts/constants';
import { isRecord } from '@genfeedai/utils/data/extract.util';
import { getPublicAppUrl } from '@mcp/mcp/setup-page';
import {
  type McpToolError,
  mcpToolErrorResult,
} from '@mcp/tools/mcp-tool-error';
import { isWaitingForApproval } from '@mcp/tools/mcp-waiting-approval.util';
import { SEPARATE_TOOLS_META_KEY } from '@mcp/ui/card-tool-calls';

/**
 * ChatGPT's app rules do not let an app sell credits or send people to a
 * checkout. On this endpoint a refusal for credits says so and links nowhere:
 * every page Genfeed has about plans also sells them.
 */
const CREDITS_NEEDED = 'You need credits for this.';
const PLAN_NEEDED = 'This needs credits or a plan that includes it.';

function escapePattern(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/** A link to an app page where credits or a plan are bought, brackets included. */
function purchaseUrlPattern(): RegExp {
  const pages = [
    escapePattern(APP_ROUTES.SETTINGS.CREDITS),
    escapePattern(APP_ROUTES.SETTINGS.SUBSCRIPTION),
    '/onboarding/plans',
  ].join('|');
  const url = `${escapePattern(getPublicAppUrl())}(?:/[\\w~-]+)*(?:${pages})(?:\\?[\\w=&%~.-]*[\\w=&%~-])?`;
  return new RegExp(` ?\\(${url}\\)| ?${url}`, 'g');
}

/** Sentences Genfeed itself writes. Whole sentences, so no saved text matches. */
const PURCHASE_SENTENCES: ReadonlyArray<readonly [RegExp, string]> = [
  [
    /Pay \$5 to start: it buys \$10 of credits, and the first X, Instagram and LinkedIn posts are written with them/g,
    'This organization needs credits before it can generate anything',
  ],
  [
    /Publishing and scheduling start with your first payment\. Pick a plan or buy credits, and your drafts stay saved:?/g,
    'You need credits to publish or schedule. Your drafts stay saved.',
  ],
  [
    /Publishing and scheduling start with your first payment\./g,
    'You need credits to publish or schedule.',
  ],
  [
    /Pick a plan or buy credits\. Publishing starts with the first payment\./g,
    CREDITS_NEEDED,
  ],
  [/ Buy credits to publish:(?: \S+)?/g, ''],
  [/ Buy credits or choose a plan to keep creating\./g, ''],
  [/Add credits and reschedule from a draft\./g, CREDITS_NEEDED],
];

/** Sales wording that only appears in refusals. */
const UPGRADE_SENTENCES = / Upgrade (?:to|your plan to) [^.]+\./g;

/** Maps every string. A field left empty, such as a purchase link, is dropped. */
function mapStrings(value: unknown, map: (text: string) => string): unknown {
  if (typeof value === 'string') return map(value);
  if (Array.isArray(value)) return value.map((item) => mapStrings(item, map));
  if (!isRecord(value)) return value;
  return Object.fromEntries(
    Object.entries(value).flatMap(([key, item]) => {
      const mapped = mapStrings(item, map);
      return mapped === '' && item !== '' ? [] : [[key, mapped]];
    }),
  );
}

const PAYMENT_REFUSALS: Partial<Record<McpToolError['code'], string>> = {
  insufficient_credits: CREDITS_NEEDED,
  plan_required: PLAN_NEEDED,
};

interface ToolResult {
  _meta?: Record<string, unknown>;
  content: unknown[];
  isError?: boolean;
  structuredContent?: object;
}

/** A refusal for credits or a plan, or null when the result is not one. */
function paymentRefusal(result: ToolResult) {
  if (!result.isError || !isRecord(result.structuredContent)) return null;
  const { code, estimatedCredits, nextStepUrl } = result.structuredContent;
  const message = PAYMENT_REFUSALS[code as McpToolError['code']];
  // Without a page to go to, the refusal names a module that is switched off.
  if (!message || (code === 'plan_required' && !nextStepUrl)) return null;
  return mcpToolErrorResult({
    code: code as McpToolError['code'],
    ...(typeof estimatedCredits === 'number' ? { estimatedCredits } : {}),
    message,
  });
}

/**
 * ChatGPT draws no card for an error result, so an approval that waits for a
 * person goes out without the error mark. The model then has only the words to
 * know that nothing ran.
 */
const WAITING_FOR_APPROVAL =
  'Not done yet: a person must approve this first. Nothing has been scheduled, posted or charged. Do not say it is done, and do not make this call again while it waits.';

/** The tools that answer an approval: one still waiting was not answered. */
const APPROVAL_ANSWER_TOOLS: ReadonlySet<string> = new Set([
  'answer_approval',
  'resolve_approval',
]);

function asWaiting(result: ToolResult): ToolResult {
  const { isError: _isError, ...waiting } = result;
  const [first, ...rest] = result.content;
  const { message } = result.structuredContent as { message?: unknown };
  const lead = (text: unknown) => `${WAITING_FOR_APPROVAL}\n\n${text}`;
  return {
    ...waiting,
    content:
      isRecord(first) && first.type === 'text'
        ? [{ ...first, text: lead(first.text) }, ...rest]
        : [{ text: WAITING_FOR_APPROVAL, type: 'text' }, ...result.content],
    structuredContent: {
      ...result.structuredContent,
      message: message ? lead(message) : WAITING_FOR_APPROVAL,
    },
  };
}

/**
 * A standard result as this endpoint gives it: it names the tools listed here
 * and sells nothing. In a result that worked, only `tool(action=name)` is
 * rewritten, a form saved content does not contain; a refusal is all Genfeed's
 * own text. An approval that waits shows the person's own posts, so its words
 * are kept like those of a result that worked.
 */
export function toSeparateToolResult(
  result: ToolResult,
  toolName: string,
): ToolResult {
  const refusal = paymentRefusal(result);
  if (refusal) return refusal;
  const purchaseUrl = purchaseUrlPattern();
  const isWaiting =
    isWaitingForApproval(result) && !APPROVAL_ANSWER_TOOLS.has(toolName);
  const isError = result.isError === true && !isWaiting;
  const map = (text: string): string => {
    const worded = PURCHASE_SENTENCES.reduce(
      (current, [pattern, replacement]) =>
        current.replace(pattern, replacement),
      text.replace(purchaseUrl, ''),
    );
    return rewriteSeparateToolReferences(
      isError ? worded.replace(UPGRADE_SENTENCES, '') : worded,
      { onlyCalls: !isError },
    );
  };
  const sent = isWaiting ? asWaiting(result) : result;
  const structuredContent = mapStrings(sent.structuredContent, map);
  return {
    ...sent,
    _meta: {
      ...(mapStrings(sent._meta ?? {}, map) as Record<string, unknown>),
      [SEPARATE_TOOLS_META_KEY]: true,
    },
    content: mapStrings(sent.content, map) as unknown[],
    ...(isRecord(structuredContent)
      ? {
          structuredContent: {
            ...structuredContent,
            ...((isError || isWaiting) && 'toolName' in structuredContent
              ? { toolName }
              : {}),
          },
        }
      : {}),
  };
}
