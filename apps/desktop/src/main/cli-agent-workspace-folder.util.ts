import type { DesktopCliAgentRuntimeDefinition } from './cli-agent-runtime.constants';
import { DesktopCliAgentRequestError } from './cli-agent-runtime-request.util';
import {
  isWorkspaceAgentPlatformSupported,
  resolveWorkspaceAgentFolder,
  WorkspaceAgentError,
} from './workspace-agent.util';

export interface CliAgentWorkspaceFolderOptions {
  /**
   * Native confirmation for a project folder (first use, remembered after).
   * Without it a workspace session cannot start.
   */
  confirmWorkspaceFolder?: (folder: string) => Promise<boolean>;
  /** Overrides the home directory and platform (tests). */
  homeDir?: string;
  platform?: NodeJS.Platform;
  /** Directories a project folder may never be or contain. */
  protectedDirs?: readonly string[];
  /** Private directory under the Electron userData dir. */
  workDir: string;
}

/**
 * A workspace session starts only where the operating system can confine
 * the shell to the folder, for a folder the user confirmed. Anything short
 * of that refuses the turn instead of running it without the boundary.
 */
export async function confirmCliAgentWorkspaceFolder(
  requested: string,
  runtime: DesktopCliAgentRuntimeDefinition,
  options: CliAgentWorkspaceFolderOptions,
): Promise<string> {
  if (runtime.provider !== 'claude') {
    throw new DesktopCliAgentRequestError(
      `Working in a project folder is only available with Claude Code. ${runtime.label} turns have no access to this computer.`,
    );
  }

  if (!isWorkspaceAgentPlatformSupported(options.platform)) {
    throw new DesktopCliAgentRequestError(
      'Working in a project folder needs the Claude Code sandbox, which is not available on this operating system. The turn was not started.',
    );
  }

  let folder: string;
  try {
    folder = resolveWorkspaceAgentFolder(requested, {
      homeDir: options.homeDir,
      protectedDirs: [options.workDir, ...(options.protectedDirs ?? [])],
    });
  } catch (error) {
    if (error instanceof WorkspaceAgentError) {
      throw new DesktopCliAgentRequestError(error.message);
    }
    throw error;
  }

  const isConfirmed = options.confirmWorkspaceFolder
    ? await options.confirmWorkspaceFolder(folder)
    : false;
  if (!isConfirmed) {
    throw new DesktopCliAgentRequestError(
      'Genfeed was not allowed to work in that folder.',
    );
  }

  return folder;
}
