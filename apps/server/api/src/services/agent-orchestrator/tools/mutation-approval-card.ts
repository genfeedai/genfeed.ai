import type { AgentRunPublishing } from '@api/services/agent-orchestrator/interfaces/agent-publish-approval.interface';
import type { ToolExecutionContext } from '@api/services/agent-orchestrator/tools/agent-tool-executor.service';
import { WORKFLOW_FINGERPRINT_PARAMETER } from '@api/services/agent-orchestrator/tools/agent-workflow-fingerprint-argument.util';
import { estimateToolCreditCost, getToolByName } from '@genfeedai/actions';
import type {
  AgentGenerationQuote,
  AgentMutationApprovalData,
  AgentMutationApprovalPostPreview,
  AgentUiAction,
} from '@genfeedai/contracts/interfaces';
import { postPlatformLabel } from '@genfeedai/helpers/content/public-post.helper';
import { describeCreditPricing } from '@genfeedai/mcp-kit';
import {
  readNonBlankString,
  readRecord,
} from '@genfeedai/utils/data/extract.util';

const CAMEL_CASE_BOUNDARY_PATTERN = /([a-z])([A-Z])/g;
const UNDERSCORES_PATTERN = /_/g;

const PRIVATE_FIELD =
  /secret|password|token|authorization|credential|api.?key/i;

function describeValue(value: unknown): string {
  if (Array.isArray(value))
    return value.map(describeValue).join(', ') || 'None';
  if (value && typeof value === 'object') {
    return (
      Object.entries(value)
        .filter(
          ([key]) =>
            !PRIVATE_FIELD.test(key) && key !== WORKFLOW_FINGERPRINT_PARAMETER,
        )
        .map(([key, item]) => `${humanize(key)}: ${describeValue(item)}`)
        .join('; ') || 'None'
    );
  }
  return value == null || (typeof value === 'string' && !value.trim())
    ? 'None'
    : String(value);
}

/** Parameters of `create_post` the platform preview already shows. */
const POST_PREVIEW_PARAMETERS = new Set([
  'caption',
  'content',
  'mediaUrls',
  'platform',
  'platforms',
  'targets',
]);

function readTextList(value: unknown): string[] {
  return Array.isArray(value)
    ? value.flatMap((item) => readNonBlankString(item)?.trim() ?? [])
    : [];
}

/**
 * The draft per target, so the approval card can render the same platform
 * preview as the review queue instead of a key/value list.
 */
function buildPostPreviews(
  parameters: Record<string, unknown>,
): AgentMutationApprovalPostPreview[] {
  const defaultCaption =
    readNonBlankString(parameters.content)?.trim() ??
    readNonBlankString(parameters.caption)?.trim();
  const mediaUrls = readTextList(parameters.mediaUrls);
  const previews: AgentMutationApprovalPostPreview[] = [];

  for (const target of Array.isArray(parameters.targets)
    ? parameters.targets
    : []) {
    const record = readRecord(target);
    const platform = readNonBlankString(record.platform)?.trim();
    const caption =
      readNonBlankString(record.caption)?.trim() ?? defaultCaption;
    if (!platform || !caption) continue;
    previews.push({
      caption,
      credentialId: readNonBlankString(record.credentialId)?.trim(),
      mediaUrls,
      platform,
    });
  }
  if (previews.length > 0) return previews;

  const platform = readNonBlankString(parameters.platform)?.trim();
  const platforms = [
    ...new Set([
      ...readTextList(parameters.platforms),
      ...(platform ? [platform] : []),
    ]),
  ];
  return defaultCaption
    ? platforms.map((platform) => ({
        caption: defaultCaption,
        mediaUrls,
        platform,
      }))
    : [];
}

export function humanize(value: string): string {
  const text = value
    .replace(CAMEL_CASE_BOUNDARY_PATTERN, '$1 $2')
    .replace(UNDERSCORES_PATTERN, ' ');
  return text.charAt(0).toUpperCase() + text.slice(1);
}

const PLATFORM_LIST = new Intl.ListFormat('en', { type: 'conjunction' });

