import { isApiKeyPermissionLevelOffered } from '@genfeedai/contracts/constants';
import type {
  AdminModelPricingReport,
  AdminModelPricingRow,
  ApiKeyPermissionLevel,
  BrandKitFieldKey,
  IAdminPartnerApiKeyResult,
  IContentPreview,
  IContentPreviewMintRequest,
  IHarnessActivationReport,
  IOnboardingDraftsReview,
  IOnboardingFunnelReport,
  IOrganizationAppsReport,
  IOrganizationsReport,
  IOutputQualityReport,
  IPublishPipelineReport,
  ISystemNotificationOverview,
  ITraining,
  IWarmupAccount,
  ModelPricingAttentionLevel,
  ModelPricingFixResult,
} from '@genfeedai/contracts/interfaces';
import { adminDelete, adminGet, adminPatch, adminPost } from '@/api/admin-client';
import {
  extractPagination,
  flattenCollection,
  flattenSingle,
  type JsonApiDocument,
} from '@/api/json-api';
import { GenfeedError } from '@/utils/errors';

export interface SystemBrandRevision {
  content?: unknown;
  id: string;
  status?: string;
  updatedAt: string;
}

export type PriceSyncProvider = 'all' | 'fal' | 'replicate';

export interface QueuedPriceSync {
  jobId: string;
  provider: string;
}

export type ModelFetchProvider = 'fal' | 'replicate';

export interface ArticlesSeedInput {
  brandId?: string;
  brandSlug?: string;
  dryRun: boolean;
  organizationId?: string;
  organizationLabel?: string;
  ownerEmail?: string;
}

export interface ArticlesSeedSummary {
  brandId: string;
  created: number;
  dryRun: boolean;
  organizationId: string;
  refreshed: number;
}

export interface WorkflowsSeedInput {
  allBrands?: boolean;
  brandId?: string;
  dryRun: boolean;
  organizationId?: string;
}

export interface WorkflowsSeedSummary {
  dryRun: boolean;
  skipped: number;
  unchanged: number;
  updated: number;
}

export interface TemplatesSeedInput {
  dryRun: boolean;
}

export interface TemplatesSeedSummary {
  dryRun: boolean;
  keys: string[];
  unchanged: number;
  written: number;
}

export interface PricingReportFilter {
  /** Keep only models that need an operator (red and orange). */
  isAttentionOnly?: boolean;
  level?: ModelPricingAttentionLevel;
  provider?: string;
}

export interface OrganizationCreditGrantInput {
  amount: number;
  expiresInDays?: number;
  idempotencyKey?: string;
  reason: string;
}

export interface OrganizationCreditGrant {
  balance: number;
  creditsGranted: number;
  expiresAt: string | null;
  organizationId: string;
}

export interface OrganizationCreditLedgerQuery {
  /** Inclusive ISO timestamp. */
  from: string;
  limit?: number;
  /** Exclusive ISO timestamp, at most 31 days after `from`. */
  to: string;
}

export interface OrganizationCreditLedgerEntry {
  actorUserId?: string | null;
  amount: number;
  balanceAfter?: number | null;
  brandId?: string | null;
  category?: string | null;
  createdAt: string;
  description?: string | null;
  id: string;
  metadata?: Record<string, unknown> | null;
  referenceId?: string | null;
  referenceType?: string | null;
  reservationId?: string | null;
  source?: string | null;
  workflowExecutionId?: string | null;
  workflowNodeId?: string | null;
}

export interface OrganizationMemberInput {
  brandIds?: string[];
  email: string;
  firstName?: string;
  lastName?: string;
  roleKey?: 'admin' | 'member';
}

export interface OrganizationMemberAdded {
  isMemberCreated: boolean;
  isUserCreated: boolean;
  memberId: string;
  organizationId: string;
  roleKey: string;
  userId: string;
}

export interface OrganizationBrandInput {
  backgroundColor?: string;
  description?: string;
  fontFamily?: string;
  label: string;
  primaryColor?: string;
  secondaryColor?: string;
}

