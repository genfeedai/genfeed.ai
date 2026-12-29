import { AdPerformanceService } from '@api/collections/ad-performance/services/ad-performance.service';
import { CredentialsService } from '@api/collections/credentials/services/credentials.service';
import { scopedWhere } from '@api/index';
import { GoogleAdsService } from '@api/services/integrations/google-ads/services/google-ads.service';
import { GoogleAdsAccountsService } from '@api/services/integrations/google-ads/services/google-ads-accounts.service';
import { MetaAdsService } from '@api/services/integrations/meta-ads/services/meta-ads.service';
import { TikTokAdsService } from '@api/services/integrations/tiktok-ads/services/tiktok-ads.service';
import { TikTokAdsOAuthService } from '@api/services/integrations/tiktok-ads/services/tiktok-ads-oauth.service';
import { CredentialPlatform } from '@genfeedai/contracts';
import {
  type NormalizedAdPerformanceRecord,
  normalizeGoogleAdsCampaignMetricsRecord,
  normalizeMetaCampaignInsightRecord,
} from '@genfeedai/integrations/ads';
import { Traced } from '@libs/tracing/traced';
import { EncryptionUtil } from '@libs/utils/encryption/encryption.util';
import { Injectable } from '@nestjs/common';

type DiscoveredCredential = {
  brandId: string;
  credentialId: string;
  externalHandle?: string;
};

type PerformanceEnvelope = {
  brandId: string;
  credentialId: string;
  organizationId: string;
  records: NormalizedAdPerformanceRecord[];
};

const DEFAULT_SYNC_DAYS = 30;

@Traced()
@Injectable()
export class AdAutomationWorkflowService {
  constructor(
    private readonly credentialsService: CredentialsService,
    private readonly adPerformanceService: AdPerformanceService,
    private readonly metaAdsService: MetaAdsService,
    private readonly googleAdsService: GoogleAdsService,
    private readonly googleAdsAccountsService: GoogleAdsAccountsService,
    private readonly tikTokAdsService: TikTokAdsService,
    private readonly tikTokAdsOAuthService: TikTokAdsOAuthService,
  ) {}

  async discoverCredentials(
    organizationId: string,
    input: Record<string, unknown>,
  ): Promise<{ credentials: DiscoveredCredential[] }> {
    const platform = this.readPlatform(input.platform);
    const result = await this.credentialsService.findAll(
      {
        where: scopedWhere(organizationId, {
          accessToken: { not: null },
          brandId: { not: null },
          isConnected: true,
          platform,
        }),
      },
      { limit: 100, pagination: false },
    );
    return {
      credentials: result.docs.flatMap((credential) => {
        const credentialId = this.readOptionalString(credential.id);
        const brandId = this.readOptionalString(credential.brandId);
        if (!credentialId || !brandId) {
          return [];
        }
        const externalHandle = this.readOptionalString(
          credential.externalHandle,
        );
        return [
          {
            brandId,
            credentialId,
            ...(externalHandle ? { externalHandle } : {}),
          },
        ];
      }),
    };
  }

  async fetchMeta(
    organizationId: string,
    input: Record<string, unknown>,
  ): Promise<{ provider: 'meta'; rows: Array<Record<string, unknown>> }> {
    const credentials = this.readCredentials(input);
    const rows: Array<Record<string, unknown>> = [];
    const { startDate, endDate } = this.syncRange();
    for (const reference of credentials) {
      const credential = await this.resolveCredential(
        organizationId,
        reference.credentialId,
        CredentialPlatform.FACEBOOK,
      );
      const accessToken = this.decryptRequired(credential.accessToken);
      const accounts = await this.metaAdsService.getAdAccounts(accessToken);
      for (const account of accounts) {
        const campaigns = await this.metaAdsService.listCampaigns(
          accessToken,
          account.id,
          { limit: 100 },
        );
        for (const campaign of campaigns) {
          const insights = await this.metaAdsService.getCampaignInsights(
            accessToken,
            campaign.id,
            { timeRange: { since: startDate, until: endDate } },
          );
          rows.push({
            accountId: account.id,
            brandId: reference.brandId,
            campaign,
            credentialId: reference.credentialId,
            insights,
          });
        }
      }
    }
    return { provider: 'meta', rows };
  }

