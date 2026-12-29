import type {
  OutputCheckPaidPart,
  OutputFileCheckReport,
  RequestedFile,
  ScriptCheckReport,
} from '@genfeedai/contracts/interfaces';
import { adminRequest } from '@/api/admin-client';

/**
 * Inspecting a long video and transcribing its speech takes minutes. Giving up
 * earlier would hide a result that was already paid for.
 */
const CHECK_TIMEOUT_MS = 10 * 60_000;

export interface FileCheckRequest {
  acceptedCostUsd?: number;
  clipIds?: string[];
  ingredientId: string;
  requested?: RequestedFile;
  script?: string;
}

export interface ScriptCheckRequest {
  acceptedCostUsd?: number;
  brandId: string;
  durationSeconds?: number;
  instructions?: string;
  platform?: string;
  script: string;
  topic: string;
}

function outputChecksPath(organizationId: string, kind: 'file' | 'script'): string {
  return `/admin/organizations/${encodeURIComponent(organizationId)}/output-checks/${kind}`;
}

export function checkFile(
  organizationId: string,
  request: FileCheckRequest
): Promise<OutputFileCheckReport> {
  return adminRequest(
    'POST',
    outputChecksPath(organizationId, 'file'),
    request,
    undefined,
    CHECK_TIMEOUT_MS
  );
}

export function checkScript(
  organizationId: string,
  request: ScriptCheckRequest
): Promise<ScriptCheckReport> {
  return adminRequest(
    'POST',
    outputChecksPath(organizationId, 'script'),
    request,
    undefined,
    CHECK_TIMEOUT_MS
  );
}

/**
 * Runs the free part, then the paid part only when `accept` says yes to its
 * price. `acceptedCostUsd` is an amount the person agreed to beforehand.
 */
export async function checkWithinCost<Report extends { paid: OutputCheckPaidPart | null }>(
  check: (acceptedCostUsd?: number) => Promise<Report>,
  acceptedCostUsd: number | undefined,
  accept: (paid: OutputCheckPaidPart, report: Report) => Promise<boolean>
): Promise<Report> {
  const report = await check(acceptedCostUsd);
  if (report.paid?.state !== 'not_started') return report;
  return (await accept(report.paid, report)) ? check(report.paid.maximumCostUsd) : report;
}
