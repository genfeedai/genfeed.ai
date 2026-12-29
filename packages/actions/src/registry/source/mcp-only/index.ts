import type { SourceTool } from '../../../interfaces/source-tool.interface';
import { MCP_AD_VERSIONS_TOOLS } from './ad-versions.tools';
import { MCP_ADMIN_TOOLS } from './admin.tools';
import { MCP_ADS_TOOLS } from './ads.tools';
import { MCP_ADS_RESEARCH_TOOLS } from './ads-research.tools';
import { MCP_AGENT_CONTROL_TOOLS } from './agent-control.tools';
import { MCP_ANALYTICS_TOOLS } from './analytics.tools';
import { MCP_BRAND_KIT_TOOLS } from './brand-kit.tools';
import { MCP_CAMPAIGN_TOOLS } from './campaign.tools';
import { MCP_CHARACTER_TOOLS } from './character.tools';
import { MCP_CLIP_TOOLS } from './clipper.tools';
import { MCP_CONTENT_TOOLS } from './content.tools';
import { MCP_CONTENT_CAMPAIGN_TOOLS } from './content-campaign.tools';
import { MCP_DISCOVERY_TOOLS } from './discovery.tools';
import { MCP_EDITOR_TOOLS } from './editor.tools';
import { MCP_GENERATION_TOOLS } from './generation.tools';
import { MCP_MODELS3D_TOOLS } from './models3d.tools';
import { MCP_ONBOARDING_TOOLS } from './onboarding.tools';
import { MCP_OPERATOR_TOOLS } from './operator.tools';
import { MCP_OTHER_TOOLS } from './other.tools';
import { MCP_OWNER_SETTINGS_TOOLS } from './owner-settings.tools';
import { MCP_PRESET_TOOLS } from './presets.tools';
import { MCP_REMIX_TOOLS } from './remix.tools';
import { MCP_SCHEDULER_TOOLS } from './scheduler.tools';
import { MCP_SKILLS_PRO_TOOLS } from './skills-pro.tools';
import { MCP_SOCIAL_TOOLS } from './social.tools';
import { MCP_STORYBOARD_CAPABILITY_TOOLS } from './storyboard-capabilities.tools';
import { MCP_STORYBOARD_VIDEO_TOOLS } from './storyboard-video.tools';
import { MCP_WORKFLOW_TOOLS } from './workflow.tools';
import { MCP_WORKSPACE_TOOLS } from './workspace.tools';

export const MCP_ONLY_TOOLS: SourceTool[] = [
  ...MCP_GENERATION_TOOLS,
  ...MCP_ANALYTICS_TOOLS,
  ...MCP_BRAND_KIT_TOOLS,
  ...MCP_CONTENT_TOOLS,
  ...MCP_CHARACTER_TOOLS,
  ...MCP_CONTENT_CAMPAIGN_TOOLS,
  ...MCP_DISCOVERY_TOOLS,
  ...MCP_OTHER_TOOLS,
  ...MCP_ONBOARDING_TOOLS,
  ...MCP_WORKFLOW_TOOLS,
  ...MCP_SOCIAL_TOOLS,
  ...MCP_ADMIN_TOOLS,
  ...MCP_OPERATOR_TOOLS,
  ...MCP_AGENT_CONTROL_TOOLS,
  ...MCP_ADS_TOOLS,
  ...MCP_AD_VERSIONS_TOOLS,
  ...MCP_ADS_RESEARCH_TOOLS,
  ...MCP_CAMPAIGN_TOOLS,
  ...MCP_CLIP_TOOLS,
  ...MCP_EDITOR_TOOLS,
  ...MCP_SCHEDULER_TOOLS,
  ...MCP_REMIX_TOOLS,
  ...MCP_MODELS3D_TOOLS,
  ...MCP_PRESET_TOOLS,
  ...MCP_STORYBOARD_CAPABILITY_TOOLS,
  ...MCP_STORYBOARD_VIDEO_TOOLS,
  ...MCP_SKILLS_PRO_TOOLS,
  ...MCP_WORKSPACE_TOOLS,
  ...MCP_OWNER_SETTINGS_TOOLS,
];
