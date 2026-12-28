import {
  buildBotChatCard,
  buildBotChatQuestion,
} from '@api/services/bot-gateway/chat/bot-chat-card.util';
import type {
  AgentGenerationActionCardAction,
  AgentMutationApprovalData,
  AgentPublishPostCardAction,
  AgentPublishTargetProposal,
  AgentUiAction,
} from '@genfeedai/contracts/interfaces';
import { describe, expect, it } from 'vitest';

const now = new Date('2026-12-20T12:00:00.000Z');
const later = '2026-12-20T13:00:00.000Z';
const earlier = '2026-12-20T11:00:00.000Z';

function approvalCard(
  overrides: Partial<AgentMutationApprovalData> = {},
): AgentUiAction {
  return {
    data: {
      approvalId: 'approval-1',
      brandId: 'brand-1',
      expiresAt: later,
      items: [{ label: 'Channel', value: 'X' }],
      sourceActionId: 'source-1',
      status: 'pending',
      summary: 'Create one post.',
      ...overrides,
    },
    id: 'action-1',
    title: 'Approve the post',
    type: 'mutation_approval_card',
  };
}

function generationCard(
  overrides: Partial<AgentGenerationActionCardAction> = {},
): AgentGenerationActionCardAction {
  return {
    generationParams: { aspectRatio: '1:1', outputs: 2, prompt: 'A red bike' },
    generationType: 'image',
    id: 'action-1',
    title: 'Generate images',
    type: 'generation_action_card',
    ...overrides,
  };
}

function target(
  overrides: Partial<AgentPublishTargetProposal> = {},
): AgentPublishTargetProposal {
  return {
    blockers: [],
    credentialId: 'credential-1',
    handle: '@brand',
    id: 'target-1',
    label: 'Instagram',
    platform: 'instagram',
    settings: { shareToFeed: true },
    visibility: 'public' as AgentPublishTargetProposal['visibility'],
    ...overrides,
  };
}

function publishCard(
  overrides: Partial<AgentPublishPostCardAction> = {},
): AgentPublishPostCardAction {
  return {
    contentId: 'content-1',
    id: 'action-1',
    targets: [target()],
    textContent: 'Hello',
    title: 'Publish the post',
    type: 'publish_post_card',
    ...overrides,
  };
}

