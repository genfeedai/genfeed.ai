import { beforeEach, describe, expect, it, type Mock, vi } from 'vitest';
import type { ExecutionContext } from '../../execution/engine';
import type { ExecutableNode } from '../../types';
import type { ExecutorInput } from '../base-executor';
import { PostReplyExecutor, type ReplyPublisher } from './post-reply-executor';

function makeInput(
  config: Record<string, unknown>,
  inputData?: Record<string, unknown>,
  contextOverrides: Partial<ExecutionContext> = {},
): ExecutorInput {
  const node: ExecutableNode = {
    config,
    id: 'reply-1',
    inputs: [],
    label: 'Post Reply',
    type: 'postReply',
  };
  const inputs = new Map<string, unknown>();
  if (inputData) {
    for (const [k, v] of Object.entries(inputData)) {
      inputs.set(k, v);
    }
  }
  const context: ExecutionContext = {
    executionId: 'execution-1',
    organizationId: 'org-1',
    runId: 'run-1',
    userId: 'user-1',
    workflowId: 'wf-1',
    workflowVersionId: 'wf-version-1',
    ...contextOverrides,
  };
  return { context, inputs, node };
}

describe('PostReplyExecutor', () => {
  let executor: PostReplyExecutor;
  let mockPublisher: Mock<ReplyPublisher>;

  beforeEach(() => {
    executor = new PostReplyExecutor();
    mockPublisher = vi.fn<ReplyPublisher>().mockResolvedValue({
      replyId: 'reply-123',
      replyUrl: 'https://x.com/user/status/reply-123',
    });
    executor.setPublisher(mockPublisher);
  });

  it('creates via factory', () => {
    expect(executor.nodeType).toBe('postReply');
  });

  it('throws if publisher not configured', async () => {
    const fresh = new PostReplyExecutor();
    const input = makeInput({ platform: 'twitter', postId: '123', text: 'hi' });
    await expect(fresh.execute(input)).rejects.toThrow(
      'Reply publisher not configured',
    );
  });

  it('executes reply with config values', async () => {
    const input = makeInput({
      platform: 'twitter',
      postId: 'tweet-456',
      text: 'Great post!',
    });
    const result = await executor.execute(input);
    expect(mockPublisher).toHaveBeenCalledWith(
      expect.objectContaining({
        organizationId: 'org-1',
        platform: 'twitter',
        postId: 'tweet-456',
        text: 'Great post!',
      }),
    );
    expect(result.data).toMatchObject({
      originalPostId: 'tweet-456',
      platform: 'twitter',
      replyId: 'reply-123',
      success: true,
    });
  });

  it('uses input values when config is missing', async () => {
    const input = makeInput(
      { platform: 'twitter' },
      {
        postId: 'tweet-789',
        text: 'From input!',
      },
    );
    const result = await executor.execute(input);
    expect(result.data).toMatchObject({ success: true });
  });

  it('uses input values when config defaults are empty strings', async () => {
    const input = makeInput(
      { platform: 'twitter', postId: '', text: '' },
      {
        postId: 'tweet-from-edge',
        text: 'From edge',
      },
    );

    await executor.execute(input);

    expect(mockPublisher).toHaveBeenCalledWith(
      expect.objectContaining({
        postId: 'tweet-from-edge',
        text: 'From edge',
      }),
    );
  });

  it('forwards social inbox provenance metadata to the publisher', async () => {
    const input = makeInput({
      conversationId: 'conversation-1',
      platform: 'youtube',
      postId: 'comment-1',
      text: 'Thanks for watching',
    });

    await executor.execute(input);

    expect(mockPublisher).toHaveBeenCalledWith(
      expect.objectContaining({
        conversationId: 'conversation-1',
        idempotencyKey: 'workflow:execution-1:reply-1',
        workflowRunId: 'run-1',
      }),
    );
  });

  it('reuses the execution and node key across resume run ids', async () => {
    const config = {
      platform: 'twitter',
      postId: 'post-1',
      text: 'Reply',
    };

    await executor.execute(
      makeInput(config, undefined, { runId: 'run-original' }),
    );
    await executor.execute(
      makeInput(config, undefined, { runId: 'run-resumed' }),
    );

    expect(mockPublisher).toHaveBeenCalledTimes(2);
    expect(mockPublisher.mock.calls[0]?.[0].idempotencyKey).toBe(
      'workflow:execution-1:reply-1',
    );
    expect(mockPublisher.mock.calls[1]?.[0].idempotencyKey).toBe(
      'workflow:execution-1:reply-1',
    );
  });

  it('throws if postId missing', async () => {
    const input = makeInput({ platform: 'twitter', text: 'hello' });
    await expect(executor.execute(input)).rejects.toThrow(
      'Post ID is required',
    );
  });

  it('throws if text missing', async () => {
    const input = makeInput({ platform: 'twitter', postId: '123' });
    await expect(executor.execute(input)).rejects.toThrow(
      'Reply text is required',
    );
  });

  it('validates platform', () => {
    const node: ExecutableNode = {
      config: { platform: 'invalid' },
      id: 'r1',
      inputs: [],
      label: 'Reply',
      type: 'postReply',
    };
    const result = executor.validate(node);
    expect(result.valid).toBe(false);
    expect(
      result.errors.some((e: string) => e.includes('Invalid platform')),
    ).toBe(true);
  });

  it('validates valid platform', () => {
    const node: ExecutableNode = {
      config: { platform: 'youtube' },
      id: 'r1',
      inputs: [],
      label: 'Reply',
      type: 'postReply',
    };
    const result = executor.validate(node);
    expect(result.valid).toBe(true);
  });

  it('accepts LinkedIn as a reply platform', () => {
    const result = executor.validate({
      config: { platform: 'linkedin' },
      id: 'r1',
      inputs: [],
      label: 'Reply',
      type: 'postReply',
    });
    expect(result.valid).toBe(true);
  });

  it('auto-sends unless the node turns Auto-send off', async () => {
    await executor.execute(
      makeInput({ platform: 'youtube', postId: 'comment-1', text: 'Thanks!' }),
    );
    await executor.execute(
      makeInput({
        isAutoSendEnabled: false,
        platform: 'youtube',
        postId: 'comment-1',
        text: 'Thanks!',
      }),
    );

    expect(mockPublisher.mock.calls[0]?.[0].isAutoSendEnabled).toBe(true);
    expect(mockPublisher.mock.calls[1]?.[0].isAutoSendEnabled).toBe(false);
  });

  it('gives the publisher the reply, and nothing about who saved the workflow', async () => {
    await executor.execute(
      makeInput({ platform: 'youtube', postId: 'comment-1', text: 'Thanks!' }),
    );

    const [sent] = mockPublisher.mock.calls[0] ?? [];
    expect(sent).toMatchObject({ postId: 'comment-1', text: 'Thanks!' });
    expect(sent).not.toHaveProperty('workflowId');
    expect(sent).not.toHaveProperty('workflowVersionId');
  });

  it('reports a reply the publisher drafted or skipped instead of sent', async () => {
    mockPublisher.mockResolvedValueOnce({
      reason: 'already_replied',
      replyId: 'message-1',
      replyUrl: '',
      status: 'skipped',
    });

    const result = await executor.execute(
      makeInput({ platform: 'youtube', postId: 'comment-1', text: 'Thanks!' }),
    );

    expect(result.data).toMatchObject({
      reason: 'already_replied',
      status: 'skipped',
    });
    expect(result.metadata).toMatchObject({ status: 'skipped' });
  });

  it('reports a posted reply as sent', async () => {
    const result = await executor.execute(
      makeInput({ platform: 'twitter', postId: 'tweet-1', text: 'Thanks!' }),
    );

    expect(result.data).toMatchObject({ status: 'sent' });
  });
});
