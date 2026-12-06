import { GENFEED_MCP_TOKEN_ENV_VAR } from './cli-agent-runtime.constants';
import { buildDesktopToolPath } from './local-tools.util';
import { buildWorkspaceAgentEnvironment } from './workspace-agent.util';

/**
 * The environment a CLI agent process starts with. A workspace session hands
 * it to shell commands, so it gets an allowlist, not a copy of ours.
 */
export function buildCliAgentLaunchEnvironment(
  workspaceFolder: string | null,
  source: NodeJS.ProcessEnv = process.env,
): NodeJS.ProcessEnv {
  const environment: NodeJS.ProcessEnv = {
    ...source,
    PATH: buildDesktopToolPath(),
  };
  if (workspaceFolder) {
    const allowed = buildWorkspaceAgentEnvironment(
      source,
      buildDesktopToolPath(),
    );
    for (const key of Object.keys(environment)) {
      if (!(key in allowed)) {
        delete environment[key];
      }
    }
    Object.assign(environment, allowed);
  }
  delete environment.ELECTRON_RUN_AS_NODE;
  delete environment[GENFEED_MCP_TOKEN_ENV_VAR];
  return environment;
}