  async normalizeMeta(
    organizationId: string,
    input: Record<string, unknown>,
  ): Promise<{ performance: PerformanceEnvelope[] }> {
    const rows = this.readRows(input.providerData);
    return {
      performance: rows.map((row) => ({
        brandId: this.requiredString(row.brandId, 'brandId'),
        credentialId: this.requiredString(row.credentialId, 'credentialId'),
        organizationId,
        records: this.readArray(row.insights).map((insight) =>
          normalizeMetaCampaignInsightRecord({
            campaign: row.campaign as Parameters<
              typeof normalizeMetaCampaignInsightRecord
            >[0]['campaign'],
            externalAccountId: this.requiredString(row.accountId, 'accountId'),
            insight: {
              ...(insight as Parameters<
                typeof normalizeMetaCampaignInsightRecord
              >[0]['insight']),
              actionValues: this.readArray(
                (insight as Record<string, unknown>).actionValues,
              ).map((value) => {
                const record = this.readRecord(value);
                return {
                  actionType:
                    this.readOptionalString(record.action_type) ??
                    this.readOptionalString(record.actionType) ??
                    '',
                  value: String(record.value ?? ''),
                };
              }),
            },
          }),
        ),
      })),
    };
  }

  async fetchGoogle(
    organizationId: string,
    input: Record<string, unknown>,
  ): Promise<{ provider: 'google'; rows: Array<Record<string, unknown>> }> {
    const credentials = this.readCredentials(input);
    const rows: Array<Record<string, unknown>> = [];
    const { startDate, endDate } = this.syncRange();
    for (const reference of credentials) {
      const credential = await this.resolveCredential(
        organizationId,
        reference.credentialId,
        CredentialPlatform.GOOGLE_ADS,
      );
      const accessToken = this.decryptRequired(credential.accessToken);
      const accounts =
        await this.googleAdsAccountsService.listSelectable(accessToken);
      for (const account of accounts) {
        const loginCustomerId =
          account.managerId ?? credential.externalParentId ?? undefined;
        const campaigns = await this.googleAdsService.listCampaigns(
          accessToken,
          account.id,
          { isRemovedIncluded: true },
          loginCustomerId,
        );
        for (const campaign of campaigns) {
          const metrics = await this.googleAdsService.getCampaignMetrics(
            accessToken,
            account.id,
            campaign.id,
            {
              dateRange: { endDate, startDate },
              limit: 1000,
              segmentByDate: true,
            },
            loginCustomerId,
          );
          rows.push({
            accountId: account.id,
            brandId: reference.brandId,
            credentialId: reference.credentialId,
            currency: account.currencyCode,
            metrics,
          });
        }
      }
    }
    return { provider: 'google', rows };
  }

  async normalizeGoogle(
    organizationId: string,
    input: Record<string, unknown>,
  ): Promise<{ performance: PerformanceEnvelope[] }> {
    const rows = this.readRows(input.providerData);
    return {
      performance: rows.map((row) => ({
        brandId: this.requiredString(row.brandId, 'brandId'),
        credentialId: this.requiredString(row.credentialId, 'credentialId'),
        organizationId,
        records: this.readArray(row.metrics).map((metrics) =>
          normalizeGoogleAdsCampaignMetricsRecord({
            currency: this.requiredString(row.currency, 'currency'),
            externalAccountId: this.requiredString(row.accountId, 'accountId'),
            metrics: metrics as Parameters<
              typeof normalizeGoogleAdsCampaignMetricsRecord
            >[0]['metrics'],
          }),
        ),
      })),
    };
  }