describe('buildBotChatCard', () => {
  it('asks to approve or decline and shows what will happen', () => {
    const card = buildBotChatCard(
      approvalCard({
        estimatedCredits: 1,
        postPreviews: [
          {
            caption: 'Hello',
            mediaUrls: ['https://cdn.example/1.jpg'],
            platform: 'X',
          } as NonNullable<AgentMutationApprovalData['postPreviews']>[number],
        ],
      }),
      now,
    );

    const payload = { approvalId: 'approval-1', sourceActionId: 'source-1' };
    expect(card?.actions).toEqual([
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
    ]);
    expect(card?.validUntil).toBe(later);
    expect(card?.text).toBe(
      [
        'Approve the post',
        'Create one post.',
        'Channel: X',
        'X, 1 media file:\nHello',
        'Estimated cost: 1 credit',
      ].join('\n\n'),
    );
  });

  it.each([
    ['expired', { expiresAt: earlier }],
    ['answered', { status: 'approved' as const }],
    ['running', { executionStatus: 'running' as const }],
  ])('offers no button on an approval that is %s', (_, overrides) => {
    const card = buildBotChatCard(approvalCard(overrides), now);

    expect(card?.actions).toEqual([]);
    expect(card?.text).toContain('Open Genfeed to continue.');
  });

  it('offers to generate with the settings the card shows', () => {
    const card = buildBotChatCard(generationCard(), now);

    expect(card?.text).toContain('A red bike');
    expect(card?.text).toContain('Generating uses your credits.');
    expect(card?.actions[0]).toMatchObject({
      action: 'confirm_generate_media',
      label: 'Generate 2 images',
      payload: {
        aspectRatio: '1:1',
        generationType: 'image',
        outputs: 2,
        prompt: 'A red bike',
        sourceActionId: 'action-1',
      },
    });
    expect(card?.actions[1]).toMatchObject({
      action: 'decline_generate_media',
      payload: { sourceActionId: 'action-1' },
    });
  });

  it('says whether a video is a draft, and only then asks for one', () => {
    const video = (isDraft?: boolean) =>
      buildBotChatCard(
        generationCard({
          generationParams: { duration: 8, isDraft, prompt: 'A red bike' },
          generationType: 'video',
        }),
        now,
      )?.actions[0];

    expect(video(true)).toMatchObject({
      label: 'Generate draft video',
      payload: { duration: 8, isDraft: true },
    });
    const full = video();
    expect(full?.label).toBe('Generate full video');
    expect(full).not.toHaveProperty('payload.isDraft');
  });

  it.each([
    ['no prompt', { prompt: ' ' }],
    ['an identity to pick', { prompt: 'A red bike', useIdentity: true }],
  ])('sends a generation with %s to the app', (_, generationParams) => {
    const card = buildBotChatCard(generationCard({ generationParams }), now);

    expect(card?.actions).toEqual([]);
    expect(card?.text).toContain('Open Genfeed to continue.');
  });

  it('publishes to the selected channels only, each with its own text', () => {
    const card = buildBotChatCard(
      publishCard({
        targets: [
          target(),
          target({
            caption: 'Hello LinkedIn',
            credentialId: 'credential-2',
            id: 'target-2',
            label: 'LinkedIn',
            platform: 'linkedin',
          }),
          target({ id: 'target-3', isSelected: false, platform: 'youtube' }),
        ],
      }),
      now,
    );

    expect(card?.actions).toHaveLength(1);
    expect(card?.actions[0]).toMatchObject({
      action: 'confirm_publish_post',
      label: 'Publish now',
      payload: {
        contentId: 'content-1',
        platforms: ['instagram', 'linkedin'],
        sourceActionId: 'action-1',
        targets: [
          {
            caption: 'Hello',
            credentialId: 'credential-1',
            settings: { shareToFeed: true },
          },
          { caption: 'Hello LinkedIn', credentialId: 'credential-2' },
        ],
      },
    });
    expect(card?.text).toContain('LinkedIn:\nHello LinkedIn');
    expect(card?.text).toContain(
      'Channels: Instagram (@brand), LinkedIn (@brand)',
    );
  });

  it('names the planned time and stops working after it', () => {
    const card = buildBotChatCard(publishCard({ scheduledAt: later }), now);

    expect(card?.actions[0]).toMatchObject({
      label: 'Schedule',
      payload: { scheduledAt: later },
    });
    expect(card?.text).toContain('Time: 2026-12-20 13:00 UTC');
    expect(card?.validUntil).toBe(later);
  });

  it.each<[string, Partial<AgentPublishPostCardAction>, string]>([
    ['a passed time', { scheduledAt: earlier }, 'The planned time has passed.'],
    ['no content', { contentId: undefined }, 'The post has no content yet.'],
    [
      'no channel',
      { targets: [target({ isSelected: false })] },
      'No channel is selected.',
    ],
    [
      'a blocked channel',
      {
        targets: [
          target({
            blockers: [
              { message: 'Reconnect it.' },
            ] as AgentPublishTargetProposal['blockers'],
          }),
        ],
      },
      'Instagram: Reconnect it.',
    ],
    [
      'a missing caption',
      { targets: [target({ isCaptionRequired: true })], textContent: '' },
      'Instagram: a caption is missing.',
    ],
    [
      'a signature to add',
      { targets: [target({ signatureIds: ['signature-1'] })] },
      'Instagram: the signature is added in Genfeed.',
    ],
  ])('does not publish with %s', (_, overrides, issue) => {
    const card = buildBotChatCard(publishCard(overrides), now);

    expect(card?.actions).toEqual([]);
    expect(card?.text).toContain(issue);
  });

  it('shows finished media as the file itself', () => {
    const card = buildBotChatCard(
      {
        assetId: 'asset-1',
        assetKind: 'image',
        id: 'action-1',
        textContent: 'Hello',
        title: 'Your image',
        type: 'content_preview_card',
      } as AgentUiAction,
      now,
    );

    expect(card).toEqual({
      actions: [],
      mediaId: 'asset-1',
      text: 'Your image\n\nHello',
    });
  });

  it('leaves out a summary the answer already gives', () => {
    expect(
      buildBotChatCard({
        id: 'action-1',
        title: 'Done',
        type: 'completion_summary_card',
      } as AgentUiAction),
    ).toBeNull();
  });

  it('leaves out a list of posts, which the answer already tells', () => {
    expect(
      buildBotChatCard({
        description: 'Posts that did far better than usual.',
        id: 'trends-all-1',
        posts: [],
        primaryCta: { href: '/discovery/trends', label: 'Open trends' },
        title: 'Trends',
        type: 'post_list_card',
      }),
    ).toBeNull();
  });
});

describe('buildBotChatQuestion', () => {
  it('turns the options into buttons that carry the whole answer', () => {
    const label = 'A'.repeat(80);

    const card = buildBotChatQuestion({
      options: [
        { description: 'Fast and **short**', id: 'option-1', label: 'Reel' },
        { id: 'option-2', label },
      ],
      prompt: 'Which format?',
      requestId: 'request-1',
      title: 'Format',
    });

    expect(card.text).toBe('Format\n\nWhich format?\n\nReel: Fast and short');
    expect(card.actions[0]).toEqual({
      kind: 'answer',
      label: 'Reel',
      optionId: 'option-1',
      requestId: 'request-1',
      text: 'Reel',
    });
    expect(card.actions[1]).toMatchObject({ text: label });
    expect(card.actions[1]?.label.length).toBeLessThanOrEqual(60);
  });

  it('asks a question once when its title repeats it', () => {
    const { text } = buildBotChatQuestion({
      options: [],
      prompt: 'Which format?',
      requestId: 'request-1',
      title: 'Which format?',
    });

    expect(text).toBe('Which format?');
  });
});
