import type { McpSplitToolSpec } from '../../interfaces/mcp-separate-tool.interface';

export const WORKSPACE_SPLIT_TOOLS: readonly McpSplitToolSpec[] = [
  {
    executes: 'control_scheduled_release',
    picker: 'action',
    reference: 'the scheduled post tools',
    operations: [
      {
        value: 'cancel',
        name: 'cancel_scheduled_post',
        description:
          'Cancel a scheduled post so it is not published. It can be reopened with reopen_scheduled_post.',
        fields: ['releaseId'],
        required: ['releaseId'],
      },
      {
        value: 'reopen',
        name: 'reopen_scheduled_post',
        description:
          'Undo the cancellation of a scheduled post. It becomes a draft, or is scheduled again when scheduledDate is given, which the person must confirm first.',
        fields: ['releaseId', 'scheduledDate', 'confirmed'],
        required: ['releaseId'],
      },
      {
        value: 'pause',
        name: 'pause_scheduled_post',
        description: 'Pause a scheduled or recurring post.',
        fields: ['releaseId'],
        required: ['releaseId'],
      },
      {
        value: 'resume',
        name: 'resume_scheduled_post',
        description:
          'Resume a paused post, which may publish again on its schedule. The first call changes nothing; repeat it with confirmed true after the person agrees.',
        fields: ['releaseId', 'confirmed'],
        required: ['releaseId'],
      },
      {
        value: 'publish-now',
        name: 'publish_post_now',
        description:
          'Publish a saved post to its connected social accounts right away. The first call publishes nothing; repeat it with confirmed true after the person agrees.',
        fields: ['releaseId', 'confirmed'],
        required: ['releaseId'],
      },
    ],
  },
  {
    executes: 'manage_organization_settings',
    picker: 'action',
    reference: 'get_organization_settings',
    notes: {
      confirmed:
        'Needed when isMcpApprovalRequired is false. Set true only after the person has explicitly agreed, in this conversation, to let credit-spending requests run without waiting in the approvals queue.',
    },
    operations: [
      {
        value: 'read',
        name: 'get_organization_settings',
        description:
          'Read the organization settings: approvals, notifications, default models, timezone, language and daily publishing limits. Owners and admins only.',
        fields: [],
        isReadOnly: true,
      },
      {
        value: 'update',
        name: 'update_organization_settings',
        description:
          'Change organization settings. Only the fields sent are changed. Owners and admins only. Turning approvals off must be confirmed by the person first.',
        fields: ['settings', 'confirmed'],
        required: ['settings'],
      },
    ],
  },
  {
    executes: 'manage_task',
    picker: 'action',
    container: 'input',
    reference: 'update_task',
    operations: [
      {
        value: 'update',
        name: 'update_task',
        description:
          'Change the title, description, priority, status or assignee of a workspace task.',
        fields: [
          'taskId',
          'title',
          'description',
          'priority',
          'status',
          'assigneeUserId',
        ],
        required: ['taskId'],
      },
      {
        value: 'comment',
        name: 'comment_on_task',
        description: 'Add a comment to a workspace task.',
        fields: ['taskId', 'body'],
        required: ['taskId', 'body'],
        isDestructive: false,
      },
      {
        value: 'complete',
        name: 'complete_task',
        description: 'Mark a workspace task as done.',
        fields: ['taskId'],
        required: ['taskId'],
      },
    ],
  },
  {
    executes: 'control_remix_generation',
    picker: 'action',
    reference: 'cancel_remix_generation',
    operations: [
      {
        value: 'cancel',
        name: 'cancel_remix_generation',
        description: 'Cancel a running video or avatar remix.',
        fields: ['runId', 'expectedRevision'],
        required: ['runId', 'expectedRevision'],
      },
      {
        value: 'resume',
        name: 'resume_remix_generation',
        description:
          'Resume a stopped video or avatar remix under its existing price quote. May use credits.',
        fields: ['runId', 'expectedRevision'],
        required: ['runId', 'expectedRevision'],
      },
    ],
  },
  {
    executes: 'manage_campaign',
    picker: 'action',
    container: 'input',
    reference: 'get_campaigns',
    notes: {
      campaignId: 'Id of the campaign, from get_campaigns.',
      idempotencyKey:
        'A key you choose for this campaign. Reuse it when you retry.',
    },
    operations: [
      {
        value: 'list',
        name: 'get_campaigns',
        description: "List a brand's content campaigns.",
        fields: ['brandId', 'page', 'limit'],
        required: ['brandId'],
        isReadOnly: true,
      },
      {
        value: 'get',
        name: 'get_campaign',
        description: 'Read one content campaign, its brief and its assets.',
        fields: ['brandId', 'campaignId'],
        required: ['brandId', 'campaignId'],
        isReadOnly: true,
      },
      {
        value: 'create',
        name: 'create_campaign',
        description:
          'Create a draft content campaign with an objective, audience and creative direction. Publishes nothing and starts no ad spend.',
        fields: [
          'brandId',
          'name',
          'idempotencyKey',
          'objective',
          'brief',
          'audience',
          'tone',
          'creativeDirection',
          'assetIds',
          'startDate',
          'endDate',
        ],
        required: ['brandId', 'name', 'idempotencyKey'],
        isDestructive: false,
      },
      {
        value: 'update',
        name: 'update_campaign',
        description:
          'Change a content campaign, or replace the assets in it. Publishes nothing and starts no ad spend.',
        fields: [
          'brandId',
          'campaignId',
          'name',
          'objective',
          'brief',
          'audience',
          'tone',
          'creativeDirection',
          'assetIds',
          'startDate',
          'endDate',
        ],
        required: ['brandId', 'campaignId'],
      },
    ],
  },
  {
    executes: 'manage_post_follow_up',
    picker: 'operation',
    reference: 'get_post_follow_ups',
    operations: [
      {
        value: 'list',
        name: 'get_post_follow_ups',
        description:
          'List the planned follow-ups of a brand or of one post, such as a quote, repost or reshare.',
        fields: ['brandId', 'sourcePostId'],
        isReadOnly: true,
        isOpenWorld: false,
      },
      {
        value: 'plan',
        name: 'plan_post_follow_up',
        description:
          'Plan a quote, repost, reshare or story promotion of a post, at a set time or some minutes after it is published. The person confirms it first.',
        fields: ['brandId', 'followUp', 'confirmed'],
        required: ['followUp'],
      },
      {
        value: 'update',
        name: 'update_post_follow_up',
        description:
          'Change the timing, text or destination of a planned follow-up. It then needs approval again.',
        fields: ['brandId', 'followUpId', 'changes', 'confirmed'],
        required: ['followUpId', 'changes'],
      },
      {
        value: 'approve',
        name: 'approve_post_follow_up',
        description:
          'Approve a planned follow-up so it is published at its time. Show the person the source, destination, text and timing first, then pass the exact reviewFingerprint they accepted.',
        fields: ['brandId', 'followUpId', 'reviewFingerprint', 'confirmed'],
        required: ['followUpId', 'reviewFingerprint'],
      },
      {
        value: 'cancel',
        name: 'cancel_post_follow_up',
        description: 'Cancel a planned follow-up so it is not published.',
        fields: ['brandId', 'followUpId', 'confirmed'],
        required: ['followUpId'],
      },
    ],
  },
  {
    executes: 'onboard_brand',
    picker: 'action',
    reference: 'create_brand_from_website',
    notes: {
      brandId: 'Brand to set up, from get_brands.',
    },
    operations: [
      {
        value: 'create_from_url',
        name: 'create_brand_from_website',
        description:
          'Create a new brand by reading its public website. Owners and admins only. Uses one credit when it succeeds.',
        fields: ['url', 'label', 'approve'],
        required: ['url'],
      },
      {
        value: 'scan_url',
        name: 'scan_brand_website',
        description:
          "Read a public website to fill in an existing brand's guide.",
        fields: ['brandId', 'url'],
        required: ['brandId', 'url'],
      },
      {
        value: 'save_answers',
        name: 'save_brand_goals',
        description:
          "Save a brand's goals, audience, offer, competitors, platforms, posting rhythm and tone.",
        fields: [
          'brandId',
          'audience',
          'cadence',
          'competitors',
          'goals',
          'offer',
          'platforms',
          'toneAdjustment',
        ],
        required: ['brandId'],
        isOpenWorld: false,
      },
      {
        value: 'complete',
        name: 'finish_account_setup',
        description: 'Mark the account setup as finished.',
        fields: ['brandId'],
        isOpenWorld: false,
      },
    ],
  },
  {
    executes: 'manage_brand_kit',
    picker: 'action',
    reference: 'the brand kit tools',
    notes: {
      revisionId:
        'With confirmed true: the revisionId the first call returned.',
      updatedAt:
        'With confirmed true: the updatedAt the first call returned, unchanged.',
    },
    operations: [
      {
        value: 'identity',
        name: 'update_brand_identity',
        parts: { fields: ['label', 'description'] },
        notes: {
          fields: 'The brand name (label) and, optionally, its description.',
        },
        description:
          "Change a brand's name and description in the draft Brand Kit. Owners and admins only.",
        fields: ['brandId', 'fields'],
        required: ['brandId', 'fields'],
      },
      {
        value: 'visual_identity',
        name: 'update_brand_visuals',
        parts: {
          fields: [
            'backgroundColor',
            'colorPalette',
            'fontFamily',
            'fontRoles',
            'primaryColor',
            'secondaryColor',
            'visualDirection',
          ],
        },
        notes: {
          fields: 'Only the visual fields to change.',
        },
        description:
          "Change a brand's colors, fonts and visual direction in the draft Brand Kit. Owners and admins only.",
        fields: ['brandId', 'fields'],
        required: ['brandId', 'fields'],
      },
      {
        value: 'writing_voice',
        name: 'update_brand_voice',
        parts: {
          fields: [
            'approvedHooks',
            'audience',
            'bannedPhrases',
            'canonicalSource',
            'doNotSoundLike',
            'exemplarTexts',
            'hashtags',
            'messagingPillars',
            'sampleOutput',
            'style',
            'taglines',
            'tone',
            'values',
            'writingRules',
          ],
        },
        notes: {
          fields: 'Only the voice fields to change.',
        },
        description:
          "Change a brand's tone and writing guidance in the draft Brand Kit.",
        fields: ['brandId', 'fields'],
        required: ['brandId', 'fields'],
      },
      {
        value: 'strategy',
        name: 'update_brand_strategy',
        parts: {
          fields: [
            'competitors',
            'contentTypes',
            'frequency',
            'goals',
            'offers',
            'platforms',
            'topics',
          ],
        },
        notes: {
          fields: 'Only the strategy fields to change.',
        },
        description:
          "Change a brand's goals, platforms and posting rhythm in the draft Brand Kit.",
        fields: ['brandId', 'fields'],
        required: ['brandId', 'fields'],
      },
      {
        value: 'approve',
        name: 'approve_brand_kit',
        description:
          'Approve the draft Brand Kit so new content follows it. The first call approves nothing and returns the draft to show the person; repeat it with confirmed true and the returned revisionId and updatedAt after they agree. Owners and admins only.',
        fields: ['brandId', 'confirmed', 'revisionId', 'updatedAt'],
        required: ['brandId'],
      },
      {
        value: 'rule',
        name: 'add_brand_writing_rule',
        description:
          'Save standing writing rules the person stated for a brand, word for word. The first call saves nothing; repeat it with confirmed true after they agree. Owners and admins only.',
        fields: ['brandId', 'rules', 'confirmed'],
        required: ['brandId', 'rules'],
      },
    ],
  },
  {
    executes: 'manage_brand_settings',
    picker: 'action',
    reference: 'update_brand_settings',
    operations: [
      {
        value: 'update',
        name: 'update_brand_settings',
        description:
          "Change a brand's handle, description, active state, public analytics or default models. Only the fields sent are changed. Owners and admins only.",
        fields: ['brandId', 'settings'],
        required: ['brandId', 'settings'],
      },
      {
        value: 'delete',
        name: 'delete_brand',
        description:
          'Delete a brand. The first call deletes nothing and returns what to confirm; repeat it with confirmed true after the person agrees. Owners and admins only.',
        fields: ['brandId', 'confirmed'],
        required: ['brandId'],
      },
    ],
  },
  {
    executes: 'manage_channel_settings',
    picker: 'action',
    reference: 'the posting time tools',
    operations: [
      {
        value: 'disconnect',
        name: 'disconnect_social_account',
        description:
          'Disconnect a social account from its brand. Published posts stay. The first call changes nothing and lists the scheduled posts that would lose their account; repeat it with confirmed true after the person agrees. Owners and admins only.',
        fields: ['credentialId', 'confirmed'],
        required: ['credentialId'],
      },
      {
        value: 'posting_times',
        name: 'set_posting_times',
        description:
          'Replace the preferred posting times of a social account, or read them when times is left out.',
        fields: ['credentialId', 'times'],
        required: ['credentialId'],
      },
      {
        value: 'post_spacing',
        name: 'set_post_spacing',
        description:
          'Set the recommended gap between posts of a social account, or read it when no value is sent.',
        fields: ['credentialId', 'minimumGapMinutes', 'reset'],
        required: ['credentialId'],
      },
    ],
  },
  {
    executes: 'manage_content_agent',
    picker: 'action',
    reference: 'get_content_agents',
    notes: {
      agentId: 'The id of the content agent, from get_content_agents.',
    },
    operations: [
      {
        value: 'list',
        name: 'get_content_agents',
        description:
          'List the content agents that work for a brand, with their daily budget and video plan. Owners and admins only.',
        fields: ['brandId'],
        required: ['brandId'],
        isReadOnly: true,
      },
      {
        value: 'daily_videos',
        name: 'set_content_agent_daily_videos',
        description:
          'Change how many videos a content agent makes per day, their style and the credits it may use per day. Every video waits for review. Starting or raising daily spend must be confirmed by the person first. Owners and admins only.',
        fields: [
          'brandId',
          'agentId',
          'dailyCreditBudget',
          'videoPreset',
          'videosPerDay',
          'confirmed',
        ],
        required: ['brandId', 'agentId'],
      },
      {
        value: 'pause',
        name: 'pause_content_agent',
        description:
          'Stop a content agent from making more content. Owners and admins only.',
        fields: ['brandId', 'agentId'],
        required: ['brandId', 'agentId'],
      },
    ],
  },
];