export interface OrganizationBrandCreated {
  id: string;
  label: string;
  organizationId: string;
  slug: string;
}

export interface OrganizationBrandUpdate {
  backgroundColor?: string;
  description?: string;
  fontFamily?: string;
  label?: string;
  primaryColor?: string;
  secondaryColor?: string;
  watermarkOpacity?: number;
  watermarkPosition?: 'top-left' | 'top-right' | 'bottom-left' | 'bottom-right';
  watermarkText?: string | null;
}

export interface OrganizationBrandSummary {
  backgroundColor?: string;
  description?: string;
  endCardAssetId: string | null;
  fontFamily?: string;
  id: string;
  isEndCardEnabled?: boolean;
  label: string;
  organizationId: string;
  primaryColor?: string;
  secondaryColor?: string;
  slug: string;
  watermarkLogoId: string | null;
  watermarkOpacity?: number;
  watermarkPosition?: string;
  watermarkText: string | null;
}

export interface OrganizationBrandScan {
  brandId: string;
  organizationId: string;
  scrapeReason?: string;
  scrapeStatus: 'failed' | 'scraped';
  summary?: unknown;
}

export interface WarmupAccountInput {
  brandName: string;
  guidance?: string;
  leadEmail: string;
  leadFirstName?: string;
  leadLastName?: string;
  organizationName: string;
  websiteUrl?: string;
}

export interface WarmupContextDecisions {
  draftId?: string;
  fields: Partial<
    Record<BrandKitFieldKey, { action: 'accept' | 'reject' | 'preserve'; value?: unknown }>
  >;
}

export interface WarmupPrepareInput {
  action: string;
  amount?: number;
  assetCandidateId?: string;
  contextDecisions?: WarmupContextDecisions;
  prompt?: string;
  publicProfileUrl?: string;
  reason?: string;
  sourceUrl?: string;
}

export type WarmupAccountRecord = Record<string, unknown> & { id: string };

interface DataEnvelope<T> {
  data: T;
}

/** Grant credits to an organization the operator is not a member of. */
export async function grantOrganizationCredits(
  organizationId: string,
  input: OrganizationCreditGrantInput
): Promise<OrganizationCreditGrant> {
  const response = await adminPost<DataEnvelope<OrganizationCreditGrant>>(
    `/admin/organizations/${encodeURIComponent(organizationId)}/credits`,
    input
  );
  return response.data;
}

/**
 * Read one organization's credit ledger in a time window (newest first), including
 * an organization the operator is not a member of. Read-only.
 */
export async function readOrganizationCreditLedger(
  organizationId: string,
  query: OrganizationCreditLedgerQuery
): Promise<OrganizationCreditLedgerEntry[]> {
  const params = new URLSearchParams({ from: query.from, to: query.to });
  if (query.limit !== undefined) params.set('limit', String(query.limit));
  const document = await adminGet<JsonApiDocument>(
    `/admin/organizations/${encodeURIComponent(organizationId)}/credits/ledger?${params}`
  );
  return flattenCollection<OrganizationCreditLedgerEntry>(document);
}

export interface PartnerApiKeyInput {
  allowedBrandIds?: string[];
  defaultBrandId?: string;
  description?: string;
  expiresInDays?: number;
  label: string;
  levels?: Record<string, ApiKeyPermissionLevel>;
}

const PERMISSION_LEVELS: readonly ApiKeyPermissionLevel[] = ['none', 'read', 'write'];

function isPermissionLevel(value: string): value is ApiKeyPermissionLevel {
  return (PERMISSION_LEVELS as readonly string[]).includes(value);
}

/**
 * Parse `resource=level` pairs (`images=write`, `brands=read`) into a level per
 * permission resource. Throws on an unknown resource or a level it does not offer.
 */
