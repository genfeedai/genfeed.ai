import { readFile } from 'node:fs/promises';
import chalk from 'chalk';
import { Command } from 'commander';
import ora from 'ora';
import { clearAdminTokenCache, revokeAdminSession, verifyAdminSession } from '@/api/admin-client';
import { createOperatorKeyCommand, createPartnerKeyCommand } from '@/commands/admin/api-keys';
import { createBrandOsApproveCommand } from '@/commands/admin/brand-os';
import { createBrandScanCommand } from '@/commands/admin/brand-scan';
import { createMarketplaceCommand } from '@/commands/admin/marketplace';
import {
  createOnboardingDraftsCommand,
  createOnboardingFunnelCommand,
} from '@/commands/admin/onboarding';
import { createWarmupCommand } from '@/commands/admin/warmup';
import { waitForAdminSession } from '@/commands/login';
import { getAdminSession, getApiUrl, getLoginEndpoints, setAdminSession } from '@/config/store';
import {
  addOrganizationMember,
  approveModel,
  approvePricingRates,
  approveSystemBrand,
  createOrganizationBrand,
  DISCORD_CHANNELS,
  type DiscordChannel,
  fetchProviderModel,
  filterPricingRows,
  findMissingDiscordChannels,
  findMissingExternalPacks,
  findModelRow,
  findPendingVersion,
  findPricingFixTargets,
  fixModelPricing,
  grantOrganizationCredits,
  type ModelFetchProvider,
  type OrganizationBrandInput,
  type OrganizationBrandSummary,
  type OrganizationBrandUpdate,
  type PriceSyncProvider,
  readHarnessActivation,
  readNotificationStatus,
  readOrganizationAppsReport,
  readOrganizationBrand,
  readOrganizationCreditLedger,
  readOrganizationsReport,
  readPricingReport,
  readPublishPipeline,
  readSystemBrand,
  readTrainingsReport,
  restoreProvider,
  retireModel,
  retireProvider,
  seedArticles,
  seedTemplates,
  seedWorkflows,
  syncProviderPrices,
  updateOrganizationBrand,
  updateSystemBrand,
} from '@/operations/admin';
import {
  formatHeader,
  formatLabel,
  formatSuccess,
  formatWarning,
  print,
  printJson,
} from '@/ui/theme';
import { GenfeedError, handleError } from '@/utils/errors';
import { wantsJson } from '@/utils/options';

interface OrganizationBrandCreateOptions {
  backgroundColor?: string;
  description?: string;
  fontFamily?: string;
  label: string;
  org: string;
  primaryColor?: string;
  secondaryColor?: string;
  yes?: boolean;
}

interface OrganizationBrandShowOptions {
  brand: string;
  json?: boolean;
  org: string;
}

interface OrganizationBrandUpdateOptions {
  backgroundColor?: string;
  brand: string;
  description?: string;
  fontFamily?: string;
  label?: string;
  org: string;
  primaryColor?: string;
  secondaryColor?: string;
  watermarkOpacity?: number;
  watermarkPosition?: OrganizationBrandUpdate['watermarkPosition'];
  watermarkText?: string;
  yes?: boolean;
}

interface CreditsGrantOptions {
  amount: number;
  expiresInDays?: number;
  idempotencyKey?: string;
  reason: string;
  yes?: boolean;
}

interface CreditsLedgerOptions {
  from: string;
  limit?: number;
  to: string;
}

interface MemberAddOptions {
  email: string;
  firstName?: string;
  lastName?: string;
  org: string;
  role: string;
  yes?: boolean;
}

async function runAdminLogin(): Promise<void> {
  const endpoints = await getLoginEndpoints();
  const spinner = ora('Waiting for super admin sign-in in your browser...').start();

  try {
    const session = await waitForAdminSession(endpoints);
    await setAdminSession(session);
    clearAdminTokenCache();
    await verifyAdminSession();
    spinner.succeed('Signed in as a super admin');
  } catch (error) {
    await setAdminSession(undefined);
    spinner.fail('Admin sign-in failed');
    throw error;
  }

  const session = await getAdminSession();
  print();
  print(formatLabel('API', endpoints.apiBaseUrl));
  print(formatLabel('Session expires', session?.expiresAt ?? 'unknown'));
  print(chalk.dim('Admin routes also need this machine on ADMIN_ALLOWED_IPS.'));
}

async function runAdminLogout(): Promise<void> {
  const session = await getAdminSession();
  if (!session) {
    print(formatWarning('No admin session stored'));
    return;
  }

  const isRevoked = await revokeAdminSession(
    await getApiUrl(),
    `${session.cookieName}=${session.cookieValue}`
  );
  await setAdminSession(undefined);
  clearAdminTokenCache();

  print(formatSuccess('Admin session removed'));
  if (!isRevoked) {
    print(formatWarning('Could not revoke it on the server; it lapses at its expiry'));
  }
}

async function runAdminStatus(isJson: boolean): Promise<void> {
  const session = await getAdminSession();
  const isExpired = session ? new Date(session.expiresAt).getTime() <= Date.now() : true;
  let isValid = false;
  if (session && !isExpired) {
    try {
      await verifyAdminSession();
      isValid = true;
    } catch {
      isValid = false;
    }
  }

  const status = {
    expiresAt: session?.expiresAt ?? null,
    isSignedIn: Boolean(session) && !isExpired && isValid,
  };
  if (isJson) {
    printJson(status);
    return;
  }

  print(formatHeader('Admin session\n'));
  print(formatLabel('Signed in', status.isSignedIn ? chalk.green('yes') : chalk.red('no')));
  if (session) print(formatLabel('Expires', session.expiresAt));
  if (!status.isSignedIn) print(chalk.dim('\nRun `genfeed admin login`'));
}

