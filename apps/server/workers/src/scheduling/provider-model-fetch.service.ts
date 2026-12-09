import { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import { ModelCategory, ModelProvider } from '@genfeedai/contracts';
import {
  PROVIDER_MODEL_FETCH_PROVIDERS,
  type ProviderModelFetchJobData,
} from '@genfeedai/contracts/queue';
import { isRecord } from '@genfeedai/utils/data/extract.util';
import { LoggerService } from '@libs/logger/logger.service';
import { Injectable } from '@nestjs/common';
import { ConfigService } from '@workers/config/config.service';
import { collectProviderModel } from '@workers/maintenance/provider-model-import';
import { persistProviderModel } from '@workers/maintenance/provider-model-import.persistence';

const ENDPOINT_PATTERN = /^[\w-]+(?:\/[\w-][\w.-]*)+$/;
const ERROR_CODE_PATTERN = /^[a-z0-9_]+$/;

interface ProviderModelFetchResult {
  created: boolean;
  endpoint: string;
  mappingStatus: string;
  modelId: string;
  provider: ProviderModelFetchJobData['provider'];
  version: string;
}

/** Reads the job data the API enqueued; anything else is refused by name. */
export function parseProviderModelFetchJobData(
  data: unknown,
): ProviderModelFetchJobData {
  if (!isRecord(data)) throw new Error('invalid_provider_model_fetch_job');
  const { category, endpoint, provider } = data;
  if (
    typeof provider !== 'string' ||
    !(PROVIDER_MODEL_FETCH_PROVIDERS as readonly string[]).includes(provider)
  )
    throw new Error('invalid_provider_model_fetch_provider');
  if (typeof endpoint !== 'string' || !ENDPOINT_PATTERN.test(endpoint))
    throw new Error('invalid_provider_model_fetch_endpoint');
  if (
    typeof category !== 'string' ||
    !(Object.values(ModelCategory) as string[]).includes(category)
  )
    throw new Error('invalid_provider_model_fetch_category');
  return {
    category: category as ModelCategory,
    endpoint,
    provider: provider as ProviderModelFetchJobData['provider'],
  };
}

/**
 * "Fetch now": reads one provider model by endpoint with the platform keys
 * and records it as a pending registry row with its provider contract. It
 * never approves anything: the operator reviews and approves the row after.
 */
@Injectable()
export class ProviderModelFetchService {
  private readonly context = ProviderModelFetchService.name;

  constructor(
    private readonly configService: ConfigService,
    private readonly logger: LoggerService,
    private readonly prisma: PrismaService,
  ) {}

  async fetchModel(data: unknown): Promise<ProviderModelFetchResult> {
    const job = parseProviderModelFetchJobData(data);
    const provider =
      job.provider === 'replicate'
        ? ModelProvider.REPLICATE
        : ModelProvider.FAL;
    try {
      const setting = await this.prisma.providerRoutingSetting.findUnique({
        select: { retiredAt: true },
        where: { provider: job.provider },
      });
      if (setting?.retiredAt) throw new Error('provider_retired');
      const observation = await collectProviderModel(
        { category: job.category, endpoint: job.endpoint, provider },
        {
          fal: this.configService.get('FAL_API_KEY') || undefined,
          replicate: this.configService.get('REPLICATE_KEY') || undefined,
        },
      );
      const saved = await persistProviderModel(this.prisma, observation);
      this.logger.log(
        `Fetched ${job.provider} ${job.endpoint}: ${observation.contract.mappingStatus}, pending review`,
        this.context,
      );
      return {
        ...saved,
        endpoint: job.endpoint,
        mappingStatus: observation.contract.mappingStatus,
        provider: job.provider,
      };
    } catch (error: unknown) {
      // Provider responses and fetch URLs are never logged, only a known code.
      const code =
        error instanceof Error && ERROR_CODE_PATTERN.test(error.message)
          ? error.message
          : 'provider_model_fetch_failed';
      this.logger.warn(
        `Fetch now failed for ${job.provider} ${job.endpoint}: ${code}`,
        this.context,
      );
      throw new Error(code);
    }
  }
}
