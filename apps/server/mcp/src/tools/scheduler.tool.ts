import { createHash } from 'node:crypto';
import { McpToolInputError } from '@genfeedai/actions';
import { stableStringify } from '@genfeedai/contracts/constants/canonical-json.constant';
import { CONTENT_RELEASE_IDEMPOTENCY_PREFIX } from '@genfeedai/contracts/constants/release-idempotency.constant';
import { SCHEDULED_RELEASE_BATCH_MAX } from '@genfeedai/contracts/interfaces';
import { isRecord } from '@genfeedai/utils/data/extract.util';
import type {
  ScheduledReleaseControlAction,
  ValidateSchedulerTargetInput,
} from '@mcp/services/client/scheduler.client';
import type { ClientService } from '@mcp/services/client.service';
import type { SchedulerToolOptions } from '@mcp/shared/interfaces/scheduler-tool.interface';
import {
  heldBatchReleases,
  heldReleaseText,
} from '@mcp/tools/mcp-held-release.util';
import {
  heldToolError,
  McpUpstreamError,
  mcpToolErrorResult,
  readFailureHeldRelease,
} from '@mcp/tools/mcp-tool-error';
import { toolDataText } from '@mcp/ui/card-text';

export const SCHEDULER_TOOL_NAMES = new Set([
  'control_scheduled_release',
  'create_scheduled_release',
  'get_brand_publishing_readiness',
  'get_scheduled_release',
  'get_scheduler_capabilities',
  'manage_post_follow_up',
  'search_instagram_music',
  'update_scheduled_release',
  'validate_scheduler_target',
]);

const RELEASE_UPDATE_FIELDS = new Set([
  'campaignId',
  'attachments',
  'baseContent',
  'media',
  'recurrence',
  'scheduledDate',
  'timezone',
  'title',
]);

const TARGET_UPDATE_FIELDS = new Set([
  'attachments',
  'order',
  'scheduledDate',
  'settings',
  'timezone',
  'visibility',
]);

/**
 * Scheduler MCP handlers. Lifecycle tools proxy canonical request bodies to
 * `/post-groups`. Discovery tools proxy the existing channel-capability and
 * brand publishing-readiness routes. The API owns scheduler validation,
 * credential health, and state transitions; these handlers perform no
 * mutations of their own.
 */
