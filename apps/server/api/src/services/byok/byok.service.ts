import { createHash } from 'node:crypto';
import { OrganizationSettingsService } from '@api/collections/organization-settings/services/organization-settings.service';
import { OrganizationPaidAccessService } from '@api/common/subscriptions/organization-paid-access.service';
import { encodeJwtToken } from '@api/helpers/utils/jwt/jwt.util';
import { byokCredentialId } from '@api/services/byok/byok-credential-id.util';
import type { ResolvedByokCredential } from '@api/services/byok/byok-credential-identity.interface';
import { assertTierIncludesByok } from '@api/services/byok/byok-tier-entitlement.util';
import { CacheService } from '@api/services/cache/cache.service';
import { parseCrunEstimate } from '@api/services/integrations/crun/crun-response.schema';
import { BflDirectClient } from '@api/services/integrations/direct-media/bfl/bfl-direct.client';
import { GoogleDirectClient } from '@api/services/integrations/direct-media/google/google-direct.client';
import { RunwayDirectClient } from '@api/services/integrations/direct-media/runway/runway-direct.client';
import { XaiDirectClient } from '@api/services/integrations/direct-media/xai/xai-direct.client';
import { validateFliqKey } from '@api/services/integrations/fliq/fliq-key-validation';
import {
  HIGGSFIELD_API_BASE,
  HIGGSFIELD_CREDENTIAL_PROBE_PATH,
} from '@api/services/integrations/higgsfield/helpers/higgsfield.catalog';
import { OPENROUTER_FIRST_PARTY_PROVIDER_POLICY } from '@api/services/integrations/openrouter/dto/openrouter.dto';
import { validateVexqoKey } from '@api/services/integrations/vexqo/vexqo-key-validation';
import { validateVoyagerKey } from '@api/services/integrations/voyager/voyager-key-validation';
import { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import { ByokProvider } from '@genfeedai/contracts';
import { LLM_DEFAULTS } from '@genfeedai/contracts/constants';
import type {
  IByokKeyEntry,
  IByokProviderStatus,
} from '@genfeedai/contracts/interfaces';
import { isByokBarredTier } from '@genfeedai/pricing';
import {
  type Prisma,
  type PrismaClient,
  toPrismaJson,
} from '@genfeedai/prisma';
import { LoggerService } from '@libs/logger/logger.service';
import { Traced } from '@libs/tracing/traced';
import { EncryptionUtil } from '@libs/utils/encryption/encryption.util';
import { HttpService } from '@nestjs/axios';
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
} from '@nestjs/common';
import { firstValueFrom } from 'rxjs';

/**
 * Provider chrome only — no model catalogs. Model lists go stale and must not
 * live in this map; the UI shows name + logo + connection status.
 */
function readOpenRouterValidationError(error: unknown): {
  message?: string;
  status?: number;
} {
  if (!error || typeof error !== 'object') {
    return {};
  }

  const record = error as {
    message?: unknown;
    response?: { data?: unknown; status?: unknown };
  };
  const status =
    typeof record.response?.status === 'number'
      ? record.response.status
      : undefined;
  const responseData = record.response?.data;
  const providerMessage =
    typeof responseData === 'string'
      ? responseData
      : responseData &&
          typeof responseData === 'object' &&
          'error' in responseData &&
          responseData.error &&
          typeof responseData.error === 'object' &&
          'message' in responseData.error &&
          typeof responseData.error.message === 'string'
        ? responseData.error.message
        : typeof record.message === 'string'
          ? record.message
          : undefined;

  return { message: providerMessage, status };
}

function describeOpenRouterValidationError(error: unknown): string {
  const { message, status } = readOpenRouterValidationError(error);

  if (status === 401 || status === 403) {
    return 'Invalid OpenRouter API key';
  }

  const normalized = message?.toLowerCase() ?? '';
  if (
    normalized.includes('data policy') ||
    normalized.includes('data_collection') ||
    normalized.includes('zdr') ||
    normalized.includes('no endpoints found')
  ) {
    return 'OpenRouter rejected the key under first-party routing (zdr / no data collection)';
  }

  return 'OpenRouter key validation failed';
}