export function parsePartnerKeyLevels(
  pairs: readonly string[]
): Record<string, ApiKeyPermissionLevel> {
  const levels: Record<string, ApiKeyPermissionLevel> = {};
  for (const pair of pairs) {
    const [resourceId = '', level = ''] = pair.split('=').map((part) => part.trim());
    if (!isPermissionLevel(level) || !isApiKeyPermissionLevelOffered(resourceId, level)) {
      throw new GenfeedError(
        `Invalid --level "${pair}": use resource=none|read|write for a resource that offers that level`
      );
    }
    levels[resourceId] = level;
  }
  return levels;
}

/** Mint a partner key in any organization. The plain key is returned once. */
export async function mintPartnerApiKey(
  organizationId: string,
  input: PartnerApiKeyInput
): Promise<IAdminPartnerApiKeyResult> {
  const response = await adminPost<DataEnvelope<IAdminPartnerApiKeyResult>>(
    `/admin/organizations/${encodeURIComponent(organizationId)}/api-keys`,
    input
  );
  return response.data;
}

export interface OperatorKeyInput {
  allowedIps?: string[];
  expiresInDays?: number;
  label: string;
}

export interface OperatorKeySummary {
  access: 'read';
  allowedIps: string[];
  createdAt: string;
  expiresAt: string | null;
  id: string;
  isRevoked: boolean;
  label: string;
  lastFour: string;
  lastUsedAt: string | null;
  lastUsedIp: string | null;
  organizationId: string;
  revokedAt: string | null;
}

export interface OperatorKeyMinted extends OperatorKeySummary {
  /** Shown once; only a hash is stored. */
  key: string;
}

/**
 * Mint a read-only operator key for a headless agent, bound to the
 * organization the admin session is signed in to. The key is returned once.
 */
export async function mintOperatorKey(input: OperatorKeyInput): Promise<OperatorKeyMinted> {
  const response = await adminPost<DataEnvelope<OperatorKeyMinted>>('/admin/operator-keys', input);
  return response.data;
}

/** The operator keys the signed-in admin minted in the current organization. */
export async function listOperatorKeys(): Promise<OperatorKeySummary[]> {
  const response = await adminGet<DataEnvelope<OperatorKeySummary[]>>('/admin/operator-keys');
  return response.data;
}

/** Revoke an operator key. The next call with it is refused. */
export async function revokeOperatorKey(id: string): Promise<void> {
  await adminDelete(`/admin/operator-keys/${encodeURIComponent(id)}`);
}

/** Add a member to any organization with a role, without sending an invitation email. */
export async function addOrganizationMember(
  organizationId: string,
  input: OrganizationMemberInput
): Promise<OrganizationMemberAdded> {
  const response = await adminPost<DataEnvelope<OrganizationMemberAdded>>(
    `/admin/organizations/${encodeURIComponent(organizationId)}/members`,
    input
  );
  return response.data;
}

/** Create a brand inside any organization, independent of the operator's own orgs. */
export async function createOrganizationBrand(
  organizationId: string,
  input: OrganizationBrandInput
): Promise<OrganizationBrandCreated> {
  const response = await adminPost<DataEnvelope<OrganizationBrandCreated>>(
    `/admin/organizations/${encodeURIComponent(organizationId)}/brands`,
    input
  );
  return response.data;
}

/** Read the kit fields of a brand in any organization. */
export async function readOrganizationBrand(
  organizationId: string,
  brandId: string
): Promise<OrganizationBrandSummary> {
  const response = await adminGet<DataEnvelope<OrganizationBrandSummary>>(
    `/admin/organizations/${encodeURIComponent(organizationId)}/brands/${encodeURIComponent(brandId)}`
  );
  return response.data;
}

/** Update the kit fields (colors, font, watermark text, opacity, corner) of a brand in any organization. */
export async function updateOrganizationBrand(
  organizationId: string,
  brandId: string,
  input: OrganizationBrandUpdate
): Promise<OrganizationBrandSummary> {
  const response = await adminPatch<DataEnvelope<OrganizationBrandSummary>>(
    `/admin/organizations/${encodeURIComponent(organizationId)}/brands/${encodeURIComponent(brandId)}`,
    input
  );
  return response.data;
}

