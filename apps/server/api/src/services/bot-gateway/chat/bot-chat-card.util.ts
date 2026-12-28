import { markdownToPlainText } from '@api/collections/newsletter-sends/utils/newsletter-email-template.util';
import { truncateByCodePoint } from '@api/helpers/utils/provider-text/provider-text.util';
import type { AgentRunReplyOption } from '@api/services/agent-orchestrator/constants/agent-run-reply-event.constant';
import type {
  BotChatCard,
  BotChatCardAction,
} from '@api/services/bot-gateway/chat/bot-chat.types';
import {
  type AgentGenerationActionCardAction,
  type AgentPublishPostCardAction,
  type AgentPublishTargetProposal,
  type AgentUiAction,
  isAgentUiActionOf,
  readAgentMutationApprovalData,
} from '@genfeedai/contracts/interfaces';

const MAX_BUTTON_LABEL_LENGTH = 60;
const OPEN_GENFEED = 'Open Genfeed to continue.';

function joinLines(lines: Array<string | undefined | false>): string {
  return lines.filter(Boolean).join('\n');
}

function joinSections(sections: Array<string | undefined | false>): string {
  return sections.filter(Boolean).join('\n\n');
}

function countLabel(count: number, noun: string): string {
  return `${count} ${noun}${count === 1 ? '' : 's'}`;
}

function buildApprovalCard(action: AgentUiAction, now: Date): BotChatCard {
  const approval = readAgentMutationApprovalData(action.data);
  if (!approval) return buildPlainCard(action);

  const isOpen =
    approval.status === 'pending' &&
    !approval.executionStatus &&
    new Date(approval.expiresAt) > now;
  const payload = {
    approvalId: approval.approvalId,
    sourceActionId: approval.sourceActionId,
  };
  return {
    actions: isOpen
      ? [
          {
            action: 'confirm_mutation',
            kind: 'ui_action',
            label: 'Approve',
            payload,
          },
          {
            action: 'decline_mutation',
            kind: 'ui_action',
            label: 'Decline',
            payload,
          },
        ]
      : [],
    text: joinSections([
      action.title,
      approval.summary,
      joinLines(approval.items.map(({ label, value }) => `${label}: ${value}`)),
      ...(approval.postPreviews ?? []).map((post) =>
        joinLines([
          `${post.platform}${post.mediaUrls.length > 0 ? `, ${countLabel(post.mediaUrls.length, 'media file')}` : ''}:`,
          post.caption,
        ]),
      ),
      approval.estimatedCredits !== undefined &&
        `Estimated cost: ${countLabel(approval.estimatedCredits, 'credit')}`,
      !isOpen && OPEN_GENFEED,
    ]),
    validUntil: approval.expiresAt,
  };
}

function buildGenerationCard(
  action: AgentGenerationActionCardAction,
): BotChatCard {
  const params = action.generationParams ?? {};
  const isVideo = action.generationType === 'video';
  const prompt = params.prompt?.trim();
  // An identity needs the avatar and voice only the app can pick.
  const canGenerate = Boolean(prompt) && !params.useIdentity;
  const isDraft = isVideo && params.isDraft === true;
  const outputs = isVideo ? 1 : (params.outputs ?? 1);

  return {
    actions: canGenerate
      ? [
          {
            action: 'confirm_generate_media',
            kind: 'ui_action',
            label: isVideo
              ? `Generate ${isDraft ? 'draft' : 'full'} video`
              : `Generate ${countLabel(outputs, 'image')}`,
            payload: {
              aspectRatio: params.aspectRatio,
              endFrame: params.endFrame,
              generationType: action.generationType,
              harness: params.harness,
              model: params.model,
              prioritize: params.prioritize,
              prompt,
              references: params.references,
              requestedSkillSlugs: params.requestedSkillSlugs,
              resolution: params.resolution,
              sourceActionId: action.id,
              sourceVideoId: params.sourceVideoId,
              videoReferences: params.videoReferences,
              ...(isVideo
                ? {
                    duration: params.duration,
                    ...(isDraft ? { isDraft: true } : {}),
                  }
                : { outputs: params.outputs }),
            },
          },
          {
            action: 'decline_generate_media',
            kind: 'ui_action',
            label: 'Decline',
            payload: { sourceActionId: action.id },
          },
        ]
      : [],
    text: joinSections([
      action.title,
      prompt,
      joinLines([
        params.model && `Model: ${params.model}`,
        params.aspectRatio && `Format: ${params.aspectRatio}`,
        isVideo && params.duration
          ? `Length: ${params.duration} seconds`
          : undefined,
        params.resolution && `Resolution: ${params.resolution}`,
      ]),
      canGenerate ? 'Generating uses your credits.' : OPEN_GENFEED,
    ]),
  };
}

function captionOf(
  action: AgentPublishPostCardAction,
  target?: AgentPublishTargetProposal,
): string {
  return (target?.caption || action.textContent || '').trim();
}

/** Why this post cannot go out from the chat; empty when it can. */
function findPublishIssues(
  action: AgentPublishPostCardAction,
  targets: AgentPublishTargetProposal[],
  platforms: string[],
  now: Date,
): string[] {
  const issues = targets.flatMap((target) => [
    ...target.blockers.map(({ message }) => `${target.label}: ${message}`),
    ...(target.isCaptionRequired && !captionOf(action, target)
      ? [`${target.label}: a caption is missing.`]
      : []),
    // Only the app's editor writes the signature's text into the post.
    ...(target.signatureIds?.length
      ? [`${target.label}: the signature is added in Genfeed.`]
      : []),
  ]);
  if (!action.contentId) issues.push('The post has no content yet.');
  if (platforms.length === 0) issues.push('No channel is selected.');
  if (action.scheduledAt && !(new Date(action.scheduledAt) > now)) {
    issues.push('The planned time has passed.');
  }
  return issues;
}