const BYOK_PROVIDER_LABELS: Record<
  ByokProvider,
  {
    label: string;
    /** Kept empty on purpose — do not list models here. */
    description: string;
    docsUrl: string;
    requiresSecret?: boolean;
    supportsOAuth?: boolean;
  }
> = {
  [ByokProvider.ANTHROPIC]: {
    description: '',
    docsUrl: 'https://console.anthropic.com/settings/keys',
    label: 'Anthropic',
  },
  [ByokProvider.OPENAI]: {
    description: '',
    docsUrl: 'https://platform.openai.com/api-keys',
    label: 'OpenAI',
    supportsOAuth: true,
  },
  [ByokProvider.OPENROUTER]: {
    description: '',
    docsUrl: 'https://openrouter.ai/keys',
    label: 'OpenRouter',
  },
  [ByokProvider.ELEVENLABS]: {
    description: '',
    docsUrl: 'https://elevenlabs.io/app/settings/api-keys',
    label: 'ElevenLabs',
  },
  [ByokProvider.REPLICATE]: {
    description: '',
    docsUrl: 'https://replicate.com/account/api-tokens',
    label: 'Replicate',
  },
  [ByokProvider.CRUN]: {
    description: '',
    docsUrl: 'https://crun.ai/user-api-key',
    label: 'Crun',
  },
  [ByokProvider.FAL]: {
    description: '',
    docsUrl: 'https://fal.ai/dashboard/keys',
    label: 'fal.ai',
  },
  [ByokProvider.ARGIL]: {
    description: '',
    docsUrl: 'https://app.argil.ai',
    label: 'Argil',
  },
  [ByokProvider.HEYGEN]: {
    description: '',
    docsUrl: 'https://app.heygen.com/settings',
    label: 'HeyGen',
  },
  [ByokProvider.HEDRA]: {
    description: '',
    docsUrl: 'https://www.hedra.com/settings',
    label: 'Hedra',
  },
  [ByokProvider.KLINGAI]: {
    description: '',
    docsUrl: 'https://klingai.com',
    label: 'Kling AI',
    requiresSecret: true,
  },
  [ByokProvider.LEONARDOAI]: {
    description: '',
    docsUrl: 'https://app.leonardo.ai/api-access',
    label: 'Leonardo.AI',
  },
  [ByokProvider.HIGGSFIELD]: {
    description: '',
    docsUrl: 'https://docs.higgsfield.ai',
    label: 'Higgsfield',
    requiresSecret: true,
  },
  [ByokProvider.APIFY]: {
    description: '',
    docsUrl: 'https://console.apify.com/account/integrations',
    label: 'Apify',
  },
  [ByokProvider.VEXQO]: {
    description: '',
    docsUrl: 'https://vexqo.dev/meta-ad-library-api/',
    label: 'Vexqo',
  },
  [ByokProvider.GOOGLE]: {
    description: '',
    docsUrl: 'https://aistudio.google.com/apikey',
    label: 'Google Gemini API',
  },
  [ByokProvider.XAI]: {
    description: '',
    docsUrl: 'https://console.x.ai',
    label: 'xAI',
  },
  [ByokProvider.BFL]: {
    description: '',
    docsUrl: 'https://api.bfl.ai',
    label: 'Black Forest Labs',
  },
  [ByokProvider.RUNWAY]: {
    description: '',
    docsUrl: 'https://dev.runwayml.com',
    label: 'Runway',
  },
  [ByokProvider.FLIQ]: {
    description: 'Seedance video and Seedream image generation',
    docsUrl: 'https://letsfliq.com/docs',
    label: 'Fliq',
  },
  [ByokProvider.VOYAGER]: {
    description: '',
    docsUrl: 'https://api.voyager.so/v1/openapi.json',
    label: 'Voyager',
  },
};