/** Scan a website or social profile into the brand kit (logo, banner, colors, voice). */
export async function scanOrganizationBrand(
  organizationId: string,
  brandId: string,
  url: string
): Promise<OrganizationBrandScan> {
  const response = await adminPost<DataEnvelope<OrganizationBrandScan>>(
    `/admin/organizations/${encodeURIComponent(organizationId)}/brands/${encodeURIComponent(brandId)}/scan`,
    { url }
  );
  return response.data;
}

export async function createWarmupAccount(input: WarmupAccountInput): Promise<WarmupAccountRecord> {
  return flattenSingle<WarmupAccountRecord>(
    await adminPost<JsonApiDocument>('/admin/warmup-accounts', input)
  );
}

export async function prepareWarmupAccount(
  accountId: string,
  input: WarmupPrepareInput
): Promise<WarmupAccountRecord> {
  return flattenSingle<WarmupAccountRecord>(
    await adminPost<JsonApiDocument>(
      `/admin/warmup-accounts/${encodeURIComponent(accountId)}/prepare`,
      input
    )
  );
}

const warmupPath = (accountId: string) => `/admin/warmup-accounts/${encodeURIComponent(accountId)}`;

/** One warm-up account, with its private links and the drafts they can show. */
export async function readWarmupAccount(accountId: string): Promise<IWarmupAccount> {
  return flattenSingle<IWarmupAccount>(await adminGet<JsonApiDocument>(warmupPath(accountId)));
}

/** The only response that carries the link's address. */
export async function createWarmupPrivateLink(
  accountId: string,
  input: IContentPreviewMintRequest
): Promise<IContentPreview> {
  return flattenSingle<IContentPreview>(
    await adminPost<JsonApiDocument>(`${warmupPath(accountId)}/previews`, input)
  );
}

export async function revokeWarmupPrivateLink(
  accountId: string,
  linkId: string
): Promise<IContentPreview> {
  return flattenSingle<IContentPreview>(
    await adminPost<JsonApiDocument>(
      `${warmupPath(accountId)}/previews/${encodeURIComponent(linkId)}/revoke`,
      {}
    )
  );
}

export async function extendWarmupPrivateLink(
  accountId: string,
  linkId: string,
  extendByDays: number
): Promise<IContentPreview> {
  return flattenSingle<IContentPreview>(
    await adminPost<JsonApiDocument>(
      `${warmupPath(accountId)}/previews/${encodeURIComponent(linkId)}/extend`,
      { extendByDays }
    )
  );
}

const ORGANIZATION_APPS_PAGE_SIZE = 100;

async function readOrganizationAppsPage(page: number): Promise<IOrganizationAppsReport> {
  return flattenSingle<IOrganizationAppsReport>(
    await adminGet<JsonApiDocument>(
      `/admin/organization-apps?page=${page}&limit=${ORGANIZATION_APPS_PAGE_SIZE}`
    )
  );
}

/** Every organization: the API pages the report, so walk the pages. */
export async function readOrganizationAppsReport(): Promise<IOrganizationAppsReport> {
  const first = await readOrganizationAppsPage(1);
  const organizations = [...first.organizations];

  for (let page = 2; page <= first.pagination.pages; page += 1) {
    organizations.push(...(await readOrganizationAppsPage(page)).organizations);
  }

  return { ...first, organizations };
}

export interface AdminTrainingRow {
  brandId: string | null;
  createdAt: string | null;
  id: string;
  isActive: boolean | null;
  label: string;
  model: string | null;
  organizationId: string | null;
  status: string | null;
  totalGeneratedImages: number | null;
  totalSources: number | null;
}

export interface AdminTrainingsReport {
  byStatus: Record<string, number>;
  total: number;
  trainings: AdminTrainingRow[];
}

const TRAININGS_PAGE_SIZE = 100;

function readRelationId(value: { id: string } | string | undefined): string | null {
  if (typeof value === 'string') return value;
  return value?.id ?? null;
}