export function handleSchedulerTool(
  client: ClientService,
  name: string,
  args: Record<string, unknown>,
  /** The approval this call runs under; its id keys releases so retries reuse them. */
  approvalId?: string,
  /** Batch posts the reviewer left out on the review card (#13003). */
  options: SchedulerToolOptions = {},
) {
  const handlers: Record<
    string,
    (
      args: Record<string, unknown>,
    ) => Promise<{ content: Array<{ text: string; type: 'text' }> }>
  > = {
    control_scheduled_release: async (a) => {
      const action = controlAction(a);
      const scheduledDate = optionalString(a, 'scheduledDate');
      if (scheduledDate && action !== 'reopen') {
        throw new McpToolInputError(
          'scheduledDate is only allowed when action is "reopen"',
          'scheduledDate',
        );
      }
      const result = await client.controlScheduledRelease(
        requiredString(a, 'releaseId'),
        action,
        ...(scheduledDate ? [scheduledDate] : []),
      );
      return releaseReceipt(client, 'Scheduled release updated', result, name, [
        result.id,
      ]);
    },
    create_scheduled_release: async (a) => {
      if (a.releases !== undefined) {
        return createReleaseBatch(
          client,
          a,
          approvalId,
          options.excludedIndexes ?? [],
        );
      }
      if (a.release === undefined) {
        throw new McpToolInputError(
          'Pass release (one) or releases (a batch)',
          'release',
        );
      }
      const release = createReleasePayload(a);
      let result: Awaited<ReturnType<ClientService['createScheduledRelease']>>;
      try {
        result = await client.createScheduledRelease(
          release,
          optionalString(a, 'idempotencyKey') ??
            (approvalId ? `mcp-release:${approvalId}` : contentKey(release)),
        );
      } catch (error) {
        // A partial approval is final for the accepted channels. Queueing this
        // whole call for member approval could send them a second time.
        const body = error instanceof McpUpstreamError ? error.body : null;
        const first =
          isRecord(body) && Array.isArray(body.errors)
            ? body.errors.find(isRecord)
            : null;
        if (
          first &&
          isRecord(first.meta) &&
          Array.isArray(first.meta.approvedTargetIds) &&
          first.meta.approvedTargetIds.length &&
          typeof first.detail === 'string'
        ) {
          return mcpToolErrorResult(
            heldToolError(readFailureHeldRelease(error), {
              code: 'publishing_held',
              message: first.detail,
            }),
          );
        }
        throw error;
      }
      return releaseReceipt(
        client,
        'Scheduled release created',
        await verifiedRelease(client, result),
        name,
        [result.id],
      );
    },
    get_scheduled_release: async (a) => {
      const result = await client.getScheduledRelease(
        requiredString(a, 'releaseId'),
      );
      return textDataResult('Scheduled release', result, name);
    },
    get_scheduler_capabilities: async (a) => {
      const platform = optionalString(a, 'platform');
      if (platform) {
        if (
          optionalBoolean(a, 'includeHidden') !== undefined ||
          optionalBoolean(a, 'includePlanned') !== undefined
        ) {
          throw new McpToolInputError(
            'includeHidden and includePlanned apply only when listing (omit platform)',
            'platform',
          );
        }
        const result = await client.getSchedulerCapability(platform);
        return textDataResult('Scheduler capability', result, name);
      }
      const result = await client.listSchedulerCapabilities({
        includeHidden: optionalBoolean(a, 'includeHidden'),
        includePlanned: optionalBoolean(a, 'includePlanned'),
      });
      return {
        structuredContent: { data: result },
        content: [
          {
            text:
              result.length > 0
                ? `Found ${result.length} scheduler capabilities:\n\n${toolDataText(result, name)}`
                : 'No scheduler capabilities found.',
            type: 'text' as const,
          },
        ],
      };
    },
    get_brand_publishing_readiness: async (a) => {
      const result = await client.listBrandPublishingReadiness(
        requiredString(a, 'brandId'),
      );
      return {
        structuredContent: { data: result },
        content: [
          {
            text:
              result.length > 0
                ? `Found ${result.length} publishing channels with readiness:\n\n${toolDataText(result, name)}`
                : 'No connected publishing channels found for this brand.',
            type: 'text' as const,
          },
        ],
      };
    },
    manage_post_follow_up: async (a) => {
      const scheduler = client.scheduler;
      switch (a.operation) {
        case 'list':
          return textDataResult(
            'Post follow-ups',
            await scheduler.listPostFollowUps(
              requiredString(a, 'brandId'),
              optionalString(a, 'sourcePostId'),
            ),
            name,
          );
        case 'plan': {
          const plan = requiredNonEmptyRecord(a, 'followUp');
          return textDataResult(
            'Post follow-up planned',
            await scheduler.planPostFollowUp(plan),
            name,
          );
        }
        case 'update':
          return textDataResult(
            'Post follow-up updated',
            await scheduler.updatePostFollowUp(
              requiredString(a, 'followUpId'),
              requiredNonEmptyRecord(a, 'changes'),
            ),
            name,
          );
        case 'approve':
          return textDataResult(
            'Post follow-up approved',
            await scheduler.approvePostFollowUp(
              requiredString(a, 'followUpId'),
              requiredString(a, 'reviewFingerprint'),
            ),
            name,
          );
        case 'cancel':
          return textDataResult(
            'Post follow-up cancelled',
            await scheduler.cancelPostFollowUp(requiredString(a, 'followUpId')),
            name,
          );
        default:
          throw new McpToolInputError(
            'Choose list, plan, update, approve or cancel',
            'operation',
          );
      }
    },
    search_instagram_music: async (a) => {
      const result = await client.searchInstagramMusic(
        requiredString(a, 'credentialId'),
        optionalString(a, 'query'),
        optionalString(a, 'audioType'),
      );
      return {
        structuredContent: { data: result },
        content: [
          {
            text:
              result.length > 0
                ? `Found ${result.length} music tracks:\n\n${toolDataText(result, name)}`
                : 'No music tracks found.',
            type: 'text' as const,
          },
        ],
      };
    },
    update_scheduled_release: async (a) => {
      const scope = updateScope(a);
      const targetId = optionalString(a, 'targetId');
      if (scope === 'target' && !targetId) {
        throw new McpToolInputError(
          'targetId is required when scope is "target"',
          'targetId',
        );
      }
      if (scope === 'release' && targetId) {
        throw new McpToolInputError(
          'targetId is only allowed when scope is "target"',
          'targetId',
        );
      }

      const result = await client.updateScheduledRelease(
        requiredString(a, 'releaseId'),
        updateChanges(a, scope),
        targetId,
      );
      return releaseReceipt(client, 'Scheduled release updated', result, name, [
        result.id,
      ]);
    },
    validate_scheduler_target: async (a) => {
      const result = await client.validateSchedulerTarget(
        validateTargetPayload(a),
      );
      return textDataResult('Scheduler target validation', result, name);
    },
  };

  const handler = handlers[name];
  if (!handler) throw new Error(`Unknown scheduler tool: ${name}`);
  return handler(args);
}

