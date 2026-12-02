import type { AxiosInstance } from 'axios';
import type { BaseApiClient } from './base-api-client';

type Body = Record<string, unknown>;

function enc(value: string): string {
  return encodeURIComponent(value);
}

/**
 * The reviewed `/admin/*` routes an operator session may reach. The API lets
 * these through for an admin-endpoint session whose user is a platform
 * operator; every other admin route stays on the IP allowlist.
 */
export class OperatorClient {
  constructor(private readonly base: BaseApiClient) {}

  private get<T = unknown>(
    operation: string,
    path: string,
    params?: Body,
  ): Promise<T> {
    return this.base.request(
      operation,
      async (http: AxiosInstance) => {
        const response = await http.get(path, { params });
        return this.base.unwrapData<T>(response);
      },
      this.base.failWithDetail(`Failed ${operation}`),
    );
  }

  private send<T = unknown>(
    operation: string,
    method: 'patch' | 'post',
    path: string,
    body: Body,
  ): Promise<T> {
    return this.base.request(
      operation,
      async (http: AxiosInstance) => {
        const response = await http[method](path, body);
        return this.base.unwrapData<T>(response);
      },
      this.base.failWithDetail(`Failed ${operation}`),
    );
  }

  listOrganizations(params: Body) {
    return this.get('listing organizations', '/admin/organizations', params);
  }

  listApps(params: Body) {
    return this.get(
      'listing organization apps',
      '/admin/organization-apps',
      params,
    );
  }

  listBrands(organizationId: string) {
    return this.get<Body[]>(
      'listing organization brands',
      `/admin/organizations/${enc(organizationId)}/brands`,
    );
  }

  getBrand(organizationId: string, brandId: string) {
    return this.get<Body>(
      'reading organization brand',
      `/admin/organizations/${enc(organizationId)}/brands/${enc(brandId)}`,
    );
  }

  listMembers(organizationId: string) {
    return this.get<Body[]>(
      'listing organization members',
      `/admin/organizations/${enc(organizationId)}/members`,
    );
  }

  creditUsage(organizationId: string) {
    return this.get(
      'reading organization credit usage',
      `/admin/organizations/${enc(organizationId)}/credits/usage`,
    );
  }

  creditLedger(organizationId: string, params: Body) {
    return this.get(
      'reading organization credit ledger',
      `/admin/organizations/${enc(organizationId)}/credits/ledger`,
      params,
    );
  }

  grantCredits(organizationId: string, body: Body) {
    return this.send(
      'granting organization credits',
      'post',
      `/admin/organizations/${enc(organizationId)}/credits`,
      body,
    );
  }

  addMember(organizationId: string, body: Body) {
    return this.send(
      'adding organization member',
      'post',
      `/admin/organizations/${enc(organizationId)}/members`,
      body,
    );
  }

  createBrand(organizationId: string, body: Body) {
    return this.send(
      'creating organization brand',
      'post',
      `/admin/organizations/${enc(organizationId)}/brands`,
      body,
    );
  }

  updateBrand(organizationId: string, brandId: string, body: Body) {
    return this.send(
      'updating organization brand',
      'patch',
      `/admin/organizations/${enc(organizationId)}/brands/${enc(brandId)}`,
      body,
    );
  }

  approveBrandOs(organizationId: string, brandId: string, body: Body) {
    return this.send(
      'approving organization brand kit',
      'post',
      `/admin/organizations/${enc(organizationId)}/brands/${enc(brandId)}/brand-os/approve`,
      body,
    );
  }
}
