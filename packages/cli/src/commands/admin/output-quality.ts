import { Command } from 'commander';
import { readOutputQuality } from '@/operations/admin';
import { formatHeader, formatLabel, print, printJson } from '@/ui/theme';
import { GenfeedError, handleError } from '@/utils/errors';
import { wantsJson } from '@/utils/options';

function formatShare(share: number | null): string {
  return share === null ? 'n/a' : `${Math.round(share * 1000) / 10}%`;
}

async function runOutputQuality(options: { days: number; isJson: boolean }): Promise<void> {
  const report = await readOutputQuality(options.days);
  if (options.isJson) {
    printJson(report);
    return;
  }

  print(formatHeader(`Output quality by week, last ${report.windowDays} days\n`));
  print(formatHeader('Text, approved without edits\n'));
  for (const week of report.text) {
    print(
      formatLabel(
        week.weekStart,
        `${formatShare(week.approvedUneditedShare)} (${week.approvedUnedited} of ${
          week.approvedComparable
        }), ${week.approved} approved of ${week.reviewed} reviewed`
      )
    );
  }
  print(formatHeader('\nFiles\n'));
  for (const week of report.media) {
    print(
      formatLabel(
        `${week.weekStart} ${week.category}`,
        `${week.generated} made, ${formatShare(week.remadeShare)} made again, ${formatShare(
          week.failedShare
        )} of ${week.checked} checked failed, ${formatShare(
          week.failedThenApprovedShare
        )} of those approved anyway`
      )
    );
  }
  print(formatHeader('\nFailed checks\n'));
  for (const reason of report.failureReasons) {
    print(formatLabel(`${reason.category} ${reason.check}`, String(reason.files)));
  }
  print(formatHeader('\nCredits per approved post\n'));
  for (const week of report.credits) {
    print(
      formatLabel(
        week.weekStart,
        `${week.creditsPerApprovedPost ?? 'n/a'} (${week.creditsUsed} credits, ${
          week.approvedPosts
        } posts)`
      )
    );
  }
}

export function createOutputQualityCommand(): Command {
  return new Command('output-quality')
    .description(
      'Show how often results are approved without edits, made again, or failed by the quality check'
    )
    .option('--days <days>', 'How many days back to include (1-90)', '28')
    .option('--json', 'Output as JSON')
    .action(async (options: { days: string }, command: Command) => {
      try {
        const days = Number.parseInt(options.days, 10);
        if (!Number.isInteger(days) || days < 1 || days > 90) {
          throw new GenfeedError('--days must be a whole number from 1 to 90');
        }
        await runOutputQuality({ days, isJson: wantsJson(command) });
      } catch (error) {
        handleError(error);
      }
    });
}