/**
 * Creates every release of a batch once it was approved. Each release is
 * keyed `<key>:<position>`, so repeating the call returns the releases already
 * made. A bad release is named; the rest are created.
 */
async function createReleaseBatch(
  client: ClientService,
  args: Record<string, unknown>,
  approvalId: string | undefined,
  excludedIndexes: readonly number[],
) {
  if (args.release !== undefined) {
    throw new McpToolInputError(
      'Pass either release or releases, not both',
      'release',
    );
  }
  const releases = batchReleases(args);
  // Drafts run with no approval; the same releases then share one key.
  const key =
    approvalId ??
    optionalString(args, 'idempotencyKey') ??
    hashContent(releases);
  const excluded = new Set(excludedIndexes);
  const kept = releases.flatMap((_, index) =>
    excluded.has(index) ? [] : [index],
  );
  const result = await client.scheduler.createScheduledReleaseBatch(
    releases,
    key,
    excluded.size > 0 ? kept : undefined,
  );
  const held = heldBatchReleases(result.errors);
  // A batch that scheduled nothing failed, so it never reads as done (#13003).
  if (result.created.length === 0 && kept.length > 0) {
    return mcpToolErrorResult({
      code: held.length > 0 ? 'publishing_held' : 'scheduling_failed',
      errors: result.errors.map((error) => ({
        field: `releases[${error.index}]`,
        message: error.message,
      })),
      ...(held.length > 0
        ? {
            heldReleases: held,
            nextStepUrl: held[0].targets[0]?.reviewUrl,
          }
        : {}),
      message:
        `None of the ${kept.length} ${kept.length === 1 ? 'post' : 'posts'} could be scheduled. Nothing was scheduled.` +
        (held.length > 0 ? ` ${HELD_BATCH_GUIDANCE}` : ''),
    });
  }
  const receipt = await releaseReceipt(
    client,
    `Scheduled ${result.created.length} of ${kept.length} releases` +
      (excluded.size > 0 ? `; ${excluded.size} left out by the reviewer` : ''),
    {
      created: result.created,
      errors: result.errors.map(({ index, message }) => ({ index, message })),
      ...(held.length > 0 ? { heldReleases: held } : {}),
      ...(excluded.size > 0
        ? { excludedIndexes: [...excluded].sort((a, b) => a - b) }
        : {}),
      total: releases.length,
    },
    'create_scheduled_release',
    result.created.map((item) => item.releaseId),
  );
  if (held.length === 0) return receipt;
  return {
    ...receipt,
    content: [
      ...receipt.content,
      {
        text: `${HELD_BATCH_GUIDANCE}\n${heldReleaseText(held)}`,
        type: 'text' as const,
      },
    ],
  };
}

