import type { McpApprovalDecision } from '@mcp/shared/interfaces/mcp-app.interface';
import type { FollowUpState } from '@mcp/shared/interfaces/mcp-preview.interface';
import { record } from '@mcp/ui/card-urls';
import { z } from 'zod';

const persistedFollowUps = z
  .array(
    z.object({
      cardId: z.string().max(200),
      prompt: z.string().max(600),
      label: z.string().max(40),
      status: z.enum(['pending', 'accepted', 'unknown']),
    }),
  )
  .max(24);

export function restoreFollowUps(): Map<string, FollowUpState> {
  const parsed = persistedFollowUps.safeParse(
    record(record(Reflect.get(window, 'openai')).widgetState).genfeedFollowUps,
  );
  return new Map(
    parsed.success
      ? parsed.data.map(({ cardId, ...state }) => [
          cardId,
          {
            ...state,
            status: state.status === 'pending' ? 'unknown' : state.status,
          },
        ])
      : [],
  );
}

/** Merges into the host's saved widget state, where the host keeps one. */
function writeWidgetState(patch: Record<string, unknown>) {
  const host = record(Reflect.get(window, 'openai'));
  if (typeof host.setWidgetState !== 'function') return;
  try {
    host.setWidgetState({ ...record(host.widgetState), ...patch });
  } catch {
    // Widget persistence is optional; the live card still keeps its lock.
  }
}

export function persistFollowUps(states: Map<string, FollowUpState>) {
  writeWidgetState({
    genfeedFollowUps: [...states]
      .filter(([, state]) => state.status !== 'failed')
      .slice(-24)
      .map(([cardId, state]) => ({ cardId, ...state })),
  });
}

const persistedApprovals = z
  .record(
    z.string().max(200),
    z.enum(['approve', 'decline', 'request_changes']),
  )
  .refine((answers) => Object.keys(answers).length <= 24);

/**
 * Approvals this card already answered, so a reopened conversation shows the
 * outcome instead of live buttons. Only hosts that keep widget state remember.
 */
export function restoreResolvedApprovals(): Record<
  string,
  McpApprovalDecision
> {
  const parsed = persistedApprovals.safeParse(
    record(record(Reflect.get(window, 'openai')).widgetState)
      .genfeedResolvedApprovals,
  );
  return parsed.success ? parsed.data : {};
}

export function persistResolvedApprovals(
  answers: Record<string, McpApprovalDecision>,
) {
  writeWidgetState({
    genfeedResolvedApprovals: Object.fromEntries(
      Object.entries(answers).slice(-24),
    ),
  });
}