/**
 * Organization-owned provider keys (BYOK). On deployments with organization
 * billing, BYOK is a paid-subscription feature: keys can only be saved, and a
 * stored key only resolves, while the organization holds a paid grant. Every
 * credit bypass and provider factory resolves keys here, so an unpaid
 * organization falls back to Genfeed-hosted generation billed in credits.
 */
@Traced()
@Injectable()
export class ByokService {
  constructor(
    private readonly organizationSettingsService: OrganizationSettingsService,
    private readonly organizationPaidAccessService: OrganizationPaidAccessService,
    private readonly httpService: HttpService,
    private readonly logger: LoggerService,
    private readonly prisma: PrismaService,
    private readonly cache: CacheService,
  ) {}

  /**
   * Resolve the API key for a given provider from the organization's BYOK settings.
   * Returns decrypted apiKey (and apiSecret if present), or undefined when no
   * enabled key exists or the organization is not entitled to BYOK.
   */
  async resolveApiKey(
    orgId: string,
    provider: ByokProvider,
  ): Promise<{ apiKey: string; apiSecret?: string } | undefined> {
    try {
      return await this.lookupApiKey(orgId, provider);
    } catch (error: unknown) {
      this.logger.error('Failed to resolve BYOK API key', {
        error,
        orgId,
        provider,
      });
      return undefined;
    }
  }

  /**
   * Same resolution as {@link resolveApiKey}, but a failed lookup (settings
   * read, entitlement read, decryption) throws instead of reading as "no
   * key". `undefined` therefore always means the key is confirmed missing,
   * disabled or not entitled — callers that fail accepted work on a missing
   * key (the Replicate pollers) must not treat a transient error that way.
   */
  async lookupApiKey(
    orgId: string,
    provider: ByokProvider,
  ): Promise<{ apiKey: string; apiSecret?: string } | undefined> {
    const credential = await this.lookupApiKeyWithIdentity(orgId, provider);
    return credential
      ? { apiKey: credential.apiKey, apiSecret: credential.apiSecret }
      : undefined;
  }

  /** Retained-key drain only; new admission still uses strict lookupApiKey. */
  async lookupRetainedCrunApiKey(
    orgId: string,
  ): Promise<{ apiKey: string } | undefined> {
    const settings = await this.organizationSettingsService.findOne({
      organizationId: orgId,
    });
    if (!settings) return undefined;
    const entry = this.getByokKeys(settings)[ByokProvider.CRUN];
    if (!entry?.apiKey) return undefined;
    return { apiKey: EncryptionUtil.decrypt(entry.apiKey) };
  }

  /**
   * Reads accepted Fliq videos only, so it skips the plan and enabled checks.
   * New submissions still use the strict lookup. Read failures throw;
   * `undefined` means the key is gone.
   */
  async lookupRetainedFliqCredential(
    orgId: string,
  ): Promise<ResolvedByokCredential | undefined> {
    const settings = await this.organizationSettingsService.findOne({
      organizationId: orgId,
    });
    if (!settings) return undefined;
    const entry = this.getByokKeys(settings)[ByokProvider.FLIQ];
    if (!entry?.apiKey) return undefined;
    return {
      credentialId: byokCredentialId(orgId, ByokProvider.FLIQ, entry),
      apiKey: EncryptionUtil.decrypt(entry.apiKey),
    };
  }

  /** Strict lookup whose identity changes only with the encrypted credential version. */
  async lookupApiKeyWithIdentity(
    orgId: string,
    provider: ByokProvider,
  ): Promise<ResolvedByokCredential | undefined> {
    const settings = await this.organizationSettingsService.findOne({
      organizationId: orgId,
    });

    if (!settings) {
      return undefined;
    }

    const byokKeys = this.getByokKeys(settings);
    const entry = byokKeys[provider];

    if (!entry?.isEnabled || !entry.apiKey) {
      return undefined;
    }

    if (
      isByokBarredTier(settings.subscriptionTier) ||
      (await this.organizationPaidAccessService.isSubscriptionGatedStrict(
        orgId,
      ))
    ) {
      return undefined;
    }

    return {
      credentialId: byokCredentialId(orgId, provider, entry),
      apiKey: EncryptionUtil.decrypt(entry.apiKey),
      apiSecret: entry.apiSecret
        ? EncryptionUtil.decrypt(entry.apiSecret)
        : undefined,
    };
  }

