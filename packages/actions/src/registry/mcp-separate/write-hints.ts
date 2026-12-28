/**
 * The read-only and destructive hints of `/mcp/chatgpt`, for operations and
 * workflows alike.
 *
 * OpenAI's rule: read-only is for "retrieval, computation, or previews that do
 * not modify the environment". A write is destructive for "deletion,
 * overwriting, cancellation, access revocation, or irreversible sends or
 * transactions", in any mode, and not destructive "only for additive writes".
 *
 * So a write that only makes something new is not destructive, and one that can
 * change what already exists is. Spending credits on a new file is an additive
 * write; a bill in somebody else's account is a transaction. `/mcp` and
 * `/mcp/claude` keep their own hints.
 */
import type { ToolAnnotations } from '@genfeedai/mcp-kit';

/** Listed tools that change nothing although their shared hint says they do. */
const READ_ONLY_TOOLS: ReadonlySet<string> = new Set(['get_remix_run']);

/** It keeps the ads it finds, so it is more than a read. */
const STORING_READS: ReadonlySet<string> = new Set([
  'search_public_ad_library',
]);

/** Listed writes that only add, although their shared hint is destructive. */
const ADDITIVE_TOOLS: ReadonlySet<string> = new Set([
  'adapt_post_for_channel',
  'create_ad_remix_workflow',
  'create_article_draft',
  'create_brand_from_website',
  'create_instagram_remix_workflow',
  'create_skill',
  'create_social_reply_draft',
  'draft_brand_voice_profile',
  'duplicate_workflow',
  'export_visual_code_project',
  'find_clip_highlights',
  'fork_skill',
  'generate_3d_model',
  'generate_visual_code',
  'open_storyboard_video_in_editor',
  'recut_clip',
  'retry_visual_code_project',
  'revise_visual_code_project',
  'save_slideshow_as_draft_post',
  'search_public_ad_library',
  'start_brand_interview',
  'track_post_link',
  'translate_post',
  'write_content',
]);

/** Listed writes that can change what exists, or bill an outside account. */
const DESTRUCTIVE_TOOLS: ReadonlySet<string> = new Set([
  'complete_media_upload',
  'create_digital_twin',
  'create_post',
  'dub_video',
  'generate_avatar_video',
  'generate_voiceover',
  'move_assets_to_folder',
  'reorder_character_pictures',
  'restore_assets',
  'save_character',
  'tag_assets',
]);

/**
 * Workflow steps that only read or add. Any other step counts as destructive,
 * so a new one is never understated. Speech, avatar and song steps are left out:
 * they can bill the organization's own provider account.
 */
const ADDITIVE_STEPS: ReadonlySet<string> = new Set([
  'analyticsFeedback',
  'brandContext',
  'brandCover',
  'daily-publishing.resolve',
  'effect-captions',
  'effect-label-composite',
  'effect-split-screen',
  'effect-text-overlay',
  'imageGen',
  'imageGridSplit',
  'lipSync',
  'llm',
  'motionControl',
  'musicSource',
  'newsletterGen',
  'orbitBlockout',
  'postGen',
  'process-trim',
  'promptConstructor',
  'read_knowledge_source',
  'reframe',
  'search_knowledge',
  'separateDialogue',
  'soundOverlay',
  'sourceCorpus',
  'story.compose-film',
  'story.picture-book',
  'story.poster-overlay',
  'story.radio-mix',
  'trendDigest',
  'trendTrigger',
  'videoFrameExtract',
  'videoGen',
  'videoStitch',
  'workflow.collect-output',
]);

export const SEPARATE_WRITE_OVERRIDES: readonly string[] = [
  ...READ_ONLY_TOOLS,
  ...ADDITIVE_TOOLS,
  ...DESTRUCTIVE_TOOLS,
];

type WriteHints = Required<
  Pick<ToolAnnotations, 'destructiveHint' | 'readOnlyHint'>
>;

/** The hints of a listed operation, from its shared hints where those are exact. */
export function separateWriteHints(
  name: string,
  shared: WriteHints,
): WriteHints {
  const readOnlyHint =
    READ_ONLY_TOOLS.has(name) ||
    (shared.readOnlyHint && !STORING_READS.has(name));
  return {
    destructiveHint:
      !readOnlyHint &&
      (DESTRUCTIVE_TOOLS.has(name) ||
        (shared.destructiveHint && !ADDITIVE_TOOLS.has(name))),
    readOnlyHint,
  };
}

/** Whether a workflow step can change what exists, publish or send. */
export function isDestructiveWorkflowStep(actionId: string): boolean {
  return !ADDITIVE_STEPS.has(actionId);
}
