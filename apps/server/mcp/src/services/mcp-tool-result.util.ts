import {
  isAgentUntrustedContentSource,
  MCP_TOOL_RESULT_MAX_JSON_BYTES,
  readAgentUntrustedContentSource,
} from '@genfeedai/contracts/interfaces';
import type { LoggerService } from '@libs/logger/logger.service';
import type { ClientService } from '@mcp/services/client.service';
import { withBriefModels } from '@mcp/services/mcp-brief-models.util';
import type { CardApprovalProofs } from '@mcp/services/mcp-card-approval-proof.util';
import { workflowReview } from '@mcp/services/mcp-workflow-review.util';
import type { McpAppResult } from '@mcp/shared/interfaces/mcp-app.interface';
import {
  buildWorkflowRunView,
  takeCardActions,
} from '@mcp/ui/card-action-views';
import {
  CARD_APPROVAL_PROOF_META_KEY,
  WORKFLOW_REVIEW_META_KEY,
} from '@mcp/ui/card-approval-proof';
import { buildCardView, withCardResult } from '@mcp/ui/card-data';
import { record, text } from '@mcp/ui/card-fields';
import * as Sentry from '@sentry/nestjs';

/**
 * An oversize result cannot be posted whole (the gate endpoint is capped at
 * `MCP_TOOL_RESULT_MAX_JSON_BYTES`), so the head and tail are sent as one
 * bounded sample flagged `isPartial`. The API owns the policy: in live mode it
 * withholds a result with an unclassified tail, in shadow mode it samples and
 * counts the gap. 15k + 15k characters plus the marker stay inside one
 * classifier window (32k characters).
 */
const OVERSIZE_SAMPLE_EDGE_CHARS = 15_000;
const OVERSIZE_SAMPLE_MARKER =
  '\n[... middle of oversize result omitted ...]\n';

function buildOversizeSample(content: string): string {
  return `${content.slice(0, OVERSIZE_SAMPLE_EDGE_CHARS)}${OVERSIZE_SAMPLE_MARKER}${content.slice(-OVERSIZE_SAMPLE_EDGE_CHARS)}`;
}

/**
 * The gate could not run, so the result passed unclassified. The endpoint's
 * mode is not known here, so this stays open but is counted (never just a
 * warning) so a broken adapter shows up on a dashboard.
 */
function reportAdapterFailOpen(
  logger: Pick<LoggerService, 'warn'>,
  toolName: string,
  contentLength: number,
): void {
  logger.warn('MCP result gate failed open', {
    toolName,
    category: 'adapter',
    contentLength,
  });
  try {
    Sentry.metrics.count('agent.untrusted_content_gate.fail_open', 1, {
      attributes: { category: 'adapter', origin: 'mcp' },
    });
  } catch {
    // Metrics are best-effort.
  }
}

export async function finalizeMcpToolResult<T extends McpAppResult>(
  name: string,
  result: T,
  isAgentExecutor: boolean,
  client: Pick<
    ClientService,
    'evaluateMcpToolResult' | 'executeAgentTool' | 'getJobStatus'
  >,
  logger: Pick<LoggerService, 'warn'>,
  input: Record<string, unknown> = {},
) {
  if (
    !isAgentExecutor &&
    isAgentUntrustedContentSource(readAgentUntrustedContentSource(name))
  ) {
    let contentLength = 0;
    try {
      const content = JSON.stringify(result);
      contentLength = Buffer.byteLength(JSON.stringify(content), 'utf8');
      const isOversize = contentLength > MCP_TOOL_RESULT_MAX_JSON_BYTES;
      const gated = isOversize
        ? await client.evaluateMcpToolResult(
            name,
            buildOversizeSample(content),
            true,
          )
        : await client.evaluateMcpToolResult(name, content);
      if (gated.outcome === 'withheld') {
        // Do not card-wrap: resource/structured/card payloads must not survive.
        return {
          content: [
            {
              type: 'text' as const,
              text: 'tool result withheld: suspected instruction injection',
            },
          ],
          isError: true,
        };
      }
    } catch {
      reportAdapterFailOpen(logger, name, contentLength);
    }
  }
  const { actions, result: bare } = takeCardActions(result);
  if (name === 'show_versions' && !bare.isError) {
    const view = buildCardView(
      name,
      bare.structuredContent?.data,
      actions,
      input,
    );
    if (view) {
      const cards = await Promise.all(
        view.cards.map(async (card) => {
          if (card.kind === 'summary') return card;
          try {
            const asset = await client.getJobStatus(card.id);
            const media = buildCardView('get_job_status', asset)?.cards[0];
            if (!media || media.id !== card.id) return card;
            return {
              ...media,
              title: card.title,
              facts: card.facts,
              description: [card.description, media.description]
                .filter(Boolean)
                .join('\n'),
              actions:
                media.isPending ||
                ['failed', 'error', 'cancelled', 'canceled'].includes(
                  media.status.toLowerCase(),
                )
                  ? []
                  : media.actions,
            };
          } catch {
            // A transient read failure leaves an asset-backed tile that can poll.
            return card;
          }
        }),
      );
      return {
        ...bare,
        structuredContent: {
          ...bare.structuredContent,
          genfeedCards: { ...view, cards },
        },
      };
    }
  }
  const carded = withCardResult(name, bare, actions, input);
  return name === 'propose_brief' && !bare.isError
    ? withBriefModels(carded, client, logger)
    : carded;
}

export async function withWorkflowReviewResult(
  name: 'execute_workflow' | 'get_workflow_run',
  finalized: McpAppResult,
  client: Pick<ClientService, 'getWorkflowRun'>,
  proofs: CardApprovalProofs | undefined,
) {
  if (finalized.isError) return finalized;
  const data = record(finalized.structuredContent?.data);
  const run = record(data.run).id ? record(data.run) : data;
  // Starting a run returns only its id and status. A failed follow-up read
  // must not make a successful start look retryable.
  const id = text(run, 'id', 'runId', 'executionId');
  const detail =
    name === 'execute_workflow' &&
    id &&
    text(run, 'status').toUpperCase() === 'RUNNING'
      ? await client.getWorkflowRun(id).catch(() => undefined)
      : run;
  const review = workflowReview(detail);
  if (!review || review.runId !== id) return finalized;
  const proof = review.canAnswer ? proofs?.mint(review.approvalId) : undefined;
  const view = buildWorkflowRunView(run, review, Boolean(proof));
  const message = [
    `Review workflow run ${id}. Continuing may spend credits.`,
    ...review.facts.map((fact) => `${fact.label}: ${fact.value}`),
    ...(review.caption
      ? [`Caption or prompt: ${JSON.stringify(review.caption)}`]
      : []),
    ...review.media.map((item) => `Reference: ${item.url}`),
  ].join('\n');
  return {
    ...finalized,
    content: [
      {
        type: 'text' as const,
        text: [message, view?.cards[0]?.url].filter(Boolean).join('\n'),
      },
    ],
    structuredContent: { ...finalized.structuredContent, genfeedCards: view },
    ...(proof
      ? {
          _meta: {
            [CARD_APPROVAL_PROOF_META_KEY]: proof,
            [WORKFLOW_REVIEW_META_KEY]: {
              approvalId: review.approvalId,
              message,
            },
          },
        }
      : {}),
  };
}