function buildPublishCard(
  action: AgentPublishPostCardAction,
  now: Date,
): BotChatCard {
  const hasTargets = Boolean(action.targets?.length);
  const targets = (action.targets ?? []).filter(
    (target) => target.isSelected !== false,
  );
  const platforms = hasTargets
    ? [...new Set(targets.map((target) => target.platform))]
    : (action.platforms ?? []);
  const issues = findPublishIssues(action, targets, platforms, now);
  const scheduledAt = action.scheduledAt
    ? new Date(action.scheduledAt)
    : undefined;
  const sharedCaption = captionOf(action);
  const ownCaptions = targets.filter(
    (target) => captionOf(action, target) !== sharedCaption,
  );
  const mediaCount = targets[0]?.media?.length ?? 0;
  const visibilities = targets.map(
    (target) => target.visibility ?? action.visibility,
  );
  const restricted = [
    ...new Set(hasTargets ? visibilities : [action.visibility]),
  ].filter((visibility) => visibility && visibility !== 'public');

  const publish: BotChatCardAction = {
    action: 'confirm_publish_post',
    kind: 'ui_action',
    label: scheduledAt ? 'Schedule' : 'Publish now',
    payload: {
      caption: sharedCaption || undefined,
      contentId: action.contentId,
      platforms,
      sourceActionId: action.id,
      visibility: action.visibility,
      ...(issues.length === 0 && scheduledAt
        ? { scheduledAt: scheduledAt.toISOString() }
        : {}),
      ...(hasTargets
        ? {
            targets: targets.map((target) => ({
              attachments: [],
              caption: captionOf(action, target),
              credentialId: target.credentialId,
              platform: target.platform,
              settings: target.settings,
              visibility: target.visibility ?? action.visibility,
            })),
          }
        : {}),
    },
  };
  return {
    actions: issues.length === 0 ? [publish] : [],
    text: joinSections([
      action.title,
      sharedCaption,
      ...ownCaptions.map((target) =>
        joinLines([`${target.label}:`, captionOf(action, target)]),
      ),
      joinLines([
        platforms.length > 0 &&
          `Channels: ${(hasTargets ? targets.map(targetName) : platforms).join(', ')}`,
        mediaCount > 0 && `Media: ${countLabel(mediaCount, 'file')}`,
        scheduledAt && issues.length === 0
          ? `Time: ${formatUtc(scheduledAt)}`
          : undefined,
        restricted.length > 0 && `Visibility: ${restricted.join(', ')}`,
      ]),
      issues.length > 0 && joinLines([...issues, OPEN_GENFEED]),
    ]),
    ...(action.scheduledAt ? { validUntil: action.scheduledAt } : {}),
  };
}

function targetName(target: AgentPublishTargetProposal): string {
  const account = target.handle ?? target.name;
  return account ? `${target.label} (${account})` : target.label;
}

/** The chat does not know the person's time zone, so it names the one it uses. */
function formatUtc(date: Date): string {
  return `${date.toISOString().slice(0, 16).replace('T', ' ')} UTC`;
}

function buildPlainCard(action: AgentUiAction): BotChatCard {
  return {
    actions: [],
    text: joinSections([action.title, action.description]),
  };
}

/** One agent card as a chat message, or null when the answer already says it. */
export function buildBotChatCard(
  action: AgentUiAction,
  now = new Date(),
): BotChatCard | null {
  if (
    isAgentUiActionOf('completion_summary_card')(action) ||
    isAgentUiActionOf('post_list_card')(action)
  ) {
    return null;
  }
  if (isAgentUiActionOf('mutation_approval_card')(action)) {
    return buildApprovalCard(action, now);
  }
  if (isAgentUiActionOf('generation_action_card')(action)) {
    return buildGenerationCard(action);
  }
  if (isAgentUiActionOf('publish_post_card')(action)) {
    return buildPublishCard(action, now);
  }
  if (isAgentUiActionOf('content_preview_card')(action)) {
    return {
      actions: [],
      ...(action.assetId &&
      (action.assetKind === 'image' || action.assetKind === 'video')
        ? { mediaId: action.assetId }
        : {}),
      text: joinSections([
        action.title,
        action.subject,
        ...(action.tweets?.length ? action.tweets : [action.textContent]),
      ]),
    };
  }
  return buildPlainCard(action);
}

/** A question the agent waits on, with its options as buttons. */
export function buildBotChatQuestion(question: {
  options: AgentRunReplyOption[];
  prompt: string;
  requestId: string;
  title: string;
}): BotChatCard {
  const prompt = markdownToPlainText(question.prompt);
  return {
    actions: question.options.map(({ id, label }) => ({
      kind: 'answer',
      label: truncateByCodePoint(label, MAX_BUTTON_LABEL_LENGTH),
      optionId: id,
      requestId: question.requestId,
      text: label,
    })),
    text: joinSections([
      question.title !== prompt && question.title,
      prompt,
      joinLines(
        question.options.map(
          ({ description, label }) =>
            description && `${label}: ${markdownToPlainText(description)}`,
        ),
      ),
    ]),
  };
}
