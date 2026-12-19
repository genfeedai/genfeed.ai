import { AGENT_RESULT_MODAL_PARAM } from './agent-result-modal.constant';
import { APP_ROUTES } from './routes.constant';

/**
 * The query parameter that holds the creative project open beside a
 * conversation, as `<tool>:<project id>`.
 */
export const CREATIVE_TOOL_PARAM = 'tool';

/** The creative tools that open beside a conversation, and their own pages. */
export const CREATIVE_TOOL_ROUTES = {
  clipper: APP_ROUTES.STUDIO.CLIPPER,
  editor: APP_ROUTES.STUDIO.EDITOR,
  motion: APP_ROUTES.STUDIO.MOTION,
} as const;

export type CreativeTool = keyof typeof CREATIVE_TOOL_ROUTES;

export interface CreativeToolProject {
  projectId: string;
  tool: CreativeTool;
}

export function isCreativeTool(value: string): value is CreativeTool {
  return Object.keys(CREATIVE_TOOL_ROUTES).includes(value);
}

/** Whether a URL path is a conversation's page, with or without its scope. */
export function isConversationPathname(
  pathname: string | null | undefined,
): boolean {
  const segments = pathname?.split('/').filter(Boolean) ?? [];
  const root = APP_ROUTES.AGENT.ROOT.slice(1);

  return segments[0] === root || segments[2] === root;
}

/** `null` for anything but a known tool and a project id. */
export function parseCreativeToolParam(
  value: string | null | undefined,
): CreativeToolProject | null {
  const separator = value?.indexOf(':') ?? -1;
  if (!value || separator === -1) {
    return null;
  }
  const tool = value.slice(0, separator);
  const projectId = value.slice(separator + 1);

  return isCreativeTool(tool) && projectId ? { projectId, tool } : null;
}

/**
 * `searchString` with the project open beside the conversation, or closed. An
 * open result would cover the tool, so opening a project closes it.
 */
export function withCreativeToolParam(
  searchString: string,
  project: CreativeToolProject | null,
): string {
  const params = new URLSearchParams(searchString);
  if (project) {
    params.delete(AGENT_RESULT_MODAL_PARAM);
    params.set(CREATIVE_TOOL_PARAM, `${project.tool}:${project.projectId}`);
  } else {
    params.delete(CREATIVE_TOOL_PARAM);
  }

  return params.toString();
}

/** The tool's own page for the project, without the org and brand. */
export function getCreativeToolPath({
  projectId,
  tool,
}: CreativeToolProject): string {
  return `${CREATIVE_TOOL_ROUTES[tool]}/${encodeURIComponent(projectId)}`;
}