  async fetchTikTok(
    organizationId: string,
    input: Record<string, unknown>,
  ): Promise<{ provider: 'tiktok'; rows: Array<Record<string, unknown>> }> {
    const credentials = this.readCredentials(input);
    const rows: Array<Record<string, unknown>> = [];
    const { startDate, endDate } = this.syncRange();
    for (const reference of credentials) {
      const credential = await this.resolveCredential(
        organizationId,
        reference.credentialId,
        CredentialPlatform.TIKTOK_ADS,
      );
      const accessToken = this.decryptRequired(credential.accessToken);
      const advertiserIds =
        await this.tikTokAdsOAuthService.listAuthorizedAdvertiserIds(
          accessToken,
        );
      const accounts = await this.tikTokAdsService.getAdAccounts(
        accessToken,
        advertiserIds,
      );
      for (const account of accounts) {
        const campaigns = await this.tikTokAdsService.listCampaigns(
          accessToken,
          account.advertiserId,
          { pageSize: 100 },
        );
        for (const campaign of campaigns) {
          const insights = await this.tikTokAdsService.getCampaignInsights(
            accessToken,
            account.advertiserId,
            campaign.campaignId,
            { endDate, pageSize: 1000, startDate },
          );
          rows.push({
            account,
            brandId: reference.brandId,
            campaign,
            credentialId: reference.credentialId,
            insights,
          });
        }
      }
    }
    return { provider: 'tiktok', rows };
  }

  async normalizeTikTok(
    organizationId: string,
    input: Record<string, unknown>,
  ): Promise<{ performance: PerformanceEnvelope[] }> {
    const rows = this.readRows(input.providerData);
    return {
      performance: rows.map((row) => {
        const account = this.readRecord(row.account);
        const campaign = this.readRecord(row.campaign);
        const spendRecords = this.readArray(row.insights).map((value) => {
          const insight = this.readRecord(value);
          const spend = this.readNumber(insight.spend);
          const conversions = this.readNumber(insight.conversions);
          const campaignObjective = this.readOptionalString(campaign.objective);
          const campaignStatus = this.readOptionalString(campaign.status);
          return {
            campaignName: this.requiredString(
              campaign.campaignName,
              'campaignName',
            ),
            ...(campaignObjective ? { campaignObjective } : {}),
            ...(campaignStatus ? { campaignStatus } : {}),
            clicks: this.readNumber(insight.clicks),
            conversions,
            ...(conversions > 0
              ? { cpa: this.readNumber(insight.costPerConversion) }
              : {}),
            cpc: this.readNumber(insight.cpc),
            cpm: this.readNumber(insight.cpm),
            ctr: this.readNumber(insight.ctr),
            currency: this.readOptionalString(account.currency) ?? 'USD',
            dataConfidence: 0.7,
            date: this.requiredString(insight.statTimeDay, 'statTimeDay'),
            externalAccountId: this.requiredString(
              account.advertiserId,
              'advertiserId',
            ),
            externalCampaignId: this.requiredString(
              campaign.campaignId,
              'campaignId',
            ),
            granularity: 'campaign' as const,
            impressions: this.readNumber(insight.impressions),
            platform: 'tiktok' as const,
            spend,
          } satisfies NormalizedAdPerformanceRecord;
        });
        return {
          brandId: this.requiredString(row.brandId, 'brandId'),
          credentialId: this.requiredString(row.credentialId, 'credentialId'),
          organizationId,
          records: spendRecords,
        };
      }),
    };
  }

  async persistPerformance(
    organizationId: string,
    input: Record<string, unknown>,
  ): Promise<{ persisted: number }> {
    const envelopes = this.readPerformance(input.performance);
    let persisted = 0;
    for (const envelope of envelopes) {
      if (envelope.organizationId !== organizationId) {
        throw new Error('Ad performance organization scope mismatch');
      }
      const records = envelope.records.map((record) => ({
        adPlatform: record.platform,
        bodyText: record.bodyText,
        brandId: envelope.brandId,
        campaignName: record.campaignName,
        campaignObjective: record.campaignObjective,
        campaignStatus: record.campaignStatus,
        clicks: record.clicks,
        conversions: record.conversions,
        cpa: record.cpa,
        cpc: record.cpc,
        cpm: record.cpm,
        credentialId: envelope.credentialId,
        ctaText: record.ctaText,
        ctr: record.ctr,
        currency: record.currency,
        dataConfidence: record.dataConfidence,
        date: new Date(record.date),
        externalAccountId: record.externalAccountId,
        externalAdId: record.externalAdId,
        externalAdSetId: record.externalAdSetId,
        externalCampaignId: record.externalCampaignId,
        granularity: record.granularity,
        headlineText: record.headlineText,
        impressions: record.impressions,
        organizationId,
        revenue: record.revenue,
        roas: record.roas,
        spend: record.spend,
      }));
      if (records.length > 0) {
        persisted += await this.adPerformanceService.upsertBatch(records);
      }
    }
    return { persisted };
  }

