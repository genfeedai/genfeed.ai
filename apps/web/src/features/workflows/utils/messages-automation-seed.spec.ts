import { useWorkflowStore } from '@genfeedai/workflows/ui/stores';
import { describe, expect, it } from 'vitest';
import { buildMessagesAutomationSeed } from '@/features/workflows/utils/messages-automation-seed';

function messagesParams(extra: Record<string, string> = {}): URLSearchParams {
  return new URLSearchParams({
    conversationId: 'conversation-1',
    credentialId: 'credential-1',
    platform: 'youtube',
    source: 'messages',
    sourceContentId: 'video-1',
    trigger: 'commentTrigger',
    ...extra,
  });
}

describe('buildMessagesAutomationSeed', () => {
  it('only seeds from an Inbox conversation link', () => {
    expect(buildMessagesAutomationSeed(new URLSearchParams())).toBeNull();
    expect(
      buildMessagesAutomationSeed(messagesParams({ source: 'templates' })),
    ).toBeNull();
    expect(
      buildMessagesAutomationSeed(messagesParams({ conversationId: '' })),
    ).toBeNull();
  });

  it('listens to every commenter on the post, not only the conversation it came from', () => {
    const seed = buildMessagesAutomationSeed(messagesParams());
    const trigger = seed?.nodes.find((node) => node.type === 'commentTrigger');

    expect(trigger?.data).toMatchObject({
      contentIds: ['video-1'],
      credentialId: 'credential-1',
      platform: 'youtube',
    });
    expect(JSON.stringify(trigger?.data)).not.toContain('conversation-1');
  });

  it('replies to each matching comment with Auto-send on', () => {
    const seed = buildMessagesAutomationSeed(
      messagesParams({ platform: 'instagram' }),
    );
    const replyNodeId = seed?.edges[0]?.target;
    const reply = seed?.nodes.find((node) => node.id === replyNodeId);

    expect(reply?.data).toMatchObject({
      actionId: 'postReply',
      parameters: {
        credentialId: 'credential-1',
        isAutoSendEnabled: true,
        platform: 'instagram',
      },
    });
    expect(
      seed?.edges.map((edge) => [edge.sourceHandle, edge.targetHandle]),
    ).toEqual([
      ['commentId', 'postId'],
      ['conversationId', 'conversationId'],
    ]);
  });

  it('leaves Auto-send off on YouTube, where a member approves each reply', () => {
    const seed = buildMessagesAutomationSeed(messagesParams());
    const reply = seed?.nodes.find((node) => node.id === seed.edges[0]?.target);

    expect(reply?.data).toMatchObject({
      parameters: { isAutoSendEnabled: false, platform: 'youtube' },
    });
  });

  it('wires handles the editor accepts as connections', () => {
    const seed = buildMessagesAutomationSeed(messagesParams());
    if (!seed) {
      throw new Error('expected a seed');
    }

    useWorkflowStore.setState({ edges: [], nodes: seed.nodes });

    for (const edge of seed.edges) {
      expect(
        useWorkflowStore.getState().isValidConnection({
          source: edge.source,
          sourceHandle: edge.sourceHandle ?? null,
          target: edge.target,
          targetHandle: edge.targetHandle ?? null,
        }),
      ).toBe(true);
    }
  });

  it('leaves the post open when the conversation has none', () => {
    const seed = buildMessagesAutomationSeed(
      messagesParams({ sourceContentId: '' }),
    );
    const trigger = seed?.nodes.find((node) => node.type === 'commentTrigger');

    expect(trigger?.data).toMatchObject({ contentIds: [] });
  });
});