async function runPricingReport(
  options: {
    attention?: boolean;
    level?: 'orange' | 'red';
    provider?: string;
  },
  isJson: boolean
): Promise<void> {
  const report = await readPricingReport();
  const rows = filterPricingRows(report, {
    isAttentionOnly: options.attention,
    level: options.level,
    provider: options.provider,
  });

  if (isJson) {
    printJson({ ...report, rows });
    return;
  }

  print(formatHeader(`Model pricing (${rows.length} of ${report.rows.length} models)\n`));
  for (const row of rows) {
    const marker =
      row.attentionLevel === 'red'
        ? chalk.red('red   ')
        : row.attentionLevel === 'orange'
          ? chalk.yellow('orange')
          : chalk.dim('ok    ');
    const approval = row.isRateApprovalAvailable ? chalk.cyan(' approvable') : '';
    print(`${marker} ${row.key} ${chalk.dim(`(${row.provider}, ${row.status})`)}${approval}`);
    for (const attention of row.attention) print(chalk.dim(`         ${attention.reason}`));
    for (const change of row.pendingRateChanges) {
      const from = change.oldPriceUsd === null ? 'new' : `$${change.oldPriceUsd}`;
      const to = change.newPriceUsd === null ? 'removed' : `$${change.newPriceUsd}`;
      print(chalk.dim(`         ${change.variant}: ${from} -> ${to} per ${change.unit}`));
    }
  }
}

async function runPricingApprove(
  modelId: string,
  options: { version?: string; yes?: boolean }
): Promise<void> {
  const report = await readPricingReport();
  const pendingVersion = findPendingVersion(report, modelId);
  if (!pendingVersion) {
    throw new GenfeedError(
      `No approvable pending rates for ${modelId}`,
      'List candidates with `genfeed admin pricing report --attention`'
    );
  }
  if (options.version && options.version !== pendingVersion) {
    throw new GenfeedError(
      `Pending version is ${pendingVersion}, not ${options.version}`,
      'Review the current pending rates, then approve again'
    );
  }

  const row = report.rows.find(
    (candidate) => candidate.id === modelId || candidate.key === modelId
  );
  print(formatHeader(`Pending rates for ${row?.key ?? modelId}\n`));
  for (const change of row?.pendingRateChanges ?? []) {
    const from = change.oldPriceUsd === null ? 'new' : `$${change.oldPriceUsd}`;
    const to = change.newPriceUsd === null ? 'removed' : `$${change.newPriceUsd}`;
    print(`  ${change.variant}: ${from} -> ${to} per ${change.unit}`);
  }

  if (!options.yes) {
    print(chalk.dim('\nDry run. Re-run with --yes to approve these rates.'));
    return;
  }

  const target = row?.id ?? modelId;
  await approvePricingRates(target, pendingVersion);
  print(formatSuccess(`Approved pending rates for ${row?.key ?? modelId}`));
}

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

async function runPricingFix(models: string[], options: { yes?: boolean }): Promise<void> {
  const report = await readPricingReport();
  const targets = findPricingFixTargets(report, models);
  if (targets.length === 0) {
    print(formatSuccess('No models need pricing fixes'));
    return;
  }

  print(formatHeader(`Fix pricing for ${targets.length} models\n`));
  for (const row of targets) {
    const action = row.isRateApprovalAvailable
      ? chalk.cyan('approve pending rates')
      : chalk.dim('re-apply the rate sheet or queue the provider import');
    print(`${row.key} ${chalk.dim(`(${row.provider})`)} ${action}`);
    for (const attention of row.attention) print(chalk.dim(`         ${attention.reason}`));
  }

  if (!options.yes) {
    print(
      chalk.dim(
        '\nDry run. Approving pending rates changes what customers are charged. Re-run with --yes to fix.'
      )
    );
    return;
  }

  const result = await fixModelPricing(targets.map((row) => row.id));
  for (const [label, entries] of [
    ['Re-applied the rate sheet', result.repaired],
    ['Approved pending rates', result.approved],
    ['Queued the provider import', result.syncQueued],
    ['Changed while fixing, run again', result.changed],
  ] as const)
    for (const entry of entries) print(formatSuccess(`${label}: ${entry.key}`));
  for (const entry of result.unresolved)
    print(formatWarning(`Needs a manual rate: ${entry.key} (${entry.reason})`));
}

const PRICE_SYNC_PROVIDERS: readonly PriceSyncProvider[] = ['all', 'fal', 'replicate'];

async function runPricingSync(options: { provider?: string }): Promise<void> {
  const provider = options.provider ?? 'all';
  if (!PRICE_SYNC_PROVIDERS.includes(provider as PriceSyncProvider)) {
    throw new GenfeedError(
      `Unknown provider ${provider}`,
      `Use one of: ${PRICE_SYNC_PROVIDERS.join(', ')}`
    );
  }

  const queued = await syncProviderPrices(provider as PriceSyncProvider);
  for (const job of queued)
    print(formatSuccess(`Queued ${job.provider} price import (${job.jobId})`));
  print(chalk.dim('\nThe import lands pending rates. In a few minutes, review them with:'));
  print(chalk.dim('  genfeed admin pricing report --attention'));
}