function toTrainingRow(training: ITraining): AdminTrainingRow {
  return {
    brandId: readRelationId(training.brand),
    createdAt: training.createdAt ?? null,
    id: training.id,
    isActive: training.isActive ?? null,
    label: training.label,
    model: training.model ?? null,
    organizationId: readRelationId(training.organization),
    status: training.status ?? null,
    totalGeneratedImages: training.totalGeneratedImages ?? null,
    totalSources: training.totalSources ?? null,
  };
}

async function readOrganizationTrainings(organizationId: string): Promise<AdminTrainingRow[]> {
  const trainings: AdminTrainingRow[] = [];
  let pages = 1;

  for (let page = 1; page <= pages; page += 1) {
    const document = await adminGet<JsonApiDocument>(
      `/trainings?organizationId=${encodeURIComponent(organizationId)}&page=${page}&limit=${TRAININGS_PAGE_SIZE}`
    );
    pages = extractPagination(document)?.pages ?? 1;
    trainings.push(...flattenCollection<ITraining>(document).map(toTrainingRow));
  }

  return trainings;
}

/**
 * Every training across organizations, newest first. `GET /trainings` only widens to
 * all orgs for a super admin when the query names one, so ask once per organization.
 */
export async function readTrainingsReport(): Promise<AdminTrainingsReport> {
  const { organizations } = await readOrganizationsReport();
  const trainings: AdminTrainingRow[] = [];

  for (const organization of organizations) {
    trainings.push(...(await readOrganizationTrainings(organization.id)));
  }

  trainings.sort((a, b) => (b.createdAt ?? '').localeCompare(a.createdAt ?? ''));

  const byStatus: Record<string, number> = {};
  for (const training of trainings) {
    const status = training.status ?? 'unknown';
    byStatus[status] = (byStatus[status] ?? 0) + 1;
  }

  return { byStatus, total: trainings.length, trainings };
}

export async function readOnboardingFunnel(days: number): Promise<IOnboardingFunnelReport> {
  return flattenSingle<IOnboardingFunnelReport>(
    await adminGet<JsonApiDocument>(`/admin/onboarding-funnel?days=${days}`)
  );
}

export async function readOnboardingDrafts(
  days: number,
  limit: number
): Promise<IOnboardingDraftsReview> {
  return flattenSingle<IOnboardingDraftsReview>(
    await adminGet<JsonApiDocument>(`/admin/onboarding-funnel/drafts?days=${days}&limit=${limit}`)
  );
}

export async function readPublishPipeline(
  days: number,
  isAnyDecision = false
): Promise<IPublishPipelineReport> {
  const anyDecision = isAnyDecision ? '&anyDecision=true' : '';
  return flattenSingle<IPublishPipelineReport>(
    await adminGet<JsonApiDocument>(`/admin/publish-pipeline?days=${days}${anyDecision}`)
  );
}

export async function readOutputQuality(days: number): Promise<IOutputQualityReport> {
  return flattenSingle<IOutputQualityReport>(
    await adminGet<JsonApiDocument>(`/admin/output-quality?days=${days}`)
  );
}

const ORGANIZATIONS_PAGE_SIZE = 100;

async function readOrganizationsPage(
  page: number,
  isIncludingDeleted: boolean
): Promise<IOrganizationsReport> {
  const deleted = isIncludingDeleted ? '&includeDeleted=true' : '';
  return flattenSingle<IOrganizationsReport>(
    await adminGet<JsonApiDocument>(
      `/admin/organizations?page=${page}&limit=${ORGANIZATIONS_PAGE_SIZE}${deleted}`
    )
  );
}

/** Every organization: the API pages the list, so walk the pages. */
export async function readOrganizationsReport(
  isIncludingDeleted = false
): Promise<IOrganizationsReport> {
  const first = await readOrganizationsPage(1, isIncludingDeleted);
  const organizations = [...first.organizations];

  for (let page = 2; page <= first.pagination.pages; page += 1) {
    organizations.push(...(await readOrganizationsPage(page, isIncludingDeleted)).organizations);
  }

  return { ...first, organizations };
}

