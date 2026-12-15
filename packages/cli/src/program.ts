import { Command } from 'commander';
import { adminCommand } from '@/commands/admin/index';
import { authCommand } from '@/commands/auth';
import { balanceCommand } from '@/commands/balance';
import { brandsCommand } from '@/commands/brands';
import { chatCommand } from '@/commands/chat';
import { configCommand } from '@/commands/config';
import { connectCommand } from '@/commands/connect';
import { creditsCommand } from '@/commands/credits';
import { editCommand } from '@/commands/edit';
import { estimateCommand } from '@/commands/estimate';
import { generateCommand } from '@/commands/generate/index';
import { hostCommand } from '@/commands/host/index';
import { insightsCommand } from '@/commands/insights';
import { jobCommand } from '@/commands/job';
import { keysCommand } from '@/commands/keys';
import { libraryCommand } from '@/commands/library';
import { loginCommand } from '@/commands/login';
import { logoutCommand } from '@/commands/logout';
import { organizationsCommand } from '@/commands/organizations';
import { performanceCommand } from '@/commands/performance';
import { postsCommand } from '@/commands/posts';
import { profileCommand } from '@/commands/profile';
import { publishCommand } from '@/commands/publish';
import { scheduleCommand } from '@/commands/schedule';
import { signupCommand } from '@/commands/signup';
import { skillCommand } from '@/commands/skill';
import { statusCommand } from '@/commands/status';
import { templateCommand } from '@/commands/template';
import { threadsCommand } from '@/commands/threads';
import { toolsCommand } from '@/commands/tools';
import { turboCommand } from '@/commands/turbo';
import { whoamiCommand } from '@/commands/whoami';
import { workflowCommand } from '@/commands/workflow';
import cliPackage from '../package.json';

export type LaunchMode = 'command' | 'help' | 'tui';

export interface LaunchModeInput {
  hasArguments: boolean;
  stdinIsTTY: boolean;
  stdoutIsTTY: boolean;
}

export function resolveLaunchMode(input: LaunchModeInput): LaunchMode {
  if (input.hasArguments) {
    return 'command';
  }

  return input.stdinIsTTY && input.stdoutIsTTY ? 'tui' : 'help';
}

export function createProgram(): Command {
  return (
    new Command()
      .name('gf')
      .description('The Genfeed terminal content workspace')
      .version(cliPackage.version)
      // Root options stop at the subcommand name, so a subcommand's own
      // `--version <pin>` (admin pricing approve, skill) is not read as `gf --version`.
      .enablePositionalOptions()
      .addCommand(adminCommand)
      .addCommand(authCommand)
      .addCommand(loginCommand)
      .addCommand(signupCommand)
      .addCommand(logoutCommand)
      .addCommand(whoamiCommand)
      .addCommand(keysCommand)
      .addCommand(organizationsCommand)
      .addCommand(brandsCommand)
      .addCommand(generateCommand)
      .addCommand(editCommand)
      .addCommand(balanceCommand)
      .addCommand(estimateCommand)
      .addCommand(creditsCommand)
      .addCommand(statusCommand)
      .addCommand(jobCommand)
      .addCommand(chatCommand)
      .addCommand(threadsCommand)
      .addCommand(workflowCommand)
      .addCommand(publishCommand)
      .addCommand(libraryCommand)
      .addCommand(profileCommand)
      .addCommand(turboCommand)
      .addCommand(templateCommand)
      .addCommand(insightsCommand)
      .addCommand(scheduleCommand)
      .addCommand(skillCommand)
      .addCommand(performanceCommand)
      .addCommand(postsCommand)
      .addCommand(connectCommand)
      .addCommand(configCommand)
      .addCommand(toolsCommand)
      .addCommand(hostCommand)
  );
}