  /**
   * Check if BYOK is active for a specific provider in the organization.
   */
  async isByokActiveForProvider(
    orgId: string,
    provider: ByokProvider,
  ): Promise<boolean> {
    const result = await this.resolveApiKey(orgId, provider);
    return !!result;
  }

  /**
   * Reject BYOK key storage for an organization without a paid subscription on
   * a billed deployment.
   */
  async assertByokEntitled(orgId: string): Promise<void> {
    if (await this.organizationPaidAccessService.isSubscriptionGated(orgId)) {
      throw new ForbiddenException(
        'Bring-your-own-key requires a paid subscription. Upgrade your plan to connect provider keys.',
      );
    }

    const settings = await this.organizationSettingsService.findOne({
      organizationId: orgId,
    });
    assertTierIncludesByok(settings?.subscriptionTier);
  }

  /**
   * Save (or update) an encrypted API key for a provider.
   * Sets isByokEnabled = true on the organization settings.
   */
  async saveKey(
    orgId: string,
    provider: ByokProvider,
    apiKey: string,
    apiSecret?: string,
  ): Promise<void> {
    await this.assertByokEntitled(orgId);

    const validation = await this.validateKey(provider, apiKey, apiSecret);
    if (!validation.isValid) {
      throw new BadRequestException(
        validation.error ?? `Invalid ${provider} API key`,
      );
    }

    try {
      const encryptedEntry: IByokKeyEntry = {
        apiKey: EncryptionUtil.encrypt(apiKey),
        apiSecret: apiSecret ? EncryptionUtil.encrypt(apiSecret) : undefined,
        isEnabled: true,
        lastValidatedAt: new Date(),
        provider,
      };

      await this.updateByokKey(orgId, provider, encryptedEntry, true);

      this.logger.log('BYOK key saved', { orgId, provider });
    } catch (error: unknown) {
      this.logger.error('Failed to save BYOK key', { error, orgId, provider });
      throw error;
    }
  }

  /**
   * Save a pre-built BYOK entry (used by OAuth flows where tokens are already encrypted).
   */
  async saveOAuthKey(
    orgId: string,
    provider: ByokProvider,
    entry: IByokKeyEntry,
  ): Promise<void> {
    await this.assertByokEntitled(orgId);

    try {
      await this.updateByokKey(orgId, provider, entry, true);

      this.logger.log('BYOK OAuth key saved', {
        authMode: entry.authMode,
        orgId,
        provider,
      });
    } catch (error: unknown) {
      this.logger.error('Failed to save BYOK OAuth key', {
        error,
        orgId,
        provider,
      });
      throw error;
    }
  }

  /**
   * Update OAuth tokens in-place (after a token refresh).
   */
  async updateOAuthTokens(
    orgId: string,
    provider: ByokProvider,
    accessToken: string,
    refreshToken: string | undefined,
    expiresAt: number,
  ): Promise<void> {
    try {
      await this.prisma.$transaction(
        async (tx) => {
          const existing = await tx.organizationSetting.findFirst({
            where: { organizationId: orgId },
          });

          if (!existing) {
            return;
          }

          const byokKeys = this.getByokKeys(existing);
          const entry = byokKeys[provider] ?? ({} as IByokKeyEntry);

          byokKeys[provider] = {
            ...entry,
            apiKey: EncryptionUtil.encrypt(accessToken),
            apiSecret: refreshToken
              ? EncryptionUtil.encrypt(refreshToken)
              : entry.apiSecret,
            expiresAt,
            lastValidatedAt: new Date(),
          };

          await this.writeByokSettings(tx, existing, {
            byokKeys: toPrismaJson(byokKeys),
          });
        },
        { isolationLevel: 'Serializable' },
      );
    } catch (error: unknown) {
      this.logger.error('Failed to update OAuth tokens', {
        error,
        orgId,
        provider,
      });
      throw error;
    }
  }

