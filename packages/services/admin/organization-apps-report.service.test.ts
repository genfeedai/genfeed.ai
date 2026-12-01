import { AdminOrganizationAppsReportService } from '@services/admin/organization-apps-report.service';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mockGet = vi.fn();

vi.mock('@services/core/json-api', () => ({
  deserializeResource: vi.fn((document: { data: unknown }) => document.data),
}));

vi.mock('@services/core/environment.service', () => ({
  EnvironmentService: { apiEndpoint: 'https://api.genfeed.ai/v1' },
}));

vi.mock('@services/core/interceptor.service', () => {
  class MockHTTPBaseService {
    protected instance = { get: mockGet };

    static getBaseServiceInstance<T>(
      ServiceClass: new (...args: string[]) => T,
      ...args: string[]
    ): T {
      return new ServiceClass(...args);
    }
  }
  return { HTTPBaseService: MockHTTPBaseService };
});

function page(number: number, pages: number, ids: string[]) {
  return {
    data: {
      data: {
        generatedAt: '2026-12-01T00:00:00.000Z',
        organizations: ids.map((id) => ({ id })),
        pagination: { limit: 100, page: number, pages, total: 3 },
        releaseFlags: {},
      },
    },
  };
}

describe('AdminOrganizationAppsReportService.getReport', () => {
  let service: AdminOrganizationAppsReportService;

  beforeEach(() => {
    vi.clearAllMocks();
    service = new AdminOrganizationAppsReportService('test-token');
  });

  it('walks every page so no organization is left out', async () => {
    mockGet
      .mockResolvedValueOnce(page(1, 2, ['org-1', 'org-2']))
      .mockResolvedValueOnce(page(2, 2, ['org-3']));

    const report = await service.getReport();

    expect(report.organizations.map((organization) => organization.id)).toEqual(
      ['org-1', 'org-2', 'org-3'],
    );
    expect(mockGet).toHaveBeenCalledTimes(2);
    expect(mockGet).toHaveBeenNthCalledWith(
      2,
      '',
      expect.objectContaining({ params: { limit: 100, page: 2 } }),
    );
  });
});