const HELD_BATCH_GUIDANCE =
  'Some posts are held for review in releases that already exist. A member must review them in Genfeed; do not create them again.';

/**
 * The release as Genfeed stored it, read back after creating it, so the
 * receipt shows its verified status, channels and time (#13003). The created
 * release stands in when it cannot be read back.
 */
async function verifiedRelease(
  client: ClientService,
  created: unknown,
): Promise<unknown> {
  const id = isRecord(created) ? created.id : undefined;
  if (typeof id !== 'string' || !id) return created;
  try {
    return await client.getScheduledRelease(id);
  } catch {
    return created;
  }
}

function hashContent(value: unknown): string {
  return createHash('sha256').update(stableStringify(value)).digest('hex');
}

/**
 * Key of a release made without an explicit key or approval. The same release
 * (content, targets, time, brand) always gets the same key, so a repeat after a
 * lost response returns the release already made; a different time or target
 * gets another key. Argument order does not matter.
 */
function contentKey(release: Record<string, unknown>): string {
  return `${CONTENT_RELEASE_IDEMPOTENCY_PREFIX}${hashContent(release)}`;
}

/** The `releases` of a batch call, each checked for the fields every release needs. */
function batchReleases(
  args: Record<string, unknown>,
): Record<string, unknown>[] {
  const releases = args.releases;
  if (!Array.isArray(releases) || releases.length === 0) {
    throw new McpToolInputError(
      'releases must be a non-empty array',
      'releases',
    );
  }
  if (releases.length > SCHEDULED_RELEASE_BATCH_MAX) {
    throw new McpToolInputError(
      `releases holds at most ${SCHEDULED_RELEASE_BATCH_MAX} releases`,
      'releases',
    );
  }
  return releases.map((release, index) => {
    if (!isRecord(release)) {
      throw new McpToolInputError(
        `releases[${index}] must be an object`,
        'releases',
      );
    }
    return createReleasePayload({ release });
  });
}

/** The release of a create call as it is sent to the API. */
export function createReleasePayload(
  args: Record<string, unknown>,
): Record<string, unknown> {
  const release = requiredNonEmptyRecord(args, 'release');
  requiredString(release, 'title');
  requiredString(release, 'baseContent');
  requiredString(release, 'timezone');

  const targets = release.targets;
  if (!Array.isArray(targets) || targets.length === 0) {
    throw new McpToolInputError(
      'release.targets must be a non-empty array',
      'release.targets',
    );
  }
  targets.forEach((target, index) => {
    if (!isRecord(target)) {
      throw new McpToolInputError(
        `release.targets[${index}] must be an object`,
        'release.targets',
      );
    }
    requiredString(target, 'credentialId');
    requiredString(target, 'platform');
  });

  return release;
}

function controlAction(
  args: Record<string, unknown>,
): ScheduledReleaseControlAction {
  const action = args.action;
  if (
    action !== 'cancel' &&
    action !== 'reopen' &&
    action !== 'pause' &&
    action !== 'resume' &&
    action !== 'publish-now'
  ) {
    throw new McpToolInputError(
      'action must be "cancel", "reopen", "pause", "resume", or "publish-now"',
      'action',
    );
  }
  return action;
}

function updateScope(args: Record<string, unknown>): 'release' | 'target' {
  const scope = args.scope;
  if (scope !== 'release' && scope !== 'target') {
    throw new McpToolInputError('scope must be "release" or "target"', 'scope');
  }
  return scope;
}

