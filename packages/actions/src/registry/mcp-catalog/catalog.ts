import type { McpCatalogToolSpec } from '../../interfaces/mcp-catalog-call.interface';

/**
 * Every merged MCP tool. A merged tool takes `action` plus one `input` object
 * and runs the original tool named for that action; the original tools stay
 * the executors and are never listed. Retired names fail at once and name
 * their replacement.
 */
export const MCP_CATALOG_TOOLS = [
  {
    name: 'check_channel',
    description:
      "Check publishing channels. capabilities lists channels and limits when input is omitted; validate checks input.platform and returns errors/warnings/validationState; readiness lists a brand's connected channels and their health; music searches the Instagram music catalog for a Reel (input.credentialId, optional input.query); connection_status and linkedin_connection report account connections. Read-only.",
    claudeActions: [
      'capabilities',
      'validate',
      'readiness',
      'linkedin_connection',
    ],
    operations: [
      {
        action: 'capabilities',
        executes: 'get_scheduler_capabilities',
        summary:
          'Channel capabilities: caption limits, media rules, publish modes, required settings, status. Pass platform for one channel; omit it to list all.',
      },
      { action: 'validate', executes: 'validate_scheduler_target' },
      { action: 'readiness', executes: 'get_brand_publishing_readiness' },
      { action: 'music', executes: 'search_instagram_music' },
      { action: 'connection_status', executes: 'get_connection_status' },
      {
        action: 'linkedin_connection',
        executes: 'get_linkedin_connection_status',
      },
    ],
  },
  {
    name: 'upload_media',
    description:
      'Upload and organize Library media for the selected brand. request reserves a pending asset and returns uploadUrl, assetId, method and constraints. PUT sends bytes with returned headers; POST_JSON sends localUpload with base64 bytes in localUpload.source.data. Then complete finalizes the upload and returns assetId and any hosted URL; complete with publicImage true also returns a permanent publicUrl for an image that an article uses as its cover or inline image. Uploading does not attach media to anything; publicImage makes that one image publicly readable. make_character saves a completed Library image of the brand (a character sheet or photo) as a character with a handle and label, free; read it back with get_assets type character, which returns its id and pictureAssetIds in order. add_pictures adds Library images to a character, order_pictures puts all its pictures in a new order (the first is the primary) and remove_picture takes one off, never the last; the image stays in the Library. merge_duplicate moves a duplicate into the character that stays, and remove_character deletes one and keeps its pictures in the Library; read character_usage first and tell the person what it returns. remove_picture, merge_duplicate and remove_character change nothing until the person agrees in this conversation and you repeat the call with confirmed true. rename, move (into a folder), tag, trash and restore change up to 50 assets from get_assets per call; folders, new_folder, rename_folder and delete_folder keep the Library folders. trash and delete_folder wait for approval in the Genfeed review inbox; repeat the same call once it is approved. Library actions name the brand with input.brandId when the organization has several; ids outside your organization or that brand fail and are never changed. Read back with get_assets (folderId, sort, q). To delete an asset from the Library use control_release(action=remove_asset); posts that already use it keep it; to move assets to another brand use control_release(action=move_assets).',
    operations: [
      { action: 'request', executes: 'request_media_upload' },
      { action: 'complete', executes: 'complete_media_upload' },
      { action: 'make_character', executes: 'save_character' },
      { action: 'add_pictures', executes: 'add_character_pictures' },
      { action: 'order_pictures', executes: 'reorder_character_pictures' },
      { action: 'remove_picture', executes: 'remove_character_picture' },
      { action: 'character_usage', executes: 'check_character' },
      { action: 'merge_duplicate', executes: 'merge_characters' },
      { action: 'remove_character', executes: 'delete_character' },
      { action: 'rename', executes: 'rename_assets' },
      { action: 'move', executes: 'move_assets_to_folder' },
      { action: 'tag', executes: 'tag_assets' },
      { action: 'trash', executes: 'trash_assets' },
      { action: 'restore', executes: 'restore_assets' },
      { action: 'folders', executes: 'get_library_folders' },
      { action: 'new_folder', executes: 'create_library_folder' },
      { action: 'rename_folder', executes: 'rename_library_folder' },
      { action: 'delete_folder', executes: 'delete_library_folder' },
    ],
  },
  {
    name: 'get_insights',
    description:
      'Read performance: overview (metric hooks for measured opening lines by lever and source post IDs, daily_brief for today’s coaching brief, organic_search for Google Search Console queries, pages, audits and article briefs), content and video analytics, LinkedIn analytics, performance analysis, trends (live topics, niche outliers and recurring caption openings with examples), brand niche news, what worked for the brand, and newsletter subscribers and results. Read-only. To reuse an opening, pass its text as content with the same brandId to save_post(action=post) for review.',
    claudeActions: [
      'overview',
      'content',
      'video',
      'linkedin',
      'performance',
      'trends',
      'news',
      'worked',
    ],
    operations: [
      { action: 'overview', executes: 'get_analytics' },
      { action: 'content', executes: 'get_content_analytics' },
      { action: 'video', executes: 'get_video_analytics' },
      { action: 'linkedin', executes: 'get_linkedin_analytics' },
      { action: 'performance', executes: 'analyze_performance' },
      { action: 'trends', executes: 'get_trends' },
      { action: 'news', executes: 'get_news' },
      { action: 'worked', executes: 'get_what_worked' },
      {
        action: 'newsletter_subscribers',
        executes: 'get_newsletter_subscribers',
      },
      { action: 'newsletter_results', executes: 'get_newsletter_results' },
    ],
  },
  {
    name: 'get_content',
    description:
      'Read posts, scheduled releases, articles, article previews, newsletter issues, and clip and editor video projects (lists, one project, highlights and clip context). Read-only.',
    claudeActions: ['posts', 'release', 'articles', 'article_preview'],
    operations: [
      {
        action: 'posts',
        executes: 'get_posts',
        summary:
          'Read posts: postId for one post; days for the upcoming calendar (paged, with gapDays); otherwise recent posts filtered by executionState, brandId and limit.',
      },
      { action: 'release', executes: 'get_scheduled_release' },
      {
        action: 'articles',
        executes: 'get_articles',
        summary:
          'Read one article by articleId, or search published articles by query, optionally by category; pass exactly one of articleId or query. brandId goes with articleId only; category and limit with query only.',
      },
      {
        action: 'article_preview',
        executes: 'get_article_preview',
        summary:
          'Get an expiring signed preview URL for an owned article; treat it as a bearer credential and never send it to analytics or logs.',
      },
      { action: 'newsletters', executes: 'get_newsletters' },
      { action: 'clip_projects', executes: 'get_clipper_projects' },
      { action: 'clip_project', executes: 'get_clipper_project' },
      { action: 'highlights', executes: 'get_clipper_highlights' },
      {
        action: 'clip_context',
        executes: 'get_clip_context',
        summary:
          "Read a clip before editing it: pass clipperResultId for the clip and the transcript lines around it, or projectId to list that project's clips (exactly one).",
      },
      { action: 'editor_projects', executes: 'get_editor_projects' },
      { action: 'editor_project', executes: 'get_editor_project' },
    ],
  },
  {
    name: 'check_job',
    description:
      'Check an asynchronous job or project: media jobs, 3D renders, coded visual projects, workflow runs. Read-only. A media generation card updates itself, so check a job only when the user asks or the next step needs its file; without cards, poll until it finishes.',
    operations: [
      { action: 'job', executes: 'get_job_status' },
      { action: 'model3d', executes: 'get_model3d' },
      { action: 'visual_code_project', executes: 'get_visual_code_project' },
      { action: 'workflow_run', executes: 'get_workflow_run' },
      { action: 'workflow_status', executes: 'get_workflow_status' },
    ],
  },
  {
    name: 'get_generation_catalog',
    description:
      'Read what generation can do: models and prices, presets, storyboard capabilities, the coded visual catalog and a coded visual quote. Read-only; call before generate_media.',
    operations: [
      {
        action: 'options',
        executes: 'get_generation_options',
        summary:
          'Model catalog and enhancement settings: image/video/music keys are the model of a generation and image-edit keys the model of an edit (voice uses voiceId). With type, adds a Studio credit estimate and the organization balance; never charges or authorizes generation. No modelKey: the model the router picks is priced (image/video need prompt; voice needs text and voiceId). Credits null = unpriced; balance null = unreadable wallet, 0 = empty. With type voice, lists saved voices. For one audio-driven avatar render use type avatar, modelKey heygen/heygen-avatar-6 or heygen/heygen-avatar-6-turbo and duration in seconds. providerEstimateUsd is separate from Genfeed credits (zero with BYOK). Final billing uses rendered duration.',
      },
      { action: 'presets', executes: 'get_presets' },
      {
        action: 'preset',
        executes: 'get_preset',
        summary:
          'Read one preset by key; pass slots on a cinematic short to get the compiled prompt, shot plan, negative prompt and sound spec, then use the compiled prompt to generate.',
      },
      {
        action: 'storyboard_capabilities',
        executes: 'storyboard_run_capabilities',
      },
      { action: 'visual_code_catalog', executes: 'get_visual_code_catalog' },
      {
        action: 'visual_code_quote',
        executes: 'quote_visual_code_generation',
        summary:
          'Quote a visual-code request without spending credits; show the model, inspection uncertainty, formats and maximum credits before requesting approval. A create quote takes input={operation:"create", input:{brandId, ...}}: brandId goes inside the inner input.',
      },
    ],
  },
  {
    name: 'get_knowledge',
    description:
      'Read the knowledge base: search it, list sources, read a source, or check context coverage. Read-only.',
    operations: [
      {
        action: 'search',
        executes: 'search_knowledge',
        summary:
          'Search the brand Knowledge library and return cited passages; exact names and quoted phrases match verbatim, nextCursor pages. Use it before writing anything that must be accurate about the brand.',
      },
      { action: 'sources', executes: 'get_knowledge_sources' },
      { action: 'read', executes: 'read_knowledge_source' },
      {
        action: 'coverage',
        executes: 'get_context_coverage',
        summary:
          'Report whether the context behind an answer is complete, per source family. Call it when a search returns nothing or before claiming something does not exist.',
      },
    ],
  },
  {
    name: 'find_workflows',
    description:
      'Read workflows: list them, templates, the system catalog, runs, or inspect one (the status of a run is read with check_job). Read-only.',
    operations: [
      { action: 'list', executes: 'get_workflows' },
      { action: 'templates', executes: 'get_workflow_templates' },
      { action: 'catalog', executes: 'get_system_workflow_catalog' },
      { action: 'runs', executes: 'get_workflow_runs' },
      { action: 'inspect', executes: 'inspect_workflow' },
    ],
  },
  {
    name: 'get_ads',
    description:
      'Read ad accounts, campaigns, ad groups, creatives, insights and top performers for Meta, Google and TikTok, plus saved public ad discovery and live Meta/TikTok Ad Library keyword search. Read-only. Connected ad accounts need the ads:read scope and an owner, admin or analytics role.',
    operations: [
      { action: 'ads_ad_insights', executes: 'get_ads_ad_insights' },
      { action: 'ads_adset_insights', executes: 'get_ads_adset_insights' },
      { action: 'meta_accounts', executes: 'get_meta_ad_accounts' },
      { action: 'meta_campaigns', executes: 'get_meta_campaigns' },
      { action: 'meta_creatives', executes: 'get_meta_ad_creatives' },
      { action: 'meta_ad_insights', executes: 'get_meta_ad_insights' },
      { action: 'meta_adset_insights', executes: 'get_meta_adset_insights' },
      {
        action: 'meta_campaign_insights',
        executes: 'get_meta_campaign_insights',
      },
      { action: 'meta_compare_campaigns', executes: 'compare_meta_campaigns' },
      { action: 'meta_top_performers', executes: 'get_meta_top_performers' },
      { action: 'google_customers', executes: 'get_google_ads_customers' },
      { action: 'google_campaigns', executes: 'get_google_ads_campaigns' },
      {
        action: 'google_adgroup_insights',
        executes: 'get_google_ads_adgroup_insights',
      },
      {
        action: 'google_campaign_metrics',
        executes: 'get_google_ads_campaign_metrics',
      },
      {
        action: 'google_keywords',
        executes: 'get_google_ads_keyword_performance',
      },
      {
        action: 'google_search_terms',
        executes: 'get_google_ads_search_terms',
      },
      { action: 'tiktok_accounts', executes: 'get_tiktok_ad_accounts' },
      { action: 'tiktok_campaigns', executes: 'get_tiktok_campaigns' },
      { action: 'tiktok_adgroups', executes: 'get_tiktok_adgroups' },
      { action: 'tiktok_ads', executes: 'get_tiktok_ads' },
      {
        action: 'tiktok_campaign_insights',
        executes: 'get_tiktok_campaign_insights',
      },
      {
        action: 'tiktok_top_performers',
        executes: 'get_tiktok_top_performers',
      },
      { action: 'research', executes: 'get_ads_research' },
      { action: 'research_detail', executes: 'get_ad_research_detail' },
      { action: 'discover', executes: 'get_ads_discover' },
      { action: 'search', executes: 'get_ads_search' },
    ],
  },
  {
    name: 'get_workspace',
    description:
      "Read what needs attention: tasks, activity, the inbox, the review queue, stalled items, a prep brief, social conversations and the Genfeed agent's answer to a chat message (chat_reply). Read-only.",
    operations: [
      { action: 'tasks', executes: 'get_tasks' },
      { action: 'task', executes: 'get_task' },
      { action: 'activity', executes: 'get_activity' },
      {
        action: 'inbox',
        executes: 'get_inbox',
        summary:
          'List what waits for review in the workspace inbox: workflow review gates, queued MCP approvals and questions an agent run waits on. Read-only; decisions and answers are made in the app.',
      },
      {
        action: 'review_queue',
        executes: 'get_review_queue',
        summary:
          'List content waiting for review (matches Publishing Approvals for the brand, including workflow gates and MCP approvals); decisions need a person in Genfeed.',
      },
      { action: 'stalled', executes: 'get_stalled_items' },
      { action: 'prep_brief', executes: 'build_prep_brief' },
      { action: 'conversations', executes: 'get_social_conversations' },
      { action: 'conversation', executes: 'get_social_conversation' },
      { action: 'chat_reply', executes: 'get_chat_reply' },
    ],
  },
  {
    name: 'get_context',
    description:
      'Read the account and its brands: profile, credits, usage, organizations, brand context, completeness and scan status. Read-only. Start with action account, then brands.',
    claudeActions: [
      'account',
      'brands',
      'brand_context',
      'brand_completeness',
      'brand_scan_status',
    ],
    operations: [
      {
        action: 'account',
        executes: 'get_account',
        summary:
          'Read profile (user, organization, scoped brand, role, isOnboardingCompleted), credits balance and usage; include selects sections.',
      },
      {
        action: 'brands',
        executes: 'get_brands',
        summary:
          'Read organization brands with name, description and tone. With several brands pass the chosen id as brandId to other tools; never implicitly use the first.',
      },
      {
        action: 'organizations',
        executes: 'get_orgs',
        summary:
          'List member organizations, the active one and brands; with all-organizations consent every other tool must name its organization.',
      },
      {
        action: 'brand_context',
        executes: 'get_brand_context',
        summary:
          'Read brand identity, guidelines, visual kit, voice, strategy, Knowledge and recent posts. Pass contentType and/or platform to also get the writing rules for that kind of copy.',
      },
      { action: 'brand_completeness', executes: 'get_brand_completeness' },
      { action: 'brand_scan_status', executes: 'get_brand_scan_status' },
    ],
  },
  {
    name: 'save_post',
    description:
      'Save content for review. Never publishes or schedules. post saves a reviewable draft from text or media, and with postId edits that draft’s text, title or media in place instead of saving another; article imports reviewed HTML unchanged as an unpublished article draft in the chosen brand; article_update edits an existing article (label, slug, summary, HTML content with inline images, cover image, publication date) without publishing; campaign manages native content campaigns; track_link tracks an already published X post by URL (YouTube is available only in the Genfeed app); newsletter saves a newsletter issue as a draft on the brand’s Issues page; newsletter_update edits an unapproved issue.',
    claudeActions: ['post', 'article', 'article_update'],
    operations: [
      { action: 'post', executes: 'create_post' },
      { action: 'article', executes: 'create_article_draft' },
      { action: 'article_update', executes: 'update_article_draft' },
      { action: 'campaign', executes: 'manage_campaign' },
      { action: 'track_link', executes: 'track_post_link' },
      { action: 'newsletter', executes: 'create_newsletter_draft' },
      { action: 'newsletter_update', executes: 'update_newsletter_draft' },
    ],
  },
  {
    name: 'schedule_release',
    description:
      'Create or update a multi-channel release from prepared text and media. Run check_channel(action=validate) for each channel first. create takes input={release:{...}} for one release or input={releases:[...]} for a batch, never the release fields at the top of input, and saves a draft by default; a scheduled status or date requests future or recurring publishing. When the release is made from a draft you saved earlier with save_post, pass the id of that draft as release.draftPostId: the draft is retired and replaced by the release, so no second copy is left in the library. Without it the draft stays. update changes content, media, recurrence, timing or one target. Scheduling or changing a release never waits in the web approvals queue: the first call changes nothing and returns what to confirm; after the person agrees in this conversation, repeat it with confirmed true in the input. Drafts need no confirmation. follow_up manages delayed quotes, reposts, reshares and Story promotions. Plan X quotes before publication with the source target post ID and a connected X credential from any authorized brand in the same organization. delayMinutes counts from actual publication. List and review the plan before approving with its reviewFingerprint and confirmed true.',
    claudeActions: ['create', 'update'],
    operations: [
      { action: 'create', executes: 'create_scheduled_release' },
      { action: 'update', executes: 'update_scheduled_release' },
      { action: 'follow_up', executes: 'manage_post_follow_up' },
    ],
  },
  {
    name: 'control_release',
    description:
      'Control a release. control requests cancel, reopen (undo a cancel on the same release), pause, resume or publish-now of a scheduled release; publish publishes an owned, reviewed article publicly; edit_post edits a published post on its social network and in Genfeed (LinkedIn, Facebook Pages except videos, Mastodon, Dev.to, Reddit, WordPress, Ghost, Beehiiv, Shopify, Discord, Slack, Telegram, Google Business; refused elsewhere, and YouTube is available only in the Genfeed app), or with localOnly true updates only Genfeed’s stored copy after a manual edit on X, Instagram or another network; remove_post deletes a post from Genfeed, a published one included, with deleteMedia the Library media only it uses, and with deleteOnPlatform the copy on its network first (X, Mastodon and Facebook Pages only, refused elsewhere; without it the network copy stays live); remove_asset deletes one Library asset by assetId (posts that already use it keep it); move_assets moves up to 100 Library assets by assetIds to targetBrandId, which may be a brand of another organization the person belongs to; newsletter_send emails or schedules a newsletter issue to the brand’s subscribers. Review first with get_content, and check_channel(action=validate) before publish-now. publish-now, resume, publish, edit_post, remove_post, remove_asset and move_assets change nothing on the first call: show the person what returns, and after they agree in this conversation repeat it with confirmed true in the input. cancel and pause need no confirmation. newsletter_send takes no confirmed input: it waits in Genfeed until a person approves it there, and nothing is emailed before that. After a delete or a move read back with get_content(action=posts) and get_assets.',
    claudeActions: ['control', 'publish'],
    operations: [
      { action: 'control', executes: 'control_scheduled_release' },
      { action: 'publish', executes: 'publish_article' },
      { action: 'edit_post', executes: 'edit_published_post' },
      { action: 'remove_post', executes: 'delete_post' },
      { action: 'remove_asset', executes: 'delete_asset' },
      { action: 'move_assets', executes: 'move_library_assets' },
      { action: 'newsletter_send', executes: 'send_newsletter' },
    ],
  },
  {
    name: 'manage_knowledge',
    description:
      "Change a brand's Knowledge. capture saves a page, document, feed, media or text and ingests it; assign_purpose changes a source's purpose (Brand Truth, Inspiration, Research) or hides it from retrieval; archive removes a source from retrieval for good; retry requeues a failed ingestion. Name the brand with input.brandId when the organization has several; a call without it is refused with the list.",
    operations: [
      { action: 'capture', executes: 'capture_knowledge' },
      { action: 'assign_purpose', executes: 'assign_knowledge_purpose' },
      { action: 'archive', executes: 'archive_knowledge_source' },
      { action: 'retry', executes: 'retry_knowledge_ingestion' },
    ],
  },
  {
    name: 'manage_ads',
    description:
      'Change ads in a connected Meta ad account. Needs the admin scope and an owner or admin. meta_update_campaign, meta_update_adset and meta_update_ad rename, pause or change a budget. Every change waits for approval. Supply only what changes. Budgets use the account currency and can change live spend. Only PAUSED is accepted as a status; omit it to keep the current delivery. Read the current values first with get_ads. meta_create_draft creates a paused campaign from Library images or videos; ask the user for the goal, sales or traffic, and which special ad category applies before calling it.',
    operations: [
      { action: 'meta_create_draft', executes: 'create_ads_meta_draft' },
      { action: 'meta_update_campaign', executes: 'update_ads_campaign' },
      { action: 'meta_update_adset', executes: 'update_ads_adset' },
      { action: 'meta_update_ad', executes: 'update_ads_ad' },
    ],
  },
  {
    name: 'manage_social',
    description:
      'Work the social inbox. draft_reply saves a reply or DM draft without sending; approve_draft and reject_draft decide a draft; reply and dm publish externally and need approval; assign, tag and resolve organize a conversation.',
    operations: [
      { action: 'draft_reply', executes: 'create_social_reply_draft' },
      { action: 'approve_draft', executes: 'approve_social_draft' },
      { action: 'reject_draft', executes: 'reject_social_draft' },
      { action: 'reply', executes: 'post_social_reply' },
      { action: 'dm', executes: 'send_social_dm' },
      { action: 'assign', executes: 'assign_social_conversation' },
      { action: 'tag', executes: 'tag_social_conversation' },
      { action: 'resolve', executes: 'mark_social_conversation_resolved' },
    ],
  },
  {
    name: 'manage_skill',
    description:
      'Manage skills. create, fork, publish, rollback and archive change a skill; export reads its instructions when allowed; verify_pro checks a Skills Pro receipt and lists the skills it grants; install_pro installs one entitled pack after approval.',
    operations: [
      { action: 'create', executes: 'create_skill' },
      { action: 'fork', executes: 'fork_skill' },
      { action: 'publish', executes: 'publish_skill' },
      { action: 'rollback', executes: 'rollback_skill' },
      { action: 'archive', executes: 'archive_skill' },
      { action: 'export', executes: 'export_skill' },
      { action: 'verify_pro', executes: 'verify_skills_pro_entitlement' },
      { action: 'install_pro', executes: 'install_skills_pro_skill' },
    ],
  },
  {
    name: 'generate_text',
    description:
      'Write copy for a brand. content writes a post or article draft and saves it (to reword that post later, edit it with save_post(action=post) and its postId, do not generate again); turbo runs a batch and needs approval; repurpose turns an existing post, or a post imported from a connected brand account (sourcePostId), into new ones; translate saves an existing post (postId) as one draft per language; enhance rewrites a prompt before media generation. Pass brandId. Saved drafts are never published.',
    operations: [
      { action: 'content', executes: 'generate_content' },
      { action: 'turbo', executes: 'generate_turbo_content' },
      { action: 'repurpose', executes: 'repurpose_post' },
      { action: 'translate', executes: 'translate_post' },
      { action: 'enhance', executes: 'enhance_prompt' },
    ],
  },
  {
    name: 'generate_media',
    description:
      'Generate and transform media; renders spend credits or bill a connected provider, so check get_generation_catalog first. The returned card follows the job in place; without cards, poll check_job until the job ends. brief shows the brief for a video or image before anything renders and renders nothing; media makes an image, avatar, voice or music, or one video clip (a video of more than one clip is a plan: use plan_video, because a further clip of a piece with no approved plan is refused); sourceVideoId edits that owned Library video and preserves its length and aspect ratio, while videoReferences borrow motion; versions shows the versions made from a brief as one card; transform edits media, including SAM 3 image segmentation, video object tracking, masks and cutouts (segment_image, segment_video) and Mirelo frame-synchronized sound effects (video_sfx), use maximumCredits 0 to quote, then the approved cap for Genfeed credits, or omit for your fal key; model_3d makes a 3D model; visual_code, visual_code_revise, visual_code_retry, visual_code_export and visual_code_cancel run custom motion graphics and Three.js 3D scenes through Remotion; plan_video (also for one continuous take, as a plan with one shot), plan_slideshow and plan_long_form plan a piece and start_video, start_slideshow and start_long_form run the approved plan; plan_versions prices versions of a finished ad or video in other languages and with other people, and collects them; start_versions makes them at the accepted price.',
    operations: [
      { action: 'brief', executes: 'propose_brief' },
      { action: 'media', executes: 'generate' },
      { action: 'versions', executes: 'show_versions' },
      { action: 'transform', executes: 'transform_media' },
      { action: 'model_3d', executes: 'render_3d' },
      { action: 'visual_code', executes: 'generate_visual_code' },
      { action: 'visual_code_revise', executes: 'revise_visual_code_project' },
      { action: 'visual_code_retry', executes: 'retry_visual_code_project' },
      { action: 'visual_code_export', executes: 'export_visual_code_project' },
      { action: 'visual_code_cancel', executes: 'cancel_visual_code_project' },
      { action: 'plan_video', executes: 'storyboard_video' },
      { action: 'start_video', executes: 'start_storyboard_video' },
      { action: 'plan_versions', executes: 'ad_versions' },
      { action: 'start_versions', executes: 'start_ad_versions' },
      { action: 'plan_slideshow', executes: 'storyboard_slideshow' },
      {
        action: 'start_slideshow',
        executes: 'start_storyboard_slideshow',
      },
      { action: 'plan_long_form', executes: 'storyboard_long_form' },
      {
        action: 'start_long_form',
        executes: 'start_storyboard_long_form',
      },
    ],
  },
  {
    name: 'setup_brand',
    description:
      "Set a brand up. onboard creates a brand from a URL or details; interview_start, interview_answer and interview_skip run the brand interview; connect_account and connect_oauth link a social account; brand_kit manages the kit: the brand name, visual identity, writing voice and strategy sections, saving a standing brand rule the person states, and approving the draft (input.action picks what); brand_settings changes the handle, description, active state and default models or deletes it (owner or admin, brand-settings:write); channel_settings disconnects a connected channel or reads and replaces its posting times (input.action picks what); content_agent lists the brand's content agents, sets an agent's daily budget and daily videos, or pauses it (owner or admin, input.action picks what); voice_draft and voice_save draft and save the brand voice; generation_settings sets the brand defaults for generation.",
    claudeActions: [
      'onboard',
      'interview_start',
      'interview_answer',
      'interview_skip',
    ],
    operations: [
      { action: 'onboard', executes: 'onboard_brand' },
      { action: 'interview_start', executes: 'start_brand_interview' },
      { action: 'interview_answer', executes: 'submit_brand_interview_answer' },
      { action: 'interview_skip', executes: 'skip_brand_interview_question' },
      { action: 'connect_account', executes: 'connect_social_account' },
      { action: 'connect_oauth', executes: 'initiate_oauth_connect' },
      { action: 'brand_kit', executes: 'manage_brand_kit' },
      { action: 'brand_settings', executes: 'manage_brand_settings' },
      { action: 'channel_settings', executes: 'manage_channel_settings' },
      { action: 'content_agent', executes: 'manage_content_agent' },
      { action: 'voice_draft', executes: 'draft_brand_voice_profile' },
      { action: 'voice_save', executes: 'save_brand_voice_profile' },
      { action: 'generation_settings', executes: 'set_generation_settings' },
    ],
  },
  {
    name: 'find_inspiration',
    description:
      'Fetch outside content to learn from. instagram and instagram_detail read Instagram inspiration for a brand; x_posts and x_account_activity read X posts and the activity of an account. Each call spends provider credits, so say what it costs before calling.',
    operations: [
      { action: 'instagram', executes: 'fetch_instagram_inspiration' },
      {
        action: 'instagram_detail',
        executes: 'fetch_instagram_inspiration_detail',
      },
      { action: 'x_posts', executes: 'fetch_x_posts' },
      { action: 'x_account_activity', executes: 'fetch_x_account_activity' },
    ],
  },
  {
    name: 'save_remix',
    description:
      'Prepare a remix without generating anything. import_source imports a public X, Instagram or TikTok post as a source and needs approval; import_ad copies a public ad from get_ads research into the Library to reverse into a storyboard, and needs approval; concept saves a remix concept from an imported source; concept_update edits it at the expected revision; attach_source picks the Library video to analyze; storyboard_remix saves a storyboard remix.',
    operations: [
      { action: 'import_source', executes: 'import_source_post' },
      { action: 'import_ad', executes: 'import_research_ad' },
      { action: 'concept', executes: 'create_remix_concept' },
      { action: 'concept_update', executes: 'update_remix_concept' },
      { action: 'attach_source', executes: 'attach_remix_analysis_source' },
      { action: 'storyboard_remix', executes: 'create_storyboard_remix' },
    ],
  },
  {
    name: 'run_remix',
    description:
      'Run a saved remix. quote saves a price quote for a revision without starting it; start runs the exact quote after approval and spends credits; control cancels or resumes a video or avatar run (input.action is cancel or resume); replace_character swaps a storyboard character; status reads the run, its revision, quotes and artifacts and is safe to repeat.',
    operations: [
      { action: 'quote', executes: 'quote_remix_generation' },
      { action: 'start', executes: 'start_remix_generation' },
      { action: 'control', executes: 'control_remix_generation' },
      { action: 'replace_character', executes: 'replace_storyboard_character' },
      { action: 'status', executes: 'get_remix_run' },
    ],
  },
  {
    name: 'run_video_project',
    description:
      'Start and change clip and editor projects. analyze starts a clip project from a Library video and finds its highlights for free; run cuts the chosen highlights into clips (avatar clips are held per second and settle to the rendered length); recut moves a finished clip to a new start and end; editor_draft opens clips in the video editor; render exports an editor project. Read projects with get_content.',
    operations: [
      { action: 'analyze', executes: 'analyze_clipper_project' },
      { action: 'run', executes: 'run_clipper' },
      { action: 'recut', executes: 'edit_clip' },
      { action: 'editor_draft', executes: 'open_in_editor' },
      { action: 'render', executes: 'start_editor_render' },
    ],
  },
  {
    name: 'manage_workflow',
    description:
      'Change workflows. create saves one; duplicate copies one without touching the source; install adds a system workflow to the workspace; schedule turns its schedule on or off; execute runs it and spends credits, so inspect it first with find_workflows; create_ad_remix and create_instagram_remix build a remix workflow from a source ad or Instagram post.',
    operations: [
      { action: 'create', executes: 'create_workflow' },
      { action: 'duplicate', executes: 'duplicate_workflow' },
      { action: 'install', executes: 'install_system_workflow' },
      { action: 'schedule', executes: 'set_workflow_schedule' },
      { action: 'execute', executes: 'execute_workflow' },
      { action: 'create_ad_remix', executes: 'create_ad_remix_workflow' },
      {
        action: 'create_instagram_remix',
        executes: 'create_instagram_remix_workflow',
      },
    ],
  },
  {
    name: 'manage_workspace',
    description:
      'Work in the workspace. new_task records a task and task updates, comments on or completes one; neither starts work. new_chat opens a conversation with the Genfeed agent and chat_message starts its turn, which uses credits; read the answer with get_workspace(action=chat_reply). organization reads or changes the organization settings an owner or admin edits in Settings (input.action read or update); it needs the organization-settings:write scope and an owner or admin role.',
    operations: [
      { action: 'new_task', executes: 'create_task' },
      { action: 'organization', executes: 'manage_organization_settings' },
      { action: 'task', executes: 'manage_task' },
      { action: 'new_chat', executes: 'create_chat' },
      { action: 'chat_message', executes: 'send_chat_message' },
    ],
  },
] as const satisfies readonly McpCatalogToolSpec[];

export type McpCatalogToolName = (typeof MCP_CATALOG_TOOLS)[number]['name'];
