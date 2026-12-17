import { createHash } from 'node:crypto';
import type { ApiKeyHelperService } from '@api/services/api-key/api-key-helper.service';
import type { AvatarVideoJobResult } from '@api/services/avatar-video/avatar-video-provider.interface';
import type { ByokService } from '@api/services/byok/byok.service';
import { heyGenVideoAgentVideoUrl } from '@api/services/integrations/heygen/helpers/heygen-video-agent';
import { resolveHeyGenStatusUrl } from '@api/services/integrations/heygen/helpers/heygen-video-translation';
import { heyGenGenerationProviderSchema } from '@api/services/integrations/heygen/heygen-identity.schema';
import { ApiKeyCategory, ByokProvider } from '@genfeedai/contracts';
import type { LoggerService } from '@libs/logger/logger.service';
import type { HttpService } from '@nestjs/axios';
import { firstValueFrom } from 'rxjs';
import { z } from 'zod';

const heygenStatusSchema = z.object({
  data: z
    .object({
      status: z.string(),
      video_url: z.string().nullish(),
      duration: z.number().nullish(),
      failure_message: z.string().nullish(),
    })
    .nullish(),
});

/**
 * Shared fixed-endpoint adapter. Credentials are resolved for the proved tenant.
 * `failed` means HeyGen positively reported failure. Anything we could not
 * learn (no key, transport error, malformed body, missing data) is `unknown`.
 */
export async function readHeygenVideoStatus(
  jobId: string,
  organizationId: string,
  byokService: ByokService,
  apiKeyHelperService: ApiKeyHelperService,
  httpService: HttpService,
  logger: LoggerService,
  timeoutMs = 15_000,
  frozenProvider?: unknown,
): Promise<AvatarVideoJobResult> {
  try {
    let apiKey: string;
    if (frozenProvider != null) {
      const parsed = heyGenGenerationProviderSchema.safeParse(frozenProvider);
      if (
        !parsed.success ||
        parsed.data.organizationId !== organizationId ||
        parsed.data.connection.organizationId !== organizationId
      )
        return {
          jobId,
          providerName: 'heygen',
          status: 'unknown',
          error: 'The submitting HeyGen connection could not be verified.',
        };
      const binding = parsed.data.connection;
      if (binding.kind === 'byok') {
        const key = await byokService.lookupApiKeyWithIdentity(
          organizationId,
          ByokProvider.HEYGEN,
        );
        if (!key || key.credentialId !== binding.credentialVersionId)
          return {
            jobId,
            providerName: 'heygen',
            status: 'unknown',
            error:
              'Restore the submitting HeyGen connection to recover this video.',
          };
        apiKey = key.apiKey;
      } else {
        apiKey = apiKeyHelperService.getApiKey(ApiKeyCategory.HEYGEN);
        const fingerprint = createHash('sha256')
          .update('heygen-platform-credential:v1\0')
          .update(apiKey ?? '')
          .digest('hex');
        if (!apiKey || fingerprint !== binding.credentialVersionId)
          return {
            jobId,
            providerName: 'heygen',
            status: 'unknown',
            error: 'The submitting public HeyGen connection is unavailable.',
          };
      }
    } else {
      const byokKey = await byokService.resolveApiKey(
        organizationId,
        ByokProvider.HEYGEN,
      );
      apiKey =
        byokKey?.apiKey ?? apiKeyHelperService.getApiKey(ApiKeyCategory.HEYGEN);
    }

    if (!apiKey) {
      logger.error(
        'HeygenVideoStatus getStatus failed: no HeyGen API key resolved',
        { organizationId },
      );
      return {
        error: 'No HeyGen API key configured (BYOK or env HEYGEN_KEY).',
        jobId,
        providerName: 'heygen',
        status: 'unknown',
      };
    }

    const read = async (url: string): Promise<unknown> => {
      const response = await firstValueFrom(
        httpService.get(url, {
          headers: { 'X-Api-Key': apiKey },
          timeout: timeoutMs,
        }),
      );
      return response.data;
    };
    const statusUrl = await resolveHeyGenStatusUrl(
      jobId,
      heyGenVideoAgentVideoUrl,
      read,
    );
    if (!statusUrl) {
      return { jobId, providerName: 'heygen', status: 'unknown' };
    }

    const parsed = heygenStatusSchema.safeParse(await read(statusUrl));
    const data = parsed.success ? parsed.data.data : undefined;

    if (!data) {
      return { jobId, providerName: 'heygen', status: 'unknown' };
    }

    if (data.status === 'completed') {
      return {
        jobId,
        providerName: 'heygen',
        status: 'completed',
        videoUrl: data.video_url ?? undefined,
        ...(typeof data.duration === 'number' &&
        Number.isFinite(data.duration) &&
        data.duration > 0
          ? { duration: data.duration }
          : {}),
      };
    }

    if (data.status === 'failed' || data.status === 'error') {
      return {
        error: data.failure_message || 'HeyGen video generation failed',
        jobId,
        providerName: 'heygen',
        status: 'failed',
      };
    }

    // `waiting` (which the create response can return although status
    // polling documents only `pending` and `processing`) and any status HeyGen
    // adds later keep polling; only `completed` and `failed` end the render.
    return { jobId, providerName: 'heygen', status: 'processing' };
  } catch (error: unknown) {
    logger.error('HeygenVideoStatus getStatus failed', {
      organizationId,
      errorType: error instanceof Error ? error.name : 'Unknown',
    });
    return { jobId, providerName: 'heygen', status: 'unknown' };
  }
}
