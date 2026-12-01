import type {
  IOrganizationAppsReport,
  IOrganizationAppsReportOrganization,
} from '@genfeedai/contracts/interfaces';
import { EnvironmentService } from '@services/core/environment.service';
import { HTTPBaseService } from '@services/core/interceptor.service';
import {
  deserializeResource,
  type JsonApiResponseDocument,
} from '@services/core/json-api';

/** The API caps a page at 100 organizations. */
const REPORT_PAGE_SIZE = 100;

export class AdminOrganizationAppsReportService extends HTTPBaseService {
  constructor(token: string) {
    super(`${EnvironmentService.apiEndpoint}/admin/organization-apps`, token);
  }

  public static getInstance(token: string): AdminOrganizationAppsReportService {
    return HTTPBaseService.getBaseServiceInstance(
      AdminOrganizationAppsReportService,
      token,
    ) as AdminOrganizationAppsReportService;
  }

  private async readPage(
    page: number,
    signal?: AbortSignal,
  ): Promise<IOrganizationAppsReport> {
    const response = await this.instance.get<JsonApiResponseDocument>('', {
      params: { limit: REPORT_PAGE_SIZE, page },
      signal,
    });
    return deserializeResource<IOrganizationAppsReport>(response.data);
  }

  /** Every organization: the API pages the report, so walk the pages. */
  async getReport(signal?: AbortSignal): Promise<IOrganizationAppsReport> {
    const first = await this.readPage(1, signal);
    const organizations: IOrganizationAppsReportOrganization[] = [
      ...first.organizations,
    ];

    for (let page = 2; page <= first.pagination.pages; page += 1) {
      organizations.push(...(await this.readPage(page, signal)).organizations);
    }

    return { ...first, organizations };
  }
}
