import { CreditsUtilsService } from '@api/collections/credits/services/credits.utils.service';
import { ByokService } from '@api/services/byok/byok.service';
import { readFalBalance } from '@api/services/integrations/_shared/provider-balance.util';
import { ByokProvider } from '@genfeedai/contracts';
import type {
  ITopbarBalanceSegment,
  ITopbarBalances,
} from '@genfeedai/contracts/interfaces';
import { LoggerService } from '@libs/logger/logger.service';
import { Traced } from '@libs/tracing/traced';
import { HttpService } from '@nestjs/axios';
import { Injectable } from '@nestjs/common';
import { firstValueFrom } from 'rxjs';

const PROVIDER_BALANCE_TIMEOUT_MS = 2500;

@Traced()
@Injectable()
export class TopbarBalancesService {
  constructor(
    private readonly creditsUtilsService: CreditsUtilsService,
    private readonly byokService: ByokService,
    private readonly httpService: HttpService,
    private readonly loggerService: LoggerService,
  ) {}

  async getTopbarBalances(organizationId: string): Promise<ITopbarBalances> {
    const generatedAt = new Date().toISOString();
    const genfeedBalance =
      await this.creditsUtilsService.getOrganizationCreditsBalance(
        organizationId,
      );

    const providerSegments = await Promise.all([
      this.getProviderSegment(organizationId, ByokProvider.REPLICATE),
      this.getProviderSegment(organizationId, ByokProvider.FAL),
    ]);

    return {
      generatedAt,
      segments: [
        {
          balance: genfeedBalance,
          currencyOrUnit: 'credits',
          label: 'Genfeed',
          lastSyncedAt: generatedAt,
          provider: 'genfeed',
          status: 'available',
        },
        ...providerSegments.filter(
          (segment): segment is ITopbarBalanceSegment => Boolean(segment),
        ),
      ],
    };
  }

  private async getProviderSegment(
    organizationId: string,
    provider: ByokProvider.REPLICATE | ByokProvider.FAL,
  ): Promise<ITopbarBalanceSegment | null> {
    const credentials = await this.byokService.resolveApiKey(
      organizationId,
      provider,
    );

    if (!credentials) {
      return null;
    }

    try {
      if (provider === ByokProvider.FAL) {
        return await this.getFalBalance(credentials.apiKey);
      }

      return await this.getReplicateBalance(credentials.apiKey);
    } catch {
      this.loggerService.warn('Topbar provider balance lookup failed', {
        provider,
      });
      return this.unavailableSegment(provider, 'Balance unavailable');
    }
  }

  private async getFalBalance(apiKey: string): Promise<ITopbarBalanceSegment> {
    const { balance, unit } = await readFalBalance(this.httpService, apiKey);
    return {
      balance,
      currencyOrUnit: unit,
      label: 'fal.ai',
      lastSyncedAt: new Date().toISOString(),
      provider: ByokProvider.FAL,
      status: 'available',
    };
  }

  private async getReplicateBalance(
    apiKey: string,
  ): Promise<ITopbarBalanceSegment> {
    await firstValueFrom(
      this.httpService.get<Record<string, unknown>>(
        'https://api.replicate.com/v1/account',
        {
          headers: { Authorization: `Bearer ${apiKey}` },
          maxRedirects: 0,
          timeout: PROVIDER_BALANCE_TIMEOUT_MS,
        },
      ),
    );
    // The account endpoint confirms identity only.

    return {
      balance: null,
      currencyOrUnit: 'USD',
      label: 'Replicate',
      lastSyncedAt: new Date().toISOString(),
      provider: ByokProvider.REPLICATE,
      status: 'available',
    };
  }

  private unavailableSegment(
    provider: ByokProvider.REPLICATE | ByokProvider.FAL,
    error: string,
  ): ITopbarBalanceSegment {
    return {
      balance: null,
      currencyOrUnit: 'USD',
      error,
      label: provider === ByokProvider.FAL ? 'fal.ai' : 'Replicate',
      lastSyncedAt: new Date().toISOString(),
      provider,
      status: 'unavailable',
    };
  }
}
