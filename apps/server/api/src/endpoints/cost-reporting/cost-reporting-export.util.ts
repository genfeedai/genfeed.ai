import type {
  CostReportRunCreditState,
  CostReportRunStarter,
  ICostReportEntry,
  ICostReportWorkflowRun,
} from '@genfeedai/contracts/interfaces/billing';

const FORMULA_PREFIX_PATTERN = /^\s*[=+\-@]/;
const CSV_SPECIAL_CHARS_PATTERN = /[",\r\n]/;

const CSV_HEADERS = [
  'created_at',
  'entry_type',
  'brand_id',
  'brand',
  'provider',
  'model',
  'category',
  'reference_id',
  'provider_cost_micros',
  'provider_cost_usd',
  'credits_used',
  'is_byok',
] as const;

function neutralizeFormula(value: string): string {
  return FORMULA_PREFIX_PATTERN.test(value) ? `'${value}` : value;
}

function csvCell(value: string | number | boolean | null): string {
  const safe =
    typeof value === 'string'
      ? neutralizeFormula(value)
      : value === null
        ? ''
        : String(value);
  return CSV_SPECIAL_CHARS_PATTERN.test(safe)
    ? `"${safe.replaceAll('"', '""')}"`
    : safe;
}

export function buildCostReportCsv(entries: ICostReportEntry[]): string {
  const rows = entries.map((entry) =>
    [
      entry.createdAt,
      entry.entryType,
      entry.brandId,
      entry.brandLabel,
      entry.provider,
      entry.model,
      entry.category,
      entry.referenceId,
      entry.providerCostMicros,
      entry.providerCostUsd,
      entry.creditsUsed,
      entry.isByok,
    ]
      .map(csvCell)
      .join(','),
  );

  return [CSV_HEADERS.join(','), ...rows].join('\n');
}

const RUN_STARTER_LABELS: Record<CostReportRunStarter, string> = {
  agent: 'Agent',
  api: 'API',
  event: 'Event',
  member: 'Member',
  schedule: 'Schedule',
  system: 'Genfeed',
};

const CREDIT_STATE_LABELS: Record<CostReportRunCreditState, string> = {
  final: 'Final',
  partial: 'So far, not final',
  pending: 'Not final yet',
  unknown: 'Not recorded',
};

/** The columns of the Workflow runs page; a gap stays empty, never zero. */
export function buildWorkflowRunsCsv(runs: ICostReportWorkflowRun[]): string {
  const headers = [
    'started_at',
    'workflow',
    'brand',
    'started_by',
    'status',
    'credits',
    'credits_note',
  ];
  return [
    headers.join(','),
    ...runs.map((run) =>
      [
        run.createdAt,
        run.workflowLabel ?? 'Unavailable workflow',
        run.brandLabel ?? 'No brand',
        run.startedByName ?? RUN_STARTER_LABELS[run.startedBy],
        run.isAwaitingApproval ? 'awaiting approval' : run.status.toLowerCase(),
        run.credits,
        CREDIT_STATE_LABELS[run.creditState],
      ]
        .map(csvCell)
        .join(','),
    ),
  ].join('\n');
}

export function buildUsageReportCsv(entries: ICostReportEntry[]): string {
  const headers = [
    'created_at',
    'entry_type',
    'brand',
    'model',
    'credits_used',
  ];
  return [
    headers.join(','),
    ...entries.map((entry) =>
      [
        entry.createdAt,
        entry.entryType,
        entry.brandLabel,
        entry.model?.split('/').filter(Boolean).at(-1) ?? null,
        entry.entryType === 'credit' || entry.creditsUsed > 0
          ? entry.creditsUsed
          : null,
      ]
        .map(csvCell)
        .join(','),
    ),
  ].join('\n');
}
