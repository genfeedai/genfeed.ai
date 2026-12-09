import { ModelCategory, ModelProvider } from '@genfeedai/contracts';

export interface ProviderModelImportArgs {
  /** With one `--provider` and one `--model`: import an endpoint the catalog does not list. */
  category?: ModelCategory;
  databaseTarget?: string;
  endpoints: string[];
  live: boolean;
  output: string;
  provider?: ModelProvider.REPLICATE | ModelProvider.FAL;
}

export function parseProviderModelImportArgs(
  argv: string[],
): ProviderModelImportArgs {
  const options: ProviderModelImportArgs = {
    endpoints: [],
    live: false,
    output: '',
  };
  for (let i = 0; i < argv.length; i++) {
    const flag = argv[i];
    if (flag === '--live') {
      options.live = true;
      continue;
    }
    if (
      ![
        '--output',
        '--provider',
        '--model',
        '--database-target',
        '--category',
      ].includes(flag ?? '')
    )
      throw new Error('unknown_import_argument');
    const value = argv[++i];
    if (!value || value.startsWith('--'))
      throw new Error('missing_import_argument_value');
    if (flag === '--output') options.output = value;
    if (flag === '--model') options.endpoints.push(value);
    if (flag === '--database-target') options.databaseTarget = value;
    if (flag === '--category') {
      if (!(Object.values(ModelCategory) as string[]).includes(value))
        throw new Error('invalid_import_category');
      options.category = value as ModelCategory;
    }
    if (flag === '--provider') {
      if (value !== ModelProvider.REPLICATE && value !== ModelProvider.FAL)
        throw new Error('invalid_import_provider');
      options.provider = value;
    }
  }
  if (!options.output) throw new Error('import_requires_output_path');
  if (options.category && (!options.provider || options.endpoints.length !== 1))
    throw new Error('category_requires_one_provider_and_model');
  if (options.live && !options.databaseTarget)
    throw new Error('live_import_requires_explicit_database_target');
  if (!options.live && options.databaseTarget)
    throw new Error('database_target_requires_live_import');
  return options;
}