  /**
   * Remove a provider's API key from the organization's BYOK settings.
   * If no keys remain, sets isByokEnabled = false.
   */
  async removeKey(orgId: string, provider: ByokProvider): Promise<void> {
    try {
      await this.prisma.$transaction(
        async (tx) => {
          const existing = await tx.organizationSetting.findFirst({
            where: { organizationId: orgId },
          });

          if (!existing) {
            return;
          }

          const byokKeys = this.getByokKeys(existing);
          delete byokKeys[provider];

          const hasRemainingKeys = Object.keys(byokKeys).length > 0;

          await this.writeByokSettings(tx, existing, {
            byokKeys: toPrismaJson(byokKeys),
            isByokEnabled: hasRemainingKeys,
          });
        },
        { isolationLevel: 'Serializable' },
      );

      this.logger.log('BYOK key removed', { orgId, provider });
    } catch (error: unknown) {
      this.logger.error('Failed to remove BYOK key', {
        error,
        orgId,
        provider,
      });
      throw error;
    }
  }

  /**
   * Increment usage counter for a BYOK key. Fire-and-forget — errors are logged but not thrown.
   */
  async incrementUsage(organizationId: string, keyId: string): Promise<void> {
    try {
      await this.prisma.$transaction(
        async (tx) => {
          const existing = await tx.organizationSetting.findFirst({
            where: { organizationId },
          });

          if (!existing) {
            return;
          }

          const byokKeys = this.getByokKeys(existing);
          const entry = byokKeys[keyId as ByokProvider];

          if (entry) {
            byokKeys[keyId as ByokProvider] = {
              ...entry,
              lastUsedAt: new Date(),
              totalRequests: (entry.totalRequests ?? 0) + 1,
            };

            await this.writeByokSettings(tx, existing, {
              byokKeys: toPrismaJson(byokKeys),
            });
          }
        },
        { isolationLevel: 'Serializable' },
      );
    } catch (error: unknown) {
      this.logger.error('Failed to increment BYOK usage', {
        error,
        keyId,
        organizationId,
      });
    }
  }

  /**
   * Get the BYOK status for all providers, including masked keys and enabled state.
   */
  async getStatus(orgId: string): Promise<IByokProviderStatus[]> {
    try {
      const settings = await this.organizationSettingsService.findOne({
        organizationId: orgId,
      });

      const byokKeys = settings ? this.getByokKeys(settings) : {};

      return Object.values(ByokProvider).map((provider) => {
        const entry = byokKeys[provider];
        const config = BYOK_PROVIDER_LABELS[provider];

        let maskedKey: string | null = null;
        if (entry?.apiKey) {
          const decrypted = EncryptionUtil.decrypt(entry.apiKey);
          maskedKey = this.maskKey(decrypted);
        }

        return {
          authMode: entry?.authMode,
          description: config.description,
          docsUrl: config.docsUrl,
          hasKey: !!maskedKey,
          isEnabled: entry?.isEnabled ?? false,
          label: config.label,
          lastUsedAt: entry?.lastUsedAt
            ? new Date(entry.lastUsedAt).toISOString()
            : null,
          lastValidatedAt: entry?.lastValidatedAt
            ? new Date(entry.lastValidatedAt).toISOString()
            : undefined,
          maskedKey,
          provider,
          requiresSecret: config.requiresSecret,
          supportsOAuth: config.supportsOAuth,
          totalRequests: entry?.totalRequests ?? 0,
        };
      });
    } catch (error: unknown) {
      this.logger.error('Failed to get BYOK status', { error, orgId });
      throw error;
    }
  }

