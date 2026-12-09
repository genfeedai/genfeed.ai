import chalk from 'chalk';
import { Command } from 'commander';
import {
  approveModel,
  fetchProviderModel,
  findModelRow,
  type ModelFetchProvider,
  readPricingReport,
  restoreProvider,
  retireModel,
  retireProvider,
} from '@/operations/admin';
import { formatHeader, formatSuccess, formatWarning, print } from '@/ui/theme';
import { GenfeedError, handleError } from '@/utils/errors';

async function runModelRetire(modelId: string, options: { yes?: boolean }): Promise<void> {
  const report = await readPricingReport();
  const row = findModelRow(report, modelId);
  if (!row) {
    throw new GenfeedError(
      `No model ${modelId}`,
      'Pass the model id or key listed by `genfeed admin pricing report`'
    );
  }
  if (row.lifecycle === 'RETIRED') {
    print(formatSuccess(`${row.key} is already retired`));
    return;
  }

  print(formatHeader(`Retire ${row.key}\n`));
  print(`  ${chalk.dim(`${row.provider}, ${row.lifecycle} -> RETIRED`)}`);
  print(chalk.dim('  The row stays, has no successor and is never deleted.'));

  if (!options.yes) {
    print(chalk.dim('\nDry run. Re-run with --yes to retire this model.'));
    return;
  }

  await retireModel(row.id);
  print(formatSuccess(`Retired ${row.key}`));
}

const MODEL_FETCH_PROVIDERS: readonly ModelFetchProvider[] = ['fal', 'replicate'];

async function runModelFetch(
  provider: string,
  endpoint: string,
  options: { category: string }
): Promise<void> {
  if (!MODEL_FETCH_PROVIDERS.includes(provider as ModelFetchProvider)) {
    throw new GenfeedError(
      `Unknown provider ${provider}`,
      `Use one of: ${MODEL_FETCH_PROVIDERS.join(', ')}`
    );
  }
  const { jobId } = await fetchProviderModel({
    category: options.category,
    endpoint,
    provider: provider as ModelFetchProvider,
  });
  print(formatSuccess(`Queued Fetch now for ${provider} ${endpoint} (${jobId})`));
  print(chalk.dim('\nIt lands as a pending model in about a minute. Review and approve it with:'));
  print(chalk.dim(`  genfeed admin models approve ${endpoint}`));
}

async function runModelApprove(modelId: string, options: { yes?: boolean }): Promise<void> {
  const report = await readPricingReport();
  const row = findModelRow(report, modelId);
  if (!row) {
    throw new GenfeedError(
      `No model ${modelId}`,
      'Fetch it first with `genfeed admin models fetch`, or pass an id or key from `genfeed admin pricing report`'
    );
  }

  print(formatHeader(`Approve ${row.key}\n`));
  print(`  ${chalk.dim(`${row.provider}, ${row.category}, ${row.isActive ? 'on' : 'off'}`)}`);
  for (const change of row.pendingRateChanges) {
    const to = change.newPriceUsd === null ? 'removed' : `$${change.newPriceUsd}`;
    print(`  ${change.variant}: ${to} per ${change.unit}`);
  }
  if (row.pendingRateChanges.length === 0 && !row.reviewed) {
    print(formatWarning('  No provider rates found. It is approved without a price to charge.'));
  }
  print(
    chalk.dim(
      '  Approval takes the provider schema and rates and turns it on for every organization.'
    )
  );

  if (!options.yes) {
    print(chalk.dim('\nDry run. Re-run with --yes to approve this model.'));
    return;
  }

  await approveModel(row.id);
  print(formatSuccess(`Approved ${row.key}`));
}

async function runProviderRetire(provider: string, options: { yes?: boolean }): Promise<void> {
  const result = await retireProvider(provider, !options.yes);
  print(formatHeader(`Retire ${provider}: ${result.models.length} models\n`));
  for (const model of result.models) {
    print(
      `  ${model.key} ${chalk.dim(`(${model.category}${model.isDefault ? ', default' : ''})`)}`
    );
  }
  for (const category of result.categoriesLosingDefault) {
    print(formatWarning(`  ${category} loses its default model; pick another one`));
  }
  print(
    chalk.dim(
      '  Routing to the provider stops, Fetch now, approval and its watcher refuse it, and organization defaults that name its models fall back to the registry default.'
    )
  );
  if (!options.yes) {
    print(chalk.dim('\nDry run. Re-run with --yes to retire the provider.'));
    return;
  }
  print(formatSuccess(`Retired ${provider} and ${result.models.length} models`));
}

async function runProviderRestore(provider: string): Promise<void> {
  await restoreProvider(provider);
  print(formatSuccess(`Restored ${provider}`));
  print(chalk.dim('Its models stay retired until each is approved again.'));
}

export function createModelsCommand(): Command {
  return new Command('models')
    .description('Fetch, approve and retire provider models')
    .addCommand(
      new Command('fetch')
        .description('Queue a read of one provider model by endpoint, as a pending model')
        .argument('<provider>', 'fal or replicate')
        .argument('<endpoint>', 'owner/name on Replicate, the endpoint id on fal')
        .requiredOption('--category <category>', 'image, video, image-edit, video-edit, music, ...')
        .action(async (provider: string, endpoint: string, options: { category: string }) => {
          try {
            await runModelFetch(provider, endpoint, options);
          } catch (error) {
            handleError(error);
          }
        })
    )
    .addCommand(
      new Command('approve')
        .description('Approve a fetched model and its provider rates (dry run unless --yes)')
        .argument('<model>', 'Model id or key')
        .option('--yes', 'Approve instead of previewing')
        .action(async (modelId: string, options: { yes?: boolean }) => {
          try {
            await runModelApprove(modelId, options);
          } catch (error) {
            handleError(error);
          }
        })
    )
    .addCommand(
      new Command('retire')
        .description('Retire a model its provider removed (dry run unless --yes)')
        .argument('<model>', 'Model id or key')
        .option('--yes', 'Retire instead of previewing')
        .action(async (modelId: string, options: { yes?: boolean }) => {
          try {
            await runModelRetire(modelId, options);
          } catch (error) {
            handleError(error);
          }
        })
    );
}

export function createProvidersCommand(): Command {
  return new Command('providers')
    .description('Retire or restore a whole provider')
    .addCommand(
      new Command('retire')
        .description('Retire a provider and its models (dry run unless --yes)')
        .argument('<provider>', 'Provider name, such as voyager or fal')
        .option('--yes', 'Retire instead of previewing')
        .action(async (provider: string, options: { yes?: boolean }) => {
          try {
            await runProviderRetire(provider, options);
          } catch (error) {
            handleError(error);
          }
        })
    )
    .addCommand(
      new Command('restore')
        .description('Restore a retired provider; its models come back one approval at a time')
        .argument('<provider>', 'Provider name')
        .action(async (provider: string) => {
          try {
            await runProviderRestore(provider);
          } catch (error) {
            handleError(error);
          }
        })
    );
}
