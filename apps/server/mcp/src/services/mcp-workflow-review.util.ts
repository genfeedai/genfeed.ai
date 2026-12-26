import { createHash } from 'node:crypto';
import { APP_ROUTES } from '@genfeedai/contracts/constants';
import { getPublicAppUrl } from '@mcp/mcp/setup-page';
import type { WorkflowClient } from '@mcp/services/client/workflow.client';
import type { McpApprovalAnswer } from '@mcp/shared/interfaces/approval.interface';
import type { McpCardMedia } from '@mcp/shared/interfaces/mcp-app.interface';
import {
  McpUpstreamError,
  mcpToolErrorResult,
} from '@mcp/tools/mcp-tool-error';
import { WORKFLOW_REVIEW_PREFIX } from '@mcp/ui/card-approval-proof';
import { record, safeCardUrl, text } from '@mcp/ui/card-fields';
import { CARD_MEDIA_MAX } from '@mcp/ui/card-preview-data';

const VIDEO = /\.(?:mp4|mov|webm|m4v)$/i;
const AUDIO = /\.(?:mp3|wav|m4a|ogg|aac)$/i;

const LIBRARY_ID = /^[A-Za-z0-9_-]+$/;

/** What the gate is asking about: Library asset ids or URLs, as the run saved them. */
function reviewSources(run: Record<string, unknown>) {
  const gate = record(record(run.metadata).pendingApproval);
  const node = Array.isArray(run.nodeResults)
    ? run.nodeResults.map(record).find((row) => row.nodeId === gate.nodeId)
    : undefined;
  const output = record(node?.output);
  const sources: unknown[] =
    Array.isArray(output.inputMediaUrls) && output.inputMediaUrls.length
      ? output.inputMediaUrls
      : gate.inputMedia
        ? [gate.inputMedia]
        : [];
  return { output, sources };
}

/** Library assets the gate names by id, which need a URL before a person can see them. */
export function workflowReviewAssetIds(value: unknown): string[] {
  const ids = reviewSources(record(value)).sources.filter(
    (source): source is string =>
      typeof source === 'string' && LIBRARY_ID.test(source),
  );
  return [...new Set(ids)].slice(0, CARD_MEDIA_MAX);
}

function reference(
  value: unknown,
  index: number,
  inputType: unknown,
  assets: Record<string, unknown>,
): McpCardMedia[] {
  if (typeof value !== 'string') return [];
  const asset = record(assets[value]);
  const url = safeCardUrl(text(asset, 'url') || value);
  const kind = text(asset, 'kind') || inputType;
  if (!url) return [];
  const path = new URL(url).pathname;
  return [
    {
      id: String(index),
      url,
      kind:
        kind === 'audio' || AUDIO.test(path)
          ? 'audio'
          : kind === 'video' || VIDEO.test(path)
            ? 'video'
            : 'image',
    },
  ];
}

/** The saved quote and observed models only. Provider prices and margins stay off the MCP result. */
export function workflowReviewCosts(attrs: Record<string, unknown>) {
  const accounting = record(attrs.accounting);
  const estimate = record(accounting.estimate);
  const models = new Set<string>();
  const inputModel = text(record(attrs.inputValues), 'model');
  if (inputModel) models.add(inputModel);
  for (const rows of [estimate.nodes, accounting.nodes, attrs.nodeResults]) {
    if (!Array.isArray(rows)) continue;
    for (const row of rows) {
      const node = record(row);
      const model = text(node, 'model') || text(record(node.output), 'model');
      if (model) models.add(model);
    }
  }
  return {
    models: [...models].sort(),
    estimatedCredits:
      typeof accounting.estimatedCredits === 'number'
        ? accounting.estimatedCredits
        : undefined,
    actualCredits:
      typeof accounting.actualCredits === 'number'
        ? accounting.actualCredits
        : undefined,
    usedCredits:
      typeof attrs.creditsUsed === 'number' && attrs.creditsUsed > 0
        ? attrs.creditsUsed
        : undefined,
    prompt: text(record(attrs.inputValues), 'prompt'),
  };
}