  /**
   * Validate an API key against the provider's API.
   */
  async validateKey(
    provider: ByokProvider,
    apiKey: string,
    apiSecret?: string,
  ): Promise<{ isValid: boolean; error?: string }> {
    try {
      switch (provider) {
        case ByokProvider.GOOGLE:
          return await new GoogleDirectClient().validateCredential({ apiKey });
        case ByokProvider.XAI:
          return await new XaiDirectClient().validateCredential({ apiKey });
        case ByokProvider.BFL:
          return await new BflDirectClient().validateCredential({ apiKey });
        case ByokProvider.RUNWAY:
          return await new RunwayDirectClient().validateCredential({ apiKey });
        case ByokProvider.FLIQ:
          return await validateFliqKey(apiKey);
        case ByokProvider.VOYAGER:
          return await validateVoyagerKey(this.httpService, apiKey);
        case ByokProvider.ANTHROPIC:
          return await this.validateAnthropic(apiKey);
        case ByokProvider.OPENAI:
          return await this.validateOpenAI(apiKey);
        case ByokProvider.OPENROUTER:
          return await this.validateOpenRouter(apiKey);
        case ByokProvider.ELEVENLABS:
          return await this.validateElevenLabs(apiKey);
        case ByokProvider.REPLICATE:
          return await this.validateReplicate(apiKey);
        case ByokProvider.CRUN:
          return await this.validateCrun(apiKey);
        case ByokProvider.FAL:
          return await this.validateFal(apiKey);
        case ByokProvider.ARGIL:
          return await this.validateArgil(apiKey);
        case ByokProvider.HEYGEN:
          return await this.validateHeyGen(apiKey);
        case ByokProvider.HEDRA:
          return await this.validateHedra(apiKey);
        case ByokProvider.KLINGAI:
          return await this.validateKlingAI(apiKey, apiSecret);
        case ByokProvider.LEONARDOAI:
          return await this.validateLeonardoAI(apiKey);
        case ByokProvider.HIGGSFIELD:
          return await this.validateHiggsField(apiKey, apiSecret);
        case ByokProvider.APIFY:
          return await this.validateApify(apiKey);
        case ByokProvider.VEXQO:
          return await validateVexqoKey(this.httpService, apiKey);
        default:
          return { error: `Unsupported provider: ${provider}`, isValid: false };
      }
    } catch (error: unknown) {
      this.logger.error('BYOK key validation failed', { error, provider });
      return {
        error: error instanceof Error ? error.message : 'Validation failed',
        isValid: false,
      };
    }
  }

  private getByokKeys(settings: {
    byokKeys?: unknown;
  }): Record<string, IByokKeyEntry> {
    return (settings.byokKeys as Record<string, IByokKeyEntry>) ?? {};
  }

  private async writeByokSettings(
    tx: Pick<PrismaClient, 'organizationSetting'>,
    existing: { id: string; organizationId: string; updatedAt: Date },
    data: Prisma.OrganizationSettingUpdateManyMutationInput,
  ): Promise<void> {
    const result = await tx.organizationSetting.updateMany({
      data,
      where: {
        id: existing.id,
        organizationId: existing.organizationId,
        updatedAt: existing.updatedAt,
      },
    });

    if (result.count !== 1) {
      throw new ConflictException(
        'BYOK credentials changed during update. Please retry.',
      );
    }
  }

  private async updateByokKey(
    orgId: string,
    provider: ByokProvider,
    entry: IByokKeyEntry,
    enableByok: boolean,
  ): Promise<void> {
    await this.prisma.$transaction(
      async (tx) => {
        const existing = await tx.organizationSetting.findFirst({
          where: { organizationId: orgId },
        });

        if (!existing) {
          return;
        }

        const byokKeys = this.getByokKeys(existing);
        byokKeys[provider] = entry;

        await this.writeByokSettings(tx, existing, {
          byokKeys: toPrismaJson(byokKeys),
          ...(enableByok && { isByokEnabled: true }),
        });
      },
      { isolationLevel: 'Serializable' },
    );
  }

