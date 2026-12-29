import {
  isYoutubeHiddenFrom,
  isYoutubePlatform,
} from '@api/action-origin/youtube-app-only.policy';
import type { WorkflowExecutionDocument } from '@api/collections/workflow-executions/schemas/workflow-execution.schema';
import {
  serializeCollection,
  serializeSingle,
} from '@api/helpers/utils/response/response.util';
import type { AggregatePaginateResult } from '@api/types/aggregate-paginate-result';
import { YOUTUBE_APP_ONLY_MESSAGE } from '@genfeedai/contracts';
import { WorkflowExecutionSerializer } from '@genfeedai/serializers';
import type { Request } from 'express';

/**
 * Keys that tie a `platform: 'youtube'` record to a connected channel. A
 * platform alone is only an output format, such as a thumbnail size.
 */
const ACCOUNT_CONTENT_KEYS = [
  'authorUsername',
  'channelId',
  'commentId',
  'contentId',
  'contentUrl',
  'conversationId',
  'credentialId',
  'externalId',
  'messageId',
  'postId',
  'replyId',
  'videoId',
] as const;

function hasYoutubeAccountContent(value: unknown): boolean {
  if (value === null || typeof value !== 'object') return false;
  if (Array.isArray(value)) return value.some(hasYoutubeAccountContent);
  const record = value as Record<string, unknown>;
  if (
    isYoutubePlatform(record.platform) &&
    ACCOUNT_CONTENT_KEYS.some((key) => Boolean(record[key]))
  ) {
    return true;
  }
  return Object.values(record).some(hasYoutubeAccountContent);
}

/**
 * A stored run keeps what its steps read and sent. For an outside caller, a run
 * that handled YouTube channel data reports its progress without that data.
 * Returns a copy: the list a run comes from may be cached.
 */
export function withoutHiddenYoutubeRunData(
  execution: WorkflowExecutionDocument,
  isHidden: boolean = isYoutubeHiddenFrom(),
): WorkflowExecutionDocument {
  if (!isHidden) return execution;
  const { inputValues, metadata, nodeResults, result } = execution;
  if (!hasYoutubeAccountContent([inputValues, metadata, nodeResults, result])) {
    return execution;
  }
  return {
    ...execution,
    error: null,
    failure: null,
    inputValues: {},
    metadata: {},
    nodeResults: (nodeResults ?? []).map(
      ({ error: _error, input: _input, output: _output, ...step }) => step,
    ),
    outputPreview: null,
    result: { notice: YOUTUBE_APP_ONLY_MESSAGE },
  };
}

/** Serializes one run for the caller, without YouTube data they may not see. */
export function serializeVisibleRun(
  req: Request,
  execution: WorkflowExecutionDocument | null,
  isHidden: boolean = isYoutubeHiddenFrom(),
) {
  return serializeSingle(
    req,
    WorkflowExecutionSerializer,
    execution && withoutHiddenYoutubeRunData(execution, isHidden),
  );
}

/** Serializes a page of runs for the caller, under the same rule. */
export function serializeVisibleRuns(
  req: Request,
  page: AggregatePaginateResult<WorkflowExecutionDocument>,
) {
  return serializeCollection(req, WorkflowExecutionSerializer, {
    ...page,
    docs: page.docs.map((run) => withoutHiddenYoutubeRunData(run)),
  });
}