/** Bind both kinds of human answer to the exact persisted request, including repeated visits to the same node. */
export function workflowReview(value: unknown) {
  const run = record(value);
  const metadata = record(run.metadata);
  const gate = record(metadata.pendingApproval);
  const nodeId = text(gate, 'nodeId');
  const runId = text(run, 'id');
  const workflowId = text(run, 'workflowId');
  if (
    !nodeId ||
    !workflowId ||
    !runId ||
    run.completedAt ||
    text(run, 'status').toUpperCase() !== 'RUNNING'
  )
    return;
  const scope = record(metadata.agentScope);
  const version = scope.contextVersion;
  const threadId = text(scope, 'threadId');
  const context =
    threadId &&
    typeof version === 'number' &&
    Number.isSafeInteger(version) &&
    version >= 1
      ? { threadId, expectedContextVersion: version }
      : undefined;
  const { output, sources } = reviewSources(run);
  const media = sources.flatMap((source, index) =>
    reference(source, index, output.inputType, record(run.reviewAssets)),
  );
  const costs = record(run.reviewCosts);
  const caption =
    text(gate, 'inputCaption') ||
    text(record(gate.rawCaption), 'caption', 'text', 'prompt') ||
    text(costs, 'prompt');
  const models = Array.isArray(costs.models) ? costs.models.join(', ') : '';
  const facts = [
    { label: 'Review step', value: nodeId },
    ...(models ? [{ label: 'Models', value: models }] : []),
    ...(typeof costs.estimatedCredits === 'number'
      ? [{ label: 'Run quote', value: `${costs.estimatedCredits} credits` }]
      : []),
    ...(typeof costs.actualCredits === 'number'
      ? [{ label: 'Run cost', value: `${costs.actualCredits} credits` }]
      : typeof costs.usedCredits === 'number'
        ? [{ label: 'Credits used', value: String(costs.usedCredits) }]
        : []),
  ];
  const canAnswer = Boolean(
    text(run, 'organizationId') &&
      text(gate, 'requestedAt') &&
      (!Array.isArray(gate.rawMedia) ||
        gate.rawMedia.length === media.length) &&
      (metadata.agentScope === undefined ||
        (context && scope.organizationId === run.organizationId)) &&
      (!output.approvalStatus || output.approvalStatus === 'pending') &&
      sources.length === media.length &&
      media.length <= CARD_MEDIA_MAX,
  );
  const digest = createHash('sha256')
    .update(
      JSON.stringify([
        run.organizationId,
        workflowId,
        runId,
        nodeId,
        gate.requestedAt,
        gate.rawCaption,
        gate.rawMedia,
        caption,
        // The saved sources, not the shown URLs: a Library URL is signed again
        // on every read, which would make each answer look stale.
        sources,
        output.inputType,
        facts,
        context,
      ]),
    )
    .digest('base64url');
  return {
    approvalId: `${WORKFLOW_REVIEW_PREFIX}${runId}:${digest}`,
    canAnswer,
    caption,
    media,
    facts,
    context,
    runId,
    workflowId,
    nodeId,
  };
}

function staleReview() {
  return mcpToolErrorResult({
    code: 'approval_stale',
    message:
      'This workflow review changed or was already answered. Check the run again for its current status.',
  });
}

/** Called only after verification of a card proof or signed elicitation state. */
export async function answerWorkflowReview(
  client: Pick<WorkflowClient, 'getWorkflowRun' | 'submitWorkflowReview'>,
  answer: McpApprovalAnswer,
  requestedRunId?: unknown,
) {
  if (answer.decision === 'cancel')
    return {
      content: [
        {
          type: 'text',
          text: 'Review dismissed. The workflow was left waiting for an answer.',
        },
      ],
    };
  const runId = answer.approvalId
    .slice(WORKFLOW_REVIEW_PREFIX.length)
    .split(':')[0];
  if (
    !runId ||
    (requestedRunId !== undefined && requestedRunId !== runId) ||
    answer.isChangeRequest ||
    answer.excludedIndexes
  )
    return staleReview();
  let review: ReturnType<typeof workflowReview>;
  try {
    review = workflowReview(await client.getWorkflowRun(runId));
    if (!review?.canAnswer || review.approvalId !== answer.approvalId)
      return staleReview();
    const approved = answer.decision === 'approve';
    const result = await client.submitWorkflowReview(review.workflowId, runId, {
      nodeId: review.nodeId,
      approved,
      ...review.context,
    });
    if (
      result?.executionId !== runId ||
      result.nodeId !== review.nodeId ||
      result.status !== (approved ? 'approved' : 'rejected')
    )
      return staleReview();
    return {
      content: [
        {
          type: 'text',
          text: approved
            ? `Approved. Workflow run ${runId} resumed.`
            : `Rejected. Workflow run ${runId} stopped.`,
        },
      ],
      structuredContent: { data: result },
    };
  } catch (error) {
    if (error instanceof McpUpstreamError) {
      if (error.status === 400 || error.status === 409) return staleReview();
      // The caller could read this run, so its status and link are theirs to see.
      if (review && (error.status === 401 || error.status === 403))
        return mcpToolErrorResult({
          code: 'approval_not_run',
          message: `Your answer was not accepted, because this connection may not answer this review. Workflow run ${runId} is still waiting for an answer at ${review.nodeId}. Answer it in Genfeed: ${getPublicAppUrl()}${APP_ROUTES.AUTOMATION.RUNS}/${encodeURIComponent(runId)}`,
        });
      if (error.status === 403 || error.status === 404 || error.status === 401)
        return mcpToolErrorResult({
          code: 'approval_not_run',
          message:
            'This workflow review is unavailable in this organization or you lack permission to answer it.',
        });
    }
    throw error;
  }
}
