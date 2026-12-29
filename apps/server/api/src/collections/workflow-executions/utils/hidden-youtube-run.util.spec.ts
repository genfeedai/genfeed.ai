import { runWithActionOrigin } from '@api/action-origin/action-origin.context';
import {
  IN_APP_CALLERS,
  OUTSIDE_CALLERS,
} from '@api/action-origin/youtube-app-only.testing';
import type { WorkflowExecutionDocument } from '@api/collections/workflow-executions/schemas/workflow-execution.schema';
import { withoutHiddenYoutubeRunData } from '@api/collections/workflow-executions/utils/hidden-youtube-run.util';
import { YOUTUBE_APP_ONLY_MESSAGE } from '@genfeedai/contracts';
import { describe, expect, it } from 'vitest';

const run = (output: unknown, extra: Record<string, unknown> = {}) =>
  ({
    error: null,
    id: 'run-1',
    inputValues: { topic: 'launch' },
    metadata: {},
    nodeResults: [
      {
        input: { text: 'private comment' },
        nodeId: 'trigger',
        nodeType: 'commentTrigger',
        output,
        status: 'completed',
      },
    ],
    result: { nodeResults: [] },
    status: 'completed',
    ...extra,
  }) as unknown as WorkflowExecutionDocument;

const youtubeComment = {
  commentId: 'comment-1',
  platform: 'youtube',
  text: 'private comment',
};

describe('withoutHiddenYoutubeRunData', () => {
  it.each(OUTSIDE_CALLERS)(
    'keeps the progress and drops the YouTube payload for %s',
    (_name, context) => {
      const stored = run({ comments: [youtubeComment] }, { error: 'private' });
      const visible = runWithActionOrigin(context, () =>
        withoutHiddenYoutubeRunData(stored),
      );

      expect(JSON.stringify(visible)).not.toContain('private');
      expect(visible).toMatchObject({
        id: 'run-1',
        nodeResults: [{ nodeId: 'trigger', status: 'completed' }],
        result: { notice: YOUTUBE_APP_ONLY_MESSAGE },
        status: 'completed',
      });
      // The stored run may be a cached list row: it stays whole.
      expect(stored.nodeResults[0]?.output).toEqual({
        comments: [youtubeComment],
      });
    },
  );

  it.each([
    ['inputValues', { inputValues: { event: youtubeComment } }],
    ['metadata', { metadata: { event: youtubeComment } }],
    ['result', { result: { event: youtubeComment } }],
  ])('finds YouTube channel data in %s', (_field, extra) => {
    const visible = runWithActionOrigin(OUTSIDE_CALLERS[0][1], () =>
      withoutHiddenYoutubeRunData(run({}, extra)),
    );
    expect(JSON.stringify(visible)).not.toContain('private comment');
  });

  it.each(IN_APP_CALLERS)('returns the whole run for %s', (_name, context) => {
    const stored = run(youtubeComment);
    expect(
      runWithActionOrigin(context, () => withoutHiddenYoutubeRunData(stored)),
    ).toBe(stored);
  });

  it.each([
    ['another network', { ...youtubeComment, platform: 'instagram' }],
    ['a YouTube format setting', { platform: 'youtube', width: 1280 }],
  ])('leaves a run with %s alone', (_name, output) => {
    const stored = run(output);
    expect(
      runWithActionOrigin(OUTSIDE_CALLERS[0][1], () =>
        withoutHiddenYoutubeRunData(stored),
      ),
    ).toBe(stored);
  });

  it('hides the asset of a run whose YouTube data is hidden', () => {
    const visible = runWithActionOrigin(OUTSIDE_CALLERS[0][1], () =>
      withoutHiddenYoutubeRunData(
        run(youtubeComment, {
          outputPreview: { category: 'VIDEO', id: 'asset-1' },
        }),
      ),
    );
    expect(visible.outputPreview).toBeNull();
  });
});