/** Says which workflow will run and where it publishes, when that is known. */
function describePublishingRun(run: AgentRunPublishing): string {
  const platforms = run.areDestinationsKnown
    ? [
        ...new Set(
          run.destinations.map(
            ({ platform }) => postPlatformLabel(platform) ?? humanize(platform),
          ),
        ),
      ]
    : [];
  return `Runs the workflow "${run.workflowName}", which ${
    platforms.length > 0
      ? `publishes to ${PLATFORM_LIST.format(platforms)}`
      : 'publishes or sends outside your workspace'
  }.`;
}

export function buildMutationApprovalCard(
  approvalId: string,
  toolName: string,
  parameters: Record<string, unknown>,
  context: ToolExecutionContext,
  generationQuote?: (AgentGenerationQuote & { pricingSummary?: string }) | null,
  publishingRun?: AgentRunPublishing,
): AgentUiAction {
  const sourceActionId = `mutation-approval:${approvalId}`;
  const summary = humanize(toolName);
  const definition = getToolByName(toolName);
  const estimatedCredits =
    toolName === 'generate'
      ? generationQuote?.isAvailable === true &&
        typeof generationQuote.modelKey === 'string' &&
        generationQuote.modelKey.trim().length > 0 &&
        typeof generationQuote.credits === 'number' &&
        Number.isFinite(generationQuote.credits) &&
        generationQuote.credits >= 0
        ? generationQuote.credits
        : null
      : definition?.creditPricing
        ? estimateToolCreditCost(toolName, parameters, definition.creditPricing)
        : null;
  const baseDescription =
    definition?.description ?? 'Review this action before it runs.';
  const estimateSentence =
    typeof estimatedCredits === 'number'
      ? [
          generationQuote?.maximumCredits !== undefined &&
          generationQuote.pricingSummary
            ? undefined
            : `Estimated cost: ${estimatedCredits} credits.`,
          generationQuote?.pricingSummary,
        ]
          .filter(Boolean)
          .join(' ')
      : toolName === 'generate'
        ? 'A model-specific credit quote is unavailable. Select a supported model and complete its generation settings before approving.'
        : definition?.creditPricing && definition.creditPricing.mode !== 'fixed'
          ? describeCreditPricing(definition.creditPricing)
          : undefined;
  const publishNotice = publishingRun?.isPublishing
    ? describePublishingRun(publishingRun)
    : undefined;
  const description =
    publishNotice ??
    [
      baseDescription,
      estimateSentence && !baseDescription.includes(estimateSentence)
        ? estimateSentence
        : undefined,
      !publishingRun && WORKFLOW_FINGERPRINT_PARAMETER in parameters
        ? 'This schedule can publish or send outside your workspace.'
        : undefined,
    ]
      .filter(Boolean)
      .join(' ');
  const postPreviews =
    toolName === 'create_post' ? buildPostPreviews(parameters) : [];
  return {
    id: sourceActionId,
    type: 'mutation_approval_card',
    title: summary,
    description,
    requiresConfirmation: true,
    data: {
      approvalId,
      sourceActionId,
      summary,
      items: Object.entries(parameters)
        .filter(
          ([key]) =>
            !PRIVATE_FIELD.test(key) && key !== WORKFLOW_FINGERPRINT_PARAMETER,
        )
        .filter(
          ([key]) =>
            postPreviews.length === 0 || !POST_PREVIEW_PARAMETERS.has(key),
        )
        .map(([key, value]) => ({
          label: humanize(key),
          value: describeValue(value),
        })),
      status: 'pending',
      scopeVersion: context.validatedScope?.contextVersion,
      brandId: context.validatedScope?.brandId ?? null,
      expiresAt: new Date(Date.now() + 60 * 60 * 1000).toISOString(),
      // A run is priced by its steps, so a zero tool price would mislead.
      ...(typeof estimatedCredits === 'number' &&
      !(publishNotice && estimatedCredits === 0)
        ? { estimatedCredits }
        : {}),
      ...(publishNotice ? { publishNotice } : {}),
      ...(postPreviews.length > 0 ? { postPreviews } : {}),
    } satisfies AgentMutationApprovalData,
    ctas: [
      {
        action: 'confirm_mutation',
        label: 'Approve',
        payload: { approvalId, sourceActionId },
      },
      {
        action: 'decline_mutation',
        label: 'Decline',
        payload: { approvalId, sourceActionId },
      },
    ],
  };
}
