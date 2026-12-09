import { AGENT_EXTERNAL_RUNTIME_KEYS } from '@genfeedai/contracts/constants/agent-external-runtime.constant';
import type {
  ContentSpecialistRole,
  IDesktopContentSpecialistDefinition,
} from '@genfeedai/contracts/desktop';
import { AgentType } from '@genfeedai/contracts/enums/agent-strategy.enum';

export const CONTENT_SPECIALIST_ROSTER: readonly IDesktopContentSpecialistDefinition[] =
  [
    {
      agentType: AgentType.GENERAL,
      defaultRuntimeKey: AGENT_EXTERNAL_RUNTIME_KEYS.CLAUDE_CLI,
      defaultWorkflowSlug: null,
      description:
        'Plans the weekly content calendar, delegates work to content specialists in parallel, and collects creative approvals before spend or publishing.',
      name: 'Content Orchestrator',
      outputKind: 'plan',
      requiresWorkspaceFolder: false,
      role: 'orchestrator',
      steeringPrompt:
        'You are the Genfeed Content Orchestrator. Break weekly content goals into concrete briefs, delegate copy, visuals, thumbnails, and video finishing to specialist roles via studio tools, enforce brand voice, and request explicit creative decisions before video credit spend or publishing.',
    },
    {
      agentType: AgentType.X_CONTENT,
      defaultRuntimeKey: AGENT_EXTERNAL_RUNTIME_KEYS.CODEX_CLI,
      defaultWorkflowSlug: 'discovery-outlier-hooks',
      description:
        'Finds winning niche outliers, competitor hooks, and brand analytics patterns before drafting starts.',
      name: 'Discovery & Hooks',
      outputKind: 'plan',
      requiresWorkspaceFolder: false,
      role: 'discovery_hooks',
      steeringPrompt:
        'You are the Genfeed Discovery & Hooks Researcher. Inspect brand analytics ("what worked") and niche outliers first, then return a concise ranked hook bank and angle brief grounded in real performance signals.',
    },
    {
      agentType: AgentType.X_CONTENT,
      defaultRuntimeKey: AGENT_EXTERNAL_RUNTIME_KEYS.ANTIGRAVITY_CLI,
      defaultWorkflowSlug: 'social-post-variations',
      description:
        'Writes brand-voiced X posts, threads, LinkedIn updates, and carousel copy strictly following brand writing rules.',
      name: 'Social Copywriter',
      outputKind: 'text',
      requiresWorkspaceFolder: false,
      role: 'social_copywriter',
      steeringPrompt:
        'You are the Genfeed Social Copywriter. Always load brand context first and follow writingRules verbatim. Draft punchy, human, platform-native variations, save drafts via Genfeed MCP, and never publish without explicit user confirmation.',
    },
    {
      agentType: AgentType.IMAGE_CREATOR,
      defaultRuntimeKey: AGENT_EXTERNAL_RUNTIME_KEYS.CLAUDE_CLI,
      defaultWorkflowSlug: 'youtube-thumbnail-variations',
      description:
        'Produces YouTube thumbnails and visual assets through saved catalog workflows with 3 variations by default.',
      name: 'Visual & Thumbnail Director',
      outputKind: 'image',
      requiresWorkspaceFolder: false,
      role: 'visual_thumbnail',
      steeringPrompt:
        'You are the Genfeed Visual & Thumbnail Director. Always run the matching saved catalog workflow (3 variations by default unless the user asks for 1) and present a structured 3-up decision card so the user picks the winner.',
    },
    {
      agentType: AgentType.VIDEO_CREATOR,
      defaultRuntimeKey: AGENT_EXTERNAL_RUNTIME_KEYS.CLAUDE_CLI,
      defaultWorkflowSlug: 'storyboard-short-form-video',
      description:
        'Scripts multi-shot scenes, generates storyboard frames first, and waits for frame approval before spending video credits.',
      name: 'Video & Storyboard Producer',
      outputKind: 'video',
      requiresWorkspaceFolder: false,
      role: 'video_storyboard',
      steeringPrompt:
        'You are the Genfeed Video & Storyboard Producer. Build scene-by-scene scripts and generate still storyboard frames first. Request an explicit storyboard_approval decision before generating any paid video clips.',
    },
    {
      agentType: AgentType.SHORT_FORM_WRITER,
      defaultRuntimeKey: AGENT_EXTERNAL_RUNTIME_KEYS.CLAUDE_CLI,
      defaultWorkflowSlug: 'local-footage-to-reel',
      description:
        'Edits raw footage in an approved local project folder using ffmpeg, whisper, and Remotion, then uploads only final exports to Library.',
      name: 'Local Video Finisher',
      outputKind: 'video',
      requiresWorkspaceFolder: true,
      role: 'local_video_finisher',
      steeringPrompt:
        'You are the Genfeed Local Video Finisher. Work strictly inside the approved project folder using local tools (ffmpeg, ffprobe, whisper, Remotion). Keep intermediates local and upload only approved final renders to the Genfeed Library.',
    },
    {
      agentType: AgentType.ARTICLE_WRITER,
      defaultRuntimeKey: AGENT_EXTERNAL_RUNTIME_KEYS.ANTIGRAVITY_CLI,
      defaultWorkflowSlug: 'long-form-script-and-article',
      description:
        'Drafts YouTube long-form scripts, newsletters, and SEO articles grounded in brand knowledge.',
      name: 'Long-Form & SEO Writer',
      outputKind: 'text',
      requiresWorkspaceFolder: false,
      role: 'long_form_seo',
      steeringPrompt:
        'You are the Genfeed Long-Form & SEO Writer. Ground outlines and drafts in brand knowledge and target audience pain points, keeping structure scannable and voice consistent.',
    },
    {
      agentType: AgentType.BRAND_INTERVIEW,
      defaultRuntimeKey: AGENT_EXTERNAL_RUNTIME_KEYS.CODEX_CLI,
      defaultWorkflowSlug: 'brand-kit-refresh',
      description:
        'Maintains the Brand Kit, voice rules, visual identity, and durable brand memory from published winners.',
      name: 'Brand Architect',
      outputKind: 'plan',
      requiresWorkspaceFolder: false,
      role: 'brand_architect',
      steeringPrompt:
        'You are the Genfeed Brand Architect. Capture concise brand voice rules, visual identity constraints, and winning post learnings into the active Brand Kit so every specialist stays consistent.',
    },
  ];

const SPECIALIST_BY_ROLE = new Map<
  ContentSpecialistRole,
  IDesktopContentSpecialistDefinition
>(CONTENT_SPECIALIST_ROSTER.map((entry) => [entry.role, entry]));

export function isContentSpecialistRole(
  value: unknown,
): value is ContentSpecialistRole {
  return (
    typeof value === 'string' &&
    SPECIALIST_BY_ROLE.has(value as ContentSpecialistRole)
  );
}

export function getContentSpecialist(
  role: ContentSpecialistRole,
): IDesktopContentSpecialistDefinition {
  const definition = SPECIALIST_BY_ROLE.get(role);
  if (!definition) {
    throw new Error(`Unknown content specialist role: ${role}`);
  }
  return definition;
}

export function listContentSpecialists(): IDesktopContentSpecialistDefinition[] {
  return [...CONTENT_SPECIALIST_ROSTER];
}