async function runSeedArticles(options: {
  brandId?: string;
  brandSlug?: string;
  organization?: string;
  organizationLabel?: string;
  ownerEmail?: string;
  yes?: boolean;
}): Promise<void> {
  const isDryRun = !options.yes;
  const summary = await seedArticles({
    brandId: options.brandId,
    brandSlug: options.brandSlug,
    dryRun: isDryRun,
    organizationId: options.organization,
    organizationLabel: options.organizationLabel,
    ownerEmail: options.ownerEmail,
  });

  print(formatHeader(`Articles seed${summary.dryRun ? ' (dry run)' : ''}\n`));
  print(formatLabel('Organization', summary.organizationId));
  print(formatLabel('Brand', summary.brandId));
  print(formatLabel(summary.dryRun ? 'Would create' : 'Created', String(summary.created)));
  print(formatLabel(summary.dryRun ? 'Would refresh' : 'Refreshed', String(summary.refreshed)));
  if (summary.dryRun) print(chalk.dim('\nRe-run with --yes to apply.'));
}

async function runSeedTemplates(options: { yes?: boolean }): Promise<void> {
  const summary = await seedTemplates({ dryRun: !options.yes });

  print(formatHeader(`Templates seed${summary.dryRun ? ' (dry run)' : ''}\n`));
  print(formatLabel(summary.dryRun ? 'Would create' : 'Created', String(summary.written)));
  for (const key of summary.keys) print(chalk.dim(`  ${key}`));
  print(formatLabel('Unchanged', String(summary.unchanged)));
  if (summary.dryRun) print(chalk.dim('\nRe-run with --yes to apply.'));
}

async function runSeedWorkflows(options: {
  allBrands?: boolean;
  brandId?: string;
  organization?: string;
  yes?: boolean;
}): Promise<void> {
  const summary = await seedWorkflows({
    allBrands: options.allBrands,
    brandId: options.brandId,
    dryRun: !options.yes,
    organizationId: options.organization,
  });

  print(formatHeader(`Workflows seed${summary.dryRun ? ' (dry run)' : ''}\n`));
  print(formatLabel(summary.dryRun ? 'Would update' : 'Updated', String(summary.updated)));
  print(formatLabel('Unchanged', String(summary.unchanged)));
  print(formatLabel('Skipped', String(summary.skipped)));
  if (summary.dryRun) print(chalk.dim('\nRe-run with --yes to apply.'));
}

async function runOrganizationApps(isJson: boolean): Promise<void> {
  const report = await readOrganizationAppsReport();
  if (isJson) {
    printJson(report);
    return;
  }

  const releasedFlags = Object.entries(report.releaseFlags)
    .filter(([, isReleased]) => isReleased)
    .map(([flag]) => flag);
  print(formatHeader(`${report.organizations.length} organizations\n`));
  print(
    `${formatLabel(
      'Released for everyone',
      releasedFlags.length > 0 ? releasedFlags.join(', ') : chalk.dim('none')
    )}\n`
  );

  for (const organization of report.organizations) {
    const visibleApps = Object.entries(organization.apps)
      .filter(([, app]) => app.isVisible)
      .map(([appId]) => appId);
    const tier = organization.subscriptionTier ?? 'no tier';
    const preview = organization.isReleasePreviewEnabled ? ' (release preview)' : '';
    print(
      `${chalk.bold(organization.label)} ${chalk.dim(`${organization.slug} · ${tier}${preview}`)}`
    );
    print(`  ${visibleApps.length > 0 ? visibleApps.join(', ') : chalk.dim('no apps')}`);
  }
}

async function runTrainings(options: { isJson: boolean; limit: number }): Promise<void> {
  const report = await readTrainingsReport();
  if (options.isJson) {
    printJson(report);
    return;
  }

  print(formatHeader(`${report.total} trainings\n`));
  for (const [status, count] of Object.entries(report.byStatus)) {
    print(formatLabel(status, String(count)));
  }
  print('');
  for (const training of report.trainings.slice(0, options.limit)) {
    print(
      `${chalk.bold(training.label)} ${chalk.dim(`${training.status ?? 'no status'} · ${training.model ?? 'no model'}`)}`
    );
    print(
      `  ${training.id} · org ${training.organizationId ?? '-'} · ${training.totalSources ?? 0} sources · ${
        training.totalGeneratedImages ?? 0
      } images · created ${training.createdAt?.slice(0, 10) ?? '-'}`
    );
  }
}

async function runOrganizationsList(options: {
  includeDeleted?: boolean;
  isJson: boolean;
}): Promise<void> {
  const report = await readOrganizationsReport(options.includeDeleted === true);
  if (options.isJson) {
    printJson(report);
    return;
  }

  print(formatHeader(`${report.organizations.length} organizations\n`));
  for (const organization of report.organizations) {
    const deleted = organization.isDeleted ? chalk.red(' (deleted)') : '';
    const tier = organization.subscriptionTier ?? 'no tier';
    print(
      `${chalk.bold(organization.label)}${deleted} ${chalk.dim(
        `${organization.slug} · ${organization.category} · ${tier}`
      )}`
    );
    print(
      `  ${organization.id} · ${organization.ownerEmail ?? 'no owner email'} · ${
        organization.memberCount
      } members · created ${organization.createdAt.slice(0, 10)}`
    );
  }
}

