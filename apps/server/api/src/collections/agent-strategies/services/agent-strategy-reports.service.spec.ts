import { AgentStrategyReportsService } from '@api/collections/agent-strategies/services/agent-strategy-reports.service';
import type { LoggerService } from '@libs/logger/logger.service';
import { runWithBrandLimit } from '@libs/prisma/brand-limit.context';
import { asPrismaService } from '@libs/prisma/prisma.mock';

interface ReportRow {
  brandId: string | null;
  id: string;
}

interface ReportWhere {
  brandId?: { not: null };
}

const rows: ReportRow[] = [
  { brandId: null, id: 'organization-total' },
  { brandId: 'brand-1', id: 'assigned-brand' },
];
const matching = ({ where }: { where: ReportWhere }): ReportRow[] =>
  rows.filter((row) => !where.brandId || row.brandId !== where.brandId.not);

describe('AgentStrategyReportsService', () => {
  const service = new AgentStrategyReportsService(
    asPrismaService({
      agentStrategyReport: {
        count: async (args: { where: ReportWhere }) => matching(args).length,
        findMany: async (args: { where: ReportWhere }) => matching(args),
      },
    }),
    { log: vi.fn() } as unknown as LoggerService,
  );
  const list = () =>
    service.listByStrategy('strategy-1', 'org-1', { limit: 10, page: 1 });

  it('leaves organization-wide totals out of a brand-limited read', async () => {
    const page = await runWithBrandLimit(['brand-1'], list);

    expect(page.docs.map((report) => report.id)).toEqual(['assigned-brand']);
    expect(page.totalDocs).toBe(1);
  });

  it('lists every report for an unlimited request', async () => {
    const page = await list();

    expect(page.docs.map((report) => report.id)).toEqual([
      'organization-total',
      'assigned-brand',
    ]);
  });
});