function updateChanges(
  args: Record<string, unknown>,
  scope: 'release' | 'target',
): Record<string, unknown> {
  const changes = requiredNonEmptyRecord(args, 'changes');
  const allowedFields =
    scope === 'release' ? RELEASE_UPDATE_FIELDS : TARGET_UPDATE_FIELDS;
  const unsupportedFields = Object.keys(changes).filter(
    (field) => !allowedFields.has(field),
  );

  if (unsupportedFields.length > 0) {
    throw new McpToolInputError(
      `changes contains fields that are not editable for ${scope} scope: ${unsupportedFields.join(', ')}`,
      'changes',
    );
  }

  return changes;
}

function requiredNonEmptyRecord(
  args: Record<string, unknown>,
  key: string,
): Record<string, unknown> {
  const value = args[key];
  if (!isRecord(value) || Object.keys(value).length === 0) {
    throw new McpToolInputError(`${key} must be a non-empty object`, key);
  }
  return value;
}

function requiredString(args: Record<string, unknown>, key: string): string {
  const value = args[key];
  if (typeof value !== 'string' || value.trim().length === 0) {
    throw new McpToolInputError(`${key} is required`, key);
  }
  return value;
}

function optionalString(
  args: Record<string, unknown>,
  key: string,
): string | undefined {
  const value = args[key];
  return typeof value === 'string' && value.trim().length > 0
    ? value
    : undefined;
}

function optionalBoolean(
  args: Record<string, unknown>,
  key: string,
): boolean | undefined {
  const value = args[key];
  return typeof value === 'boolean' ? value : undefined;
}

function validateTargetPayload(
  args: Record<string, unknown>,
): ValidateSchedulerTargetInput {
  const payload: ValidateSchedulerTargetInput = {
    platform: requiredString(args, 'platform'),
  };

  const caption = optionalString(args, 'caption');
  if (caption !== undefined) {
    payload.caption = caption;
  }

  const credentialId = optionalString(args, 'credentialId');
  if (credentialId !== undefined) {
    payload.credentialId = credentialId;
  }

  const scheduledDate = optionalString(args, 'scheduledDate');
  if (scheduledDate !== undefined) payload.scheduledDate = scheduledDate;

  const publishMode = optionalString(args, 'publishMode');
  if (publishMode !== undefined) {
    payload.publishMode = publishMode;
  }

  const visibility = optionalString(args, 'visibility');
  if (visibility !== undefined) {
    payload.visibility = visibility;
  }

  if (args.media !== undefined) {
    if (!Array.isArray(args.media) || !args.media.every(isRecord)) {
      throw new McpToolInputError('media must be an array of objects', 'media');
    }
    payload.media = args.media;
  }

  if (args.settings !== undefined) {
    if (!isRecord(args.settings)) {
      throw new McpToolInputError('settings must be an object', 'settings');
    }
    payload.settings = args.settings;
  }

  return payload;
}

// The release is already committed. A failed advisory read must never make
// the client retry the write or lose a partial batch receipt.
async function releaseReceipt(
  client: ClientService,
  label: string,
  data: unknown,
  name: string,
  releaseIds: string[],
) {
  if (!isRecord(data) || data.status === 'draft' || !releaseIds.length)
    return textDataResult(label, data, name);
  try {
    const warnings = await client.scheduler.releaseSpacing(releaseIds);
    if (warnings.length)
      return textDataResult(label, { ...data, warnings }, name);
  } catch {
    return textDataResult(
      label,
      { ...data, spacingCheck: 'unavailable' },
      name,
    );
  }
  return textDataResult(label, data, name);
}

function textDataResult(label: string, data: unknown, name: string) {
  const body = toolDataText(data, name);
  const notices =
    isRecord(data) && Array.isArray(data.warnings)
      ? data.warnings.flatMap((warning) =>
          isRecord(warning) &&
          warning.code === 'channel_target.post_spacing' &&
          typeof warning.message === 'string' &&
          !body.includes(warning.message)
            ? [warning.message]
            : [],
        )
      : [];
  return {
    structuredContent: { data },
    content: [
      {
        text: `${label}:\n\n${[body, ...notices].join('\n')}`,
        type: 'text' as const,
      },
    ],
  };
}