export async function readPricingReport(): Promise<AdminModelPricingReport> {
  return flattenSingle<AdminModelPricingReport>(
    await adminGet<JsonApiDocument>('/admin/model-pricing')
  );
}

export function filterPricingRows(
  report: AdminModelPricingReport,
  filter: PricingReportFilter
): AdminModelPricingRow[] {
  return report.rows.filter((row) => {
    if (filter.provider && row.provider !== filter.provider) return false;
    if (filter.level) return row.attentionLevel === filter.level;
    if (filter.isAttentionOnly) return row.attentionLevel !== null;
    return true;
  });
}

/** Queue the provider price import now instead of waiting for the daily schedule. */
export async function syncProviderPrices(provider: PriceSyncProvider): Promise<QueuedPriceSync[]> {
  const result = await adminPost<{ queued: QueuedPriceSync[] }>('/admin/model-pricing/sync', {
    provider,
  });
  return result.queued;
}

/**
 * "Fix pricing" from the admin app: re-apply the reviewed rate sheet to models
 * it prices, approve pending provider rates, and queue the import for models
 * with no rates. Every model that needs it when no ids are given.
 */
export function fixModelPricing(modelIds?: readonly string[]): Promise<ModelPricingFixResult> {
  return adminPost<ModelPricingFixResult>(
    '/admin/model-pricing/fix',
    modelIds?.length ? { modelIds } : {}
  );
}

/** Report rows `fix` acts on: anything red, or with an approvable pending rate. */
export function findPricingFixTargets(
  report: AdminModelPricingReport,
  models: readonly string[] = []
): AdminModelPricingRow[] {
  return report.rows.filter(
    (row) =>
      (row.isRateApprovalAvailable || row.attentionLevel !== null) &&
      (models.length === 0 || models.includes(row.id) || models.includes(row.key))
  );
}

export function seedArticles(input: ArticlesSeedInput): Promise<ArticlesSeedSummary> {
  return adminPost<ArticlesSeedSummary>('/admin/seeds/articles', input);
}

export function seedTemplates(input: TemplatesSeedInput): Promise<TemplatesSeedSummary> {
  return adminPost<TemplatesSeedSummary>('/admin/seeds/templates', input);
}

export function seedWorkflows(input: WorkflowsSeedInput): Promise<WorkflowsSeedSummary> {
  return adminPost<WorkflowsSeedSummary>('/admin/seeds/workflows', input);
}

/**
 * Promote a model's pending provider rates. `expectedPendingVersion` pins the
 * exact pending contract the operator reviewed; the API rejects a stale one.
 */
export async function approvePricingRates(
  modelId: string,
  expectedPendingVersion: string
): Promise<AdminModelPricingReport> {
  return flattenSingle<AdminModelPricingReport>(
    await adminPost<JsonApiDocument>(
      `/admin/model-pricing/${encodeURIComponent(modelId)}/approve-rates`,
      { expectedPendingVersion }
    )
  );
}

/** The pending version an approval must name, or undefined when there is none. */
export function findPendingVersion(
  report: AdminModelPricingReport,
  modelId: string
): string | undefined {
  const row = report.rows.find(
    (candidate) => candidate.id === modelId || candidate.key === modelId
  );
  return row?.isRateApprovalAvailable ? row.pending?.version : undefined;
}

/** The pricing report row for a model id or key, or undefined when it is not listed. */
export function findModelRow(
  report: AdminModelPricingReport,
  modelId: string
): AdminModelPricingRow | undefined {
  return report.rows.find((candidate) => candidate.id === modelId || candidate.key === modelId);
}

/**
 * Retire a model its provider removed. The row stays, with no successor, and is
 * never deleted: a run that still names it stops with a notification.
 */
/**
 * "Fetch now": queue a read of one provider model by endpoint. It lands as a
 * pending registry row that `approveModel` then approves.
 */
export function fetchProviderModel(input: {
  category: string;
  endpoint: string;
  provider: ModelFetchProvider;
}): Promise<{ jobId: string }> {
  return adminPost<{ jobId: string }>('/admin/model-pricing/fetch', input);
}

