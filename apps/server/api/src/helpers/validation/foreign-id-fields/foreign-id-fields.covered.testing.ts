/**
 * Write-DTO id fields (`Class.property`) that an ownership test proves: with an
 * id of another organization the write is refused and nothing is stored. Each
 * group names the spec that covers it.
 */
export interface CoveredForeignIdFieldGroup {
  /** Path of the spec, from `apps/server/api/src`. The spec must exist. */
  spec: string;
  fields: readonly string[];
}

export const COVERED_FOREIGN_ID_FIELD_GROUPS: readonly CoveredForeignIdFieldGroup[] =
  [
    {
      // The source must be a reference file, and those are looked up in the
      // caller's organization and brand: an image of another organization is
      // refused and no element is stored.
      fields: ['CreateLibraryElementDto.sourceIngredientId'],
      spec: 'collections/library-elements/services/library-elements.service.postgres.spec.ts',
    },
    {
      // The brand is looked up in the caller's organization before the
      // suggestion is read: another organization's brand is not found and no
      // rule changes.
      fields: ['DecideRuleRewriteDto.brandId'],
      spec: 'collections/harness-profiles/services/harness-rule-rewrite.service.spec.ts',
    },
    {
      // The device is looked up among the caller's own live sign-ins: one of
      // another person is not found and stays signed in.
      fields: ['SignOutDeviceDto.deviceId'],
      spec: 'auth/services/auth-devices.postgres.spec.ts',
    },
    {
      // Every account is looked up among the connected ones of the draft's own
      // brand and organization: any other refuses the approval, and neither
      // the draft nor a copy of it is scheduled.
      fields: ['TurboRunActionDto.credentialIds'],
      spec: 'services/turbo-run/turbo-run.service.spec.ts',
    },
    {
      // Every pinned post is looked up as a draft of the prepared brand in the
      // workspace's own organization: a post of another organization is
      // refused and no link is stored.
      fields: ['MintContentPreviewDto.postIds'],
      spec: 'endpoints/admin/warmup-accounts/warmup-previews.service.spec.ts',
    },
    {
      // The original and every picture are looked up inside the caller's
      // organization and brand: one from another organization has no price, so
      // no run can start and nothing is stored.
      fields: [
        'AdMultiplierAvatarDto.imageId',
        'AdMultiplierAvatarDto.voiceId',
        'QuoteAdMultiplierDto.sourceVideoId',
      ],
      spec: 'collections/content-runs/services/ad-multiplier-quote.service.spec.ts',
    },
    {
      // Preview and confirmation require both the conversation and its brand
      // to belong to the organization. An empty audience cannot be stored.
      fields: [
        'ReplyAudienceChoiceDto.brandId',
        'ConfirmedReplyCampaignDto.brandId',
      ],
      spec: 'collections/social-inbox/services/social-reply-campaign.service.spec.ts',
    },
    {
      // The thread must be the member's own, in their organization, and run on
      // the computer that asks: one of another organization is refused and no
      // request is stored.
      fields: ['OpenAgentPermissionRequestDto.threadId'],
      spec: 'collections/agent-threads/services/agent-remote-messages.postgres.spec.ts',
    },
    {
      // The session key must be an MCP session of the named member, and the
      // approval is looked up for that member and checked against the
      // organizations the session may act in: another member's key or an
      // approval of another organization is refused and no key is minted.
      fields: ['CreateMcpApprovalCardSessionDto.apiKeyId'],
      spec: 'collections/mcp-approvals/services/mcp-approval-card-sessions.service.spec.ts',
    },
    {
      // The account is looked up inside the caller's organization and the named
      // brand: a brand or account of another organization is refused and no
      // cadence or slot is stored.
      fields: [
        'BookCalendarSlotDto.brandId',
        'BookCalendarSlotDto.credentialId',
        'CreatePostingCadenceDto.brandId',
        'CreatePostingCadenceDto.credentialId',
        'UpdatePostingCadenceDto.brandId',
        'UpdatePostingCadenceDto.credentialId',
      ],
      spec: 'collections/posting-cadences/services/posting-cadences.service.spec.ts',
    },
    {
      // The source post and the account that posts the follow-up are looked up
      // inside the caller's organization and brand: one from another
      // organization is refused and no follow-up is stored.
      fields: [
        'CreatePostFollowUpDto.destinationCredentialId',
        'CreatePostFollowUpDto.sourcePostId',
        'UpdatePostFollowUpDto.destinationCredentialId',
      ],
      spec: 'collections/post-follow-ups/services/post-follow-ups.service.spec.ts',
    },
    {
      // The character's image is looked up inside the caller's organization
      // and the named brand: a brand of another organization matches no image,
      // so the request is refused and no character is stored.
      fields: ['CreatePersonaFromSheetDto.brandId'],
      spec: 'collections/personas/services/personas.service.spec.ts',
    },
    {
      // The brand is looked up inside the caller's organization: one of
      // another organization makes the character not found, even one open to
      // all brands, and no picture changes.
      fields: [
        'CharacterReferenceBrandDto.brandId',
        'CharacterReferencesDto.brandId',
      ],
      spec: 'collections/personas/services/persona-references.service.spec.ts',
    },
    {
      // Both characters and the brand are looked up inside the caller's
      // organization: a duplicate or brand of another organization is not
      // found and nothing merges.
      fields: ['MergeCharacterDto.brandId', 'MergeCharacterDto.duplicateId'],
      spec: 'collections/personas/controllers/character-lifecycle.http.postgres.spec.ts',
    },
    {
      // The brand is checked against the ones the caller can access in the
      // active organization: one of another organization, or one the member is
      // not assigned to, is refused and no workflow is stored.
      fields: ['MarketplaceInstallDto.brandId'],
      spec: 'marketplace-integration/marketplace-install.service.spec.ts',
    },
    {
      // The sending account is looked up inside the caller's organization and
      // the named brand: a brand or account of another organization is refused,
      // nothing is stored and nothing is sent.
      fields: [
        'CreateDistributionDto.brandId',
        'CreateDistributionDto.credentialId',
      ],
      spec: 'services/distribution/telegram/telegram-distribution.service.spec.ts',
    },
    {
      // An estimate stores nothing. The brand is looked up inside the caller's
      // organization: one of another organization is not found, so its saved
      // default models are never read or quoted.
      fields: ['EstimateGenerationCreditsDto.brandId'],
      spec: 'services/router/media-task-model.service.spec.ts',
    },
    {
      // An estimate stores nothing. The run is looked up inside the caller's
      // organization and the named workflow: one of another organization is
      // not found, so its saved inputs are never read or quoted.
      fields: ['CreditEstimateQueryDto.runId'],
      spec: 'collections/workflows/services/workflow-run-control.service.spec.ts',
    },
    {
      fields: ['CreateVideoDto.sourceVideoId'],
      spec: 'collections/videos/services/source-video-edit.util.spec.ts',
    },
    {
      // The credential is looked up inside the caller's organization before a
      // poll is queued: one of another organization is refused and no job is
      // queued.
      fields: ['TriggerPollingDto.credentialId'],
      spec: 'collections/reply-bot-configs/services/reply-bot-configs.service.spec.ts',
    },
    {
      // The brand a thread client names is checked against the thread by
      // AgentScopeContextService: on a thread it must be the thread's own brand
      // (409 otherwise), and a brand outside the organization is refused (403).
      fields: [
        'AgentInputRequestResponseDto.brandId',
        'AgentThreadScopeBodyDto.brandId',
        'AgentThreadUiActionDto.brandId',
        'AgentWorkObjectActionDto.brandId',
      ],
      spec: 'agent-context/agent-scope-context.service.spec.ts',
    },
    {
      // The credential is looked up inside the caller's organization before
      // any ad platform call: one of another organization is refused with 401.
      fields: [
        'AdsGatewayContextBodyDto.credentialId',
        'AdsGatewayCreateAdDto.credentialId',
        'AdsGatewayCreateAdSetDto.credentialId',
        'AdsGatewayCreateCampaignDto.credentialId',
        'AdsGatewayUpdateAdDto.credentialId',
        'AdsGatewayUpdateAdSetDto.credentialId',
        'AdsGatewayUpdateCampaignDto.credentialId',
        'MetaLibraryDraftDto.credentialId',
      ],
      spec: 'services/ads-gateway/ads-gateway-request-context.service.spec.ts',
    },
    {
      // The assets are looked up inside the connection's organization and
      // brand: one outside it is not found and nothing is created at Meta.
      fields: ['MetaLibraryDraftDto.assetIds'],
      spec: 'services/integrations/meta-ads/services/meta-library-draft.service.spec.ts',
    },
    {
      // The brand is looked up inside the caller's organization before the
      // key is used; a brand of another organization is refused.
      fields: ['GhostConnectDto.brandId'],
      spec: 'services/integrations/ghost/controllers/ghost.controller.spec.ts',
    },
    {
      fields: ['BeehiivConnectDto.brandId'],
      spec: 'services/integrations/beehiiv/controllers/beehiiv.controller.spec.ts',
    },
    {
      // The brand is looked up inside the caller's organization before a
      // Telegram group link is made or an account is verified and saved.
      fields: ['TelegramGroupConnectDto.brandId', 'TelegramVerifyDto.brandId'],
      spec: 'services/integrations/telegram/controllers/telegram-group-connect.controller.spec.ts',
    },
    {
      // The brand is looked up inside the caller's organization before a
      // WhatsApp message or template is sent: a brand of another organization
      // is refused and nothing is sent.
      fields: [
        'WhatsappSendMessageDto.brandId',
        'WhatsappSendTemplateDto.brandId',
      ],
      spec: 'services/integrations/whatsapp/controllers/whatsapp.controller.spec.ts',
    },
    {
      // The ingredient is looked up inside the caller's organization: one of
      // another organization is not found and no card is sent.
      fields: ['DebugDiscordCardDto.ingredientId'],
      spec: 'endpoints/dev/dev.controller.spec.ts',
    },
    {
      // A memory of another organization cannot be pinned to a thread, and the
      // bulk archive is scoped to the caller's organization and user, so a brand
      // of another organization archives nothing.
      fields: [
        'BulkUpdateAgentThreadsDto.brandId',
        'UpdateAgentThreadDto.memoryEntryIds',
      ],
      spec: 'collections/agent-threads/services/agent-threads.service.spec.ts',
    },
    {
      // A brand, campaign, message or content item of another organization is
      // refused and no memory is stored (AgentMemoriesService.createMemory).
      fields: [
        'CreateAgentMemoryDto.brandId',
        'CreateAgentMemoryDto.campaignId',
        'CreateAgentMemoryDto.sourceContentId',
        'CreateAgentMemoryDto.sourceMessageId',
      ],
      spec: 'collections/agent-memories/services/agent-memories.service.spec.ts',
    },
    {
      // A brand of another organization in an ad pack, remix, import, search
      // or launch-prep body is refused before anything is generated, stored or
      // prepared.
      fields: [
        'AdsResearchActionDto.brandId',
        'AdsResearchImportDto.brandId',
        'AdsResearchLaunchPrepDto.brandId',
        'AdsResearchSearchDto.brandId',
      ],
      spec: 'endpoints/ads-research/ads-research.controller.spec.ts',
    },
    {
      // The credential lookup is scoped to the caller's organization, so a
      // credential of another one is not found and no ad network is called.
      fields: [
        'AdsResearchActionDto.credentialId',
        'AdsResearchLaunchPrepDto.credentialId',
      ],
      spec: 'endpoints/ads-research/ads-research.service.spec.ts',
    },
    {
      // Real database, PostsService.create and PostsService.patch with a record
      // of another organization. The persona content plan and the persona
      // publication hand their credential and ingredients to PostsService.create
      // unchanged (persona-publisher.service.spec.ts).
      fields: [
        'GeneratePersonaContentPlanDto.credentialId',
        'PublishPersonaContentDto.ingredientIds',
        'CreatePostDto.brandId',
        'CreatePostDto.campaignId',
        'CreatePostDto.contentRunId',
        'CreatePostDto.credentialId',
        'CreatePostDto.ingredients',
        'CreatePostDto.parentId',
        'CreatePostDto.personaId',
        'CreatePostDto.tags',
        'UpdatePostDto.brandId',
        'UpdatePostDto.campaignId',
        'UpdatePostDto.contentRunId',
        'UpdatePostDto.credentialId',
        'UpdatePostDto.ingredients',
        'UpdatePostDto.parentId',
        'UpdatePostDto.personaId',
        'UpdatePostDto.tags',
      ],
      spec: 'collections/posts/services/post-write-id-ownership.postgres.spec.ts',
    },
    {
      // A Library move against real PostgreSQL: an asset of another
      // organization is refused as not found and left in place, and a target
      // brand of an organization the caller does not belong to is refused
      // with nothing moved.
      fields: [
        'MoveIngredientsToBrandDto.ids',
        'MoveIngredientsToBrandDto.targetBrandId',
      ],
      spec: 'collections/ingredients/services/ingredient-brand-move.service.postgres.spec.ts',
    },
    {
      // The thread of a local CLI turn: the real ownership check refuses a
      // thread of another organization, and the controller runs no tool and
      // keeps no card behind a refusal (agent-tools.controller.scope.spec.ts).
      fields: ['ExecuteAgentToolContextDto.threadId'],
      spec: 'services/agent-orchestrator/agent-local-turn.service.spec.ts',
    },
    {
      // The real BrandAccessService refuses a brand of another organization
      // and nothing is stored or scheduled.
      fields: ['CreateScheduledConversationDto.brandId'],
      spec: 'collections/scheduled-conversations/controllers/scheduled-conversations.controller.spec.ts',
    },
    {
      // Reads only: the preview looks the release up inside the caller's
      // organization, so the id of another organization's release finds no
      // post and nothing is previewed.
      fields: ['PreviewReleasePolicyDto.releaseId'],
      spec: 'collections/post-groups/services/post-group-policy-preview.service.spec.ts',
    },
    {
      // The controller looks the brand and the credential up inside the caller's
      // organization: a brand or credential of another organization is refused
      // and nothing is stored or sent to dev.to.
      fields: ['ConnectDevtoDto.brandId', 'UpdateDevtoArticleDto.credentialId'],
      spec: 'services/integrations/devto/controllers/devto.controller.spec.ts',
    },
    {
      // The controller checks every invited brand against the caller's
      // organization: a brand of another organization is refused with 400 and
      // no invitation is stored.
      fields: ['InviteMemberDto.brandIds'],
      spec: 'collections/organizations/controllers/organizations-members.controller.spec.ts',
    },
    {
      // Library auto-sort reads every named folder and asset inside the
      // caller's organization and brand before it writes: a folder or asset of
      // another organization is skipped, and undo restores and deletes nothing
      // outside it.
      fields: [
        'LibraryAutoSortApplyGroupDto.folderId',
        'LibraryAutoSortApplyGroupDto.ingredientIds',
        'LibraryAutoSortMoveDto.folderId',
        'LibraryAutoSortMoveDto.ingredientIds',
        'LibraryAutoSortUndoDto.createdFolderIds',
      ],
      spec: 'collections/library-auto-sort/services/library-auto-sort.service.spec.ts',
    },
    {
      // The brand is looked up inside the caller's organization before anything
      // is generated: a brand of another organization is refused, never swapped
      // for the caller's own, and no draft is stored or queued.
      fields: ['CreateNewsDraftDto.brandId'],
      spec: 'collections/news-radar/services/news-draft.service.spec.ts',
    },
    {
      // The post is looked up inside the caller's organization and optional
      // brandId: a brand of another organization or another brand matches no
      // post, so the edit is refused with 404 and nothing is changed.
      fields: ['EditPostOnPlatformDto.brandId'],
      spec: 'collections/posts/services/post-platform-edit.service.spec.ts',
    },
    {
      // The named brand is looked up inside the caller's organization: a brand
      // of another organization is not found and no release is created.
      fields: ['CreateArticleDeliveryDto.brandId'],
      spec: 'collections/long-form-deliveries/services/long-form-deliveries.service.spec.ts',
    },
    {
      // The connection is looked up among those the caller signed in to inside
      // their own organization: one of another organization or another person
      // is not found and no link is stored.
      fields: ['ConnectXAccountDto.credentialId'],
      spec: 'services/bot-account-links/bot-account-links.service.spec.ts',
    },
    {
      // Looked up among the X accounts connected in the operator's current
      // organization: any other id is refused and nothing of the save is kept.
      fields: ['UpdatePlatformSettingDto.xMentionCredentialId'],
      spec: 'collections/platform-settings/services/platform-settings.service.spec.ts',
    },
    {
      // Compared with the organization the session is on: any other id is
      // refused with 403 before Stripe or the database is touched.
      fields: ['CreateCheckoutSessionDto.organizationId'],
      spec: 'services/integrations/stripe/controllers/stripe.controller.spec.ts',
    },
  ];

export const COVERED_FOREIGN_ID_FIELDS: readonly string[] =
  COVERED_FOREIGN_ID_FIELD_GROUPS.flatMap((group) => group.fields);