  private async resolveCredential(
    organizationId: string,
    credentialId: string,
    platform: CredentialPlatform,
  ) {
    const credential = await this.credentialsService.findOne({
      id: credentialId,
      isConnected: true,
      isDeleted: false,
      organizationId,
      platform,
    });
    if (!credential) {
      throw new Error(`Credential ${credentialId} is unavailable`);
    }
    return credential;
  }

  private readCredentials(value: unknown): DiscoveredCredential[] {
    const record = this.readRecord(value);
    if (record.item !== undefined) {
      return [this.readCredentialReference(record.item)];
    }
    if (!Array.isArray(record.credentials)) {
      return [this.readCredentialReference(value)];
    }
    return record.credentials.map((credential) =>
      this.readCredentialReference(credential),
    );
  }

  private readCredentialReference(value: unknown): DiscoveredCredential {
    const credential = this.readRecord(value);
    const externalHandle = this.readOptionalString(credential.externalHandle);
    return {
      brandId: this.requiredString(credential.brandId, 'brandId'),
      credentialId: this.requiredString(
        credential.credentialId,
        'credentialId',
      ),
      ...(externalHandle ? { externalHandle } : {}),
    };
  }

  private readRows(value: unknown): Array<Record<string, unknown>> {
    const record = this.readRecord(value);
    if (!Array.isArray(record.rows)) {
      throw new Error('Ad normalization requires provider rows');
    }
    return record.rows.map((row) => this.readRecord(row));
  }

  private readPerformance(value: unknown): PerformanceEnvelope[] {
    const record = this.readRecord(value);
    if (!Array.isArray(record.performance)) {
      throw new Error('Ad persistence requires normalized performance');
    }
    return record.performance as PerformanceEnvelope[];
  }

  private readPlatform(value: unknown): CredentialPlatform {
    if (
      value === CredentialPlatform.FACEBOOK ||
      value === CredentialPlatform.GOOGLE_ADS
    ) {
      return value;
    }
    // Seeded sync workflows name the ad network; its ad accounts live on their
    // own credential, apart from the organic TikTok login.
    if (value === CredentialPlatform.TIKTOK) {
      return CredentialPlatform.TIKTOK_ADS;
    }
    throw new Error('Ad credential discovery requires a supported platform');
  }

  private syncRange(): { endDate: string; startDate: string } {
    const end = new Date(Date.now() - 24 * 60 * 60 * 1000);
    const start = new Date(end);
    start.setDate(start.getDate() - DEFAULT_SYNC_DAYS);
    return {
      endDate: end.toISOString().slice(0, 10),
      startDate: start.toISOString().slice(0, 10),
    };
  }

  private decryptRequired(value: unknown): string {
    const encrypted = this.requiredString(value, 'accessToken');
    return EncryptionUtil.decrypt(encrypted);
  }

  private readRecord(value: unknown): Record<string, unknown> {
    return value !== null && typeof value === 'object' && !Array.isArray(value)
      ? (value as Record<string, unknown>)
      : {};
  }

  private readArray(value: unknown): unknown[] {
    return Array.isArray(value) ? value : [];
  }

  private readNumber(value: unknown): number {
    const numeric = typeof value === 'number' ? value : Number(value);
    return Number.isFinite(numeric) ? numeric : 0;
  }

  private readOptionalString(value: unknown): string | undefined {
    return typeof value === 'string' && value.trim().length > 0
      ? value
      : undefined;
  }

  private requiredString(value: unknown, field: string): string {
    const resolved = this.readOptionalString(value);
    if (!resolved) {
      throw new Error(`Ad workflow requires ${field}`);
    }
    return resolved;
  }
}
