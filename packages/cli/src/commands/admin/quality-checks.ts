import { readFile } from 'node:fs/promises';
import type { OutputCheckPaidPart } from '@genfeedai/contracts/interfaces';
import { confirm } from '@inquirer/prompts';
import { Command } from 'commander';
import { checkFile, checkScript, checkWithinCost } from '@/operations/admin-output-checks';
import {
  formatError,
  formatHeader,
  formatLabel,
  formatSuccess,
  formatWarning,
  print,
  printJson,
} from '@/ui/theme';
import { GenfeedError, handleError } from '@/utils/errors';
import { parsePositiveInteger, wantsJson } from '@/utils/options';

interface CheckOptions {
  acceptCost?: number;
  duration?: number;
}

interface FileCheckOptions extends CheckOptions {
  clips?: string[];
  height?: number;
  scriptFile?: string;
  width?: number;
}

interface ScriptCheckOptions extends CheckOptions {
  instructions?: string;
  platform?: string;
  scriptFile: string;
  topic: string;
}

const DOLLARS_PATTERN = /^\$?(\d+(?:\.\d+)?|\.\d+)$/;

function parseDollars(value: string): number {
  const dollars = Number(value.trim().match(DOLLARS_PATTERN)?.[1]);
  if (!(dollars > 0)) {
    throw new GenfeedError(`"${value}" is not an amount in dollars, such as 0.10`);
  }
  return dollars;
}

function parseSeconds(value: string): number {
  const seconds = Number(value);
  if (!(seconds > 0)) throw new GenfeedError(`"${value}" is not a number of seconds`);
  return seconds;
}

function formatDollars(dollars: number): string {
  return `$${dollars.toFixed(4).replace(/0{1,2}$/, '')}`;
}

function formatPrice(paid: OutputCheckPaidPart): string {
  return `${formatDollars(paid.expectedCostUsd)} expected, ${formatDollars(paid.maximumCostUsd)} at most`;
}

async function readScript(path: string): Promise<string> {
  const script = (await readFile(path, 'utf8')).trim();
  if (!script) throw new GenfeedError(`${path} is empty`);
  return script;
}

/** Asks before money is spent. Without a person at a terminal the answer is no. */
async function acceptCost(
  paid: OutputCheckPaidPart,
  { acceptCost: offered }: CheckOptions,
  isJson: boolean
): Promise<boolean> {
  if (isJson) return false;
  print(formatHeader('This part costs money\n'));
  print(paid.description);
  print(formatLabel('Price', formatPrice(paid)));
  if (offered !== undefined) {
    print(
      formatWarning(`${formatDollars(offered)} is less than the highest price. Nothing was spent.`)
    );
    return false;
  }
  if (!process.stdin.isTTY || !process.stdout.isTTY) {
    print(formatWarning(`Nothing was spent. To run it, add --accept-cost ${paid.maximumCostUsd}.`));
    return false;
  }
  return confirm({
    default: false,
    message: `Spend up to ${formatDollars(paid.maximumCostUsd)} on this check?`,
  });
}

function printPaidPart(paid: OutputCheckPaidPart | null): void {
  if (!paid) {
    print(formatLabel('Cost', 'free'));
    return;
  }
  if (paid.state === 'not_started') {
    print(formatLabel('Cost', `nothing spent; the paid part did not run (${formatPrice(paid)})`));
    return;
  }
  const spent =
    paid.spentUsd === null
      ? `not reported by the provider (${formatPrice(paid)})`
      : formatDollars(paid.spentUsd);
  print(
    formatLabel(
      'Cost',
      paid.state === 'unavailable' ? `${spent}; the paid part gave no result` : spent
    )
  );
}

const RESULTS = {
  failed: 'Problems found',
  passed: 'No problems found',
  unavailable: 'No problems found, but not everything was checked',
} as const;

function withSharedOptions(command: Command): Command {
  return command
    .option('--duration <seconds>', 'Length that was asked for', parseSeconds)
    .option(
      '--accept-cost <usd>',
      'Highest price in dollars to pay without being asked',
      parseDollars
    )
    .option('--json', 'Output as JSON; never asks, so it pays only with --accept-cost');
}

export function createCheckFileCommand(): Command {
  return withSharedOptions(
    new Command('check-file')
      .description(
        'Run the quality check on one finished image, voice, clip or video; shows the price and asks before a paid part'
      )
      .argument('<organizationId>', 'Organization that owns the file')
      .argument('<ingredientId>', 'Asset id of the file')
      .option('--clips <ids...>', 'Asset ids of the clips in a joined video, in order')
      .option('--width <pixels>', 'Width that was asked for', parsePositiveInteger)
      .option('--height <pixels>', 'Height that was asked for', parsePositiveInteger)
      .option('--script-file <path>', 'Text file with the words that should be spoken')
  ).action(
    async (
      organizationId: string,
      ingredientId: string,
      options: FileCheckOptions,
      command: Command
    ) => {
      try {
        const isJson = wantsJson(command);
        const { clips, duration, height, width } = options;
        const request = {
          ingredientId,
          ...(clips ? { clipIds: clips } : {}),
          ...(duration || height || width
            ? { requested: { durationSeconds: duration, height, width } }
            : {}),
          ...(options.scriptFile ? { script: await readScript(options.scriptFile) } : {}),
        };
        const report = await checkWithinCost(
          (acceptedCostUsd) => checkFile(organizationId, { ...request, acceptedCostUsd }),
          options.acceptCost,
          (paid) => acceptCost(paid, options, isJson)
        );
        if (isJson) {
          printJson(report);
          return;
        }
        print(formatHeader(`\n${RESULTS[report.state]}\n`));
        for (const { message, passed } of report.checks) {
          if (passed === null) print(formatWarning(message));
          else print(passed ? formatSuccess(message) : formatError(message));
        }
        if (report.isBroken) print(formatError('This file is not usable.'));
        printPaidPart(report.paid);
      } catch (error) {
        handleError(error);
      }
    }
  );
}

export function createCheckScriptCommand(): Command {
  return withSharedOptions(
    new Command('check-script')
      .description(
        'Run the quality check on one script against its request and the brand rules; shows the price and asks before the paid part'
      )
      .argument('<organizationId>', 'Organization that owns the brand')
      .argument('<brandId>', 'Brand the script is for')
      .requiredOption('--topic <text>', 'What the script was asked to be about')
      .requiredOption('--script-file <path>', 'Text file with the script')
      .option('--platform <name>', 'Platform the script is for')
      .option('--instructions <text>', 'Other instructions the script was given')
  ).action(
    async (
      organizationId: string,
      brandId: string,
      options: ScriptCheckOptions,
      command: Command
    ) => {
      try {
        const isJson = wantsJson(command);
        const request = {
          brandId,
          durationSeconds: options.duration,
          instructions: options.instructions,
          platform: options.platform,
          script: await readScript(options.scriptFile),
          topic: options.topic,
        };
        const report = await checkWithinCost(
          (acceptedCostUsd) => checkScript(organizationId, { ...request, acceptedCostUsd }),
          options.acceptCost,
          (paid) => acceptCost(paid, options, isJson)
        );
        if (isJson) {
          printJson(report);
          return;
        }
        print(formatHeader(`\n${RESULTS[report.state]}\n`));
        for (const { detail } of report.failures) print(formatError(detail));
        printPaidPart(report.paid);
      } catch (error) {
        handleError(error);
      }
    }
  );
}