function formatCounts(counts: Record<string, number>): string {
  const entries = Object.entries(counts).sort(([, a], [, b]) => b - a);
  return entries.length > 0 ? entries.map(([key, count]) => `${key} ${count}`).join(', ') : 'none';
}

async function runPublishPipeline(options: {
  days: number;
  isAnyDecision: boolean;
  isJson: boolean;
}): Promise<void> {
  const report = await readPublishPipeline(options.days, options.isAnyDecision);
  if (options.isJson) {
    printJson(report);
    return;
  }

  const { counts } = report;
  print(formatHeader(`Publish approvals, last ${report.windowDays} days\n`));
  print(formatLabel('Approvals', String(counts.total)));
  print(formatLabel('By approval status', formatCounts(counts.byApprovalStatus)));
  print(formatLabel('By post status', formatCounts(counts.byPostStatus)));
  print(formatLabel('Overdue, not executed', String(counts.overdue)));
  print(formatLabel('Invalidated', String(counts.invalidated)));
  print(formatLabel('With an error', String(counts.withError)));
  print(
    chalk.dim(
      `\nShowing the ${report.items.length} newest of ${counts.total}; use --json for the rows.`
    )
  );

  const review = report.reviewQueue.counts;
  print(
    formatHeader(
      report.reviewQueue.isAnyDecision
        ? '\nReviewed in the review queue\n'
        : '\nApproved in the review queue\n'
    )
  );
  print(formatLabel('Posts', String(review.total)));
  print(formatLabel('By review decision', formatCounts(review.byDecision)));
  print(formatLabel('By execution state', formatCounts(review.byExecutionState)));
  print(formatLabel('With a schedule date', String(review.withScheduleDate)));
  print(formatLabel('Without a schedule date', String(review.withoutScheduleDate)));
  print(formatLabel('Overdue, not published', String(review.overdue)));
}

async function runHarnessActivation(options: {
  expect?: string[];
  isJson: boolean;
}): Promise<void> {
  const report = await readHarnessActivation();
  const missing = findMissingExternalPacks(report, options.expect ?? []);

  if (options.isJson) {
    printJson({ ...report, missingExternalPackIds: missing });
  } else {
    print(formatHeader(`${report.packs.length} content harness packs loaded\n`));
    const externalPackIds = new Set(
      report.external.filter((item) => item.state === 'loaded').map((item) => item.packId)
    );
    for (const pack of report.packs) {
      // An external pack reusing a built-in id replaces that built-in.
      const source = externalPackIds.has(pack.id) ? 'external' : 'built-in';
      print(`${chalk.bold(pack.id)} ${chalk.dim(`${pack.version} · ${source}`)}`);
    }
    print();
    if (report.external.length === 0) {
      print(chalk.dim('No external packs configured'));
    }
    for (const activation of report.external) {
      const state =
        activation.state === 'loaded' ? chalk.green(activation.state) : chalk.red(activation.state);
      const pack = activation.packId
        ? ` ${activation.packId}@${activation.packVersion ?? 'unknown'}`
        : '';
      print(`${state} ${activation.specifier}${pack}`);
      if (activation.error) print(chalk.dim(`  ${activation.error}`));
    }
  }

  if (missing.length > 0) {
    throw new GenfeedError(`Expected external packs not loaded: ${missing.join(', ')}`);
  }
}

async function runNotificationStatus(options: {
  expect?: string[];
  isJson: boolean;
}): Promise<void> {
  const expected = options.expect ?? [];
  const unknownChannels = expected.filter(
    (channel) => !(DISCORD_CHANNELS as readonly string[]).includes(channel)
  );
  if (unknownChannels.length > 0) {
    throw new GenfeedError(
      `Unknown Discord channel: ${unknownChannels.join(', ')} (use ${DISCORD_CHANNELS.join(', ')})`
    );
  }

  const status = await readNotificationStatus();
  const discord = status.configuration.discord;
  const missing = findMissingDiscordChannels(status);
  const missingExpected = findMissingDiscordChannels(status, expected as DiscordChannel[]);

  if (options.isJson) {
    printJson({ ...status, missingExpectedChannels: missingExpected });
  } else {
    print(formatHeader('System notifications\n'));
    print(
      formatLabel('Alerts', status.configuration.enabled ? chalk.green('enabled') : 'disabled')
    );
    if (!discord) {
      print(formatLabel('Discord bot', chalk.red('status unavailable')));
    } else {
      print(
        formatLabel(
          'Discord bot',
          discord.isBotConfigured ? chalk.green('configured') : 'not configured'
        )
      );
      print(
        formatLabel('Bot connected', discord.isBotReady ? chalk.green('yes') : chalk.red('no'))
      );
      for (const channel of DISCORD_CHANNELS) {
        print(
          formatLabel(
            `Channel ${channel}`,
            missing.includes(channel) ? chalk.red('no channel ID') : chalk.green('set')
          )
        );
      }
    }
    print(chalk.dim('\nChannel IDs are not shown; this only says whether each one is set.'));
    print(
      formatLabel(
        'Signups observed',
        `${status.observedSignups}${
          status.signupObservationStart ? ` since ${status.signupObservationStart}` : ''
        }`
      )
    );
    const failed = status.deliveries.filter((delivery) => delivery.status === 'failed');
    print(
      formatLabel('Recent deliveries', `${status.deliveries.length} (${failed.length} failed)`)
    );
  }

  if (missingExpected.length > 0) {
    throw new GenfeedError(
      `Expected Discord channels with no channel ID: ${missingExpected.join(', ')}`
    );
  }
}

