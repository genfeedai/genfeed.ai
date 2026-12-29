import { Platform } from '@genfeedai/contracts';
import type {
  CommentTriggerNodeData,
  NodeType,
  WorkflowNodeData,
} from '@genfeedai/contracts/types';
import type { WorkflowSeed } from '@/features/automation/props/workflow-new-page.props';

const TRIGGER_NODE_ID = 'messages-comment-trigger';
const REPLY_NODE_ID = 'messages-post-reply';

/**
 * The workflow an Inbox "Automate" link opens: a Comment Trigger on the
 * conversation's post wired to a Post Social Reply, which
 * sends itself except on YouTube, where a member approves each reply. The trigger
 * listens to every commenter on that post, not only the conversation the link
 * came from; the reply goes to each matching comment.
 */
export function buildMessagesAutomationSeed(
  searchParams: URLSearchParams,
): WorkflowSeed | null {
  if (searchParams.get('source') !== 'messages') {
    return null;
  }

  if (!searchParams.get('conversationId')) {
    return null;
  }

  const credentialId = searchParams.get('credentialId') ?? '';
  const platform = searchParams.get('platform') ?? Platform.YOUTUBE;
  const sourceContentId = searchParams.get('sourceContentId') ?? '';

  const triggerData: CommentTriggerNodeData = {
    contentIds: sourceContentId ? [sourceContentId] : [],
    credentialId,
    excludeKeywords: [],
    keywords: [],
    label: 'Comment Trigger',
    platform,
    status: 'idle',
    type: 'commentTrigger',
  };
  const replyData: Record<string, unknown> = {
    actionId: 'postReply',
    label: 'Post Social Reply',
    parameters: {
      ...(credentialId ? { credentialId } : {}),
      isAutoSendEnabled: platform !== Platform.YOUTUBE,
      platform,
    },
    status: 'idle',
  };

  const nodes: WorkflowSeed['nodes'] = [
    {
      data: triggerData,
      id: TRIGGER_NODE_ID,
      position: { x: 120, y: 160 },
      type: 'commentTrigger',
    },
    {
      // Action steps are SaaS nodes that extend the OSS NodeType and
      // WorkflowNodeData unions without widening the shared package; the
      // editor's own addNode casts the same way.
      data: replyData as WorkflowNodeData,
      id: REPLY_NODE_ID,
      position: { x: 480, y: 160 },
      type: 'genfeedAction' as NodeType,
    },
  ];

  return {
    edges: [
      {
        id: `${TRIGGER_NODE_ID}-commentId-${REPLY_NODE_ID}-postId`,
        source: TRIGGER_NODE_ID,
        sourceHandle: 'commentId',
        target: REPLY_NODE_ID,
        targetHandle: 'postId',
      },
      {
        id: `${TRIGGER_NODE_ID}-conversationId-${REPLY_NODE_ID}-conversationId`,
        source: TRIGGER_NODE_ID,
        sourceHandle: 'conversationId',
        target: REPLY_NODE_ID,
        targetHandle: 'conversationId',
      },
    ],
    nodes,
    workflowName: 'Social Comment Automation',
  };
}
