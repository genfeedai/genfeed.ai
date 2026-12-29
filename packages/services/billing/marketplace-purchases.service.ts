import { EnvironmentService } from '@services/core/environment.service';
import { HTTPBaseService } from '@services/core/interceptor.service';

export class MarketplacePurchasesService extends HTTPBaseService {
  constructor(token: string) {
    super(`${EnvironmentService.apiEndpoint}/marketplace-purchases`, token);
  }

  static getInstance(token: string): MarketplacePurchasesService {
    return HTTPBaseService.getBaseServiceInstance(
      MarketplacePurchasesService,
      token,
    ) as MarketplacePurchasesService;
  }

  async decide(
    organizationId: string,
    id: string,
    decision: 'buy' | 'decline',
  ) {
    const response = await this.instance.post<{
      status: 'bought' | 'declined' | 'pending' | 'refunded';
    }>(
      `/requests/${encodeURIComponent(id)}/decision`,
      { decision },
      { params: { organizationId } },
    );
    return response.data.status;
  }
}