async function readJsonFile(filePath: string): Promise<unknown> {
  try {
    return JSON.parse(await readFile(filePath, 'utf8')) as unknown;
  } catch {
    throw new GenfeedError(`Could not read JSON from ${filePath}`);
  }
}

function wrap(action: () => Promise<void>): () => Promise<void> {
  return async () => {
    try {
      await action();
    } catch (error) {
      handleError(error);
    }
  };
}

function createPricingCommand(): Command {
  return new Command('pricing')
    .description('Review, fix and approve provider price changes')
    .addCommand(
      new Command('report')
        .description('Show model pricing and what needs review')
        .option('--attention', 'Only models that need an operator')
        .option('--level <level>', 'Only red or orange models')
        .option('--provider <provider>', 'Only one provider')
        .option('--json', 'Output as JSON')
        .action(async (options, command: Command) => {
          try {
            await runPricingReport(options, wantsJson(command));
          } catch (error) {
            handleError(error);
          }
        })
    )
    .addCommand(
      new Command('sync')
        .description('Queue the provider price import now (fal, replicate, or all)')
        .option('--provider <provider>', 'fal, replicate or all (default all)')
        .action(async (options: { provider?: string }) => {
          try {
            await runPricingSync(options);
          } catch (error) {
            handleError(error);
          }
        })
    )
    .addCommand(
      new Command('fix')
        .description(
          'Re-apply the reviewed rate sheet, approve pending rates and queue imports (dry run unless --yes)'
        )
        .argument('[models...]', 'Model ids or keys (every model that needs it when omitted)')
        .option('--yes', 'Fix instead of previewing')
        .action(async (models: string[], options: { yes?: boolean }) => {
          try {
            await runPricingFix(models, options);
          } catch (error) {
            handleError(error);
          }
        })
    )
    .addCommand(
      new Command('approve')
        .description('Approve a model’s pending provider rates (dry run unless --yes)')
        .argument('<model>', 'Model id or key')
        .option('--version <version>', 'Fail unless the pending version matches')
        .option('--yes', 'Approve instead of previewing')
        .action(async (modelId: string, options) => {
          try {
            await runPricingApprove(modelId, options);
          } catch (error) {
            handleError(error);
          }
        })
    );
}