  private async validateAnthropic(
    apiKey: string,
  ): Promise<{ isValid: boolean; error?: string }> {
    try {
      await firstValueFrom(
        this.httpService.get('https://api.anthropic.com/v1/models', {
          headers: {
            'anthropic-version': '2023-06-01',
            'x-api-key': apiKey,
          },
        }),
      );
      return { isValid: true };
    } catch {
      return { error: 'Invalid Anthropic API key', isValid: false };
    }
  }

  private async validateOpenAI(
    apiKey: string,
  ): Promise<{ isValid: boolean; error?: string }> {
    try {
      await firstValueFrom(
        this.httpService.get('https://api.openai.com/v1/models', {
          headers: { Authorization: `Bearer ${apiKey}` },
        }),
      );
      return { isValid: true };
    } catch {
      return { error: 'Invalid OpenAI API key', isValid: false };
    }
  }

  private maskKey(key: string): string {
    if (key.length <= 8) {
      return '****';
    }
    return `${key.substring(0, 4)}${'*'.repeat(key.length - 8)}${key.substring(key.length - 4)}`;
  }

  private async validateOpenRouter(
    apiKey: string,
  ): Promise<{ isValid: boolean; error?: string }> {
    try {
      await firstValueFrom(
        this.httpService.post(
          'https://openrouter.ai/api/v1/chat/completions',
          {
            max_tokens: 1,
            messages: [{ content: 'hi', role: 'user' }],
            model: LLM_DEFAULTS.volumeAgent,
            provider: OPENROUTER_FIRST_PARTY_PROVIDER_POLICY,
          },
          { headers: { Authorization: `Bearer ${apiKey}` } },
        ),
      );
      return { isValid: true };
    } catch (error: unknown) {
      return {
        error: describeOpenRouterValidationError(error),
        isValid: false,
      };
    }
  }

  private async validateElevenLabs(
    apiKey: string,
  ): Promise<{ isValid: boolean; error?: string }> {
    try {
      await firstValueFrom(
        this.httpService.get('https://api.elevenlabs.io/v1/voices', {
          headers: { 'xi-api-key': apiKey },
        }),
      );
      return { isValid: true };
    } catch {
      return { error: 'Invalid ElevenLabs API key', isValid: false };
    }
  }

  private async validateReplicate(
    apiKey: string,
  ): Promise<{ isValid: boolean; error?: string }> {
    try {
      await firstValueFrom(
        this.httpService.get('https://api.replicate.com/v1/account', {
          headers: { Authorization: `Bearer ${apiKey}` },
        }),
      );
      return { isValid: true };
    } catch {
      return { error: 'Invalid Replicate API key', isValid: false };
    }
  }

  private async validateFal(
    apiKey: string,
  ): Promise<{ isValid: boolean; error?: string }> {
    try {
      await firstValueFrom(
        this.httpService.get('https://fal.run/fal-ai/flux/dev', {
          headers: { Authorization: `Key ${apiKey}` },
        }),
      );
      return { isValid: true };
    } catch {
      return { error: 'Invalid fal.ai API key', isValid: false };
    }
  }

  private async validateHeyGen(
    apiKey: string,
  ): Promise<{ isValid: boolean; error?: string }> {
    try {
      await firstValueFrom(
        this.httpService.get('https://api.heygen.com/v3/users/me', {
          headers: { 'X-Api-Key': apiKey },
          timeout: 15_000,
        }),
      );
      return { isValid: true };
    } catch {
      return { error: 'Invalid HeyGen API key', isValid: false };
    }
  }

  private async validateArgil(
    apiKey: string,
  ): Promise<{ isValid: boolean; error?: string }> {
    try {
      await firstValueFrom(
        this.httpService.get('https://api.argil.ai/v1/avatars', {
          headers: { 'x-api-key': apiKey },
          timeout: 15_000,
        }),
      );
      return { isValid: true };
    } catch {
      return { error: 'Invalid Argil API key', isValid: false };
    }
  }

