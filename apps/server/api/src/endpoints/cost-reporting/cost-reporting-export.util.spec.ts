import { WorkflowExecutionStatus } from '@genfeedai/contracts';
import type {
  ICostReportEntry,
  ICostReportWorkflowRun,
} from '@genfeedai/contracts/interfaces/billing';
import {
  buildCostReportCsv,
  buildUsageReportCsv,
  buildWorkflowRunsCsv,
} from './cost-reporting-export.util';

describe('buildCostReportCsv', () => {
  it('exports the normalized ledger and neutralizes spreadsheet formulas', () => {
    const entry: ICostReportEntry = {
      brandId: 'brand-1',
      brandLabel: '=IMPORTXML("https://bad.example")',
      category: 'image',
      createdAt: '2026-08-20T10:00:00.000Z',
      creditsUsed: 0,
      entryType: 'media',
      id: 'media-1',
      isByok: false,
      model: '+danger',
      provider: 'replicate',
      providerCostMicros: 125_000,
      providerCostUsd: 0.125,
      referenceId: 'ingredient-1',
    };

    const csv = buildCostReportCsv([entry]);

    expect(csv).toContain('created_at,entry_type,brand_id,brand');
    expect(csv).toContain("'=IMPORTXML");
    expect(csv).toContain("'+danger");
    expect(csv).toContain('0.125');
  });

  it('returns headers for an empty report', () => {
    expect(buildCostReportCsv([]).split('\n')).toHaveLength(1);
  });

  it.each([' =SUM(1,1)', '\t+CMD', '\n-danger', '\r@IMPORT'])(
    'neutralizes a whitespace-prefixed formula cell: %j',
    (brandLabel) => {
      const entry: ICostReportEntry = {
        brandId: 'brand-1',
        brandLabel,
        category: 'image',
        createdAt: '2026-08-20T10:00:00.000Z',
        creditsUsed: 0,
        entryType: 'media',
        id: 'media-1',
        isByok: false,
        model: 'safe-model',
        provider: 'replicate',
        providerCostMicros: 125_000,
        providerCostUsd: 0.125,
        referenceId: 'ingredient-1',
      };

      expect(buildCostReportCsv([entry])).toContain(`'${brandLabel}`);
    },
  );
  it('keeps negative numbers numeric while escaping negative-looking text', () => {
    const entry: ICostReportEntry = {
      id: 'row',
      createdAt: '2026-09-05',
      entryType: 'credit',
      brandId: null,
      brandLabel: '-2.75',
      category: 'refund',
      provider: null,
      model: null,
      referenceId: null,
      isByok: false,
      creditsUsed: -2.75,
      providerCostMicros: 0,
      providerCostUsd: 0,
    };
    const csv = buildCostReportCsv([entry]);
    expect(csv).toContain(",'-2.75");
    expect(csv).toContain(',0,0,-2.75,false');
  });
});

describe('buildUsageReportCsv', () => {
  const entry: ICostReportEntry = {
    id: 'media-1',
    createdAt: '2026-09-08',
    entryType: 'media',
    brandId: 'brand-1',
    brandLabel: 'Demo',
    category: 'image',
    referenceId: 'ingredient-1',
    provider: 'replicate',
    model: 'black-forest-labs/flux-schnell',
    creditsUsed: 0,
    providerCostMicros: 125000,
    providerCostUsd: 0.125,
    isByok: false,
  };
  it('exports only customer fields and leaves unlinked credits blank', () => {
    expect(buildUsageReportCsv([entry])).toBe(
      'created_at,entry_type,brand,model,credits_used\n2026-09-08,media,Demo,flux-schnell,',
    );
  });
  it('preserves real credit charges including zero and refunds', () => {
    const csv = buildUsageReportCsv(
      [0, 3.5, -2].map((creditsUsed) => ({
        ...entry,
        entryType: 'credit',
        model: null,
        creditsUsed,
      })),
    );
    expect(csv).toContain('Demo,,0');
    expect(csv).toContain('Demo,,3.5');
    expect(csv).toContain('Demo,,-2');
  });
  it('neutralizes formulas in customer exports', () => {
    expect(
      buildUsageReportCsv([
        { ...entry, brandLabel: ' =SUM(1)', model: 'provider/+danger' },
      ]),
    ).toContain("' =SUM(1),'+danger,");
  });
});

describe('buildWorkflowRunsCsv', () => {
  const run: ICostReportWorkflowRun = {
    brandId: 'brand-1',
    brandLabel: 'Acme',
    canOpen: true,
    createdAt: '2026-12-27T13:02:00.000Z',
    creditState: 'final',
    credits: 296,
    id: 'run-internal-id',
    isAwaitingApproval: false,
    startedBy: 'schedule',
    startedByName: null,
    status: WorkflowExecutionStatus.COMPLETED,
    workflowLabel: 'Weekly Reel, top post',
  };

  it('writes the columns the page shows, without internal ids', () => {
    expect(buildWorkflowRunsCsv([run]).split('\n')).toEqual([
      'started_at,workflow,brand,started_by,status,credits,credits_note',
      '2026-12-27T13:02:00.000Z,"Weekly Reel, top post",Acme,Schedule,completed,296,Final',
    ]);
  });

  it('leaves an unknown amount empty and says why', () => {
    const [, partial, unknown] = buildWorkflowRunsCsv([
      { ...run, creditState: 'partial', credits: 89 },
      {
        ...run,
        brandLabel: null,
        creditState: 'unknown',
        credits: null,
        startedBy: 'member',
        startedByName: '=Ada',
        workflowLabel: null,
      },
    ]).split('\n');

    expect(partial).toContain('completed,89,"So far, not final"');
    expect(unknown).toContain(
      "Unavailable workflow,No brand,'=Ada,completed,,Not recorded",
    );
  });
});