function createModelsCommand(): Command {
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

function createProvidersCommand(): Command {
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

function createSeedCommand(): Command {
  return new Command('seed')
    .description('Run idempotent data seeds without a deploy (dry run unless --yes)')
    .addCommand(
      new Command('articles')
        .description('Publish the launch and help articles')
        .option('--owner-email <email>', 'Email of the user who owns the publishing org')
        .option('--organization <id>', 'Organization id (instead of --owner-email)')
        .option('--organization-label <label>', 'Organization label')
        .option('--brand-id <id>', 'Review brand id')
        .option('--brand-slug <slug>', 'Review brand slug (instead of --brand-id)')
        .option('--yes', 'Apply instead of previewing')
        .action(async (options) => {
          try {
            await runSeedArticles(options);
          } catch (error) {
            handleError(error);
          }
        })
    )
    .addCommand(
      new Command('templates')
        .description('Create the missing platform (system) templates')
        .option('--yes', 'Apply instead of previewing')
        .action(async (options) => {
          try {
            await runSeedTemplates(options);
          } catch (error) {
            handleError(error);
          }
        })
    )
    .addCommand(
      new Command('workflows')
        .description('Ensure the default recurring workflows per brand')
        .option('--brand-id <id>', 'Only this brand')
        .option('--organization <id>', 'Only this organization')
        .option('--all-brands', 'Every brand (required for a live run without a filter)')
        .option('--yes', 'Apply instead of previewing')
        .action(async (options) => {
          try {
            await runSeedWorkflows(options);
          } catch (error) {
            handleError(error);
          }
        })
    );
}

function createBrandCommand(): Command {
  const brand = new Command('brand')
    .description(
      'Review the system brand kit; create, read, update and scan brands inside any organization'
    )
    .addCommand(
      new Command('show')
        .description('Show the system brand revision (created on first use)')
        .option('--json', 'Output as JSON')
        .action(async (_options, command: Command) => {
          try {
            const revision = await readSystemBrand();
            if (wantsJson(command)) {
              printJson(revision);
              return;
            }
            print(formatHeader('System brand\n'));
            print(formatLabel('Revision', revision.id));
            print(formatLabel('Updated', revision.updatedAt));
            if (revision.status) print(formatLabel('Status', revision.status));
          } catch (error) {
            handleError(error);
          }
        })
    )
    .addCommand(
      new Command('update')
        .description('Replace the draft content from a JSON file')
        .argument('<revision>', 'Revision id')
        .requiredOption('--file <path>', 'JSON file with the draft content')
        .requiredOption('--updated-at <iso>', 'updatedAt of the revision you edited')
        .action(async (revisionId: string, options: { file: string; updatedAt: string }) => {
          try {
            const content = await readJsonFile(options.file);
            const revision = await updateSystemBrand(revisionId, content, options.updatedAt);
            print(formatSuccess(`Draft saved (updated ${revision.updatedAt})`));
          } catch (error) {
            handleError(error);
          }
        })
    )
    .addCommand(
      new Command('approve')
        .description('Approve the reviewed draft')
        .argument('<revision>', 'Revision id')
        .requiredOption('--updated-at <iso>', 'updatedAt of the draft you reviewed')
        .action(async (revisionId: string, options: { updatedAt: string }) => {
          try {
            await approveSystemBrand(revisionId, options.updatedAt);
            print(formatSuccess('System brand approved'));
          } catch (error) {
            handleError(error);
          }
        })
    );
  for (const subcommand of createOrganizationBrandSubcommands()) brand.addCommand(subcommand);
  return brand;
}

function toBrandUpdate(options: OrganizationBrandUpdateOptions): OrganizationBrandUpdate {
  const fields: OrganizationBrandUpdate = {
    backgroundColor: options.backgroundColor,
    description: options.description,
    fontFamily: options.fontFamily,
    label: options.label,
    primaryColor: options.primaryColor,
    secondaryColor: options.secondaryColor,
    watermarkOpacity: options.watermarkOpacity,
    watermarkPosition: options.watermarkPosition,
    watermarkText: options.watermarkText === undefined ? undefined : options.watermarkText || null,
  };
  return Object.fromEntries(
    Object.entries(fields).filter(([, value]) => value !== undefined)
  ) as OrganizationBrandUpdate;
}

function printBrandSummary(brand: OrganizationBrandSummary): void {
  print(formatLabel('Brand', `${brand.label} (${brand.id}, slug ${brand.slug})`));
  print(formatLabel('Font', brand.fontFamily ?? '-'));
  print(
    formatLabel(
      'Colors',
      [brand.primaryColor, brand.secondaryColor, brand.backgroundColor].filter(Boolean).join(' ')
    )
  );
  print(formatLabel('Watermark text', brand.watermarkText ?? '-'));
  print(formatLabel('Watermark logo', brand.watermarkLogoId ?? '-'));
  print(
    formatLabel(
      'Watermark',
      `${brand.watermarkPosition ?? '-'} at opacity ${brand.watermarkOpacity ?? '-'}`
    )
  );
  print(formatLabel('End card', brand.isEndCardEnabled ? (brand.endCardAssetId ?? 'on') : 'off'));
}

function createOrganizationBrandSubcommands(): Command[] {
  return [
    new Command('create')
      .description('Create a brand inside any organization (preview unless --yes)')
      .requiredOption('--org <organizationId>', 'Organization id')
      .requiredOption('--label <label>', 'Brand name')
      .option('--description <text>', 'Brand description')
      .option('--font-family <fontFamily>', 'FontFamily enum value (default INTER_BOLD)')
      .option('--primary-color <hex>', 'Primary color')
      .option('--secondary-color <hex>', 'Secondary color')
      .option('--background-color <hex>', 'Background color')
      .option('--yes', 'Create the brand')
      .action(async (options: OrganizationBrandCreateOptions) => {
        try {
          const input: OrganizationBrandInput = {
            backgroundColor: options.backgroundColor,
            description: options.description,
            fontFamily: options.fontFamily,
            label: options.label,
            primaryColor: options.primaryColor,
            secondaryColor: options.secondaryColor,
          };
          if (!options.yes) {
            print(formatHeader('Brand create (preview)\n'));
            print(formatLabel('Organization', options.org));
            print(formatLabel('Label', options.label));
            print(formatWarning('Re-run with --yes to create the brand.'));
            return;
          }
          const brand = await createOrganizationBrand(options.org, input);
          print(formatSuccess(`Created brand ${brand.label} (${brand.id}, slug ${brand.slug})`));
        } catch (error) {
          handleError(error);
        }
      }),
    new Command('kit')
      .description('Show the kit fields of a brand in any organization')
      .requiredOption('--org <organizationId>', 'Organization id')
      .requiredOption('--brand <brandId>', 'Brand id')
      .option('--json', 'Output as JSON')
      .action(async (options: OrganizationBrandShowOptions, command: Command) => {
        try {
          const brand = await readOrganizationBrand(options.org, options.brand);
          if (wantsJson(command)) {
            printJson(brand);
            return;
          }
          printBrandSummary(brand);
        } catch (error) {
          handleError(error);
        }
      }),
    new Command('set-kit')
      .description('Update the kit fields of a brand in any organization (preview unless --yes)')
      .requiredOption('--org <organizationId>', 'Organization id')
      .requiredOption('--brand <brandId>', 'Brand id')
      .option('--label <label>', 'Brand name')
      .option('--description <text>', 'Brand description')
      .option('--font-family <fontFamily>', 'FontFamily enum value')
      .option('--primary-color <hex>', 'Primary color')
      .option('--secondary-color <hex>', 'Secondary color')
      .option('--background-color <hex>', 'Background color')
      .option('--watermark-text <text>', 'Watermark text (empty string clears it)')
      .option('--watermark-opacity <0.05-1>', 'Watermark opacity', Number)
      .option('--watermark-position <corner>', 'top-left, top-right, bottom-left or bottom-right')
      .option('--yes', 'Apply the update')
      .action(async (options: OrganizationBrandUpdateOptions) => {
        try {
          const input = toBrandUpdate(options);
          if (Object.keys(input).length === 0) {
            throw new Error('Pass at least one field to update.');
          }
          if (!options.yes) {
            print(formatHeader('Brand update (preview)\n'));
            print(formatLabel('Organization', options.org));
            print(formatLabel('Brand', options.brand));
            for (const [field, value] of Object.entries(input)) {
              print(formatLabel(field, String(value)));
            }
            print(formatWarning('Re-run with --yes to apply the update.'));
            return;
          }
          const brand = await updateOrganizationBrand(options.org, options.brand, input);
          print(formatSuccess(`Updated brand ${brand.label} (${brand.id})`));
          printBrandSummary(brand);
        } catch (error) {
          handleError(error);
        }
      }),
    createBrandScanCommand(),
    createBrandOsApproveCommand(),
  ];
}

const ZONELESS_TIME = /T\d{2}:\d{2}(:\d{2}(\.\d+)?)?$/;

/** Read a CLI time as UTC unless it carries its own offset (JS would use local time). */
function toIsoInstant(value: string, flag: string): string {
  const trimmed = value.trim();
  const instant = new Date(ZONELESS_TIME.test(trimmed) ? `${trimmed}Z` : trimmed);
  if (Number.isNaN(instant.getTime())) {
    throw new GenfeedError(`${flag} must be a date or ISO timestamp`, 'Example: 2026-10-27T07:00Z');
  }
  return instant.toISOString();
}

function createCreditsLedgerCommand(): Command {
  return new Command('ledger')
    .description("Read an organization's credit ledger in a time window (read-only)")
    .argument('<organizationId>', 'Organization id')
    .requiredOption(
      '--from <time>',
      'Start, inclusive (ISO timestamp, UTC unless an offset is given)'
    )
    .requiredOption('--to <time>', 'End, exclusive (at most 31 days after --from)')
    .option('--limit <rows>', 'Rows to return, newest first (1-500, default 200)', Number)
    .option('--json', 'Output as JSON')
    .action(async (organizationId: string, options: CreditsLedgerOptions, command: Command) => {
      try {
        const entries = await readOrganizationCreditLedger(organizationId, {
          from: toIsoInstant(options.from, '--from'),
          limit: options.limit,
          to: toIsoInstant(options.to, '--to'),
        });
        if (wantsJson(command)) {
          printJson(entries);
          return;
        }
        print(formatHeader(`Credit ledger · ${organizationId}\n`));
        if (entries.length === 0) {
          print(chalk.dim('No ledger rows in this window.'));
          return;
        }
        for (const entry of [...entries].reverse()) {
          const reference = entry.referenceType
            ? `${entry.referenceType}:${entry.referenceId ?? '?'}`
            : chalk.yellow('no reference');
          print(
            `${entry.createdAt}  ${String(entry.amount).padStart(8)}  ${entry.source ?? '-'}/${entry.category ?? '-'}  ${entry.description ?? ''}`
          );
          print(
            chalk.dim(
              `  balance ${entry.balanceAfter ?? '?'} · actor ${entry.actorUserId ?? '-'} · brand ${entry.brandId ?? '-'} · ${reference}`
            )
          );
        }
      } catch (error) {
        handleError(error);
      }
    });
}

function createCreditsCommand(): Command {
  return new Command('credits')
    .description('Grant credits to an organization or read its ledger')
    .addCommand(createCreditsLedgerCommand())
    .addCommand(
      new Command('grant')
        .description('Grant credits to an organization (preview unless --yes)')
        .argument('<organizationId>', 'Organization id')
        .requiredOption('--amount <credits>', 'Credits to grant (1-100000)', Number)
        .requiredOption('--reason <text>', 'Audit reason (8-500 characters)')
        .option('--expires-in-days <days>', 'Expire the grant after N days', Number)
        .option('--idempotency-key <key>', 'Stable key so a retry cannot double-grant')
        .option('--yes', 'Apply the grant')
        .action(async (organizationId: string, options: CreditsGrantOptions) => {
          try {
            if (!options.yes) {
              print(formatHeader('Credit grant (preview)\n'));
              print(formatLabel('Organization', organizationId));
              print(formatLabel('Amount', String(options.amount)));
              print(formatLabel('Reason', options.reason));
              print(formatWarning('Re-run with --yes to grant the credits.'));
              return;
            }
            const grant = await grantOrganizationCredits(organizationId, {
              amount: options.amount,
              expiresInDays: options.expiresInDays,
              idempotencyKey: options.idempotencyKey,
              reason: options.reason,
            });
            print(
              formatSuccess(`Granted ${grant.creditsGranted} credits (balance ${grant.balance})`)
            );
          } catch (error) {
            handleError(error);
          }
        })
    );
}

function createMemberCommand(): Command {
  return new Command('member')
    .description('Manage organization members (never sends an email)')
    .addCommand(
      new Command('add')
        .description('Add a member to an organization with a role (preview unless --yes)')
        .requiredOption('--org <organizationId>', 'Organization id')
        .requiredOption('--email <email>', 'Member email')
        .option('--role <role>', 'Role: admin or member', 'admin')
        .option('--first-name <name>', 'First name, used only when the user is created')
        .option('--last-name <name>', 'Last name, used only when the user is created')
        .option('--yes', 'Apply the change')
        .action(async (options: MemberAddOptions) => {
          try {
            if (options.role !== 'admin' && options.role !== 'member') {
              throw new GenfeedError('--role must be admin or member');
            }
            if (!options.yes) {
              print(formatHeader('Add member (preview)\n'));
              print(formatLabel('Organization', options.org));
              print(formatLabel('Email', options.email));
              print(formatLabel('Role', options.role));
              print(formatWarning('No email is sent. Re-run with --yes to add the member.'));
              return;
            }
            const added = await addOrganizationMember(options.org, {
              email: options.email,
              firstName: options.firstName,
              lastName: options.lastName,
              roleKey: options.role,
            });
            print(
              formatSuccess(
                `${added.isMemberCreated ? 'Added' : 'Updated'} member ${added.memberId} as ${added.roleKey} (${
                  added.isUserCreated ? 'new user' : 'existing user'
                } ${added.userId})`
              )
            );
          } catch (error) {
            handleError(error);
          }
        })
    );
}

export const adminCommand = new Command('admin')
  .description(
    'Super admin one-offs over the API: organization apps, harness packs, pricing, seeds and the system brand'
  )
  .addCommand(
    new Command('login')
      .description('Sign in as a super admin in your browser (no API key is created)')
      .action(wrap(runAdminLogin))
  )
  .addCommand(
    new Command('logout')
      .description('Revoke and remove the stored admin session')
      .action(wrap(runAdminLogout))
  )
  .addCommand(
    new Command('status')
      .description('Show whether an admin session is stored and valid')
      .option('--json', 'Output as JSON')
      .action(async (_options, command: Command) => {
        try {
          await runAdminStatus(wantsJson(command));
        } catch (error) {
          handleError(error);
        }
      })
  )
  .addCommand(
    new Command('org-apps')
      .description('List the apps each organization sees, with release flags')
      .option('--json', 'Output as JSON')
      .action(async (_options, command: Command) => {
        try {
          await runOrganizationApps(wantsJson(command));
        } catch (error) {
          handleError(error);
        }
      })
  )
  .addCommand(
    new Command('trainings')
      .description('Read LoRA trainings across organizations: totals by status, newest first')
      .option('--limit <n>', 'How many trainings to list', '10')
      .option('--json', 'Output as JSON')
      .action(async (options: { limit: string }, command: Command) => {
        try {
          await runTrainings({
            isJson: wantsJson(command),
            limit: Math.max(1, Number.parseInt(options.limit, 10) || 10),
          });
        } catch (error) {
          handleError(error);
        }
      })
  )
  .addCommand(
    new Command('orgs').description('Read organizations on the platform').addCommand(
      new Command('list')
        .description('List every organization with owner, tier, category and member count')
        .option('--include-deleted', 'Also list soft-deleted organizations')
        .option('--json', 'Output as JSON')
        .action(async (options: { includeDeleted?: boolean }, command: Command) => {
          try {
            await runOrganizationsList({
              includeDeleted: options.includeDeleted,
              isJson: wantsJson(command),
            });
          } catch (error) {
            handleError(error);
          }
        })
    )
  )
  .addCommand(createOnboardingFunnelCommand())
  .addCommand(createOnboardingDraftsCommand())
  .addCommand(
    new Command('publish-pipeline')
      .description(
        'Show what became of items approved for publishing: approvals and their posts, by status'
      )
      .option('--days <days>', 'How many days back to include (1-30)', '3')
      .option('--any-decision', 'List posts reviewed with any decision, not only approved ones')
      .option('--json', 'Output as JSON')
      .action(async (options: { anyDecision?: boolean; days: string }, command: Command) => {
        try {
          const days = Number.parseInt(options.days, 10);
          if (!Number.isInteger(days) || days < 1 || days > 30) {
            throw new GenfeedError('--days must be a whole number from 1 to 30');
          }
          await runPublishPipeline({
            days,
            isAnyDecision: options.anyDecision === true,
            isJson: wantsJson(command),
          });
        } catch (error) {
          handleError(error);
        }
      })
  )
  .addCommand(
    new Command('harness')
      .description('Show the content harness packs the API process loaded, with versions')
      .option(
        '--expect <packIds...>',
        'Fail unless each pack id is loaded from a configured external pack'
      )
      .option('--json', 'Output as JSON')
      .action(async (options: { expect?: string[] }, command: Command) => {
        try {
          await runHarnessActivation({ expect: options.expect, isJson: wantsJson(command) });
        } catch (error) {
          handleError(error);
        }
      })
  )
  .addCommand(
    new Command('notifications')
      .description(
        'Show whether the Discord bot is connected and which operator channels have no channel ID'
      )
      .option(
        '--expect <channels...>',
        `Fail unless each channel has an ID (${DISCORD_CHANNELS.join(', ')})`
      )
      .option('--json', 'Output as JSON')
      .action(async (options: { expect?: string[] }, command: Command) => {
        try {
          await runNotificationStatus({ expect: options.expect, isJson: wantsJson(command) });
        } catch (error) {
          handleError(error);
        }
      })
  )
  .addCommand(createPricingCommand())
  .addCommand(createModelsCommand())
  .addCommand(createProvidersCommand())
  .addCommand(createSeedCommand())
  .addCommand(createBrandCommand())
  .addCommand(createCreditsCommand())
  .addCommand(createMemberCommand())
  .addCommand(createPartnerKeyCommand())
  .addCommand(createOperatorKeyCommand())
  .addCommand(createWarmupCommand())
  .addCommand(createMarketplaceCommand());