  private async validateHedra(
    apiKey: string,
  ): Promise<{ isValid: boolean; error?: string }> {
    try {
      await firstValueFrom(
        this.httpService.get('https://api.hedra.com/v1/voices', {
          headers: { 'X-API-Key': apiKey },
        }),
      );
      return { isValid: true };
    } catch {
      return { error: 'Invalid Hedra API key', isValid: false };
    }
  }

  private async validateCrun(
    apiKey: string,
  ): Promise<{ isValid: boolean; error?: string }> {
    const slot = await this.cache.claimCrunRequestSlot(
      createHash('sha256').update(apiKey).digest('hex'),
    );
    if (!slot?.isAdmitted)
      return {
        isValid: false,
        error: 'Crun credential verification is unavailable',
      };
    try {
      const response = await firstValueFrom(
        this.httpService.post<unknown>(
          'https://api.crun.ai/api/v1/client/job/estimate-credits',
          {
            model: 'google/nano-banana-pro',
            input: {
              prompt: 'Credential verification',
              resolution: '1K',
              aspect_ratio: '1:1',
              output_format: 'png',
            },
          },
          { headers: { 'X-API-KEY': apiKey }, timeout: 15000 },
        ),
      );
      if (parseCrunEstimate(response.status, response.data).isValid)
        return { isValid: true };
      return {
        isValid: false,
        error: 'Crun credential verification was refused',
      };
    } catch {
      return {
        isValid: false,
        error: 'Crun credential verification is unavailable',
      };
    }
  }

  private async validateKlingAI(
    apiKey: string,
    apiSecret?: string,
  ): Promise<{ isValid: boolean; error?: string }> {
    if (!apiSecret) {
      return {
        error: 'Kling AI requires both API key and secret',
        isValid: false,
      };
    }

    try {
      const jwt = encodeJwtToken(apiKey, apiSecret);
      await firstValueFrom(
        this.httpService.get('https://api.klingai.com/v1/images/generations', {
          headers: { Authorization: `Bearer ${jwt}` },
        }),
      );
      return { isValid: true };
    } catch {
      return { error: 'Invalid Kling AI credentials', isValid: false };
    }
  }

  private async validateLeonardoAI(
    apiKey: string,
  ): Promise<{ isValid: boolean; error?: string }> {
    try {
      await firstValueFrom(
        this.httpService.get('https://cloud.leonardo.ai/api/rest/v1/me', {
          headers: { Authorization: `Bearer ${apiKey}` },
        }),
      );
      return { isValid: true };
    } catch {
      return { error: 'Invalid Leonardo.AI API key', isValid: false };
    }
  }

  private async validateHiggsField(
    apiKey: string,
    apiSecret?: string,
  ): Promise<{ isValid: boolean; error?: string }> {
    if (!apiSecret) {
      return {
        error: 'Higgsfield requires both API key and secret',
        isValid: false,
      };
    }

    try {
      await firstValueFrom(
        this.httpService.get(
          `${HIGGSFIELD_API_BASE}${HIGGSFIELD_CREDENTIAL_PROBE_PATH}`,
          {
            headers: { Authorization: `Key ${apiKey}:${apiSecret}` },
          },
        ),
      );
      return { isValid: true };
    } catch {
      return { error: 'Invalid Higgsfield credentials', isValid: false };
    }
  }

  private async validateApify(
    apiKey: string,
  ): Promise<{ isValid: boolean; error?: string }> {
    try {
      await firstValueFrom(
        this.httpService.get('https://api.apify.com/v2/acts?limit=1', {
          headers: { Authorization: `Bearer ${apiKey}` },
        }),
      );
      return { isValid: true };
    } catch {
      return { error: 'Invalid Apify API token', isValid: false };
    }
  }
}