/**
 * Approve a registry model: promotes its pending provider contract (schema
 * and rates) and turns it on for every organization that has not turned it
 * off. The same review the admin app runs.
 */
export async function approveModel(modelId: string): Promise<void> {
  await adminPatch<JsonApiDocument>(`/models/${encodeURIComponent(modelId)}`, {
    reviewStatus: 'approved',
  });
}

export interface ProviderRetirement {
  categoriesLosingDefault: string[];
  isDryRun: boolean;
  models: { category: string; id: string; isDefault: boolean; key: string }[];
  provider: string;
  retiredAt: string | null;
}

/** Retire a provider and its platform models; `isDryRun` only lists them. */
export function retireProvider(provider: string, isDryRun: boolean): Promise<ProviderRetirement> {
  return adminPost<ProviderRetirement>(
    `/admin/model-pricing/providers/${encodeURIComponent(provider)}/retire`,
    { isDryRun }
  );
}

/** Undo a provider retirement; its models come back one approval at a time. */
export async function restoreProvider(provider: string): Promise<void> {
  await adminPost<{ provider: string }>(
    `/admin/model-pricing/providers/${encodeURIComponent(provider)}/restore`
  );
}

export async function retireModel(modelId: string): Promise<void> {
  await adminPatch<JsonApiDocument>(`/models/${encodeURIComponent(modelId)}`, {
    lifecycle: 'RETIRED',
  });
}

export async function readSystemBrand(): Promise<SystemBrandRevision> {
  return flattenSingle<SystemBrandRevision>(await adminGet<JsonApiDocument>('/admin/system-brand'));
}

export async function updateSystemBrand(
  revisionId: string,
  content: unknown,
  updatedAt: string
): Promise<SystemBrandRevision> {
  return flattenSingle<SystemBrandRevision>(
    await adminPatch<JsonApiDocument>(
      `/admin/system-brand/revisions/${encodeURIComponent(revisionId)}`,
      { content, updatedAt }
    )
  );
}

export async function approveSystemBrand(
  revisionId: string,
  updatedAt: string
): Promise<SystemBrandRevision> {
  return flattenSingle<SystemBrandRevision>(
    await adminPost<JsonApiDocument>(
      `/admin/system-brand/revisions/${encodeURIComponent(revisionId)}/approve`,
      { updatedAt }
    )
  );
}

export async function readHarnessActivation(): Promise<IHarnessActivationReport> {
  return flattenSingle<IHarnessActivationReport>(
    await adminGet<JsonApiDocument>('/admin/harness/activation')
  );
}

export const DISCORD_CHANNELS = [
  'alerts',
  'deployments',
  'models',
  'posts',
  'studio',
  'users',
] as const;

export type DiscordChannel = (typeof DISCORD_CHANNELS)[number];

/** Read-only: the same overview the admin notifications settings page shows. */
export async function readNotificationStatus(): Promise<ISystemNotificationOverview> {
  return flattenSingle<ISystemNotificationOverview>(
    await adminGet<JsonApiDocument>('/admin/system-notifications')
  );
}

/**
 * Operator Discord channels the API reports with no channel ID. The overview
 * never carries the IDs themselves, so this says set or empty, nothing more.
 */
export function findMissingDiscordChannels(
  status: ISystemNotificationOverview,
  expectedChannels: readonly DiscordChannel[] = DISCORD_CHANNELS
): DiscordChannel[] {
  const missing = new Set(status.configuration.discord?.missingChannels ?? []);
  return expectedChannels.filter((channel) => missing.has(channel));
}

/**
 * The expected pack ids that are not loaded from a configured external pack.
 * A built-in pack with the same id does not count: fallback is not activation.
 */
export function findMissingExternalPacks(
  report: IHarnessActivationReport,
  expectedPackIds: readonly string[]
): string[] {
  const loaded = new Set(
    report.external
      .filter((activation) => activation.state === 'loaded' && activation.packId)
      .map((activation) => activation.packId)
  );
  return expectedPackIds.filter((packId) => !loaded.has(packId));
}
