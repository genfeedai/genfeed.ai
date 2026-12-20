export interface SkillExecutionContext {
  organizationId: string;
  brandId: string;
  brandVoice: string;
  /**
   * Set when the brand's own rules could not be read and the default style was
   * used. The executor marks the draft as needing review.
   */
  brandRulesNotice?: string;
  platforms: string[];
  memory?: Record<string, unknown>;
  /** The acting user of the workflow run; brand access is checked for them. */
  userId?: string;
}

/** The context a handler runs with: who pays, and which run this is. */
export interface SkillRunContext extends SkillExecutionContext {
  userId: string;
  /** The same when the same step runs again, so it is charged once. */
  workloadId: string;
}

export interface GeneratedContent {
  type: string;
  content: string;
  mediaUrls?: string[];
  platforms: string[];
  metadata: Record<string, unknown>;
  skillSlug: string;
  confidence?: number;
}

export interface GeneratedContentInput {
  type: string;
  content: string;
  mediaUrls?: string[];
  platforms?: string[];
  metadata?: Record<string, unknown>;
  confidence?: number;
}

export interface SkillExecutionResult {
  draft: GeneratedContent;
  duration: number;
  executionId: string;
}

export interface SkillHandler {
  execute(
    context: SkillRunContext,
    params: Record<string, unknown>,
  ): Promise<GeneratedContent>;
}
